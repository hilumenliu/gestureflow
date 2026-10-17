"""Native Chromium selection drag regression for V2.3.2 (mock extension APIs).
Run: python test/browser_text_drag_smoke.py
Tests genuine selected Text-node drags twice, native editors, and unaffected link drag.
"""
from playwright.sync_api import sync_playwright
from browser_v23_smoke import ROOT, INIT, inject
import shutil


def run():
    binary=shutil.which('chromium') or shutil.which('google-chrome')
    if not binary: raise RuntimeError('Chromium missing')
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=binary,headless=True,args=['--no-sandbox','--disable-gpu'])
        page=browser.new_page(viewport={'width':1120,'height':720})
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.evaluate(INIT)
        page.set_content('''<!doctype html><html><head><style>
          body{font:20px/1.8 sans-serif;padding:40px}
          #paragraph{padding:20px;width:530px;max-width:530px;white-space:nowrap;overflow:visible}
          #drop{position:absolute;left:740px;top:80px;width:260px;height:210px;background:#edf2ff;border:2px dashed #999}
          #link{position:absolute;left:80px;top:380px;padding:15px}
          #drop2{position:absolute;left:740px;top:370px;width:260px;height:160px;background:#eff9ec}
          #editor{position:absolute;left:80px;top:520px;width:350px;height:90px;border:2px solid #aaa}
        </style></head><body>
        <p id="paragraph"><span>这一段文字专门测试超级拖拽，重复多次应该都能成功。</span></p>
        <div id="drop">文字拖放区域</div>
        <a id="link" href="https://example.com/article">可拖动的链接</a>
        <div id="drop2">链接拖放区域</div>
        <div id="editor" contenteditable="true">这是编辑器文字，应该保留原生拖放能力。</div>
        </body></html>''')
        page.evaluate('''window.__dragSources=[];
          document.addEventListener('dragstart',e=>window.__dragSources.push({type:e.target.nodeType,tag:e.target.parentElement?.tagName||e.target.tagName,types:[...e.dataTransfer.types]}),true);''')
        inject(page,['consts.js','storage.js','recognizer.js','content.js'])
        page.wait_for_timeout(200)
        for iteration in (1,2,3):
            page.evaluate('''window.__messages=[];
                const n=document.querySelector('#paragraph span').firstChild;
                const r=document.createRange();r.setStart(n,2);r.setEnd(n,16);
                const s=getSelection();s.removeAllRanges();s.addRange(r);''')
            selected=page.evaluate('getSelection().toString().trim()')
            rect=page.evaluate('''(()=>{const r=getSelection().getRangeAt(0).getClientRects()[0];return {x:r.x,y:r.y,w:r.width,h:r.height}})()''')
            dest=page.locator('#drop').bounding_box()
            sx,sy=rect['x']+rect['w']/2,rect['y']+rect['h']/2
            ex,ey=dest['x']+dest['width']/2,sy+10
            page.mouse.move(sx,sy)
            page.mouse.down()
            page.mouse.move(sx+18,sy+1,steps=5)
            page.mouse.move(ex,ey,steps=20)
            page.mouse.up()
            page.wait_for_timeout(100)
            messages=page.evaluate('window.__messages')
            expected={'type':'superDrag','kind':'text','direction':'R','payload':selected}
            assert any(all(m.get(k)==v for k,v in expected.items()) for m in messages),(iteration,messages,expected)
            print('Text drag #'+str(iteration),'PASS',selected)
        assert not page.evaluate('window.__dragSources'), 'selected text should work without relying on dragstart'

        # Native hyperlink behavior must be unchanged.
        page.evaluate('window.__messages=[]')
        src=page.locator('#link').bounding_box();dst=page.locator('#drop2').bounding_box()
        start=(src['x']+35,src['y']+src['height']/2)
        end=(dst['x']+dst['width']/2,start[1]+5)
        page.mouse.move(*start);page.mouse.down();page.mouse.move(start[0]+18,start[1],steps=5)
        page.mouse.move(*end,steps=17);page.mouse.up();page.wait_for_timeout(120)
        messages=page.evaluate('window.__messages')
        assert any(m['type']=='superDrag' and m['kind']=='link' and m['direction']=='R' for m in messages),messages
        print('Link drag PASS')

        # Editors remain protected, not hijacked as selected-text search.
        page.evaluate('''window.__messages=[];
          const el=document.querySelector('#editor');const n=el.firstChild;let r=document.createRange();
          r.setStart(n,2);r.setEnd(n,8);let s=getSelection();s.removeAllRanges();s.addRange(r);''')
        r=page.evaluate('''(()=>{let r=getSelection().getRangeAt(0).getClientRects()[0];return {x:r.x,y:r.y,w:r.width,h:r.height}})()''')
        sx,sy=r['x']+r['w']/2,r['y']+r['h']/2
        page.mouse.move(sx,sy);page.mouse.down();page.mouse.move(sx+18,sy,steps=5)
        page.mouse.move(800,sy,steps=19);page.mouse.up();page.wait_for_timeout(120)
        assert not any(m['type']=='superDrag' for m in page.evaluate('window.__messages')),page.evaluate('window.__messages')
        assert not errors,errors
        print('Protected editor PASS; no JS errors')
        browser.close()

if __name__=='__main__': run()
