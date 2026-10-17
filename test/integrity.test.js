const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.join(__dirname,'..'),src=path.join(root,'src');
const manifest=require(path.join(root,'manifest.json'));
const shared=vm.createContext({URL});
vm.runInContext(fs.readFileSync(path.join(src,'consts.js'),'utf8'),shared);
vm.runInContext(fs.readFileSync(path.join(src,'recognizer.js'),'utf8'),shared);
const MG=shared.MG;
const background=fs.readFileSync(path.join(src,'background.js'),'utf8');
const options=fs.readFileSync(path.join(src,'options/options.html'),'utf8');
test('manifest V3, scripts, icon files present',()=>{
  assert.equal(manifest.manifest_version,3);
  assert.equal(manifest.minimum_chrome_version,'110');
  for(const file of [...manifest.content_scripts[0].js,manifest.background.service_worker,manifest.options_page,...Object.values(manifest.icons)])
    assert.ok(fs.existsSync(path.join(root,file)),file);
});
test('extension options CSP-safe: no inline script/event handlers',()=>{
  assert.doesNotMatch(options,/<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.doesNotMatch(options,/\bon(?:click|change|load|input)\s*=/i);
});
test('every action is implemented in background dispatcher',()=>{
  for(const action of Object.keys(MG.ACTIONS))assert.ok(background.includes(`case '${action}':`),action);
});
test('all default bindings have known action and shape',()=>{
  for(const [key,action] of Object.entries(MG.DEFAULT_GESTURES)){
    assert.equal(MG.isValidGesture(key),true,key);
    assert.equal(MG.isValidAction(action),true,action);
  }
});
test('manifest includes needed Chrome APIs',()=>{
  for(const perm of ['tabs','storage','scripting','sessions','clipboardWrite'])assert.ok(manifest.permissions.includes(perm));
  assert.ok(manifest.host_permissions.includes('<all_urls>'));
});
test('both recording and on-page engines initialize reset at start',()=>{
  assert.match(fs.readFileSync(path.join(src,'content.js'),'utf8'),/recognizer\.reset\(origin\.x,origin\.y\)/);
  assert.match(fs.readFileSync(path.join(src,'options/options.js'),'utf8'),/rec\.reset\(p\.x,p\.y\)/);
});
test('reinject source file order matches manifest and guards duplicate init',()=>{
  for(const file of manifest.content_scripts[0].js) assert.ok(background.includes("'"+file+"'"));
  assert.match(fs.readFileSync(path.join(src,'content.js'),'utf8'),/__gestureFlowV2Loaded/);
});
