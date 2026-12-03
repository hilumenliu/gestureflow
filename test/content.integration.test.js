const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');

function harness({triggerMode='left',target='DIV',excluded=false,tip=false,feedback=false,superDrag=false,wheel=false,selectedText=''}={}) {
  const events=new Map(),sent=[],rafQueue=[],handlers={},configured={settings:{enabled:true,triggerMode,showTrail:false,showTip:tip,showFeedback:feedback,livePrediction:true,skipInteractive:true},excludedSites:excluded?['example.test']:[],superDrag:{enabled:superDrag},wheelTabs:{enabled:wheel}};
  const ctx2d={setTransform(){},clearRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}};
  class ElementFake {
    constructor(tag='DIV') {this.tagName=tag;this.style={setProperty(){},getPropertyValue(){return ''},getPropertyPriority(){return ''}};this.dataset={};this.children=[];this.isContentEditable=false;this.hidden=false;}
    append(...els){this.children.push(...els);for(const e of els)e.isConnected=true;}
    attachShadow(){this.shadow=new ElementFake('SHADOW');return this.shadow;}
    getContext(){return ctx2d;}
    getBoundingClientRect(){return {width:100,height:50};}
    closest(selector){if(this.tagName==='INPUT' && selector.includes('input'))return this;if(this.tagName==='A' && selector.includes('a[href]'))return this;if(this.tagName==='IMG'&&selector.includes('img[src]'))return this;return null;}
    replaceChildren(){this.children=[];}
  }
  const document={documentElement:new ElementFake('HTML'),body:new ElementFake('BODY'),
    createElement(tag){return new ElementFake(tag.toUpperCase())},addEventListener(name,fn){events.set('document:'+name,fn);},hidden:false};
  const chrome={
    storage:{local:{async get(){return {[ 'mgConfig' ]:{...configured,gestures:{R:'forward',L:'back'}}};}},sync:{async get(){return {}}},onChanged:{addListener(fn){handlers.storageChange=fn;}}},
    runtime:{id:'extension',onMessage:{addListener(fn){handlers.message=fn;}},async sendMessage(msg){sent.push(msg);return {ok:true,action:'forward'};}}
  };
  const globals={document,chrome,console,Element:ElementFake,URL,location:{hostname:'example.test',href:'https://example.test/'},
    innerWidth:900,innerHeight:700,devicePixelRatio:1,
    addEventListener(name,fn){events.set(name,fn);},matchMedia(){return {matches:false,addEventListener(){}}},
    requestAnimationFrame(fn){rafQueue.push(fn);return rafQueue.length;},cancelAnimationFrame(){},setTimeout,clearTimeout,
  };
  globals.window=globals;
  const context=vm.createContext(globals);
  for(const file of ['src/consts.js','src/storage.js','src/recognizer.js','src/content.js'])vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
  const elem=new ElementFake(target);
  elem.href='https://example.test/product';elem.src='https://example.test/photo.jpg';elem.currentSrc=elem.src;
  globals.getSelection=()=>({toString:()=>selectedText,containsNode:()=>true});
  context.getSelection=globals.getSelection;

  const fire=(name,x,y,button=0,shiftKey=false,opts={})=>{
    const e={button,shiftKey,clientX:x,clientY:y,isTrusted:opts.trusted??true,
      buttons:opts.buttons??(name==='mousemove'?(button===2?2:1):0),target:opts.target||elem,
      defaultPrevented:false,immediateStopped:false,deltaY:opts.deltaY??0,deltaMode:opts.deltaMode??0,dataTransfer:{dropEffect:'none'},
      composedPath(){return [elem]},cancelable:true,
      preventDefault(){this.defaultPrevented=true;},stopPropagation(){},
      stopImmediatePropagation(){this.immediateStopped=true;}};
    assert.ok(events.get(name),'missing event: '+name);
    events.get(name)(e);
    return e;
  };
  async function draw(button=0,shift=false){
    await new Promise(resolve=>setImmediate(resolve)); // let async settings initialize
    fire('mousedown',400,180,button,shift);
    for(let x=380;x>=220;x-=20)fire('mousemove',x,180,button,shift);
    fire('mouseup',220,180,button,shift);
    await new Promise(resolve=>setImmediate(resolve));
    return sent;
  }
  return {draw,fire,sent,events,document,element:elem,
    setSelection(fn){context.getSelection=fn;},
    async changeTrigger(mode){configured.settings.triggerMode=mode;handlers.storageChange({mgConfig:{newValue:{}}},'local');await new Promise(resolve=>setImmediate(resolve));},
    flushFrames(){while(rafQueue.length)rafQueue.shift()();},ping(){let result;handlers.message({type:'ping'},null,v=>{result=v});return result;}};
}

