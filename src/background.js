/* MV3 worker. Every gesture is authorized against stored bindings and sender.tab. */
importScripts('consts.js','storage.js','usage.js');
const MG = globalThis.MG;
const pendingDanger = new Map();
const lastEfficiencyAction = new Map();
const DRAG_MAX_TEXT = 6000;
function authorizedContent(sender) {
  return sender?.id===chrome.runtime.id && Number.isInteger(sender.tab?.id) && sender.frameId===0;
}
function permittedTab(config,tab) {
  let host;
  try {host=new URL(tab.url).hostname;} catch {return false;}
  return config.settings.enabled && !MG.isExcluded(host,config.excludedSites);
}
function safeWebUrl(value){
  if(typeof value!=='string'||value.length>4096)throw Error('链接格式不安全');
  let url;
  try{url=new URL(value);}catch{throw Error('链接不是有效网址');}
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw Error('仅允许普通 HTTP/HTTPS 链接');
  return url.href;
}
function limitFrequency(tabId,kind,ms){
  const key=tabId+':'+kind,now=Date.now();
  if(now-(lastEfficiencyAction.get(key)||0)<ms)return false;
  lastEfficiencyAction.set(key,now);
  if(lastEfficiencyAction.size>200)lastEfficiencyAction.clear();
  return true;
}
async function performDragAction(action,kind,payload,tab,searchEngine){
  const text=typeof payload==='string'?payload:'';
  if(kind==='text'){
    if(!text.trim()||text.length>DRAG_MAX_TEXT)throw Error('文字为空或过长');
    if(action==='copyText')return page(tab,'copyText',{text});
    if(action==='searchText'){
      const base={google:'https://www.google.com/search',bing:'https://www.bing.com/search',duckduckgo:'https://duckduckgo.com/',baidu:'https://www.baidu.com/s'}[searchEngine]||'https://www.google.com/search';
      const url=new URL(base);url.searchParams.set(searchEngine==='baidu'?'wd':'q',text.trim());
      return chrome.tabs.create({url:url.href,windowId:tab.windowId,active:false,index:tab.index+1});
    }
  }else if(kind==='link'||kind==='image'){
    const url=safeWebUrl(text);
    if(['openLinkBg','openLinkFg','openImageBg','openImageFg'].includes(action))
      return chrome.tabs.create({url,windowId:tab.windowId,active:action.endsWith('Fg'),index:tab.index+1});
    if(['copyLink','copyImageUrl'].includes(action))return page(tab,'copyText',{text:url});
    if(kind==='image'&&action==='saveImage'){
      if(!await chrome.permissions.contains({permissions:['downloads']}))throw Error('请先在「效率工具」授权保存图片权限');
      return chrome.downloads.download({url,saveAs:false,conflictAction:'uniquify'});
    }
  }
  throw Error('未知超级拖拽动作');
}
// Navigating/closing the sender can destroy its message port before Chrome
// resolves the tab operation. Acknowledge the validated request *before* navigation.
const NAVIGATING_ACTIONS = new Set(['back','forward','reload','hardReload','closeTab','closeOtherTabs']);
const LOCAL_PAGE_ACTIONS = new Set(['scrollUp','scrollDown','scrollTop','scrollBottom','copyUrl','stopLoading']);

async function page(tab, to, extra = {}) {
  // A missing content script is an error, not a false "success".
  const result = await chrome.tabs.sendMessage(tab.id,{type:'page',to,...extra});
  if (!result || !result.ok) throw Error(result?.error || '页面无法执行此动作');
}

async function switchTab(tab, dir, move) {
  const tabs = (await chrome.tabs.query({windowId:tab.windowId})).sort((a,b)=>a.index-b.index);
  const current = tabs.findIndex(t=>t.id===tab.id);
  if (current < 0) throw Error('找不到当前标签');
  // Chrome pinned tabs form their own strip. Do not move between the two areas.
  const pool = tabs.filter(t => t.pinned === tab.pinned);
  const pos = pool.findIndex(t=>t.id===tab.id);
  const target = pool[pos + dir];
  if (!target) { const err = Error('已经到达标签边界'); err.boundary = true; throw err; }
  if (move) await chrome.tabs.move(tab.id,{index:target.index});
  else await chrome.tabs.update(target.id,{active:true});
}

