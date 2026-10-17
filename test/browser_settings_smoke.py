"""Optional real Chromium settings UI smoke test.
Run: python test/browser_settings_smoke.py
Requires playwright Python package and a Chromium executable. The isolated
browser environment injects a mock Chrome API and does not test MV3 permissions.
"""
import re
import shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
INIT = r'''
window.__messages=[];
window.__stored={
  settings:{enabled:true,triggerMode:'right',showTrail:true,showTip:true,
    showFeedback:true,livePrediction:true,trailColor:'#5b72ff',trailWidth:4,
    minSegment:40,minDistance:10,skipInteractive:true,confirmDestructive:true,theme:'auto'},
  gestures:{L:'back',R:'forward',U:'scrollUp',D:'scrollDown',UR:'scrollTop',
    DR:'scrollBottom',DL:'newTab',UL:'switchLeftTab','D>R':'closeTab',
    'L>U':'reopenTab','D>U':'scrollTop'},
  excludedSites:[],schemaVersion:3,_updatedAt:100};
window.chrome={
  runtime:{id:'test-extension',sendMessage:async(msg)=>{window.__messages.push(msg);return {ok:true}},openOptionsPage:async()=>{}},
  storage:{local:{get:async()=>({mgConfig:window.__stored}),set:async(obj)=>{window.__stored=obj.mgConfig}},
  sync:{get:async()=>({}),set:async()=>{}},onChanged:{addListener:()=>{}}},tabs:{query:async()=>[]}};
'''

def drag(page, selector, button):
    loc = page.locator(selector)
    loc.scroll_into_view_if_needed()
    box = loc.bounding_box()
    x, y = box['x']+box['width']*.68,box['y']+box['height']*.55
    page.mouse.move(x,y)
    page.mouse.down(button=button)
    for step in range(1,10):
        page.mouse.move(x-step*13,y,steps=1)
    page.mouse.up(button=button)
    page.wait_for_timeout(70)

def run():
    with sync_playwright() as p:
        binary = shutil.which('chromium') or shutil.which('google-chrome')
        if not binary: raise RuntimeError('Chromium executable not available')
        browser = p.chromium.launch(executable_path=binary,headless=True,args=['--no-sandbox','--disable-gpu'])
        page = browser.new_page(viewport={'width':1320,'height':980})
        errors=[]
        page.on('pageerror',lambda err: errors.append(str(err)))
        page.evaluate(INIT)
        html=(ROOT/'src/options/options.html').read_text()
        html=re.sub(r'<script[^>]*src="[^"]+"[^>]*></script>','',html)
        html=re.sub(r'<link[^>]*rel="stylesheet"[^>]*>','',html)
        page.set_content(html)
        page.add_style_tag(content=(ROOT/'src/options/options.css').read_text())
        for script in ('consts.js','storage.js','usage.js','recognizer.js','options/options.js'):
            page.add_script_tag(content=(ROOT/'src'/script).read_text())
        page.wait_for_timeout(120)
        assert page.locator('#triggerMode').input_value()=='right'
        assert '右键' in page.locator('#practiceTriggerBadge').inner_text()
        drag(page,'#practicePad','left')
        assert page.locator('#practiceResult').inner_text()=='等待绘制','Left must be ignored while right is configured'
        drag(page,'#practicePad','right')
        assert '←' in page.locator('#practiceResult').inner_text()
        page.locator('[data-view="practice"]').click()
        drag(page,'#trainingPad','left')
        assert page.locator('#trainingResult').inner_text()=='等待绘制'
        drag(page,'#trainingPad','right')
        assert '←' in page.locator('#trainingResult').inner_text()
        page.locator('[data-view="gestures"]').click()
        assert page.locator('.gesture-row').count()==11
        assert any('先向下，再向右' in item for item in page.locator('.gesture-name').all_inner_texts())
        assert page.locator('.gesture-mark svg polygon').count()==11
        assert page.locator('.gesture-mark svg circle').count()==11
        page.locator('#addGesture').click()
        assert '右键' in page.locator('#recordTriggerBadge').inner_text()
        drag(page,'#recordPad','left')
        assert page.locator('#recordResult').inner_text()=='等待绘制' or page.locator('#recordResult').inner_text()=='尚未识别 · 可以重画'
        drag(page,'#recordPad','right')
        assert page.locator('#recordResult').inner_text()=='←'
        page.locator('#closeRecorder').click()
        page.locator('[data-view="preferences"]').click()
        page.locator('#triggerMode').select_option('left')
        assert '左键' in page.locator('#practiceTriggerBadge').inner_text()
        page.locator('[data-view="overview"]').click()
        drag(page,'#practicePad','right')
        assert page.locator('#practiceResult').inner_text()=='等待绘制'
        drag(page,'#practicePad','left')
        assert '←' in page.locator('#practiceResult').inner_text()
        assert not [m for m in page.evaluate('window.__messages') if m.get('type')=='run'], 'Practice must never run real actions'
        assert not errors,errors
        print('PASS: right-only/left-only practice, training, recorder; arrows and step labels; no action dispatch; no JS errors')
        browser.close()

if __name__=='__main__':run()