test('fresh install default LEFT: right drag cannot draw, suppress menu, or execute',async()=>{
  const h=harness();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.ping().triggerMode,'left');
  h.fire('mousedown',400,180,2);
  assert.equal(h.fire('contextmenu',400,180,2).defaultPrevented,false);
  for(let x=380;x>=220;x-=20)h.fire('mousemove',x,180,2);
  h.fire('mouseup',220,180,2);
  assert.equal(h.sent.length,0);
  assert.equal(h.ping().tracking,false);
  assert.equal(h.ping().lastActivity.kind,'idle');
  assert.equal(h.document.documentElement.children.some(x=>x.id==='gestureflow-overlay'),false,
    'wrong button must not create any GestureFlow trail');
  await h.draw(0);
  assert.equal(h.sent.length,1);
});

test('switching from right to left mid-stroke cancels right gesture without executing',async()=>{
  const h=harness({triggerMode:'right'});await new Promise(resolve=>setImmediate(resolve));
  h.fire('mousedown',400,180,2);
  h.fire('mousemove',330,180,2);
  assert.equal(h.ping().tracking,true);
  await h.changeTrigger('left');
  assert.equal(h.ping().tracking,false);
  assert.equal(h.ping().triggerMode,'left');
  h.fire('mousemove',240,180,2);
  h.fire('mouseup',220,180,2);
  assert.equal(h.sent.length,0);
  assert.equal(h.fire('contextmenu',220,180,2).defaultPrevented,false);
  await h.draw(0);
  assert.equal(h.sent.length,1);
});

test('pressing both buttons cancels the active gesture in either mode',async()=>{
  for(const mode of ['left','right']) {
    const h=harness({triggerMode:mode});await new Promise(resolve=>setImmediate(resolve));
    const button=mode==='left'?0:2;
    h.fire('mousedown',400,180,button);
    h.fire('mousemove',350,180,button,false,{buttons:mode==='left'?1:2});
    h.fire('mousemove',240,180,button,false,{buttons:3});
    h.fire('mouseup',220,180,button);
    assert.equal(h.sent.length,0,mode+' mixed button drag must not execute');
  }
});

test('default left drag from ordinary page sends gesture R/L to worker',async()=>{
  const h=harness();await h.draw();
  assert.equal(h.sent.length,1);
  assert.equal(h.sent[0].type,'run');
  assert.equal(h.sent[0].gesture,'L');
});
test('ordinary link no longer blocks gesture initiation',async()=>{
  const h=harness({target:'A'});await h.draw();assert.equal(h.sent[0].gesture,'L');
});
test('input still does not activate gestures',async()=>{
  const h=harness({target:'INPUT'});await h.draw();assert.equal(h.sent.length,0);
});
test('configured Shift + left still needs Shift',async()=>{
  const h=harness({triggerMode:'leftShift'});await h.draw(0,false);assert.equal(h.sent.length,0);
  await h.draw(0,true);assert.equal(h.sent[0].gesture,'L');
});
test('site exclusion suppresses gestures',async()=>{
  const h=harness({excluded:true});await h.draw();assert.equal(h.sent.length,0);
});
test('quick popup exists with setup and repair controls',()=>{
  const manifest=require('../manifest.json'),html=fs.readFileSync(path.join(root,manifest.action.default_popup),'utf8');
  for(const key of ['id="enabled"','id="trigger"','id="repair"','id="status"','id="refresh"','id="options"'])assert.ok(html.includes(key),key);
  for(const src of [...manifest.content_scripts[0].js,manifest.background.service_worker,manifest.action.default_popup])assert.ok(fs.existsSync(path.join(root,src)),src);
  assert.doesNotMatch(html,/<script(?![^>]*\bsrc=)[^>]*>/i);
});


