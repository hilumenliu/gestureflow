"""Real Chromium mouse-event smoke test for LEFT default vs RIGHT mode.
Runs scripts as plain page JavaScript with mocked Chrome APIs. This is not
an end-to-end loaded-extension/isolated-world permission test.
"""
import shutil
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parent.parent
MOCK_JS=r'''
window.__messages=[];
window.__stored={settings:{enabled:true,triggerMode:'left',showTrail:true,showTip:true,
 showFeedback:false,livePrediction:true,trailColor:'#5b72ff',trailWidth:4,
 minSegment:40,minDistance:10,skipInteractive:true,confirmDestructive:true,theme:'auto'},
 gestures:{L:'back',R:'forward'},excludedSites:[],_updatedAt:1};
window.__onStorageChanged=null;
window.__contextmenus=[];
window.addEventListener('contextmenu',e=>window.__contextmenus.push({prevented:e.defaultPrevented}),false);
window.chrome={storage:{local:{get:async()=>({mgConfig:window.__stored}),set:async val=>{window.__stored=val.mgConfig}},
 sync:{get:async()=>({}),set:async()=>{}},
 onChanged:{addListener:fn=>{window.__onStorageChanged=fn}}},
 runtime:{id:'smoke-ext',onMessage:{addListener(){}},sendMessage:async msg=>{window.__messages.push(msg);return {ok:true,action:'back'}}}};
'''

def drag(page,button):
    page.mouse.move(420,230)
    page.mouse.down(button=button)
    for x in range(400,225,-25):page.mouse.move(x,230)
    page.mouse.up(button=button)
    page.wait_for_timeout(130)

def run():
    with sync_playwright() as p:
        exe=shutil.which('chromium') or shutil.which('google-chrome')
        if not exe:raise RuntimeError('chromium not installed')
        browser=p.chromium.launch(executable_path=exe,headless=True,args=['--no-sandbox'])
        page=browser.new_page(viewport={'width':1024,'height':768})
        failures=[]
        page.on('pageerror',lambda e:failures.append(str(e)))
        page.set_content('<html><body style="height:900px"><h1>GestureFlow test page</h1><div>Drag here</div></body></html>')
        page.evaluate(MOCK_JS)
        for file in ['consts.js','storage.js','recognizer.js','content.js']:
            page.add_script_tag(content=(ROOT/'src'/file).read_text())
        page.wait_for_timeout(180)
        drag(page,'right')
        assert page.evaluate('window.__messages.length')==0,'right drag executed while left selected'
        assert page.evaluate('document.querySelectorAll("#gestureflow-overlay").length')==0, 'right drag painted in left mode'
        drag(page,'left')
        assert page.evaluate('window.__messages.length')==1,'default left drag did not execute'
        assert page.evaluate('document.querySelectorAll("#gestureflow-overlay").length')==1,'left drag did not paint'
        page.evaluate('''() => {
           window.__stored.settings.triggerMode='right';
           window.__onStorageChanged({mgConfig:{newValue:window.__stored}},'local');
        }''')
        page.wait_for_timeout(130)
        page.evaluate('document.querySelector("#gestureflow-overlay").remove()')
        drag(page,'left')
        assert page.evaluate('window.__messages.length')==1,'left drag executed while right selected'
        assert page.evaluate('document.querySelectorAll("#gestureflow-overlay").length')==0,'left drag painted while right selected'
        drag(page,'right')
        assert page.evaluate('window.__messages.length')==2, 'right drag did not execute when enabled'
        assert not failures, failures
        print('PASS: Chromium real mouse events: default-left ignores right entirely; left executes; right-mode ignores left; right executes')
        browser.close()

if __name__=='__main__':run()
