const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.join(__dirname,'../src');
let writes=0;
const store={local:{},sync:{}};
const area=(name)=>({
  async get(key){return {[key]:store[name][key]};},
  async set(obj){writes++;Object.assign(store[name],JSON.parse(JSON.stringify(obj)));}
});
const ctx=vm.createContext({chrome:{storage:{local:area('local'),sync:area('sync')}},Date,Math,URL,console:{warn() {}}});
for(const name of ['consts.js','storage.js','usage.js'])vm.runInContext(fs.readFileSync(path.join(root,name),'utf8'),ctx,{filename:name});
const MG=ctx.MG;
const plain=x=>JSON.parse(JSON.stringify(x));

test('V2.4 preserves old config and new features are opt-in',async()=>{
  assert.equal(MG.VERSION,'2.4.0');assert.equal(MG.SCHEMA_VERSION,5);
  const old={schemaVersion:4,settings:{triggerMode:'right'},gestures:{L:'back',R:'forward'},superDrag:{enabled:true},wheelTabs:{enabled:true}};
  const next=plain(MG.normalizeConfig(old,true));
  assert.equal(next.settings.triggerMode,'right');assert.equal(next.gestures.L,'back');
  assert.equal(next.superDrag.enabled,true);assert.equal(next.wheelTabs.enabled,true);
  assert.deepEqual(next.siteProfiles,{});
  const stats=plain(await MG.getUsage());assert.equal(stats.enabled,false);
  assert.equal(stats.totals.gesture,0);
});
test('site-specific override inherits all other gestures and respects subdomains',()=>{
  const cfg=plain(MG.normalizeConfig({gestures:{L:'back',R:'forward'},siteProfiles:{'example.com':{gestures:{L:'closeTab'}},'docs.example.com':{gestures:{L:'scrollTop',R:'none'}}}}));
  assert.equal(MG.resolveGesture(cfg,'docs.example.com','L'),'scrollTop');
  assert.equal(MG.resolveGesture(cfg,'x.docs.example.com','R'),null);
  assert.equal(MG.resolveGesture(cfg,'shop.example.com','L'),'closeTab');
  assert.equal(MG.resolveGesture(cfg,'shop.example.com','R'),'forward');
  assert.equal(MG.resolveGesture(cfg,'notexample.com','L'),'back');
  assert.equal(MG.profileForHost(cfg,'docs.example.com'),'docs.example.com');
  assert.equal(MG.profileForHost(cfg,'other.test'),null);
});
test('site-only gesture can exist without global mapping',()=>{
  const cfg=plain(MG.normalizeConfig({settings:{},gestures:{L:'back'},siteProfiles:{'example.com':{gestures:{'R>U':'newTab'}}}},true));
  assert.equal(MG.resolveGesture(cfg,'example.com','R>U'),'newTab');
  assert.equal(MG.resolveGesture(cfg,'elsewhere.com','R>U'),null);
});
test('strict import validation rejects unsafe per-site actions and bad shapes',()=>{
  const base={settings:{},gestures:{L:'back'}};
  for(const profiles of [[],{'a.test':{}},{'a.test':{gestures:{L:'runJs'}}},{'a.test':{gestures:{BAD:'back'}}},{'x y.com':{gestures:{L:'back'}}}]){
    assert.throws(()=>MG.normalizeConfig({...base,siteProfiles:profiles},true));
  }
});
test('normalize keeps empty profiles, respects per-site limits and sanitizes nonstrict config',()=>{
  const cfg=plain(MG.normalizeConfig({settings:{},gestures:{L:'back'},siteProfiles:{'test.example':{gestures:{}}}},true));
  assert.deepEqual(cfg.siteProfiles['test.example'].gestures,{});
  const excess={};for(let i=0;i<MG.MAX_SITE_PROFILES+1;i++)excess[`site${i}.example`]={gestures:{L:'back'}};
  assert.throws(()=>MG.normalizeConfig({settings:{},gestures:{},siteProfiles:excess},true));
  const valid=plain(MG.normalizeConfig({siteProfiles:{'valid.example':{gestures:{L:'back',BAD:'forward'}}}}));
  assert.deepEqual(valid.siteProfiles['valid.example'].gestures,{L:'back'});
});
test('profile config survives round trip without resetting super-drag',async()=>{
  const cfg=plain(MG.normalizeConfig(null));
  cfg.settings.triggerMode='right';cfg.superDrag.enabled=true;cfg.wheelTabs.enabled=true;
  cfg.siteProfiles={'docs.example':{gestures:{L:'none','D>R':'openOptions'}}};
  await MG.saveConfig(cfg);
  const reloaded=plain(await MG.loadConfig());
  assert.equal(reloaded.siteProfiles['docs.example'].gestures.L,'none');
  assert.equal(reloaded.superDrag.enabled,true);
  assert.equal(reloaded.wheelTabs.enabled,true);
});
test('statistics default OFF and do not create a record from user action',async()=>{
  const before=writes;
  assert.equal(await MG.recordUsage({kind:'gesture',key:'L'}),false);
  assert.equal(writes,before);
  assert.equal(store.local.mgUsageStats,undefined);
});
test('statistics only count valid completed action keys, never URLs or content',async()=>{
  await MG.enableUsage(true);
  const jobs=[];
  for(let i=0;i<25;i++)jobs.push(MG.recordUsage({kind:'gesture',key:'L'}));
  jobs.push(MG.recordUsage({kind:'drag',key:'text:R'}),MG.recordUsage({kind:'wheel',key:'left'}));
  await Promise.all(jobs);
  assert.equal(await MG.recordUsage({kind:'drag',key:'https://private.site/secret'}),false);
  const saved=plain(await MG.getUsage());
  assert.equal(saved.totals.gesture,25);assert.equal(saved.gestures.L,25);
  assert.equal(saved.totals.drag,1);assert.equal(saved.drags['text:R'],1);
  assert.equal(saved.wheels.left,1);assert.equal(saved.totals.wheel,1);
  assert.doesNotMatch(JSON.stringify(saved),/private\.site|secret|https:/);
  assert.equal(Object.keys(saved.days).length,1);
});
test('disabled usage does not increment and clear retains opt-in setting',async()=>{
  await MG.enableUsage(false);
  const before=plain(await MG.getUsage());
  assert.equal(await MG.recordUsage({kind:'gesture',key:'R'}),false);
  const after=plain(await MG.getUsage());assert.deepEqual(after,before);
  const cleared=plain(await MG.clearUsage());
  assert.equal(cleared.totals.gesture,0);assert.equal(cleared.enabled,false);
});
test('analytics survives corrupt legacy values without prototype pollution or unbounded maps',()=>{
  const sanitized=plain(MG.normalizeUsageStats({enabled:true,totals:{gesture:-9,drag:'bad'},gestures:{L:4,BAD:500},days:{'1000-01-01':42}}));
  assert.equal(sanitized.totals.gesture,0);assert.equal(sanitized.gestures.L,4);
  assert.equal(sanitized.gestures.BAD,undefined);assert.equal(Object.keys(sanitized.days).length,0);
});
test('UI contains explicit opt-in, deletion controls, site customization and no remote scripts',()=>{
  const html=fs.readFileSync(path.join(root,'options/options.html'),'utf8');
  assert.match(html,/id="usageEnabled"/);assert.match(html,/id="usageClear"/);
  assert.match(html,/id="profileForm"/);assert.match(html,/id="profileAddForm"/);
  assert.match(html,/src="\.\.\/usage\.js"/);
  assert.doesNotMatch(html,/<script\s+src="https?:/i);
});