async function perform(action,tab) {
  const id=tab.id;
  switch(action) {
    case 'back': return chrome.tabs.goBack(id);
    case 'forward': return chrome.tabs.goForward(id);
    case 'reload': return chrome.tabs.reload(id);
    case 'hardReload': return chrome.tabs.reload(id,{bypassCache:true});
    case 'stopLoading': return page(tab,'stopLoading');
    case 'newTab': return chrome.tabs.create({windowId:tab.windowId,index:tab.index+1,active:true});
    case 'closeTab': return chrome.tabs.remove(id);
    case 'closeOtherTabs': {
      const all=await chrome.tabs.query({windowId:tab.windowId});
      const others=all.filter(t=>t.id!==id && !t.pinned).map(t=>t.id);
      if (others.length) await chrome.tabs.remove(others);
      return;
    }
    case 'reopenTab': {
      const items=await chrome.sessions.getRecentlyClosed({maxResults:10});
      const recent=items.find(x=>(x.tab?.windowId===tab.windowId || x.window?.id===tab.windowId)) || items[0];
      if (!recent) throw Error('没有可恢复的标签页');
      return chrome.sessions.restore(recent.tab?.sessionId || recent.window?.sessionId);
    }
    case 'switchLeftTab': return switchTab(tab,-1,false);
    case 'switchRightTab': return switchTab(tab,1,false);
    case 'moveTabLeft': return switchTab(tab,-1,true);
    case 'scrollUp': return page(tab,'scrollUp');
    case 'scrollDown': return page(tab,'scrollDown');
    case 'scrollTop': return page(tab,'scrollTop');
    case 'scrollBottom': return page(tab,'scrollBottom');
    case 'copyUrl': return page(tab,'copyUrl');
    case 'zoomIn':
    case 'zoomOut': {
      const level=await chrome.tabs.getZoom(id);
      const factor=Math.round((level+(action==='zoomIn'?0.1:-0.1))*100)/100;
      return chrome.tabs.setZoom(id,Math.max(0.5,Math.min(3,factor)));
    }
    case 'openOptions': return chrome.runtime.openOptionsPage();
    default: throw Error('不支持此操作');
  }
}

function respond(sendResponse,promise) {
  promise.then(data=>sendResponse(data)).catch(err=>{
    if(!err?.boundary) console.warn('[GestureFlow] worker',err);
    sendResponse({ok:false,error:err?.message||'操作失败',...(err?.boundary?{boundary:true}:{})});
  });
  return true;
}

