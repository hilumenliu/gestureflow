const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.join(__dirname,'..');
const script=(name)=>fs.readFileSync(path.join(root,'src',name),'utf8');
const sandbox=vm.createContext({URL});
vm.runInContext(script('consts.js'),sandbox);
vm.runInContext(script('recognizer.js'),sandbox);
const MG=sandbox.MG;

test('V2.2 build metadata and privacy-respecting runtime defaults',()=>{
  const manifest=require('../manifest.json');
  const pkg=require('../package.json');
  assert.equal(manifest.version,'2.4.0');
  assert.equal(pkg.version,'2.4.0');
  assert.equal(MG.VERSION,'2.4.0');
  assert.equal(MG.DEFAULT_SETTINGS.livePrediction,true);
  assert.equal(MG.SCHEMA_VERSION,5);
  assert.ok(!manifest.permissions.includes('webRequest'));
});

test('circle direction can be previewed before releasing the mouse',()=>{
  const rec=new MG.Recognizer({minSegment:35});
  const center={x:200,y:190},radius=75;
  const pt=angle=>({x:center.x+radius*Math.cos(angle),y:center.y+radius*Math.sin(angle)});
  const start=pt(0);rec.reset(start.x,start.y);
  for(let i=1;i<=90;i++){
    const {x,y}=pt(i/90*Math.PI*2);
    rec.move(x,y);
  }
  const preview=rec.previewKey;
  assert.ok(['CW','CCW'].includes(preview),String(preview));
  assert.equal(rec.finish(),preview);
});

test('UI and popup controls are CSP-safe and have named accessible action text',()=>{
  const html=script('options/options.html');
  const pop=script('popup/popup.html');
  assert.match(html,/data-view="practice"/);
  assert.match(html,/id="trainingPad"/);
  assert.match(html,/id="trainingAdvice"/);
  assert.match(html,/id="livePrediction"/);
  assert.match(pop,/id="toggleSite"/);
  assert.match(pop,/id="lastActivity"/);
  for(const text of [html,pop])assert.doesNotMatch(text,/<script(?![^>]*\bsrc=)[^>]*>/i);
});

test('extension update does not automatically add a second content script to old tabs',()=>{
  const bg=require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/background.js'),'utf8');
  assert.match(bg,/details\.reason==='install'\)void reinjectAll\(\)/);
  assert.doesNotMatch(bg,/onStartup\.addListener\(\(\)=>\{refreshBadge\(\);reinjectAll\(\)/);
});
