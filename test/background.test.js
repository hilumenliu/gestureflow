const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.join(__dirname,'../src');
let handler, actionClick, installed, startup, changed;
const log=[],cfgStore={local:{},sync:{}};
let downloadPermission=false;
const tabs=[{id:11,windowId:1,index:0,active:false,url:'https://a.example/',pinned:false},{id:12,windowId:1,index:1,active:true,url:'https://b.example/',pinned:false},{id:13,windowId:1,index:2,active:false,url:'https://c.example/',pinned:true},{id:21,windowId:2,index:0,active:true,url:'https://q.example/',pinned:false}];
const storageArea=(name)=>({get:async(key)=>({[key]:cfgStore[name][key]}),set:async(value)=>{cfgStore[name]={...cfgStore[name],...value}}});
const chrome={permissions:{contains:async()=>downloadPermission},downloads:{download:async(opts)=>{log.push(['download',opts]);return 42}},runtime:{id:'ext-test',getURL:()=> 'chrome-extension://ext-test/',onMessage:{addListener(fn){handler=fn}},onInstalled:{addListener(fn){installed=fn}},onStartup:{addListener(fn){startup=fn}},openOptionsPage:async()=>log.push(['options'])},
 action:{onClicked:{addListener(fn){actionClick=fn}},setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{},setTitle:async()=>{}},
 tabs:{
   query:async(q)=> {if(q.url)return [];return tabs.filter(t=>(!q.windowId||q.windowId===t.windowId)&&(!q.active||t.active));},
   getZoom:async(id)=>{log.push(['getZoom',id]);return 1},
   setZoom:async(id,value)=>log.push(['setZoom',id,value]),
   goBack:async(id)=>log.push(['goBack',id]),goForward:async(id)=>log.push(['goForward',id]),
   reload:async(id,opts)=>log.push(['reload',id,opts]),
   remove:async(ids)=>log.push(['remove',ids]),
   create:async(opts)=>log.push(['create',opts]),
   update:async(id,opts)=>log.push(['update',id,opts]),
   move:async(id,opts)=>log.push(['move',id,opts]),
   sendMessage:async(id,msg)=>{log.push(['sendMessage',id,msg]);return {ok:true}}
 },sessions:{getRecentlyClosed:async()=>[{tab:{windowId:1,sessionId:'s1'}}],restore:async(id)=>log.push(['restore',id])},
 scripting:{executeScript:async(opts)=>log.push(['inject',opts])},
 storage:{local:storageArea('local'),sync:storageArea('sync'),onChanged:{addListener(fn){changed=fn}}}
};
const sandbox=vm.createContext({chrome,console:{warn:()=>{}},URL,Date,Math,setTimeout});
sandbox.importScripts=(...files)=>files.forEach(f=>vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),sandbox,{filename:f}));
vm.runInContext(fs.readFileSync(path.join(root,'background.js'),'utf8'),sandbox);
const user={id:'ext-test',frameId:0,tab:tabs[0],url:'https://a.example/'};
function call(msg,sender=user){return new Promise((resolve,reject)=>{
  try {const ret=handler(msg,sender,resolve); if(ret!==true)resolve({ok:false});}
  catch(err){reject(err)}
});}
const flush=()=>{log.splice(0)};
test('source tab is used rather than whichever tab is active',async()=>{
  flush();const r=await call({type:'run',gesture:'L',action:'closeTab'});
  assert.equal(r.ok,true);assert.equal(r.accepted,true);
  assert.equal(log.some(x=>x[0]==='goBack'),false,'ACK should arrive before page navigation');
  await new Promise(resolve=>setTimeout(resolve,120));
  assert.deepEqual(log.filter(x=>x[0]==='goBack')[0],['goBack',11]);
  assert.equal(log.some(x=>x[0]==='remove'),false);
});
test('invalid sender and arbitrary action are rejected',async()=>{
  flush();const r=await call({type:'run',gesture:'L'},{...user,id:'fake'});
  assert.equal(r.ok,false);assert.equal(log.length,0);
  const t=await call({type:'run',gesture:'L>javascript:alert(1)'});assert.equal(t.ok,false);
});
test('zoom uses documented numeric tab id and factor',async()=>{
  flush();const cfg=await sandbox.MG.loadConfig();cfg.gestures.R='zoomIn';await sandbox.MG.saveConfig(cfg);
  const r=await call({type:'run',gesture:'R'});assert.equal(r.ok,true);
  assert.deepEqual(log.filter(x=>x[0]==='getZoom')[0],['getZoom',11]);
  assert.deepEqual(log.filter(x=>x[0]==='setZoom')[0],['setZoom',11,1.1]);
});
test('stop loading delegates to tab content via message',async()=>{
  flush();const cfg=await sandbox.MG.loadConfig();cfg.gestures.R='stopLoading';await sandbox.MG.saveConfig(cfg);
  const r=await call({type:'run',gesture:'R'});assert.equal(r.ok,true);
  assert.deepEqual(JSON.parse(JSON.stringify(log.filter(x=>x[0]==='sendMessage')[0])),['sendMessage',11,{type:'page',to:'stopLoading'}]);
});
test('new tabs created next to original within its window',async()=>{
  flush();const cfg=await sandbox.MG.loadConfig();cfg.gestures.R='newTab';await sandbox.MG.saveConfig(cfg);
  const r=await call({type:'run',gesture:'R'});assert.equal(r.ok,true);
  assert.deepEqual(JSON.parse(JSON.stringify(log.find(x=>x[0]==='create')[1])),{windowId:1,index:1,active:true});
});
test('close others requires repeated gesture and excludes pinned/other windows',async()=>{
  flush();const cfg=await sandbox.MG.loadConfig();cfg.gestures.R='closeOtherTabs';await sandbox.MG.saveConfig(cfg);
  const a=await call({type:'run',gesture:'R'});assert.equal(a.confirm,true);assert.equal(log.some(x=>x[0]==='remove'),false);
  const b=await call({type:'run',gesture:'R'});assert.equal(b.ok,true);assert.equal(b.accepted,true);
  await new Promise(resolve=>setTimeout(resolve,120));
  assert.deepEqual(log.find(x=>x[0]==='remove')[1],[12]);
});
test('disabled site or global pause blocks actions',async()=>{
  flush();const cfg=await sandbox.MG.loadConfig();cfg.settings.enabled=false;await sandbox.MG.saveConfig(cfg);
  assert.equal((await call({type:'run',gesture:'L'})).ok,false);
  cfg.settings.enabled=true;cfg.excludedSites=['a.example'];await sandbox.MG.saveConfig(cfg);
  assert.equal((await call({type:'run',gesture:'L'})).ok,false);
  assert.equal(log.some(x=>x[0]==='goBack'),false);
});
test('reinject only callable from an extension page',async()=>{
  assert.equal((await call({type:'reinject'},user)).ok,false);
  const res=await call({type:'reinject'},{id:'ext-test',url:'chrome-extension://ext-test/src/options/options.html',tab:{id:55}});
  assert.equal(res.ok,true);
});