test('right-drag: early context menu on mousedown is prevented so the gesture gets mouse movement',async()=>{
  const h=harness({triggerMode:'right'});await new Promise(resolve=>setImmediate(resolve));
  h.fire('mousedown',400,180,2);
  const menu=h.fire('contextmenu',400,180,2);
  assert.equal(menu.defaultPrevented,true,'native menu must not hijack right-drag at mousedown');
  for(let x=380;x>=220;x-=20)h.fire('mousemove',x,180,2);
  h.fire('mouseup',220,180,2);
  const late=h.fire('contextmenu',220,180,2);
  assert.equal(late.defaultPrevented,true,'late menu from completed gesture must be blocked too');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.sent.length,1);
  assert.equal(h.sent[0].gesture,'L');
});

test('Windows-style normal right click preserves native menu (contextmenu after mouseup)',async()=>{
  const h=harness({triggerMode:'right'});await new Promise(resolve=>setImmediate(resolve));
  h.fire('mousedown',400,180,2);
  h.fire('mouseup',400,180,2);
  const menu=h.fire('contextmenu',400,180,2);
  assert.equal(menu.defaultPrevented,false);
  assert.equal(h.sent.length,0);
});

test('macOS-style early menu: first short click blocked, second right click shows native menu',async()=>{
  const h=harness({triggerMode:'right'});await new Promise(resolve=>setImmediate(resolve));
  h.fire('mousedown',400,180,2);
  assert.equal(h.fire('contextmenu',400,180,2).defaultPrevented,true);
  h.fire('mouseup',400,180,2);
  h.fire('mousedown',402,179,2);
  assert.equal(h.fire('contextmenu',402,179,2).defaultPrevented,false);
  h.fire('mouseup',402,179,2);
  assert.equal(h.sent.length,0);
});

test('after a right gesture, a new normal right click has no stale menu suppression',async()=>{
  const h=harness({triggerMode:'right'});await new Promise(resolve=>setImmediate(resolve));
  h.fire('mousedown',400,180,2);
  h.fire('mousemove',290,180,2);
  h.fire('mouseup',220,180,2);
  assert.equal(h.fire('contextmenu',220,180,2).defaultPrevented,true);
  h.fire('mousedown',400,180,2);
  h.fire('mouseup',400,180,2);
  assert.equal(h.fire('contextmenu',400,180,2).defaultPrevented,false);
});

test('right mode does not block keyboard context menu',async()=>{
  const h=harness({triggerMode:'right'});await new Promise(resolve=>setImmediate(resolve));
  h.fire('mousedown',400,180,2);
  const menu=h.fire('contextmenu',400,180,0);
  assert.equal(menu.defaultPrevented,false);
});

test('right-click on input and unrelated left drag still work normally',async()=>{
  const h=harness({triggerMode:'right',target:'INPUT'});await new Promise(resolve=>setImmediate(resolve));
  h.fire('mousedown',400,180,2);
  assert.equal(h.fire('contextmenu',400,180,2).defaultPrevented,false);
  h.fire('mouseup',400,180,2);
  h.fire('mousedown',400,180,0);
  h.fire('mousemove',250,180,0);
  h.fire('mouseup',250,180,0);
  assert.equal(h.sent.length,0);
});

test('abandoned right-button drag does not execute when button state is released',async()=>{
  const h=harness({triggerMode:'right'});await new Promise(resolve=>setImmediate(resolve));
  h.fire('mousedown',400,180,2);
  h.fire('mousemove',350,180,2,false,{buttons:0});
  h.fire('mouseup',250,180,2);
  assert.equal(h.sent.length,0);
});