chrome.runtime.onMessage.addListener((msg,sender,sendResponse)=>{
  if (!msg || typeof msg!=='object') return;
  if (msg.type==='ping') { sendResponse({ok:true,where:'worker'}); return; }
  if (msg.type==='reinject') {
    if (sender.id!==chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) {sendResponse({ok:false,error:'禁止从网页重新注入'});return;}
    return respond(sendResponse,reinjectAll().then(r=>({ok:true,...r})));
  }
  if (msg.type==='wheelTab') {
    if(!authorizedContent(sender)||!['left','right'].includes(msg.direction)){
      sendResponse({ok:false,error:'无效的滚轮请求'});return;
    }
    return respond(sendResponse,(async()=>{
      const config=await MG.loadConfig();
      if(!permittedTab(config,sender.tab)||!config.wheelTabs.enabled||config.settings.triggerMode!=='right')
        return {ok:false,error:'右键滚轮未启用'};
      if(!limitFrequency(sender.tab.id,'wheel',110))return {ok:true,ignored:true};
      const active=(await chrome.tabs.query({windowId:sender.tab.windowId,active:true}))[0];
      if(!active)return {ok:false,error:'当前窗口没有活动标签'};
      const direction=(msg.direction==='left'?-1:1)*(config.wheelTabs.reverse?-1:1);
      try { await switchTab(active,direction,false); }
      catch(err) { if(err?.boundary) return {ok:true,ignored:true,boundary:true}; throw err; }
      await MG.recordUsage({kind:'wheel',key:direction<0?'left':'right'});
      return {ok:true,action:direction<0?'switchLeftTab':'switchRightTab'};
    })());
  }
  if (msg.type==='superDrag') {
    if(!authorizedContent(sender)||!MG.DRAG_KINDS.includes(msg.kind)||!MG.DRAG_DIRECTIONS.includes(msg.direction)){
      sendResponse({ok:false,error:'无效的拖拽请求'});return;
    }
    return respond(sendResponse,(async()=>{
      const config=await MG.loadConfig();
      if(!permittedTab(config,sender.tab)||!config.superDrag.enabled)return {ok:false,error:'超级拖拽未启用'};
      const action=config.superDrag.mappings[msg.kind][msg.direction];
      if(action==='none')return {ok:false,error:'未绑定此拖拽方向'};
      if(!Object.hasOwn(MG.DRAG_ACTIONS[msg.kind],action))return {ok:false,error:'无效的拖拽动作'};
      if(typeof msg.payload!=='string')return {ok:false,error:'拖拽内容格式错误'};
      if(msg.kind==='text' && (!msg.payload.trim() || msg.payload.length>DRAG_MAX_TEXT))return {ok:false,error:'文字为空或过长'};
      if(msg.kind!=='text')safeWebUrl(msg.payload); // Validate before claiming a rate-limit slot.
      if(!limitFrequency(sender.tab.id,'drag',180))return {ok:false,error:'拖拽操作过于频繁'};
      try {await performDragAction(action,msg.kind,msg.payload,sender.tab,config.superDrag.searchEngine);}
      catch(err){lastEfficiencyAction.delete(sender.tab.id+':drag');throw err;}
      await MG.recordUsage({kind:'drag',key:msg.kind+':'+msg.direction});
      return {ok:true,action};
    })());
  }
  if (msg.type==='run') {
    if (!authorizedContent(sender) || !MG.isValidGesture(msg.gesture)) {
      sendResponse({ok:false,error:'无效的动作来源'}); return;
    }
    return respond(sendResponse,(async()=>{
      const tab=sender.tab;
      const config=await MG.loadConfig();
      if (!permittedTab(config,tab)) {
        return {ok:false,error:'当前页面已停用手势'};
      }
      const action=MG.resolveGesture(config,new URL(tab.url).hostname,msg.gesture);
      if (!MG.isValidAction(action)) return {ok:false,error:'该手势尚未绑定'};
      if (msg.localExecuted===true && LOCAL_PAGE_ACTIONS.has(action)) {
        await MG.recordUsage({kind:'gesture',key:msg.gesture});
        return {ok:true,action};
      }
      if (action==='closeOtherTabs' && config.settings.confirmDestructive) {
        const now=Date.now();
        const key=tab.id+':'+action;
        const prev=pendingDanger.get(key)||0;
        if (now-prev>2300) {
          pendingDanger.set(key,now);
          return {ok:false,confirm:true,error:'再画一次相同手势，关闭其他标签页'};
        }
        pendingDanger.delete(key);
      }
      if (NAVIGATING_ACTIONS.has(action)) {
        // Give sendResponse time to reach the page while it still exists.
        // 'accepted' means authorized/queued, NOT guaranteed completed.
        setTimeout(() => {
          void perform(action,tab).then(()=>MG.recordUsage({kind:'gesture',key:msg.gesture})).catch(err => {
            if(!err?.boundary) console.warn('[GestureFlow] queued navigation failed:',action,err);
            // Best effort, if original document still exists.
            void chrome.tabs.sendMessage(tab.id,{type:'gestureActionError',action,error:err?.message||'操作失败'}).catch(()=>{});
          });
        },15);
        return {ok:true,action,accepted:true};
      }
      await perform(action,tab);
      await MG.recordUsage({kind:'gesture',key:msg.gesture});
      return {ok:true,action};
    })());
  }
});

async function refreshBadge() {
  try {
    const cfg=await MG.loadConfig();
    const count=Object.keys(cfg.gestures).length;
    await chrome.action.setBadgeText({text:cfg.settings.enabled ? String(count) : 'OFF'});
    await chrome.action.setBadgeBackgroundColor({color:cfg.settings.enabled ? '#5869e8' : '#9196a2'});
    await chrome.action.setTitle({title:cfg.settings.enabled ? `GestureFlow · ${count} 个手势` : 'GestureFlow · 已暂停'});
  } catch(err) {console.warn('[GestureFlow] badge',err);}
}

async function reinjectAll() {
  const tabs=await chrome.tabs.query({url:['http://*/*','https://*/*','file:///*']});
  let injected=0,skipped=0;
  // Loading content scripts into preexisting tabs is best effort; protected
  // pages reject injection. Duplicate script guards prevent double listeners.
  for(const tab of tabs) {
    try {
      await chrome.scripting.executeScript({target:{tabId:tab.id},files:[
        'src/consts.js','src/storage.js','src/recognizer.js','src/content.js'
      ]});
      injected++;
    } catch { skipped++; }
  }
  return {injected,skipped};
}
chrome.runtime.onInstalled.addListener(details=>{
  refreshBadge();
  // Newly installed extensions may attach to existing tabs. On UPDATE, do not
  // inject beside invalidated old listeners: users must refresh existing tabs.
  if(details.reason==='install')void reinjectAll();
});
chrome.runtime.onStartup.addListener(()=>{refreshBadge();});
chrome.storage.onChanged.addListener((changes,area)=>{
  if ((area==='local'||area==='sync') && changes[MG.STORAGE_KEY]) refreshBadge();
});