async function enableEfficiency(){
  const cfg=await sandbox.MG.loadConfig();
  cfg.settings.enabled=true;cfg.settings.triggerMode='right';cfg.excludedSites=[];
  cfg.superDrag.enabled=true;cfg.wheelTabs.enabled=true;
  await sandbox.MG.saveConfig(cfg);
}
test('V2.3 rejects forged drag action, spoofed sender, and invalid text',async()=>{
  await enableEfficiency();flush();
  const forged=await call({type:'superDrag',kind:'text',direction:'R',payload:'test',action:'closeTab'},{...user,id:'fake'});
  assert.equal(forged.ok,false);
  const empty=await call({type:'superDrag',kind:'text',direction:'R',payload:''});assert.equal(empty.ok,false);
  const oversized=await call({type:'superDrag',kind:'text',direction:'R',payload:'x'.repeat(7000)});assert.equal(oversized.ok,false);
  assert.equal(log.some(e=>e[0]==='create'||e[0]==='remove'),false);
});
test('V2.3 drag searches via configured safe search engine and opens a background tab',async()=>{
  await enableEfficiency();flush();
  const cfg=await sandbox.MG.loadConfig();cfg.superDrag.searchEngine='duckduckgo';await sandbox.MG.saveConfig(cfg);
  const response=await call({type:'superDrag',kind:'text',direction:'R',payload:'AI coding 测试'});
  assert.equal(response.ok,true);
  const options=log.find(e=>e[0]==='create')[1];
  assert.match(options.url,/duckduckgo\.com/);
  assert.match(options.url,/AI\+coding/);
  assert.equal(options.active,false);
});
test('V2.3 drag denies javascript links and unapproved schemes',async()=>{
  await enableEfficiency();flush();
  for(const payload of ['javascript:alert(1)','data:text/html,abc','file:///etc/passwd','https://name:secret@example.test']){
    const result=await call({type:'superDrag',kind:'link',direction:'R',payload});
    assert.equal(result.ok,false,payload);
  }
  assert.equal(log.some(e=>e[0]==='create'),false);
});
test('V2.3 links open from the sender tab context',async()=>{
  await new Promise(resolve=>setTimeout(resolve,200));
  await enableEfficiency();flush();
  const result=await call({type:'superDrag',kind:'link',direction:'R',payload:'https://example.test/path'});
  assert.equal(result.ok,true);
  assert.equal(log.find(e=>e[0]==='create')[1].windowId,1);
  assert.equal(log.find(e=>e[0]==='create')[1].active,false);
});
test('V2.3 image download requires explicitly granted optional downloads permission',async()=>{
  await new Promise(resolve=>setTimeout(resolve,200));
  await enableEfficiency();flush();downloadPermission=false;
  const denied=await call({type:'superDrag',kind:'image',direction:'D',payload:'https://example.test/a.jpg'});
  assert.equal(denied.ok,false);
  assert.equal(log.some(e=>e[0]==='download'),false);
  downloadPermission=true;
  const granted=await call({type:'superDrag',kind:'image',direction:'D',payload:'https://example.test/a.jpg'});
  assert.equal(granted.ok,true);
  assert.equal(log.find(e=>e[0]==='download')[1].url,'https://example.test/a.jpg');
});
test('V2.3 wheel is allowed only for approved right-mode sender and original window',async()=>{
  await enableEfficiency();flush();
  const ok=await call({type:'wheelTab',direction:'left'});
  assert.equal(ok.ok,true);
  assert.deepEqual(JSON.parse(JSON.stringify(log.find(e=>e[0]==='update'))),['update',11,{active:true}]);
  const forged=await call({type:'wheelTab',direction:'right'},{...user,frameId:1});
  assert.equal(forged.ok,false);
  const cfg=await sandbox.MG.loadConfig();cfg.settings.triggerMode='left';await sandbox.MG.saveConfig(cfg);
  const off=await call({type:'wheelTab',direction:'right'});assert.equal(off.ok,false);
});

