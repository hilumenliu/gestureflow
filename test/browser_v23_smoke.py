"""GestureFlow V2.3 realistic Chromium input smoke tests (mock extension APIs).
Run: python test/browser_v23_smoke.py
Browser environment executes real mouse/drag events, but does not load MV3 permissions.
"""
import re
import shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parent.parent
STORE="""{
  settings:{enabled:true,triggerMode:'right',showTrail:true,showTip:true,showFeedback:true,livePrediction:true,
    skipInteractive:true,confirmDestructive:true,trailColor:'#5b72ff',trailWidth:4,minSegment:40,minDistance:10,theme:'auto'},
  gestures:{L:'back',R:'forward'},excludedSites:[],_updatedAt:10,schemaVersion:3,
  superDrag:{enabled:true,threshold:36,searchEngine:'google',mappings:{text:{L:'copyText',R:'searchText'},link:{L:'copyLink',R:'openLinkBg'},image:{R:'openImageBg',D:'saveImage'}}},
  wheelTabs:{enabled:true,reverse:false}
}"""
INIT=f'''window.__messages=[];window.__stored={STORE};
window.chrome={{
  runtime:{{id:'test-extension',sendMessage:async(msg)=>{{window.__messages.push(msg);return {{ok:true,action:msg.type==='superDrag'?'openLinkBg':'switchRightTab'}}}},onMessage:{{addListener:(fn)=>{{window.__onMessage=fn}}}},openOptionsPage:async()=>{{}}}},
  storage:{{local:{{get:async()=>({{mgConfig:window.__stored}}),set:async(map)=>{{window.__stored=map.mgConfig}}}},
    sync:{{get:async()=>({{}}),set:async()=>{{}}}},onChanged:{{addListener:()=>{{}}}}}},
  permissions:{{contains:async()=>false,request:async()=>true}},
  tabs:{{query:async()=>[]}}
}};
'''

def inject(page,files):
    for file in files: page.add_script_tag(content=(ROOT/'src'/file).read_text())