// V2.1/V2.2 regression: cancellation, diagnostics and presentation must never execute unsafe actions.
test('Esc cancels right-drag and reports the cancellation without executing',async()=>{
  const h=harness({triggerMode:'right'});await new Promise(r=>setImmediate(r));
  h.fire('mousedown',400,180,2);
  h.fire('contextmenu',400,180,2);
  h.fire('mousemove',300,180,2);
  const keyboard={key:'Escape',cancelable:true,preventDefault(){this.prevented=true},stopPropagation(){}};
  h.events.get('keydown')(keyboard);
  h.fire('mouseup',220,180,2);
  await new Promise(r=>setImmediate(r));
  assert.equal(h.sent.length,0);
  assert.equal(h.ping().lastActivity.kind,'cancelled');
  assert.equal(keyboard.prevented,true);
});
test('switching pages cancels drag without sending an action',async()=>{
  const h=harness();await new Promise(r=>setImmediate(r));
  h.fire('mousedown',400,180,0);h.fire('mousemove',200,180,0);
  h.events.get('pagehide')();h.fire('mouseup',200,180,0);
  assert.equal(h.sent.length,0);assert.equal(h.ping().lastActivity.kind,'cancelled');
});
test('window blur cancels drag without sending an action',async()=>{
  const h=harness();await new Promise(r=>setImmediate(r));
  h.fire('mousedown',400,180,0);h.fire('mousemove',200,180,0);
  h.events.get('blur')();h.fire('mouseup',200,180,0);
  assert.equal(h.sent.length,0);
});
test('ping includes version, configurable button mode and last executed gesture',async()=>{
  const h=harness();await h.draw();
  const info=h.ping();
  assert.equal(info.ok,true);assert.equal(info.version,'2.4.0');
  assert.equal(info.triggerMode,'left');assert.equal(info.lastActivity.kind,'success');
});
test('disabled site reports blocked condition but cannot dispatch',async()=>{
  const h=harness({excluded:true});await h.draw();
  const info=h.ping();assert.equal(info.enabled,false);assert.equal(info.excluded,true);
  assert.equal(h.sent.length,0);
});
test('live preview shows matched action before mouseup; one animation frame paints',async()=>{
  const h=harness({tip:true});await new Promise(r=>setImmediate(r));
  h.fire('mousedown',400,180,0);
  h.fire('mousemove',340,180,0);
  h.fire('mousemove',270,180,0);
  h.flushFrames();
  const overlay=h.document.documentElement.children.find(x=>x.id==='gestureflow-overlay');
  assert.ok(overlay?.shadow,'overlay must exist');
  const tip=overlay.shadow.children.find(x=>x.className==='tip');
  assert.equal(tip.hidden,false);
  assert.equal(tip.dataset.state,'ready');
  assert.match(tip.children[1].textContent,/松开执行/);
  assert.equal(h.sent.length,0,'live preview is information only');
  h.fire('mouseup',270,180,0);
});
test('UI has dedicated training room and non-executing practice drawing',()=>{
  const html=fs.readFileSync(path.join(root,'src/options/options.html'),'utf8');
  const ui=fs.readFileSync(path.join(root,'src/options/options.js'),'utf8');
  for(const id of ['id="trainingPad"','id="trainingTarget"','id="trainingHistory"','id="livePrediction"'])assert.ok(html.includes(id),id);
  assert.match(ui,/const training=attachPad/);assert.match(ui,/stage!=='finish'/);
  assert.doesNotMatch(ui,/chrome\.runtime\.sendMessage\(\{type:'run'/);
});
test('popup site pause control and local diagnostics are present',()=>{
  const html=fs.readFileSync(path.join(root,'src/popup/popup.html'),'utf8');
  for(const id of ['id="lastActivity"','id="toggleSite"','id="siteToggleSection"'])assert.ok(html.includes(id),id);
});

// V2.3 isolated efficiency tests: no real Chrome API required.
test('V2.3 efficiency enhancements are disabled on a fresh install',async()=>{
  const h=harness({target:'A'});await new Promise(r=>setImmediate(r));
  h.fire('dragstart',400,180);const move=h.fire('dragover',500,180);
  h.fire('drop',500,180);
  assert.equal(move.defaultPrevented,false);
  assert.equal(h.sent.length,0);
  assert.equal(h.ping().superDragEnabled,false);
  assert.equal(h.ping().wheelTabsEnabled,false);
});
test('V2.3 selected-text drag executes only mapped native drop, never a left mouse gesture',async()=>{
  const h=harness({superDrag:true,selectedText:'你好 GestureFlow'});await new Promise(r=>setImmediate(r));
  h.fire('mousedown',400,180,0);
  h.fire('dragstart',400,180);
  const movement=h.fire('dragover',490,180);assert.equal(movement.defaultPrevented,true);
  const drop=h.fire('drop',490,180);assert.equal(drop.defaultPrevented,true);
  await new Promise(r=>setImmediate(r));
  assert.equal(h.sent.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.sent[0])),{type:'superDrag',kind:'text',direction:'R',payload:'你好 GestureFlow'});
});
test('V2.3.2 native TEXT NODE dragstart is detected and repeatable',async()=>{
  const h=harness({superDrag:true,selectedText:'真实文字拖拽'});await new Promise(r=>setImmediate(r));
  const textNode={nodeType:3,parentElement:h.element};
  for(let i=0;i<3;i++){
    const before=h.sent.length;
    h.fire('mousedown',400,180,0,false,{target:textNode});
    assert.equal(h.ping().tracking,false,'selected text must not start a left-button gesture');
    h.fire('dragstart',400,180,0,false,{target:textNode});
    assert.equal(h.fire('dragover',510,180).defaultPrevented,true);
    assert.equal(h.fire('drop',510,180).defaultPrevented,true);
    await new Promise(r=>setImmediate(r));
    assert.equal(h.sent.length,before+1);
    assert.deepEqual(JSON.parse(JSON.stringify(h.sent.at(-1))),{
      type:'superDrag',kind:'text',direction:'R',payload:'真实文字拖拽'
    });
  }
  assert.equal(h.sent.every(m=>m.type==='superDrag'),true);
});

