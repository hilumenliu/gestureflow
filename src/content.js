/* On-page mouse gesture interaction. Single isolated Shadow DOM overlay. */
(() => {
  if (globalThis.__gestureFlowV2Loaded) return;
  const MG = globalThis.MG;
  if (!MG?.Recognizer || !MG?.loadConfig) {
    console.warn('[GestureFlow] startup delayed: dependencies missing');
    return;
  }
  globalThis.__gestureFlowV2Loaded = true;

  // Links and ordinary images should not silently disable gestures.
  // Keep editing, media, controls and actual draggables protected.
  const INTERACTIVE = 'input, textarea, select, button, video, audio, canvas, [contenteditable], [draggable="true"], [role="slider"], [role="textbox"]';
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let cfg = MG.normalizeConfig(null), cfgReady=false;
  let tracking=false, armed=false, recognizer=null, button=0, modeAtDown=null;
  let origin={x:0,y:0}, suppressClickUntil=0, suppressMenuUntil=0;
  // Context-menu timing differs by OS: on macOS/Linux Chrome may emit it
  // immediately after right mousedown, before any mouse movement is possible.
  // Detect that timing from the event itself rather than guessing the OS.
  const RIGHT_MENU_DOUBLE_CLICK_MS=560;
  const RIGHT_MENU_DOUBLE_CLICK_RADIUS=28;
  const LOCAL_PAGE_ACTIONS=new Set(['scrollUp','scrollDown','scrollTop','scrollBottom','copyUrl','stopLoading']);
  const SILENT_SUCCESS_ACTIONS=new Set(['openOptions','closeTab','closeOtherTabs','back','forward','reload','hardReload','scrollUp','scrollDown','scrollTop','scrollBottom']);
  let earlyRightMenu=false, previousSuppressedClick=null, passThroughRightClick=false;
  let suppressMenuPoint=null, activePointerId=null;
  let host=null,shadow=null,canvas=null,tip=null,toast=null,dragHint=null;
  let dragCandidate=null, textDragCandidate=null, wheelConsumed=false, wheelAccum=0,lastWheelAt=0;
  let raf=0,toastTimer=0, savedStyle=null, lastTipKey='', paintPoint=null;
  let tipSize={w:0,h:0}, dragHintText='', dragHintSize={w:0,h:0};
  let drawnPoints=0, drawnDpr=0, drawnColor='', drawnWidth=0;
  let lastActivity={kind:'idle',detail:'尚未执行手势',at:Date.now()};
  function activity(kind,detail) { lastActivity={kind,detail,at:Date.now()}; }
  // No continuous telemetry or browsing-history storage. Status exists only in this tab.
  function runtimeAlive() { try { return Boolean(chrome.runtime?.id); } catch { return false; } }


  function allowed() {
    return cfgReady && cfg.settings.enabled && !MG.isExcluded(location.hostname,cfg.excludedSites);
  }
  async function refreshConfig() {
    const previousMode=cfg.settings.triggerMode;
    const wasReady=cfgReady;
    try { cfg=await MG.loadConfig(); }
    catch(err) {console.warn('[GestureFlow] configuration unavailable',err);}
    cfgReady=true;
    if (tracking && (!allowed() || (wasReady && cfg.settings.triggerMode!==previousMode)))
      cancel(cfg.settings.triggerMode!==previousMode?'trigger':'settings');
    if(textDragCandidate && (!allowed() || !cfg.superDrag.enabled))clearTextDrag();
    if(wasReady && cfg.settings.triggerMode!==previousMode) {
      // A gesture/menu candidate from the previous button must never survive a mode switch.
      previousSuppressedClick=null;passThroughRightClick=false;earlyRightMenu=false;
      suppressMenuUntil=0;suppressMenuPoint=null;
    }
    setTheme();
  }
  function setTheme() {
    if (!host) return;
    const dark=cfg.settings.theme==='dark' || (cfg.settings.theme==='auto' && matchMedia('(prefers-color-scheme:dark)').matches);
    host.dataset.theme=dark?'dark':'light';
  }
  function ensureLayer() {
    if (host?.isConnected) return;
    host=document.createElement('div');
    host.id='gestureflow-overlay';
    host.style.cssText='all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;color-scheme:normal';
    shadow=host.attachShadow({mode:'closed'});
    const style=document.createElement('style');
    style.textContent=`
      :host{all:initial;pointer-events:none}
      canvas{position:fixed;inset:0;pointer-events:none}
      .tip{position:fixed;left:0;top:0;max-width:min(260px,80vw);min-width:100px;box-sizing:border-box;padding:9px 13px;
        border-radius:12px;font:600 15px/1.3 system-ui,sans-serif;pointer-events:none;will-change:transform;
        background:#fff;color:#202638;border:1px solid #e6e9f0;box-shadow:0 8px 30px #17245a33;white-space:nowrap}
      .tip small{display:block;font:500 11px/1.5 system-ui,sans-serif;color:#69748a;margin-top:2px}
      .tip[data-state="ready"]{border-color:#a9b7ff}
      .tip[data-state="unbound"]{border-color:#e7c99d}
      .tip[data-state="drawing"]{opacity:.88}
      .toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);
        padding:10px 15px;border-radius:11px;font:500 13px/1.5 system-ui,sans-serif;
        background:#252e42;color:white;box-shadow:0 8px 26px #0003;max-width:calc(100vw - 40px);text-align:center}
      .drag-hint{position:fixed;left:0;top:0;pointer-events:none;max-width:260px;padding:10px 14px;will-change:transform;
        background:#262e49;color:#fff;border-radius:11px;box-shadow:0 9px 24px #0003;
        font:600 12px/1.5 system-ui,sans-serif;white-space:nowrap}
      [hidden]{display:none!important}
      :host([data-theme="dark"]) .tip{background:#22293b;color:#f3f6ff;border-color:#46516a}
      :host([data-theme="dark"]) .tip small{color:#a5b1cc}
    `;
    canvas=document.createElement('canvas');
    tip=document.createElement('div'); tip.className='tip';tip.hidden=true;
    toast=document.createElement('div');toast.className='toast';toast.hidden=true;
    dragHint=document.createElement('div');dragHint.className='drag-hint';dragHint.hidden=true;
    shadow.append(style,canvas,tip,toast,dragHint);
    (document.documentElement || document.body).append(host);
    setTheme();
    fitCanvas();
  }
  function fitCanvas() {
    if (!canvas) return;
    const dpr=window.devicePixelRatio||1;
    const w=Math.round(innerWidth*dpr),h=Math.round(innerHeight*dpr);
    if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;drawnPoints=0;}
    canvas.style.width=innerWidth+'px';canvas.style.height=innerHeight+'px';
  }
  function clearTrail() {
    drawnPoints=0;
    if (!canvas) return;
    const ctx=canvas.getContext('2d');
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,canvas.width,canvas.height);
    if(tip) tip.hidden=true;
    lastTipKey='';
  }
  function schedulePaint(x,y) {
    paintPoint={x,y};
    if(raf)return;
    raf=requestAnimationFrame(()=>{
      raf=0;
      if(!tracking || !recognizer)return;
      const pts=recognizer.points;
      if(cfg.settings.showTrail && canvas) {
        if(!canvas.width)fitCanvas();
        const ctx=canvas.getContext('2d');
        const dpr=window.devicePixelRatio||1;
        const needReset=drawnPoints===0 || drawnDpr!==dpr || drawnColor!==cfg.settings.trailColor || drawnWidth!==cfg.settings.trailWidth || pts.length<drawnPoints;
        if(needReset) {
          ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);
          drawnPoints=0;
        }
        if(pts.length>1 && pts.length>drawnPoints) {
          const startIdx=drawnPoints>0 ? drawnPoints-1 : 0;
          ctx.setTransform(dpr,0,0,dpr,0,0);
          ctx.strokeStyle=cfg.settings.trailColor;
          ctx.lineWidth=cfg.settings.trailWidth;
          ctx.lineCap='round';ctx.lineJoin='round';
          ctx.beginPath();ctx.moveTo(pts[startIdx].x,pts[startIdx].y);
          const remaining=pts.length-startIdx;
          const stride=Math.max(1,Math.ceil(remaining/900));
          for(let i=startIdx+stride;i<pts.length;i+=stride)ctx.lineTo(pts[i].x,pts[i].y);
          ctx.lineTo(pts[pts.length-1].x,pts[pts.length-1].y);
          ctx.stroke();
          drawnPoints=pts.length;
          drawnDpr=dpr;drawnColor=cfg.settings.trailColor;drawnWidth=cfg.settings.trailWidth;
        }
      }
      if(cfg.settings.showTip && cfg.settings.livePrediction && paintPoint) updateTip(recognizer.previewKey,paintPoint.x,paintPoint.y);
    });
  }
  function updateTip(key,x,y) {
    if(!tip || !cfg.settings.showTip || !cfg.settings.livePrediction){if(tip)tip.hidden=true;return;}
    const resolved=key?MG.resolveGesture(cfg,location.hostname,key):null;
    const state=key ? (resolved?'ready':'unbound') : 'drawing';
    const arrow=key?MG.keyToArrows(key):'···';
    const detail=key ? (resolved ? MG.ACTIONS[resolved]+' · 松开执行' : '未绑定 · 松开不执行') : '继续绘制手势';
    // Only update text and measure layout when recognition changes, not at every mousemove.
    const identity=arrow+'|'+detail;
    const contentChanged=lastTipKey!==identity;
    if(contentChanged) {
      tip.replaceChildren();
      const title=document.createElement('div'); title.textContent=arrow;
      const desc=document.createElement('small'); desc.textContent=detail;
      tip.append(title,desc);
      tip.dataset.state=state;
      lastTipKey=identity;
    }
    tip.hidden=false;
    if(contentChanged || !tipSize.w) {
      const rect=tip.getBoundingClientRect();
      tipSize={w:rect.width||140,h:rect.height||48};
    }
    const left=Math.round(Math.max(8,Math.min(innerWidth-tipSize.w-8,x+18)));
    const top=Math.round(Math.max(8,Math.min(innerHeight-tipSize.h-8,y+18)));
    tip.style.transform=`translate3d(${left}px,${top}px,0)`;
  }
  function feedback(message,isError=false) {
    if(!cfg.settings.showFeedback || !message) return;
    ensureLayer();
    clearTimeout(toastTimer);
    toast.textContent=(isError?'⚠  ':'✓  ')+message;
    toast.hidden=false;
    toast.style.background=isError?'#714328':'#252e42';
    toastTimer=setTimeout(()=>{if(toast)toast.hidden=true;},isError?2100:1150);
  }
  function acquireCapture() {
    if(activePointerId==null) return;
    try { document.documentElement?.setPointerCapture?.(activePointerId); } catch {}
  }
  function releaseCapture() {
    if(activePointerId==null) return;
    try {
      if(document.documentElement?.hasPointerCapture?.(activePointerId))
        document.documentElement.releasePointerCapture(activePointerId);
    } catch {}
  }
  function restorePageStyles() {
    if(!savedStyle) return;
    const el=document.documentElement;
    el.style.setProperty('user-select',savedStyle.select,savedStyle.selectPriority);
    el.style.setProperty('cursor',savedStyle.cursor,savedStyle.cursorPriority);
    savedStyle=null;
  }
  function cancel(reason='cancel') {
    if(tracking && !['complete','short'].includes(reason)) activity('cancelled',({escape:'已按 Esc 取消',blur:'窗口失去焦点，手势取消',settings:'设置发生变更，手势取消',trigger:'触发按键已更改，手势取消',buttons:'鼠标按键已松开，手势取消',hidden:'页面切换，手势取消',pagehide:'页面离开，手势取消',pointercancel:'指针捕获中断，手势取消',context:'右键菜单状态改变，手势取消'}[reason]||'手势已取消'));
    tracking=false;armed=false;recognizer=null;modeAtDown=null; paintPoint=null;
    if(raf){cancelAnimationFrame(raf);raf=0;}
    releaseCapture();
    if(host) host.style.pointerEvents='none';
    restorePageStyles();clearTrail();
  }
  function buttonMatch(e) {
    if(cfg.settings.triggerMode==='right')return e.button===2;
    if(cfg.settings.triggerMode==='leftShift')return e.button===0&&e.shiftKey;
    return cfg.settings.triggerMode==='left' && e.button===0;
  }
  // Only the chosen mouse button may maintain a gesture. Holding both buttons,
  // or switching the configured trigger mid-drag, must never draw/execute.
  function activeButtonMatches(e) {
    const expectedMask=button===2?2:1;
    return modeAtDown===cfg.settings.triggerMode &&
      (button===2?modeAtDown==='right':modeAtDown==='left'||modeAtDown==='leftShift') &&
      (typeof e.buttons!=='number' || (e.buttons&3)===expectedMask);
  }
  function ignoreTarget(e) {
    if(!cfg.settings.skipInteractive)return false;
    const path=typeof e.composedPath==='function'?e.composedPath():[e.target];
    return path.some(node=>node instanceof Element && (node.closest?.(INTERACTIVE) || node.isContentEditable));
  }
  function nearPoint(x,y,point,radius=RIGHT_MENU_DOUBLE_CLICK_RADIUS) {
    return point && Math.hypot(x-point.x,y-point.y)<=radius;
  }
  // Browser-native selection drags commonly use a TEXT NODE as event.target.
  // Image/link drags normally use an Element. Resolve the nearest element only
  // for ancestor protection; keep the original node for Selection.containsNode.
  function dragElement(node) {
    return node instanceof Element ? node : (node?.nodeType===3 ? node.parentElement : null);
  }
  function selectedDragText(target, e) {
    const selection=window.getSelection?.();
    const text=selection?.toString().trim()||'';
    if(!text || text.length>6000 || selection?.rangeCount===0)return null;
    let belongs=false;
    try {
      belongs=Boolean(selection.containsNode(target,true));
      // On some pages dragstart is dispatched to a containing SPAN/P instead of
      // the selected Text node. Check the selection range *and* the mouse origin.
      if(!belongs && selection.rangeCount) {
        const range=selection.getRangeAt(0);
        if(range.intersectsNode(target)) {
          belongs=e ? [...range.getClientRects()].some(r=>
            e.clientX>=r.left-6 && e.clientX<=r.right+6 &&
            e.clientY>=r.top-6 && e.clientY<=r.bottom+6) : false;
        }
      }
    } catch {return null;}
    if(!belongs)return null;
    // If the browser provides the drag payload, use it as the authoritative
    // selection snapshot: the live selection may change before drop.
    let native;
    try {native=e?.dataTransfer?.getData?.('text/plain');} catch {}
    return typeof native==='string' && native.trim() && native.length<=6000 ? native.trim() : text;
  }
  // Selected text is different from links/images: browsers can clear a Selection
  // on mousedown, or never start native dragstart at all. Snapshot it BEFORE the
  // browser default click logic and handle text through mousemove/mouseup.
  // Only a press *inside the existing selection* may arm this path. New selection
  // and editable controls stay native and untouched.
  function selectedTextAtPoint(e) {
    if(!cfg.superDrag.enabled || e.button!==0 || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey)return null;
    const element=dragElement(e.target);
    if(!element || element.closest('input,textarea,select,[contenteditable],[role="textbox"],canvas,video,[draggable="true"],a[href],img[src]'))return null;
    const selection=window.getSelection?.();
    const text=selection?.toString().trim();
    if(!text || text.length>6000 || selection.isCollapsed || !selection.rangeCount)return null;
    // A range can span multiple lines; hit-test the actual selected text boxes,
    // not the bounding box of its parent paragraph or block element.
    try {
      for(let i=0;i<selection.rangeCount;i++) {
        for(const rect of selection.getRangeAt(i).getClientRects()) {
          if(rect.width>0 && rect.height>0 &&
            e.clientX>=rect.left-3 && e.clientX<=rect.right+3 &&
            e.clientY>=rect.top-3 && e.clientY<=rect.bottom+3)return text;
        }
      }
    } catch {}
    return null;
  }
  // When super drag is enabled, let users make the initial text Selection
  // naturally even when their ordinary gesture trigger is the left button.
  // Otherwise the general gesture recognizer would swallow the selection drag.
  function isTextAtPoint(e) {
    if(e.button!==0 || !cfg.superDrag.enabled)return false;
    const element=dragElement(e.target);
    if(!element || element.closest('input,textarea,select,[contenteditable],[role="textbox"],a[href],img[src],button,canvas,video,[draggable="true"]'))return false;
    try {
      const caret=document.caretPositionFromPoint?.(e.clientX,e.clientY);
      const node=caret?.offsetNode || document.caretRangeFromPoint?.(e.clientX,e.clientY)?.startContainer;
      if(node?.nodeType!==3 || !node.textContent?.trim())return false;
      const range=document.createRange();range.selectNodeContents(node);
      const hit=[...range.getClientRects()].some(rect=>rect.width>0&&rect.height>0&&
        e.clientX>=rect.left-2&&e.clientX<=rect.right+2&&
        e.clientY>=rect.top-2&&e.clientY<=rect.bottom+2);
      range.detach?.();
      return hit;
    }catch{return false;}
  }
  function textDragThreshold(){return Math.max(16,Math.round(cfg.superDrag.threshold*0.7));}
  function clearTextDrag(){textDragCandidate=null;if(dragHint)dragHint.hidden=true;}
  function showDragHint(kind,direction,action,x,y) {
    ensureLayer();
    const label=MG.DIR_LABELS[direction]+'  '+MG.DRAG_ACTIONS[kind][action];
    const changed=dragHintText!==label;
    if(changed){dragHint.textContent=label;dragHintText=label;}
    dragHint.hidden=false;
    if(changed || !dragHintSize.w){
      const rect=dragHint.getBoundingClientRect();
      dragHintSize={w:rect.width||180,h:rect.height||40};
    }
    const left=Math.round(Math.max(10,Math.min(innerWidth-dragHintSize.w-10,x+18)));
    const top=Math.round(Math.max(10,Math.min(innerHeight-dragHintSize.h-10,y+18)));
    dragHint.style.transform=`translate3d(${left}px,${top}px,0)`;
  }
  function onTextDragMove(e) {
    if(!textDragCandidate)return false;
    if(e.isTrusted===false || (typeof e.buttons==='number' && e.buttons!==1)) {
      clearTextDrag();return false;
    }
    const candidate=textDragCandidate;
    const dx=e.clientX-candidate.x,dy=e.clientY-candidate.y;
    const dist=Math.hypot(dx,dy);
    if(dist<textDragThreshold())return true;
    const dir=Math.abs(dx)>=Math.abs(dy)?(dx>0?'R':'L'):(dy>0?'D':'U');
    const action=cfg.superDrag.mappings.text[dir];
    candidate.started=true;
    candidate.direction=dir;
    if(e.cancelable)e.preventDefault();
    e.stopPropagation();
    if(action && action!=='none' && !protectedDrop(e))showDragHint('text',dir,action,e.clientX,e.clientY);
    else if(dragHint)dragHint.hidden=true;
    return true;
  }
  function finishTextDrag(e) {
    if(!textDragCandidate || e.button!==0)return false;
    const candidate=textDragCandidate;
    const dx=e.clientX-candidate.x,dy=e.clientY-candidate.y;
    const dist=Math.hypot(dx,dy);
    const direction=dist>=textDragThreshold()
      ? (Math.abs(dx)>=Math.abs(dy)?(dx>0?'R':'L'):(dy>0?'D':'U')) : null;
    const action=direction&&cfg.superDrag.mappings.text[direction];
    const execute=candidate.started && action && action!=='none' &&
      allowed() && cfg.superDrag.enabled && !protectedDrop(e);
    clearTextDrag();
    if(!candidate.started){
      // Match the ordinary caret placement of a short click on selected text.
      try {
        const pos=document.caretPositionFromPoint?.(e.clientX,e.clientY);
        if(pos?.offsetNode)window.getSelection()?.collapse(pos.offsetNode,pos.offset);
        else {
          const range=document.caretRangeFromPoint?.(e.clientX,e.clientY);
          if(range)window.getSelection()?.collapse(range.startContainer,range.startOffset);
        }
      }catch{}
      return true;
    }
    if(e.cancelable)e.preventDefault();
    e.stopImmediatePropagation();
    if(execute)void dispatchDrag({kind:'text',payload:candidate.payload},direction);
    return true;
  }
  function dragSource(target, e) {
    if(!cfg.superDrag.enabled)return false;
    const element=dragElement(target);
    if(!element || element.closest('input, textarea, select, [contenteditable], [role="textbox"], [draggable="true"]:not(a):not(img)'))return false;
    if(element.closest('img[src], a[href]'))return true;
    return Boolean(selectedDragText(target,e));
  }
  function onDown(e) {
    if(e.isTrusted===false)return;
    if(tracking && e.button!==button) {cancel('buttons');wheelConsumed=false;return;}
    if(!tracking && e.button===2){wheelConsumed=false;wheelAccum=0;}
    if(textDragCandidate){if(e.button!==0)clearTextDrag();return;}
    if(!tracking && e.button===0 && allowed()) {
      const payload=selectedTextAtPoint(e);
      if(payload){
        // Native mousedown may destroy the pre-existing Selection before
        // dragstart. Prevent only this precise preselected-text press.
        textDragCandidate={kind:'text',payload,x:e.clientX,y:e.clientY,started:false};
        if(e.cancelable)e.preventDefault();
        activity('drag-candidate','按住已选中文字，拖动即可执行');
        return;
      }
    }
    if(!tracking && cfg.settings.triggerMode==='left' && allowed() && isTextAtPoint(e))return;
    if(tracking || !buttonMatch(e))return;
    if(!allowed()) {activity('blocked',cfgReady?'当前网站已停用手势':'配置仍在加载');return;}
    if(ignoreTarget(e)) {activity('protected','输入框或可交互控件已受保护');return;}
    if(e.button===0 && dragSource(e.target,e))return; // Native drag is more specific than left-click gestures.
    wheelConsumed=false;wheelAccum=0;
    // A preceding short right click whose native menu fired on mousedown
    // can be followed by another quick right click to open the REAL menu.
    // Do not synthesize a contextmenu event: synthetic events cannot display it.
    if(e.button===2 && previousSuppressedClick &&
       Date.now()-previousSuppressedClick.when<=RIGHT_MENU_DOUBLE_CLICK_MS &&
       nearPoint(e.clientX,e.clientY,previousSuppressedClick)) {
      passThroughRightClick=true;
      previousSuppressedClick=null;
      suppressMenuUntil=0;
      suppressMenuPoint=null;
      return;
    }
    passThroughRightClick=false;
    previousSuppressedClick=null;
    suppressMenuUntil=0; suppressMenuPoint=null;
    button=e.button;modeAtDown=cfg.settings.triggerMode;
    tracking=true;armed=false;earlyRightMenu=false;
    activity('candidate','已按下触发键，等待拖动');
    origin={x:e.clientX,y:e.clientY};
    recognizer=new MG.Recognizer({minSegment:cfg.settings.minSegment});
    recognizer.reset(origin.x,origin.y); // exact same setup as settings recorder
  }
  function onMove(e) {
    if(textDragCandidate){onTextDragMove(e);return;}
    if(!tracking || !recognizer || wheelConsumed || e.isTrusted===false)return;
    // Reject released buttons, mixed left+right button states, and stale trigger modes.
    if(!activeButtonMatches(e)) {cancel('buttons');return;}
    if(!armed) {
      if(Math.hypot(e.clientX-origin.x,e.clientY-origin.y)<cfg.settings.minDistance)return;
      armed=true;ensureLayer();activity('drawing','正在绘制手势');
      if(host) host.style.pointerEvents='auto';
      acquireCapture();
      if(cfg.settings.triggerMode!=='right'){
        const s=document.documentElement.style;
        savedStyle={select:s.getPropertyValue('user-select'),selectPriority:s.getPropertyPriority('user-select'),
                    cursor:s.getPropertyValue('cursor'),cursorPriority:s.getPropertyPriority('cursor')};
        s.setProperty('user-select','none','important');
        s.setProperty('cursor','crosshair','important');
      }
    }
    if(e.cancelable)e.preventDefault();
    e.stopPropagation();
    recognizer.move(e.clientX,e.clientY);
    schedulePaint(e.clientX,e.clientY);
  }
  async function runGesture(key) {
    const action=MG.resolveGesture(cfg,location.hostname,key);
    if(!action) {activity('unbound','未绑定手势 '+MG.keyToArrows(key));return;}
    if(!runtimeAlive()) {activity('error','扩展已更新，请刷新网页');feedback('扩展已更新，请刷新网页',true);return;}
    let localExecuted=false;
    if(LOCAL_PAGE_ACTIONS.has(action)) {
      try {
        await onPageAction(action);
        localExecuted=true;
        activity('success',MG.keyToArrows(key)+' → '+(MG.ACTIONS[action]||action));
        if(!SILENT_SUCCESS_ACTIONS.has(action)) feedback(MG.ACTIONS[action]||'已执行');
      } catch(err) {
        const msg=err?.message||'操作失败';
        activity('error',msg);feedback(msg,true);return;
      }
    }
    try {
      const result=await chrome.runtime.sendMessage({type:'run',gesture:key,...(localExecuted?{localExecuted:true}:{})});
      if(localExecuted)return;
      if(result?.ok) {
        activity(result.accepted?'accepted':'success',MG.keyToArrows(key)+' → '+(MG.ACTIONS[result.action]||result.action)+(result.accepted?' · 已发送':''));
        if(!SILENT_SUCCESS_ACTIONS.has(result.action))
          feedback(MG.ACTIONS[result.action]||'已执行');
      } else if(result?.confirm) {activity('confirm',result.error);feedback(result.error,true);}
      else if(result?.boundary) {activity('boundary',result.error);}
      else {activity('error',result?.error||'操作未完成');feedback(result?.error||'操作未完成',true);}
    } catch(err) {
      if(localExecuted)return;
      // A genuinely invalidated extension has to be refreshed. Normal navigation
      // receives an early acceptance ACK and must never fall into this branch.
      const detail=runtimeAlive()?'后台暂时无法响应，请重试':'扩展已更新，请刷新页面';
      activity('error',detail);feedback(detail,true);
      console.warn('[GestureFlow] action transport failed',err);
    }
  }
  function onUp(e) {
    if(e.isTrusted===false)return;
    if(textDragCandidate && finishTextDrag(e))return;
    if(e.button===2 && wheelConsumed) {
      suppressMenuUntil=Date.now()+500;suppressMenuPoint={x:e.clientX,y:e.clientY};
      wheelConsumed=false;cancel('complete');
      if(e.cancelable)e.preventDefault();e.stopPropagation();
      return;
    }
    // The second right click is deliberately not a gesture; its contextmenu
    // event must reach Chrome so the browser can show the native menu.
    if(!tracking) {
      if(e.button===2)passThroughRightClick=false;
      return;
    }
    if(e.button!==button)return;
    if(modeAtDown!==cfg.settings.triggerMode) {cancel('trigger');return;}
    const wasArmed=armed;
    if(wasArmed) {
      recognizer.move(e.clientX,e.clientY);
      if(e.cancelable)e.preventDefault();
      e.stopPropagation();
      if(button===0)suppressClickUntil=Date.now()+300;
      if(button===2) {
        suppressMenuUntil=Date.now()+500;
        suppressMenuPoint={x:e.clientX,y:e.clientY};
      }
    } else if(button===2 && earlyRightMenu) {
      // On macOS/Linux the first short right click was intentionally blocked
      // to make right-drag possible. The next quick click opens native menu.
      previousSuppressedClick={when:Date.now(),x:e.clientX,y:e.clientY};
    }
    const key=wasArmed ? recognizer.finish() : null;
    cancel(wasArmed?'complete':'short');
    if(wasArmed && key)void runGesture(key);
    else if(wasArmed) {activity('unrecognized','未完成有效手势');}
  }
  function onClick(e) {
    // Block a page click accidentally generated at the end of a left drag.
    if(Date.now()<suppressClickUntil && e.isTrusted!==false) {
      e.preventDefault();e.stopImmediatePropagation();suppressClickUntil=0;
    }
  }
  function onContextMenu(e) {
    // No right-button gesture handling while a left-based mode is selected.
    // Always leave the ordinary native right-click menu alone in this mode.
    if(e.isTrusted===false || e.button!==2 || cfg.settings.triggerMode!=='right')return;
    if(passThroughRightClick) {
      passThroughRightClick=false;
      return; // The second quick right click opens Chrome's native menu.
    }
    if((tracking && button===2) || wheelConsumed) {
      // Protect the WHOLE right-button press, not just an already armed drag.
      // Otherwise early native menus seize the pointer before the user moves.
      if(!armed)earlyRightMenu=true;
      if(e.cancelable)e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    // Windows normally sends contextmenu AFTER mouseup. Suppress only the
    // menu belonging to the completed drag, never later ordinary right clicks.
    if(Date.now()<suppressMenuUntil && nearPoint(e.clientX,e.clientY,suppressMenuPoint,60)) {
      if(e.cancelable)e.preventDefault();
      e.stopImmediatePropagation();
      suppressMenuUntil=0;suppressMenuPoint=null;
    }
  }
  function canScroll(el,to) {
    if(to==='scrollUp'||to==='scrollTop') return el.scrollTop>1;
    if(to==='scrollDown'||to==='scrollBottom') return el.scrollTop+el.clientHeight<el.scrollHeight-1;
    return el.scrollHeight>el.clientHeight+3;
  }
  function findScroller(to) {
    let node=document.elementFromPoint?.(origin.x,origin.y);
    while(node instanceof Element && node!==document.body && node!==document.documentElement){
      const computed=getComputedStyle(node);
      if(['auto','scroll','overlay'].includes(computed.overflowY) && node.scrollHeight>node.clientHeight+3 && canScroll(node,to))
        return node;
      node=node.parentElement;
    }
    return document.scrollingElement||document.documentElement;
  }
  async function copyUrl() {
    try { await navigator.clipboard.writeText(location.href); return; }
    catch {
      const el=document.createElement('textarea');el.value=location.href;el.readOnly=true;
      el.style.cssText='position:fixed;opacity:0;pointer-events:none';
      (document.body||document.documentElement).append(el);el.select();
      const done=document.execCommand('copy');el.remove();
      if(!done)throw Error('复制失败：浏览器拒绝访问剪贴板');
    }
  }
  async function copyText(text){
    if(typeof text!=='string'||text.length>6000)throw Error('文字格式无效');
    try{await navigator.clipboard.writeText(text);return;}catch{}
    const field=document.createElement('textarea');field.value=text;field.readOnly=true;
    field.style.cssText='position:fixed;left:-9999px;top:-9999px;opacity:0';
    (document.body||document.documentElement).append(field);
    field.focus();field.select();
    const result=document.execCommand('copy');field.remove();
    if(!result)throw Error('浏览器拒绝复制，请检查剪贴板权限');
  }
  async function onPageAction(to,params={}) {
    const behavior=reduceMotion.matches?'instant':'smooth';
    if(['scrollUp','scrollDown','scrollTop','scrollBottom'].includes(to)) {
      const scroller=findScroller(to);
      const viewH=(scroller===document.scrollingElement||scroller===document.documentElement)?innerHeight:(scroller.clientHeight||innerHeight);
      const step=Math.round(Math.max(280,viewH*0.65));
      if(to==='scrollUp')scroller.scrollBy({top:-step,behavior});
      else if(to==='scrollDown')scroller.scrollBy({top:step,behavior});
      else if(to==='scrollTop')scroller.scrollTo({top:0,behavior});
      else scroller.scrollTo({top:scroller.scrollHeight,behavior});
      return;
    }
    switch(to) {
      case 'copyUrl':await copyUrl();break;
      case 'copyText':await copyText(params.text);break;
      case 'stopLoading':window.stop();break;
      default:throw Error('未知页面操作');
    }
  }
  // Native HTML drag/drop is separate from the mouse gesture recognizer.
  // No synthetic drag event, and no interception unless enabled and a mapping matches.
  function clearDrag(){dragCandidate=null;if(dragHint)dragHint.hidden=true;}
  function identifyDrag(e){
    const element=dragElement(e.target);
    if(!element||element.closest('input,textarea,select,[contenteditable],[role="textbox"],canvas,video,[draggable="true"]:not(a):not(img)'))return null;
    const img=element.closest('img[src]');
    if(img){const src=img.currentSrc||img.src;if(/^https?:\/\//i.test(src))return {kind:'image',payload:src};}
    const link=element.closest('a[href]');
    if(link){return /^https?:\/\//i.test(link.href)?{kind:'link',payload:link.href}:null;}
    const text=selectedDragText(e.target,e);
    if(text)return {kind:'text',payload:text};
    return null;
  }
  function dragDirection(e){
    if(!dragCandidate)return null;
    const dx=e.clientX-dragCandidate.x,dy=e.clientY-dragCandidate.y;
    if(Math.hypot(dx,dy)<cfg.superDrag.threshold)return null;
    return Math.abs(dx)>=Math.abs(dy)?(dx>0?'R':'L'):(dy>0?'D':'U');
  }
  function dragAction(direction){return direction&&dragCandidate?cfg.superDrag.mappings[dragCandidate.kind][direction]:null;}
  function protectedDrop(e){
    const element=dragElement(e.target);
    return Boolean(element?.closest('input,textarea,select,[contenteditable],[role="textbox"],canvas,[data-gestureflow-native-drop]'));
  }
  function onDragStart(e){
    if(e.isTrusted===false||!allowed()||!cfg.superDrag.enabled||e.defaultPrevented)return;
    // If the browser did start a native drag despite our text mousedown
    // handling, hand over ownership; never dispatch the same drag twice.
    const selectionSnapshot=textDragCandidate;
    if(selectionSnapshot)clearTextDrag();
    if(selectionSnapshot){
      dragCandidate={kind:'text',payload:selectionSnapshot.payload,x:selectionSnapshot.x,y:selectionSnapshot.y};
      return;
    }
    const entry=identifyDrag(e);
    if(!entry)return;
    if(tracking)cancel('context');
    dragCandidate={...entry,x:e.clientX,y:e.clientY};
    activity('drag-candidate','开始拖动'+MG.DRAG_KIND_LABELS[entry.kind]);
  }
  function onDragOver(e){
    if(e.isTrusted===false || !dragCandidate || !allowed())return;
    const direction=dragDirection(e),action=dragAction(direction);
    if(!action||action==='none'||protectedDrop(e)){if(dragHint)dragHint.hidden=true;return;}
    // Only a mapped direction takes ownership of the native drop.
    if(e.cancelable)e.preventDefault();
    e.stopPropagation();
    if(e.dataTransfer)e.dataTransfer.dropEffect='copy';
    showDragHint(dragCandidate.kind,direction,action,e.clientX,e.clientY);
  }
  async function dispatchDrag(candidate,direction){
    if(!runtimeAlive()){activity('error','扩展已更新，请刷新网页');return;}
    try{
      const result=await chrome.runtime.sendMessage({type:'superDrag',kind:candidate.kind,direction,payload:candidate.payload});
      if(result?.ok){activity('success','超级拖拽：'+MG.DRAG_ACTIONS[candidate.kind][result.action]);feedback('已执行：'+MG.DRAG_ACTIONS[candidate.kind][result.action]);}
      else{activity('error',result?.error||'拖拽操作失败');feedback(result?.error||'拖拽操作失败',true);}
    }catch(err){activity('error','扩展连接异常');feedback('扩展连接异常，请刷新网页',true);}
  }
  function onDrop(e){
    if(textDragCandidate)clearTextDrag();
    if(e.isTrusted===false || !dragCandidate)return;
    const candidate=dragCandidate,direction=dragDirection(e),action=dragAction(direction);
    const takeOver=action&&action!=='none'&&!protectedDrop(e)&&allowed();
    clearDrag();
    if(!takeOver)return;
    if(e.cancelable)e.preventDefault();
    e.stopImmediatePropagation();
    void dispatchDrag(candidate,direction);
  }
  function onWheel(e){
    if(e.isTrusted===false||!cfg.wheelTabs.enabled||!allowed()||cfg.settings.triggerMode!=='right')return;
    if(!((tracking&&button===2)||wheelConsumed))return;
    // Chromium wheel events may report buttons=0 even while right mouse is held.
    // Our trusted mousedown/mouseup state is the authority instead.
    if(e.cancelable)e.preventDefault();e.stopImmediatePropagation();
    if(!wheelConsumed){wheelConsumed=true;cancel('complete');acquireCapture();}
    // Normalize pixel, line and page units, and accumulate high-resolution trackpad ticks.
    const factor=e.deltaMode===1?16:e.deltaMode===2?innerHeight:1;
    wheelAccum+=e.deltaY*factor;
    if(Math.abs(wheelAccum)<55)return;
    const direction=wheelAccum>0?'right':'left';wheelAccum=0;
    if(Date.now()-lastWheelAt<160)return;
    lastWheelAt=Date.now();
    activity('wheel','右键滚轮：切换'+(direction==='left'?'左侧':'右侧')+'标签');
    if(runtimeAlive())void chrome.runtime.sendMessage({type:'wheelTab',direction}).then(res=>{
      if(res?.ok&&!res.ignored)return;
      if(res&&!res.ok&&!res.boundary) {activity('error',res.error||'无法切换标签');feedback(res.error||'无法切换标签',true);}
    }).catch(()=>{});
  }
  chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
    if(!msg || typeof msg!=='object')return;
    if(msg.type==='ping') {respond({ok:true,where:'content',version:MG.VERSION,ready:cfgReady,enabled:allowed(),globallyEnabled:cfg.settings.enabled,excluded:MG.isExcluded(location.hostname,cfg.excludedSites),triggerMode:cfg.settings.triggerMode,count:Object.keys(cfg.gestures).length,profile:MG.profileForHost(cfg,location.hostname),lastActivity,tracking,armed,superDragEnabled:cfg.superDrag.enabled,wheelTabsEnabled:cfg.wheelTabs.enabled});return;}
    if(msg.type==='gestureActionError') {
      activity('error',msg.error||'操作失败');feedback(msg.error||'操作失败',true);return;
    }
    if(msg.type==='page') {
      onPageAction(msg.to,msg).then(()=>respond({ok:true}),err=>respond({ok:false,error:err?.message||'页面动作失败'}));
      return true;
    }
  });
  addEventListener('pointerdown',e=>{if(e.isTrusted!==false)activePointerId=e.pointerId;},true);
  addEventListener('pointercancel',e=>{if(activePointerId===e.pointerId){activePointerId=null;if(tracking)cancel('pointercancel');if(textDragCandidate)clearTextDrag();}},true);
  addEventListener('mousedown',onDown,true);
  addEventListener('mousemove',onMove,true);
  addEventListener('mouseup',onUp,true);
  addEventListener('click',onClick,true);
  addEventListener('contextmenu',onContextMenu,true);
  addEventListener('dragstart',onDragStart,true);
  addEventListener('dragover',onDragOver,true);
  addEventListener('drop',onDrop,true);
  addEventListener('dragend',()=>{clearDrag();clearTextDrag();},true);
  addEventListener('wheel',onWheel,{capture:true,passive:false});
  addEventListener('selectstart',e=>{if(armed){e.preventDefault();e.stopPropagation();}},true);
  addEventListener('keydown',e=>{if(e.key==='Escape' && (tracking || textDragCandidate)) {cancel('escape');clearTextDrag();if(e.cancelable)e.preventDefault();e.stopPropagation();}},true);
  addEventListener('blur',()=>{cancel('blur');clearDrag();clearTextDrag();wheelConsumed=false;});
  addEventListener('pagehide',()=>{cancel('pagehide');clearDrag();clearTextDrag();wheelConsumed=false;});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){cancel('hidden');clearDrag();clearTextDrag();wheelConsumed=false;}});
  addEventListener('resize',()=>{fitCanvas();if(armed && paintPoint)schedulePaint(paintPoint.x,paintPoint.y);});
  chrome.storage.onChanged.addListener((changes,area)=>{
    if((area==='local'||area==='sync') && changes[MG.STORAGE_KEY])void refreshConfig();
  });
  const themeQuery=matchMedia('(prefers-color-scheme: dark)');
  themeQuery.addEventListener?.('change',setTheme);
  void refreshConfig();
})();
