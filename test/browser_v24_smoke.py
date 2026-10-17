"""Chromium UI integration smoke with mocked extension APIs; not a real MV3 install.
Run: python test/browser_v24_smoke.py
"""
import re
import shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parent.parent
MOCK=r'''
window.__store={local:{},sync:{}};
window.chrome={
  runtime:{id:'dev-test',sendMessage:async()=>({ok:true}),openOptionsPage:async()=>{}},
  storage:{
    local:{get:async key=>({[key]:window.__store.local[key]}),set:async value=>Object.assign(window.__store.local,value)},
    sync:{get:async key=>({[key]:window.__store.sync[key]}),set:async value=>Object.assign(window.__store.sync,value)},
    onChanged:{addListener() {}}
  },
  tabs:{query:async()=>[]},
  permissions:{contains:async()=>false,request:async()=>false}
};
'''

def main():
    with sync_playwright() as p:
        bin=shutil.which('chromium') or shutil.which('google-chrome')
        if not bin:raise RuntimeError('Chromium binary missing')
        browser=p.chromium.launch(executable_path=bin,headless=True,args=['--no-sandbox','--disable-gpu'])
        page=browser.new_page(viewport={'width':1280,'height':950})
        errors=[]
        page.on('pageerror',lambda err:errors.append(str(err)))
        page.evaluate(MOCK)
        html=(ROOT/'src/options/options.html').read_text()
        html=re.sub(r'<script[^>]*src="[^"]+"[^>]*></script>','',html)
        html=re.sub(r'<link[^>]*rel="stylesheet"[^>]*>','',html)
        page.set_content(html)
        page.add_style_tag(content=(ROOT/'src/options/options.css').read_text())
        for script in ('consts.js','storage.js','usage.js','recognizer.js','options/options.js'):
            page.add_script_tag(content=(ROOT/'src'/script).read_text())
        page.wait_for_timeout(150)
        assert page.locator('#saveStatus').inner_text()=='✓ 配置已加载', page.locator('#saveStatus').inner_text()
        assert page.locator('.gesture-row').count()==11
        assert not errors,errors
        page.locator('[data-view="sites"]').click()
        page.locator('#profileDomain').fill('docs.example.com')
        page.locator('#profileForm button[type="submit"]').click()
        assert page.locator('#profileSelect').input_value()=='docs.example.com'
        assert page.locator('#profileEditor').is_visible()
        label=page.locator('.profile-row').filter(has_text='向左 · ←')
        if not label.count(): label=page.locator('.profile-row').filter(has_text='向左')
        assert label.count(),page.locator('#profileRows').inner_text()
        label.locator('select').select_option('closeTab')
        page.wait_for_timeout(150)
        assert page.evaluate("MG.resolveGesture(window.__store.local.mgConfig,'docs.example.com','L')")=='closeTab'
        assert page.evaluate("MG.resolveGesture(window.__store.local.mgConfig,'www.docs.example.com','L')")=='closeTab'
        assert page.evaluate("MG.resolveGesture(window.__store.local.mgConfig,'wrongexample.com','L')")=='back'
        page.locator('#profileAddKey').fill('R>U')
        page.locator('#profileAddForm button').click()
        page.wait_for_timeout(150)
        assert page.evaluate("MG.resolveGesture(window.__store.local.mgConfig,'docs.example.com','R>U')") is None
        # Newly added site-only gesture is disabled until the user selects its action.
        site_only=page.locator('.profile-row').filter(has_text='先向右，再向上')
        assert site_only.count(),page.locator('#profileRows').inner_text()
        site_only.locator('select').select_option('newTab')
        page.wait_for_timeout(150)
        assert page.evaluate("MG.resolveGesture(window.__store.local.mgConfig,'docs.example.com','R>U')")=='newTab'
        page.locator('#profileForm').scroll_into_view_if_needed()
        page.screenshot(path='/mnt/data/gestureflow-v2.4-sites.png',full_page=False)
        page.locator('[data-view="insights"]').click()
        assert not page.locator('#usageEnabled').is_checked()
        page.evaluate("MG.recordUsage({kind:'gesture',key:'L'})")
        assert page.evaluate('window.__store.local.mgUsageStats') is None
        page.locator('#usageEnabled').check()
        page.wait_for_timeout(100)
        page.evaluate("Promise.all([MG.recordUsage({kind:'gesture',key:'L'}),MG.recordUsage({kind:'drag',key:'text:R'}),MG.recordUsage({kind:'wheel',key:'left'})])")
        page.locator('[data-view="overview"]').click()
        page.locator('[data-view="insights"]').click()
        assert page.locator('#usageGestureTotal').inner_text()=='1'
        assert page.locator('#usageDragTotal').inner_text()=='1'
        assert page.locator('#usageWheelTotal').inner_text()=='1'
        assert page.locator('#usageTop').inner_text().find('向左')>=0
        page.evaluate('window.scrollTo(0,0)')
        page.wait_for_timeout(100)
        page.screenshot(path='/mnt/data/gestureflow-v2.4-insights.png',full_page=False)
        page.locator('#usageClear').click()
        assert page.locator('#confirmDialog').is_visible()
        page.locator('#acceptConfirm').click()
        page.wait_for_timeout(100)
        assert page.locator('#usageGestureTotal').inner_text()=='0'
        assert page.locator('#usageEnabled').is_checked()
        assert not errors,errors
        page.screenshot(path='/mnt/data/gestureflow-v2.4-overview.png',full_page=False)
        print('PASS: website overrides persist and resolve by hostname; site-only custom key; stats opt-in/clear; no JavaScript errors')
        browser.close()

if __name__=='__main__':main()
