"""GestureFlow V2.3.2: real Chromium text selection and custom text drag.
Tests both right and left trigger modes with mocked extension messaging.
Run: python test/browser_text_selection_smoke.py
"""
from playwright.sync_api import sync_playwright
from browser_v23_smoke import ROOT, INIT, inject
import shutil

HTML='''<!doctype html><html><head><style>
  body{font:20px/1.7 sans-serif;padding:50px}
  p{width:550px;white-space:nowrap;background:#f4f6ff;padding:18px}
  #drop{position:absolute;left:760px;top:70px;width:270px;height:170px;background:#edf5eb}
  #link{position:absolute;top:320px;left:80px}
  #editor{position:absolute;top:410px;left:80px;width:540px;border:1px solid #999}
</style></head><body>
<p id="words"><span>这是一大段可以连续选择和拖动的中文测试文字。</span></p>
<div id="drop">空白拖动目标区域</div>
<a id="link" href="https://example.org">普通链接</a>
<div id="editor" contenteditable="true">编辑器里的文字不应该触发扩展的超级拖拽</div>
</body></html>'''

def main():
    browser_bin=shutil.which('chromium') or shutil.which('google-chrome')
    assert browser_bin, 'Chromium required'
    with sync_playwright() as p:
      browser=p.chromium.launch(executable_path=browser_bin,headless=True,args=['--no-sandbox','--disable-gpu'])
      for mode in ('right','left'):
        page=browser.new_page(viewport={'width':1140,'height':720})
        failures=[]
        page.on('pageerror',lambda e:failures.append(str(e)))
        page.evaluate(INIT)
        page.evaluate(f'window.__stored.settings.triggerMode="{mode}"')
        page.set_content(HTML)
        page.evaluate('''window.__nativeDragCount=0;document.addEventListener('dragstart',()=>window.__nativeDragCount++,true);''')
        inject(page,['consts.js','storage.js','recognizer.js','content.js'])
        page.wait_for_timeout(200)
        for trial in range(5):
          page.evaluate('window.__messages=[];getSelection().removeAllRanges()')
          # User first makes a selection by genuine mouse drag; no scripted Range creation.
          bounds=page.evaluate('''(()=>{const n=document.querySelector('#words span').firstChild;
             const r=document.createRange();r.setStart(n,1);r.setEnd(n,2);
             const a=r.getBoundingClientRect();r.setStart(n,15);r.setEnd(n,16);
             const b=r.getBoundingClientRect();return {sx:a.left+3,ex:b.left+4,y:a.top+a.height/2};})()''')
          page.mouse.move(bounds['sx'],bounds['y'])
          page.mouse.down()
          page.mouse.move(bounds['ex'],bounds['y'],steps=16)
          page.mouse.up()
          selected=page.evaluate('getSelection().toString().trim()')
          assert len(selected)>4, (mode,trial,'could not select text',selected)
          assert not any(m.get('type')=='run' for m in page.evaluate('window.__messages'))
          # Drag an existing selection from its actual character boxes.
          r=page.evaluate('''(()=>{const r=getSelection().getRangeAt(0).getClientRects();
             return {x:r[0].left+r[0].width/2,y:r[0].top+r[0].height/2};})()''')
          dest=page.locator('#drop').bounding_box()
          page.mouse.move(r['x'],r['y'])
          page.mouse.down()
          page.mouse.move(r['x']+35,r['y'],steps=4)
          page.mouse.move(dest['x']+dest['width']/2,r['y']+4,steps=16)
          page.mouse.up()
          page.wait_for_timeout(60)
          messages=page.evaluate('window.__messages')
          assert any(m.get('type')=='superDrag' and m.get('kind')=='text' and m.get('direction')=='R' and m.get('payload')==selected for m in messages), (mode,trial,selected,messages)
        # Dropping selected text over a contenteditable target must not launch search.
        page.evaluate('''window.__messages=[];
          const n=document.querySelector('#words span').firstChild,r=document.createRange();
          r.setStart(n,3);r.setEnd(n,12);getSelection().removeAllRanges();getSelection().addRange(r);''')
        r=page.evaluate('''(()=>{const b=getSelection().getRangeAt(0).getClientRects()[0];
             return {x:b.left+b.width/2,y:b.top+b.height/2};})()''')
        editor=page.locator('#editor').bounding_box()
        page.mouse.move(r['x'],r['y']);page.mouse.down()
        page.mouse.move(editor['x']+90,editor['y']+15,steps=17);page.mouse.up()
        page.wait_for_timeout(70)
        assert not any(m.get('type')=='superDrag' for m in page.evaluate('window.__messages')), (mode,'editor drop unexpectedly executed')
        # A short click on existing selected text should behave like a click,
        # not a search/copy gesture or persistent drag candidate.
        page.evaluate('''window.__messages=[];
          const n=document.querySelector('#words span').firstChild,r=document.createRange();
          r.setStart(n,3);r.setEnd(n,12);getSelection().removeAllRanges();getSelection().addRange(r);''')
        r=page.evaluate('''(()=>{const b=getSelection().getRangeAt(0).getClientRects()[0];
             return {x:b.left+b.width/2,y:b.top+b.height/2};})()''')
        page.mouse.move(r['x'],r['y']);page.mouse.down();page.mouse.up()
        page.wait_for_timeout(70)
        assert not page.evaluate('window.__messages'), (mode,'short click unexpectedly executed')
        assert not failures,failures
        assert page.evaluate('window.__nativeDragCount')==0, 'text drag must not depend on native dragstart'
        print(f'{mode} mode: 5/5 REAL selected-text drags, no native dragstart; no gesture hijack')
        page.close()
      browser.close()

if __name__=='__main__':main()