def run():
    binary=shutil.which('chromium') or shutil.which('google-chrome')
    if not binary: raise RuntimeError('Chromium not installed')
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=binary,headless=True,args=['--no-sandbox','--disable-gpu'])
        # Test settings controls and persist.
        options=browser.new_page(viewport={'width':1360,'height':1050})
        errors=[];options.on('pageerror',lambda err:errors.append(str(err)))
        options.evaluate(INIT)
        html=(ROOT/'src/options/options.html').read_text()
        html=re.sub(r'<script[^>]*src="[^"]+"[^>]*></script>','',html)
        html=re.sub(r'<link[^>]*rel="stylesheet"[^>]*>','',html)
        options.set_content(html)
        options.add_style_tag(content=(ROOT/'src/options/options.css').read_text())
        inject(options,['consts.js','storage.js','usage.js','recognizer.js','options/options.js'])
        options.wait_for_timeout(170)
        options.locator('[data-view="efficiency"]').click()
        assert options.get_by_role('heading',name='效率工具').is_visible()
        assert options.locator('#dragMappings select').count()==12
        assert options.locator('#superDragEnabled').is_checked()
        assert options.locator('#wheelTabsEnabled').is_checked()
        options.locator('#dragMappings select[data-kind="text"][data-direction="R"]').select_option('copyText')
        options.locator('#searchEngine').select_option('bing')
        options.locator('#wheelReverse').check(force=True)
        options.wait_for_timeout(150)
        saved=options.evaluate('window.__stored')
        assert saved['superDrag']['mappings']['text']['R']=='copyText'
        assert saved['superDrag']['searchEngine']=='bing'
        assert saved['wheelTabs']['reverse'] is True
        assert not errors,errors
        options.evaluate('window.scrollTo(0,0)')
        options.wait_for_timeout(80)
        options.screenshot(path=str(ROOT.parent/'gestureflow-v2.3-preview.png'),full_page=False)
        # Real native HTML drag from an anchor (triggerMode right -> won't be mistaken for left gestures).
        web=browser.new_page(viewport={'width':1024,'height':750})
        page_errors=[];web.on('pageerror',lambda err:page_errors.append(str(err)))
        web.evaluate(INIT)
        web.set_content('''<!doctype html><html><head><style>
          body{font-family:sans-serif;padding:35px;background:#f5f7ff}a{display:inline-block;padding:25px;background:#fff;border:2px solid #6775d8;border-radius:12px;color:#20243e}
          #dropzone{width:460px;height:230px;margin-top:70px;border-radius:18px;border:2px dashed #7880ac;background:white;display:grid;place-items:center}
        </style></head><body><a id="item" href="https://example.org/article">拖动这条链接</a><div id="dropzone">在这里松开链接</div></body></html>''')
        web.evaluate('''window.__nativeEvents=[];
            for(const type of ['mousedown','dragstart','dragover','drop','dragend','contextmenu','wheel'])
            document.addEventListener(type,e=>window.__nativeEvents.push({type,button:e.button,buttons:e.buttons,prevented:e.defaultPrevented}),false);
        ''')
        inject(web,['consts.js','storage.js','recognizer.js','content.js'])
        web.wait_for_timeout(200)
        source=web.locator('#item').bounding_box()
        dest=web.locator('#dropzone').bounding_box()
        start=(source['x']+source['width']*.5,source['y']+source['height']*.5)
        end=(dest['x']+dest['width']*.5,dest['y']+dest['height']*.5)
        web.mouse.move(*start)
        web.mouse.down()
        web.mouse.move(start[0]+18,start[1]+6,steps=6)
        web.mouse.move(*end,steps=22)
        web.mouse.up()
        web.wait_for_timeout(250)
        events=web.evaluate('window.__nativeEvents')
        messages=web.evaluate('window.__messages')
        print('NATIVE_DRAG_EVENTS',[(e['type'],e['prevented']) for e in events if e['type'] in ('dragstart','dragover','drop','dragend')][-14:])
        print('SUPERDRAG_MESSAGES',messages)
        assert 'dragstart' in [e['type'] for e in events],'Browser did not start native HTML drag'
        assert any(m['type']=='superDrag' and m['kind']=='link' and m['direction']=='D' for m in messages) is False,'Down is unbound; should not execute'
        # Reposition page so rightwards drag lands on the same row, inside a blank drop area.
        web.evaluate('window.__messages=[];window.__nativeEvents=[]')
        web.evaluate("document.getElementById('dropzone').style.cssText='position:absolute;top:30px;left:380px;margin:0;width:420px;height:200px;background:white;border:2px dashed #888'")
        box=web.locator('#dropzone').bounding_box();end=(box['x']+box['width']*.6,start[1]+5)
        web.mouse.move(*start);web.mouse.down();web.mouse.move(start[0]+18,start[1]+3,steps=5)
        web.mouse.move(*end,steps=18);web.mouse.up();web.wait_for_timeout(200)
        messages=web.evaluate('window.__messages')
        assert any(m['type']=='superDrag' and m['kind']=='link' and m['direction']=='R' for m in messages),messages
        # Right held while wheeling produces wheelTab and never a 'run' gesture.
        web.evaluate('window.__messages=[]')
        web.mouse.move(300,330)
        web.mouse.down(button='right')
        web.mouse.wheel(0,120)
        web.mouse.up(button='right')
        web.wait_for_timeout(180)
        messages=web.evaluate('window.__messages')
        print('WHEEL_MESSAGES',messages)
        assert any(m['type']=='wheelTab' and m['direction']=='right' for m in messages),messages
        assert not any(m['type']=='run' for m in messages)
        assert not page_errors,page_errors
        browser.close()
        print('PASS: efficiency settings, true native Chromium drag, right+wheel and no browser JS errors')

if __name__=='__main__': run()