test('V2.4 worker authorizes site override instead of global mapping',async()=>{
  flush();const cfg=await sandbox.MG.loadConfig();
  cfg.settings.enabled=true;cfg.excludedSites=[];
  cfg.gestures.L='back';
  cfg.siteProfiles={'a.example':{gestures:{L:'newTab'}}};
  await sandbox.MG.saveConfig(cfg);
  const result=await call({type:'run',gesture:'L'});
  assert.equal(result.ok,true);
  assert.equal(result.action,'newTab');
  assert.equal(log.some(entry=>entry[0]==='goBack'),false);
  assert.equal(log.some(entry=>entry[0]==='create'),true);
  cfg.siteProfiles['a.example'].gestures.L='none';
  await sandbox.MG.saveConfig(cfg);flush();
  const forbidden=await call({type:'run',gesture:'L'});
  assert.equal(forbidden.ok,false);
  assert.equal(log.some(entry=>entry[0]==='goBack'||entry[0]==='create'),false);
});
test('invalid tab url does not throw uncaught URL error and wheel boundary stays quiet',async()=>{
  await enableEfficiency();flush();
  const badTab=await call({type:'run',gesture:'L'},{id:'ext-test',frameId:0,tab:{id:99,windowId:1,index:0},url:''});
  assert.equal(badTab.ok,false);
  const edge=await call({type:'wheelTab',direction:'left'},{id:'ext-test',frameId:0,tab:tabs[0],url:'https://a.example/'});
  // Active tab in window 1 is index 1 (tabs[1]), move left hits index 0 (tabs[0]); move right twice hits boundary.
  assert.equal(edge.ok,true);
  await new Promise(r=>setTimeout(r,130));
  const atRightEdge=await call({type:'wheelTab',direction:'right'},{id:'ext-test',frameId:0,tab:{id:12,windowId:1,index:1,active:true,url:'https://b.example/',pinned:false},url:'https://b.example/'});
  assert.equal(atRightEdge.ok,true);
  assert.equal(atRightEdge.boundary,true);
});
test('localExecuted page action authorizes without duplicate page roundtrip',async()=>{
  flush();const cfg=await sandbox.MG.loadConfig();cfg.settings.enabled=true;cfg.excludedSites=[];cfg.gestures.D='scrollDown';
  await sandbox.MG.saveConfig(cfg);
  const res=await call({type:'run',gesture:'D',localExecuted:true});
  assert.equal(res.ok,true);assert.equal(res.action,'scrollDown');
  assert.equal(log.some(entry=>entry[0]==='sendMessage'),false);
});