test('V2.3.2 selected text inside parent span uses range intersection and pointer',async()=>{
  const h=harness({superDrag:true,selectedText:'范围内的文字'});await new Promise(r=>setImmediate(r));
  h.setSelection(()=>({toString:()=> '范围内的文字',rangeCount:1,containsNode:()=>false,
    getRangeAt:()=>({intersectsNode:()=>true,getClientRects:()=>[{left:390,right:455,top:170,bottom:205}]})}));
  h.fire('dragstart',400,180);
  assert.equal(h.fire('dragover',510,180).defaultPrevented,true);
  h.fire('drop',510,180);
  await new Promise(r=>setImmediate(r));
  assert.equal(h.sent[0].kind,'text');
  // A dragstart fired outside the selected text cannot hijack another drag.
  h.fire('dragstart',700,180);
  assert.equal(h.fire('dragover',795,180).defaultPrevented,false);
  h.fire('drop',795,180);
  assert.equal(h.sent.length,1);
});

test('V2.3 short drags and unbound directions retain native drag behavior',async()=>{
  const h=harness({superDrag:true,target:'A'});await new Promise(r=>setImmediate(r));
  h.fire('dragstart',400,180);
  assert.equal(h.fire('dragover',418,180).defaultPrevented,false);
  assert.equal(h.fire('drop',418,180).defaultPrevented,false);
  h.fire('dragstart',400,180);
  assert.equal(h.fire('dragover',400,95).defaultPrevented,false,'Up has no default mapping');
  h.fire('drop',400,95);
  assert.equal(h.sent.length,0);
});
test('V2.3 hyperlink and image drags produce appropriate type and direction',async()=>{
  for(const entry of [{target:'A',kind:'link',direction:'R',x:500,y:180},{target:'IMG',kind:'image',direction:'D',x:400,y:275}]){
    const h=harness({superDrag:true,target:entry.target});await new Promise(r=>setImmediate(r));
    h.fire('dragstart',400,180);
    assert.equal(h.fire('dragover',entry.x,entry.y).defaultPrevented,true);
    h.fire('drop',entry.x,entry.y);
    await new Promise(r=>setImmediate(r));
    assert.equal(h.sent.length,1);
    assert.equal(h.sent[0].kind,entry.kind);
    assert.equal(h.sent[0].direction,entry.direction);
  }
});
test('V2.3 drag never captures input or a drop into an editor',async()=>{
  const input=harness({superDrag:true,target:'INPUT'});await new Promise(r=>setImmediate(r));
  input.fire('dragstart',400,180);assert.equal(input.fire('dragover',500,180).defaultPrevented,false);
  input.fire('drop',500,180);assert.equal(input.sent.length,0);
  const text=harness({superDrag:true,selectedText:'safe selection'});await new Promise(r=>setImmediate(r));
  text.fire('dragstart',400,180);text.fire('dragover',500,180);
  // The drop recipient can differ from the drag source.
  const inputEl=new text.document.documentElement.constructor('INPUT');
  // Use the actual event entry via fire and change only the target for this case.
  // A protected destination must not issue a drag action.
  const event=text.fire('drop',500,180,0,false,{target:inputEl});
  assert.equal(event.defaultPrevented,false);
  assert.equal(text.sent.length,0);
});
test('V2.3 right wheel consumes scroll, switches tab, and never triggers a drawn gesture',async()=>{
  const h=harness({triggerMode:'right',wheel:true});await new Promise(r=>setImmediate(r));
  h.fire('mousedown',400,180,2);
  h.fire('contextmenu',400,180,2);
  const scrolled=h.fire('wheel',400,180,2,false,{buttons:2,deltaY:90});
  assert.equal(scrolled.defaultPrevented,true);
  h.fire('mouseup',400,180,2);
  await new Promise(r=>setImmediate(r));
  assert.equal(h.sent.length,1);
  assert.equal(h.sent[0].type,'wheelTab');
  assert.equal(h.sent[0].direction,'right');
});
test('V2.3 wheel remains native when disabled or trigger mode is left',async()=>{
  for(const options of [{triggerMode:'right',wheel:false},{triggerMode:'left',wheel:true}]){
    const h=harness(options);await new Promise(r=>setImmediate(r));
    h.fire('mousedown',400,180,2);
    const wheel=h.fire('wheel',400,180,2,false,{buttons:2,deltaY:100});
    assert.equal(wheel.defaultPrevented,false);
    h.fire('mouseup',400,180,2);
    assert.equal(h.sent.length,0);
  }
});
test('short unrecognized stroke and unbound gesture stay silent without jarring error toasts',async()=>{
  const h=harness({triggerMode:'right',tip:true,feedback:true});await new Promise(r=>setImmediate(r));
  // Short 18px stroke -> armed (< minSegment), must not show error toast
  h.fire('mousedown',400,180,2);
  h.fire('mousemove',418,180,2,{});
  h.fire('mouseup',418,180,2);
  const overlay=h.document.documentElement.children.find(x=>x.id==='gestureflow-overlay');
  const toast=overlay.shadow.children.find(x=>x.className==='toast');
  assert.equal(toast.hidden,true);
  assert.equal(overlay.style.pointerEvents,'none');
  // Unbound gesture 'U' -> recorded in activity, no error toast
  h.fire('mousedown',400,300,2);
  for(let y=280;y>=180;y-=20)h.fire('mousemove',400,y,2);
  h.fire('mouseup',400,180,2);
  await new Promise(r=>setImmediate(r));
  assert.equal(h.sent.length,0);
  assert.equal(h.ping().lastActivity.kind,'unbound');
  assert.equal(toast.hidden,true);
});
test('armed overlay shields iframes during draw and restores pointerEvents none on release',async()=>{
  const h=harness({triggerMode:'right'});await new Promise(r=>setImmediate(r));
  h.fire('mousedown',400,180,2);
  h.fire('mousemove',360,180,2);
  const overlay=h.document.documentElement.children.find(x=>x.id==='gestureflow-overlay');
  assert.equal(overlay.style.pointerEvents,'auto');
  h.fire('mouseup',260,180,2);
  assert.equal(overlay.style.pointerEvents,'none');
});
