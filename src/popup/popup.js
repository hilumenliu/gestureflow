/* Quick access, explicit site health check and one-tab injection repair. */
(() => {
  'use strict';
  const MG=globalThis.MG, $=(q)=>document.querySelector(q);
  const scripts=['src/consts.js','src/storage.js','src/recognizer.js','src/content.js'];
  const modes={left:'左键拖动',leftShift:'Shift + 左键拖动',right:'右键拖动'};
  let cfg=null,tab=null,busy=false,activeHostname=null,activeRule=null;

  function status(type,title,detail) {
    $('#dot').className='dot '+type;
    $('#status').textContent=title;
    $('#detail').textContent=detail;
  }
  function message(text) { $('#feedback').textContent=text; }
  function updateEfficiency(){
    $('#efficiencySummary').textContent='超级拖拽：'+(cfg.superDrag.enabled?'已开启':'关闭')+' · 右键滚轮：'+(cfg.wheelTabs.enabled&&cfg.settings.triggerMode==='right'?'已开启':'关闭');
  }
  function guide() {
    $('#guide').textContent='当前选择：'+modes[cfg.settings.triggerMode]+'。按住鼠标拖动约 '+cfg.settings.minDistance+'px 再继续绘制，松开执行；输入框、按钮、画布默认不触发。'+(cfg.settings.triggerMode==='right'?' macOS / Linux 快速双击右键可打开原生菜单。':'');
  }
  function eligible(url) { return /^https?:\/\//i.test(url||''); }
  function updateSiteSwitch() {
    const eligiblePage=tab && eligible(tab.url);
    $('#siteToggleSection').hidden=!eligiblePage;
    activeHostname=eligiblePage?new URL(tab.url).hostname:null;
    if(activeHostname) {
      const paused=MG.isExcluded(activeHostname,cfg.excludedSites);
      activeRule=cfg.excludedSites.find(d=>activeHostname===d || activeHostname.endsWith('.'+d))||null;
      $('#toggleSite').textContent=activeRule && activeRule!==activeHostname?'管理上级规则':paused?'恢复此网站':'暂停此网站';
      $('#toggleSite').setAttribute('aria-label',paused?'恢复当前网站手势':'暂停当前网站手势');
    }
  }
  function showActivity(reply) {
    $('#lastActivity').hidden=!reply?.lastActivity;
    if(reply?.lastActivity) {
      const stamp=new Date(reply.lastActivity.at).toLocaleTimeString();
      $('#lastActivityText').textContent=stamp+' · '+reply.lastActivity.detail;
    }
  }
  async function activeTab() {
    const list=await chrome.tabs.query({active:true,currentWindow:true});
    return list[0]||null;
  }
  async function check() {
    message('');
    try {
      tab=await activeTab();
      $('#url').textContent=tab?.url||'未找到当前标签页';
      $('#repair').disabled=!tab || !eligible(tab.url);
      updateSiteSwitch();
      if(!tab){status('bad','没有找到活动标签页','请先打开一个普通网页');return;}
      if(!eligible(tab.url)){
        status('warn','当前页面不可用','Chrome 内部页面、扩展商店和受保护页面不支持注入。请打开普通 http/https 网站。');
        return;
      }
      if(!cfg.settings.enabled){status('warn','鼠标手势已暂停','打开右上角全局开关即可恢复。');return;}
      if(MG.isExcluded(new URL(tab.url).hostname,cfg.excludedSites)){
        status('warn','当前网站已排除','可在设置中心的网站规则中移除该域名。');return;
      }
      try {
        let reply=await chrome.tabs.sendMessage(tab.id,{type:'ping'});
        for(let i=0;reply?.ok && (reply.ready===false || reply.triggerMode!==cfg.settings.triggerMode || reply.globallyEnabled!==cfg.settings.enabled) && i<4;i++){
          await new Promise(resolve=>setTimeout(resolve,75));
          reply=await chrome.tabs.sendMessage(tab.id,{type:'ping'});
        }
        if(reply?.ok && reply.version!==MG.VERSION) {
          status('warn','网页运行旧版手势脚本','扩展已升级，请手动刷新当前网页，使新脚本生效。');
          $('#repair').disabled=true;
          showActivity(null);
          return;
        }
        if(reply?.ok && reply.ready===false){status('warn','正在加载配置','页面脚本已注入，稍后点击重新检测。');return;}
        if(reply?.ok){
          if(reply.triggerMode!==cfg.settings.triggerMode) {
            status('warn','网页与当前按键设置不一致',
              '设置为'+modes[cfg.settings.triggerMode]+'，但网页脚本仍是'+(modes[reply.triggerMode]||'未知模式')+'。请刷新当前网页后重试。');
            showActivity(reply);
            return;
          }
          showActivity(reply);
          status(reply.enabled?'ok':'warn',reply.enabled?'当前网页已就绪':'当前网页已停用',
            reply.enabled?`已注入 · ${modes[reply.triggerMode]||modes[cfg.settings.triggerMode]} · ${reply.count} 个全局手势${reply.profile?' · 专属：'+reply.profile:''}`:'检查全局开关或网站排除规则。');
          return;
        }
      } catch {}
      showActivity(null);
      status('bad','当前网页尚未接入','先刷新网页；若仍有轨迹但无动作，请检查 chrome://extensions 是否同时启用了旧版或重复安装的鼠标手势扩展。');
    }catch(err){status('bad','状态检查失败',err?.message||'无法连接扩展后台');}
  }
  async function save() {
    const {config,synced}=await MG.saveConfig(cfg);cfg=config;
    return synced;
  }
  $('#enabled').addEventListener('change',async e=>{
    const old=cfg.settings.enabled;cfg.settings.enabled=e.target.checked;
    try {const synced=await save();await check();message(synced?'✓ 已保存':'✓ 已本地保存（同步暂不可用）');}catch(err){cfg.settings.enabled=old;e.target.checked=old;message('保存失败：'+err.message);}
  });
  $('#trigger').addEventListener('change',async e=>{
    const old=cfg.settings.triggerMode;cfg.settings.triggerMode=e.target.value;
    try {const synced=await save();guide();await check();message(synced?'✓ 已保存，请回网页重新划动':'✓ 已本地保存，请重新划动');}catch(err){cfg.settings.triggerMode=old;e.target.value=old;guide();message('保存失败：'+err.message);}
  });
  $('#repair').addEventListener('click',async()=>{
    if(busy)return;
    busy=true;$('#repair').disabled=true;
    message('正在检查并注入当前标签页…');
    try {
      tab=await activeTab();
      if(!tab || !eligible(tab.url))throw Error('请切换到普通 http/https 网页');
      await chrome.scripting.executeScript({target:{tabId:tab.id},files:scripts});
      // The first config load can be async; health probe simply confirms scripts are present.
      const reply=await chrome.tabs.sendMessage(tab.id,{type:'ping'});
      if(!reply?.ok)throw Error('注入完成但未收到页面响应');
      if(reply.version!==MG.VERSION)throw Error('此网页仍运行旧版脚本，请手动刷新网页（无需重新安装）');
      await check();
      message('✓ 修复命令已执行。如果仍不生效，请刷新网页后重试。');
    }catch(err){status('bad','无法修复当前网页',err?.message||'Chrome 拒绝注入，请刷新此网页');}
    finally{busy=false;$('#repair').disabled=!tab||!eligible(tab.url);}
  });
  $('#refresh').addEventListener('click',()=>{void check();});
  $('#toggleSite').addEventListener('click',async()=>{
    if(!activeHostname || busy)return;
    if(activeRule && activeRule!==activeHostname) {
      await chrome.tabs.create({url:chrome.runtime.getURL('src/options/options.html#sites')});
      return;
    }
    busy=true;$('#toggleSite').disabled=true;
    const previous=cfg.excludedSites.slice();
    try {
      const excluded=MG.isExcluded(activeHostname,cfg.excludedSites);
      if(excluded)cfg.excludedSites=cfg.excludedSites.filter(d=>d!==activeHostname);
      else cfg.excludedSites.push(activeHostname);
      const synced=await save();
      await check();
      message(synced?'✓ 网站规则已更新':'✓ 网站规则已本地保存');
    } catch(err) {cfg.excludedSites=previous;message('网站规则保存失败：'+err.message);}
    finally{busy=false;$('#toggleSite').disabled=false;}
  });
  $('#openEfficiency').addEventListener('click',()=>{void chrome.tabs.create({url:chrome.runtime.getURL('src/options/options.html#efficiency')});});
  $('#options').addEventListener('click',()=>{void chrome.runtime.openOptionsPage();});
  (async()=>{
    try {
      cfg=await MG.loadConfig();
      $('#enabled').checked=cfg.settings.enabled;
      $('#trigger').value=cfg.settings.triggerMode;
      guide();updateEfficiency();
      await check();
    }catch(err){status('bad','配置读取失败',err?.message||'请重新加载扩展');$('#repair').disabled=true;}
  })();
})();
