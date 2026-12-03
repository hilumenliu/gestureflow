const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('fs');const path=require('path');const vm=require('vm');
const root=path.join(__dirname,'../src');
const storage={local:{},sync:{}};
let syncFails=false,localFails=false;
const api={
  local:{async get(key){if(localFails)throw Error('local failed');return {[key]:storage.local[key]}},async set(map){if(localFails)throw Error('local failed');Object.assign(storage.local,JSON.parse(JSON.stringify(map))) }},
  sync:{async get(key){if(syncFails)throw Error('sync failed');return {[key]:storage.sync[key]}},async set(map){if(syncFails)throw Error('sync failed');Object.assign(storage.sync,JSON.parse(JSON.stringify(map))) }}
};
const context=vm.createContext({chrome:{storage:api},console:{warn:()=>{}},URL,Date,Math});
for(const f of ['consts.js','storage.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),context);
const MG=context.MG;
const plain=v=>JSON.parse(JSON.stringify(v));
test('fresh install uses safe left+Shift and 11 defaults',async()=>{
  const cfg=plain(await MG.loadConfig());assert.equal(cfg.settings.triggerMode,'left');assert.equal(Object.keys(cfg.gestures).length,11);
});
test('explicit empty gesture mapping survives round trip',async()=>{
  const cfg=plain(await MG.loadConfig());cfg.gestures={};await MG.saveConfig(cfg);
  const saved=plain(await MG.loadConfig());assert.deepEqual(saved.gestures,{});
});
test('failed sync writes cannot revive stale synced settings on restart',async()=>{
  const old=plain(await MG.loadConfig());old.settings.triggerMode='left';old._updatedAt=1;
  storage.sync.mgConfig=old;
  syncFails=true;
  const updated=plain(await MG.loadConfig());updated.settings.triggerMode='right';
  const written=await MG.saveConfig(updated);assert.equal(written.synced,false);
  syncFails=false;
  const reload=plain(await MG.loadConfig());assert.equal(reload.settings.triggerMode,'right');
});
test('newer synced config wins when another device writes',async()=>{
  const previous=plain(await MG.loadConfig());
  storage.sync.mgConfig={...previous,settings:{...previous.settings,theme:'dark'},_updatedAt:previous._updatedAt+3000};
  const loaded=plain(await MG.loadConfig());assert.equal(loaded.settings.theme,'dark');
});
test('old V1 config and keys are migrated without losing mappings',()=>{
  const v1=plain(MG.normalizeConfig({settings:{triggerMode:'left',trailColor:'#3369e8'},gestures:{'D>R':'closeTab'}}));
  assert.equal(v1.schemaVersion,MG.SCHEMA_VERSION);assert.equal(v1.gestures['D>R'],'closeTab');assert.equal(v1.settings.triggerMode,'left');
});
test('V1 unbound entries are safely skipped',()=>{
  const cfg=plain(MG.normalizeConfig({settings:{},gestures:{L:'none',R:'forward'}},true));
  assert.deepEqual(cfg.gestures,{R:'forward'});
});
test('unsafe gesture keys and action ids rejected on import',()=>{
  assert.throws(()=>MG.normalizeConfig({settings:{},gestures:{'<img src=x>':'closeTab'}},true));
  assert.throws(()=>MG.normalizeConfig({settings:{},gestures:{L:'not-a-real-action'}},true));
  assert.throws(()=>MG.normalizeConfig({settings:{enabled:'yes'},gestures:{}},true));
});
test('invalid values are clamped, unknown local config ignored',()=>{
  const cfg=plain(MG.normalizeConfig({settings:{trailWidth:100,minSegment:-2},gestures:{L:'back',BAD:'bad'},excludedSites:['https://figma.com/x','*.example.com','a bad site']}));
  assert.equal(cfg.settings.trailWidth,10);assert.equal(cfg.settings.minSegment,15);
  assert.deepEqual(cfg.gestures,{L:'back'});assert.deepEqual(cfg.excludedSites,['figma.com','example.com']);
});
test('domain rules cover subdomains not unrelated matching suffixes',()=>{
  assert.equal(MG.isExcluded('www.figma.com',['figma.com']),true);
  assert.equal(MG.isExcluded('badfigma.com',['figma.com']),false);
  assert.equal(MG.isExcluded('figma.com',['figma.com']),true);
});
test('normalization rejects nonconfig input with strict flag',()=>{
  assert.throws(()=>MG.normalizeConfig([],true));
  assert.throws(()=>MG.normalizeConfig({settings:{},gestures:{},excludedSites:['not valid ?']},true));
});
test('local failure is reported instead of claiming success',async()=>{
  localFails=true;
  await assert.rejects(MG.saveConfig(plain(MG.normalizeConfig(null))));
  localFails=false;
});

test('V2.0.2 config upgrades to V2.2 with live prediction without losing bindings',()=>{
  const old={schemaVersion:2,settings:{triggerMode:'right',showTip:false},gestures:{'D>R':'closeTab',L:'back'},excludedSites:['figma.com']};
  const newer=plain(MG.normalizeConfig(old,true));
  assert.equal(newer.schemaVersion,5);assert.equal(newer.settings.livePrediction,true);
  assert.equal(newer.settings.triggerMode,'right');assert.equal(newer.settings.showTip,false);
  assert.equal(newer.gestures['D>R'],'closeTab');assert.deepEqual(newer.excludedSites,['figma.com']);
});
test('invalid livePrediction field rejected on import',()=>{
  assert.throws(()=>MG.normalizeConfig({settings:{livePrediction:'yes'},gestures:{}},true));
});
test('strict rejects non-numeric settings and non-strict uses real defaults',()=>{
  assert.throws(()=>MG.normalizeConfig({settings:{minSegment:'bad'},gestures:{}},true));
  assert.throws(()=>MG.normalizeConfig({settings:{trailWidth:null},gestures:{}},true));
  assert.throws(()=>MG.normalizeConfig({settings:{},gestures:{},superDrag:{threshold:'fast'}},true));
  const clean=plain(MG.normalizeConfig({settings:{minSegment:null,minDistance:''},gestures:{}}));
  assert.equal(clean.settings.minSegment,MG.DEFAULT_SETTINGS.minSegment);
  assert.equal(clean.settings.minDistance,MG.DEFAULT_SETTINGS.minDistance);
  assert.equal(MG.profileForHost({siteProfiles:{'example.com':{gestures:{L:'newTab'}}}},'Docs.Example.COM'),'example.com');
});
