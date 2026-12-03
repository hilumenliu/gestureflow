/* Settings UI: event handlers are wired once; all dynamic content uses DOM APIs. */
(() => {
  'use strict';
  const MG=globalThis.MG;
  const $=(sel,root=document)=>root.querySelector(sel);
  const $$=(sel,root=document)=>Array.from(root.querySelectorAll(sel));
  let cfg=MG.normalizeConfig(null);
  let filter='all',saveQueue=Promise.resolve(),snackTimer=0,deleted=null;
  let pendingKey=null,confirmResolve=null, editingKey=null;
  let trainingAttempts=0,trainingMatches=0,trainingLog=[];
  const names={overview:'概览',practice:'手势训练',gestures:'手势管理',efficiency:'效率工具',preferences:'外观与行为',sites:'网站规则',insights:'使用洞察',data:'数据与诊断'};
  let currentProfile='';
  let stats=MG.emptyUsageStats();
  const themeQuery=matchMedia('(prefers-color-scheme: dark)');

  function setTheme() {
    document.documentElement.dataset.theme=cfg.settings.theme==='auto' ? (themeQuery.matches?'dark':'light') : cfg.settings.theme;
  }
  function setStatus(label,error=false) {
    const el=$('#saveStatus');el.textContent=label;el.style.color=error?'var(--danger)':'';
  }
  function clone(value){return JSON.parse(JSON.stringify(value));}
  function persist() {
    const snapshot=clone(cfg);
    setStatus('保存中…');
    saveQueue=saveQueue.catch(()=>{}).then(async()=>{
      try {
        const result=await MG.saveConfig(snapshot);
        cfg._updatedAt=Math.max(cfg._updatedAt,result.config._updatedAt);
        setStatus(result.synced?'✓ 已保存 · 已同步':'✓ 已保存到本机（同步不可用）');
      } catch(err) {setStatus('⚠ 保存失败：'+(err?.message||'未知错误'),true);showSnack('保存失败：请检查存储空间');}
    });
    return saveQueue;
  }
  function showSnack(message,undo) {
    clearTimeout(snackTimer);
    $('#snackText').textContent=message;
    $('#snackUndo').hidden=!undo;
    $('#snackbar').hidden=false;
    if(undo)deleted=undo;
    else deleted=null;
    snackTimer=setTimeout(()=>{$('#snackbar').hidden=true;deleted=null;},5000);
  }
  function choosePage(page) {
    if(!names[page])return;
    $$('.nav-item').forEach(el=>{
      const active=el.dataset.view===page;
      el.classList.toggle('active',active);
      if(active)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
    });
    $$('.view').forEach(el=>el.hidden=el.dataset.page!==page);
    $('#breadcrumbTitle').textContent=names[page];
    if(page==='overview')resizePad($('#practicePad'),$('#practiceCanvas'));
    if(page==='practice')resizePad($('#trainingPad'),$('#trainingCanvas'));
    if(page==='insights')void refreshUsage();
    history.replaceState(null,'','#'+page);
    window.scrollTo({top:0,behavior:'instant'});
  }
  function updateSummary() {
    const count=Object.keys(cfg.gestures).length;
    $('#navCount').textContent=count;
    $('#countStat').replaceChildren(document.createTextNode(String(count)+' '));
    const small=document.createElement('small');small.textContent='个';$('#countStat').append(small);
    $('#sitesStat').replaceChildren(document.createTextNode(String(cfg.excludedSites.length)+' '));
    const small2=document.createElement('small');small2.textContent='个';$('#sitesStat').append(small2);
    $('#triggerStat').textContent={left:'鼠标左键',leftShift:'Shift + 左键',right:'鼠标右键'}[cfg.settings.triggerMode];
    $('#quickEnabled').checked=cfg.settings.enabled;
    $('#enabledLabel').textContent=cfg.settings.enabled?'手势已启用':'手势已暂停';
    $('#enabledSubtitle').textContent=cfg.settings.enabled?'可以在普通网页使用手势':'你的所有手势都暂时不会执行';
    $('#enabledDot').style.background=cfg.settings.enabled?'#59bca3':'#aeb3c3';
  }
  function buildActionOptions(select,selected,placeholder=false) {
    select.replaceChildren();
    if(placeholder) {
      const first=document.createElement('option');first.value='';first.textContent='请选择执行动作';select.append(first);
    }
    for(const [group, ids] of Object.entries(MG.ACTION_GROUPS)) {
      const optgroup=document.createElement('optgroup');optgroup.label=group;
      for(const id of ids) {
        const el=document.createElement('option');el.value=id;el.textContent=MG.ACTIONS[id];
        optgroup.append(el);
      }
      select.append(optgroup);
    }
    select.value=selected||'';
  }
  function gestureType(key) {
    if(key==='CW'||key==='CCW') return 'circle';
    return key.includes('>')?'multi':'single';
  }
  const DIR_DETAILS={U:'上',UR:'右上',R:'右',DR:'右下',D:'下',DL:'左下',L:'左',UL:'左上'};
  const DIR_VECTORS={U:[0,-1],UR:[1,-1],R:[1,0],DR:[1,1],D:[0,1],DL:[-1,1],L:[-1,0],UL:[-1,-1]};
  function gestureTitle(key) {
    if(key==='CW'||key==='CCW')return MG.CIRCLE_LABELS[key];
    const steps=key.split('>');
    return steps.length===1?'向'+(DIR_DETAILS[steps[0]]||key):'先向'+steps.map(step=>DIR_DETAILS[step]||step).join('，再向');
  }
  function iconPath(key) {
    // Geometrical path with an unambiguous start point and end arrow.
    const NS='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(NS,'svg');
    svg.setAttribute('viewBox','0 0 100 70');
    svg.setAttribute('width','94');svg.setAttribute('height','67');
    svg.setAttribute('aria-hidden','true');
    const make=(tag,attrs)=>{const node=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));return node;};
    let pts=[];
    if(key==='CW'||key==='CCW') {
      const direction=key==='CW'?1:-1;
      for(let i=0;i<=32;i++) {
        const angle=(-Math.PI/2)+direction*i/32*Math.PI*1.83;
        pts.push([50+28*Math.cos(angle),35+25*Math.sin(angle)]);
      }
    } else {
      pts=[[0,0]];
      for(const dir of key.split('>')) {
        const [dx,dy]=DIR_VECTORS[dir]||[0,0];
        const prev=pts[pts.length-1];pts.push([prev[0]+dx*27,prev[1]+dy*27]);
      }
      const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
      const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
      const width=Math.max(1,maxX-minX),height=Math.max(1,maxY-minY);
      const scale=Math.min(68/width,41/height,1.35);
      pts=pts.map(([x,y])=>[50+(x-(minX+maxX)/2)*scale,35+(y-(minY+maxY)/2)*scale]);
    }
    const [endX,endY]=pts[pts.length-1], [prevX,prevY]=pts[pts.length-2];
    const dirX=endX-prevX,dirY=endY-prevY,len=Math.hypot(dirX,dirY)||1;
    const ux=dirX/len,uy=dirY/len, size=9,wing=5.5;
    // Stop the stroke before the tip so the filled arrow head is visually distinct.
    const path=make('polyline',{'points':pts.map(p=>p.map(v=>v.toFixed(2)).join(',')).join(' '),'fill':'none','stroke':'currentColor','stroke-width':4.2,'stroke-linejoin':'round','stroke-linecap':'round'});
    const arrow=make('polygon',{'points':[[endX,endY],[endX-ux*size-uy*wing,endY-uy*size+ux*wing],[endX-ux*size+uy*wing,endY-uy*size-ux*wing]].map(p=>p.map(v=>v.toFixed(2)).join(',')).join(' '),'fill':'currentColor'});
    const start=make('circle',{cx:pts[0][0],cy:pts[0][1],r:4.6,fill:'var(--surface)',stroke:'currentColor','stroke-width':2.4});
    svg.append(path,arrow,start);
    return svg;
  }
  function updateTrainingTargets() {
    const select=$('#trainingTarget'), selected=select.value;
    select.replaceChildren();
    const all=document.createElement('option');all.value='';all.textContent='自由练习';select.append(all);
    for(const [key,action] of Object.entries(cfg.gestures)) {
      const o=document.createElement('option');o.value=key;o.textContent=MG.keyToArrows(key)+' · '+MG.ACTIONS[action];select.append(o);
    }
    select.value=selected && cfg.gestures[selected]?selected:'';
  }
  function renderRows() {
    const target=$('#gestureRows');target.replaceChildren();
    const keyword=$('#gestureSearch').value.trim().toLowerCase();
    const items=Object.entries(cfg.gestures).filter(([key,action])=>{
      if(filter!=='all'&&gestureType(key)!==filter)return false;
      return !keyword || [key,MG.keyToArrows(key),gestureTitle(key),MG.ACTIONS[action]].join(' ').toLowerCase().includes(keyword);
    });
    $('#gestureEmpty').hidden=items.length>0;
    renderGestureWarnings();
    for(const [key,action] of items) {
      const row=document.createElement('div');row.className='gesture-row';
      const title=document.createElement('div');title.className='gesture-name';
      const mark=document.createElement('span');mark.className='gesture-mark';mark.append(iconPath(key));mark.title='圆点是起点，箭头是终点：'+gestureTitle(key);
      const name=document.createElement('div');name.className='gesture-name-text';
      const strong=document.createElement('strong');strong.textContent=gestureTitle(key);
      const code=document.createElement('small');code.textContent=MG.keyToArrows(key)+' · 起点 ● → 箭头终点';
      name.append(strong,code);title.append(mark,name);
      const select=document.createElement('select');select.className='row-select';select.setAttribute('aria-label','调整 '+MG.keyToArrows(key)+' 的动作');
      buildActionOptions(select,action);
      select.addEventListener('change',()=>{cfg.gestures[key]=select.value;void persist();updateSummary();updateTrainingTargets();renderProfiles();showSnack('已更新 '+MG.keyToArrows(key)+' 的执行动作');});
      const controls=document.createElement('div');controls.className='row-actions';
      const redo=document.createElement('button');redo.className='row-edit';redo.type='button';redo.textContent='重画';redo.title='重画并替换手势';redo.setAttribute('aria-label','重画 '+MG.keyToArrows(key));
      redo.addEventListener('click',()=>openRecorder(key));
      const del=document.createElement('button');del.className='row-del';del.type='button';del.textContent='×';del.title='删除手势';del.setAttribute('aria-label','删除手势 '+MG.keyToArrows(key));
      del.addEventListener('click',()=>{
        const prev=cfg.gestures[key];delete cfg.gestures[key];void persist();renderRows();updateSummary();updateTrainingTargets();renderProfiles();
        showSnack('已删除 '+MG.keyToArrows(key),{key,action:prev});
      });
      controls.append(redo,del);row.append(title,select,controls);target.append(row);
    }
  }
  function renderSettings() {
    for(const key of ['skipInteractive','confirmDestructive','showTrail','showTip','showFeedback','livePrediction'])
      $('#'+key).checked=cfg.settings[key];
    $('#triggerMode').value=cfg.settings.triggerMode;
    updateTriggerHelp();
    $('#trailColor').value=cfg.settings.trailColor;
    for(const key of ['trailWidth','minSegment','minDistance']){
      $('#'+key).value=cfg.settings[key];
      $('#'+key+'Value').textContent=cfg.settings[key]+' px';
    }
    $$('input[name="theme"]').forEach(el=>el.checked=el.value===cfg.settings.theme);
    setTheme();
  }
  function updateTriggerHelp() {
    $('#triggerHelp').textContent={
      left:'按住左键，在普通网页中拖动约 40px 后松开。若影响文字选择，可改成 Shift + 左键。',
      leftShift:'按住 Shift 再按左键拖动，更适合日常浏览。',
      right:'按住右键拖动是手势；Windows 单击右键仍弹出菜单。macOS / Linux 为保证手势优先，需快速双击右键打开原生菜单。'
    }[cfg.settings.triggerMode];
  }
  function renderEfficiency(){
    $('#superDragEnabled').checked=cfg.superDrag.enabled;
    $('#searchEngine').value=cfg.superDrag.searchEngine;
    $('#dragThreshold').value=cfg.superDrag.threshold;
    $('#dragThresholdValue').textContent=cfg.superDrag.threshold+' px';
    $('#wheelTabsEnabled').checked=cfg.wheelTabs.enabled;
    $('#wheelReverse').checked=cfg.wheelTabs.reverse;
    if(chrome.permissions?.contains){
      void chrome.permissions.contains({permissions:['downloads']}).then(granted=>{
        $('#downloadPermissionState').textContent=granted?'✓ 已授权保存图片':'尚未授权；如需保存图片请点击「检查 / 授权」';
      }).catch(()=>{});
    }
    $('#wheelModeHelp').textContent=cfg.settings.triggerMode==='right'
      ?'当前为右键模式：启用开关后，按住右键滚动切换标签页。macOS/Linux 的右键菜单仍按原兼容方式处理。'
      :'当前是 '+MG.triggerText[cfg.settings.triggerMode]+'。右键滚轮只在切换到「鼠标右键」触发模式后生效，以免影响原生右键菜单。';
    const root=$('#dragMappings');root.replaceChildren();
    for(const kind of MG.DRAG_KINDS){
      const group=document.createElement('div');group.className='drag-mapping-card';
      const heading=document.createElement('div');heading.className='drag-mapping-title';
      const name=document.createElement('strong');name.textContent=MG.DRAG_KIND_LABELS[kind];
      const text=document.createElement('small');text.textContent=kind==='text'?'先选中再拖动':kind==='link'?'拖动超链接': '拖动网页图片';
      heading.append(name,text);group.append(heading);
      const grid=document.createElement('div');grid.className='drag-direction-grid';
      for(const direction of MG.DRAG_DIRECTIONS){
        const holder=document.createElement('label');holder.className='drag-direction-cell';
        const directionText=document.createElement('span');directionText.className='drag-direction-arrow';directionText.textContent=MG.DIR_LABELS[direction];
        const select=document.createElement('select');select.className='control-select';
        select.setAttribute('aria-label',MG.DRAG_KIND_LABELS[kind]+MG.DIR_LABELS[direction]+'方向动作');
        select.dataset.kind=kind;select.dataset.direction=direction;
        for(const [action,title] of Object.entries(MG.DRAG_ACTIONS[kind])){
          const option=document.createElement('option');option.value=action;option.textContent=title;select.append(option);
        }
        select.value=cfg.superDrag.mappings[kind][direction];
        holder.append(directionText,select);grid.append(holder);
      }
      group.append(grid);root.append(group);
    }
  }
  function gestureNearMatches(keys){
    const unique=[...new Set(keys)].filter(MG.isValidGesture);
    const warnings=[];
    for(let i=0;i<unique.length;i++)for(let j=i+1;j<unique.length;j++){
      const a=unique[i],b=unique[j];
      if(a!=='CW'&&a!=='CCW'&&b!=='CW'&&b!=='CCW'&&(a.startsWith(b+'>')||b.startsWith(a+'>')))
        warnings.push(MG.keyToArrows(a)+' / '+MG.keyToArrows(b));
    }
    return warnings;
  }
  function renderGestureWarnings(){
    const warnings=gestureNearMatches(Object.keys(cfg.gestures));
    $('#gestureConflict').textContent=warnings.length
      ?'手势相似提醒：'+warnings.slice(0,3).join('、')+'。这些路径有相同的起手方向，建议用训练室确认是否容易画错；不代表一定冲突。'
      :'当前未发现明显的方向前缀重叠。重复动作允许绑定，不会自动删除。';
  }
  function renderProfiles(){
    const selector=$('#profileSelect'),domains=Object.keys(cfg.siteProfiles).sort(),selected=currentProfile;
    selector.replaceChildren();
    const option=document.createElement('option');option.value='';option.textContent='选择一个网站';selector.append(option);
    for(const domain of domains){const opt=document.createElement('option');opt.value=domain;opt.textContent=domain;selector.append(opt);}
    currentProfile=domains.includes(selected)?selected:'';
    selector.value=currentProfile;
    $('#profileEmpty').hidden=domains.length>0;
    $('#profileEditor').hidden=!currentProfile;
    $('#removeProfile').disabled=!currentProfile;
    $('#profileRows').replaceChildren();
    $('#profileConflict').textContent='';
    if(!currentProfile)return;
    const overrides=cfg.siteProfiles[currentProfile].gestures;
    const keys=[...new Set([...Object.keys(cfg.gestures),...Object.keys(overrides)])].sort();
    for(const key of keys){
      const row=document.createElement('div');row.className='profile-row';
      const label=document.createElement('div');label.className='profile-row-label';
      const title=document.createElement('strong');title.textContent=gestureTitle(key)+' · '+MG.keyToArrows(key);
      const small=document.createElement('small');small.textContent=cfg.gestures[key]?'全局：'+MG.ACTIONS[cfg.gestures[key]]:'没有全局绑定';
      label.append(title,small);
      const choice=document.createElement('select');choice.className='control-select';choice.setAttribute('aria-label',currentProfile+' · '+gestureTitle(key));
      const inherited=document.createElement('option');inherited.value='inherit';inherited.textContent='继承全局'+(cfg.gestures[key]?' · '+MG.ACTIONS[cfg.gestures[key]]:' · 无动作');choice.append(inherited);
      const disabled=document.createElement('option');disabled.value='none';disabled.textContent='在该网站禁用此手势';choice.append(disabled);
      for(const [action,name] of Object.entries(MG.ACTIONS)){const option=document.createElement('option');option.value=action;option.textContent=name;choice.append(option);}
      choice.value=Object.hasOwn(overrides,key)?overrides[key]:'inherit';
      choice.addEventListener('change',()=>{
        if(choice.value==='inherit')delete overrides[key];else overrides[key]=choice.value;
        void persist();renderProfiles();showSnack('已更新 '+currentProfile+' 的专属手势');
      });
      row.append(label,choice);$('#profileRows').append(row);
    }
    const covered=Object.keys(overrides);
    const redundant=covered.filter(k=>overrides[k]===cfg.gestures[k]);
    const overlaps=gestureNearMatches([...Object.keys(cfg.gestures),...covered]);
    const result=[];
    if(redundant.length)result.push('有 '+redundant.length+' 个网站规则与全局动作相同，可以改为「继承全局」减少维护。');
    if(overlaps.length)result.push('相似方向：'+overlaps.slice(0,3).join('、')+'；建议在训练室确认。');
    if(cfg.excludedSites.some(d=>currentProfile===d||currentProfile.endsWith('.'+d)))result.push('此网站也位于排除规则中：排除优先，专属手势暂时不生效。');
    $('#profileConflict').textContent=result.length?result.join(' '):'✓ 网站专属规则有效。未设置的手势继续继承全局。';
  }
  function countText(n){return Number(n||0).toLocaleString('zh-CN');}
  function fillUsageList(root,rows,empty){
    root.replaceChildren();
    if(!rows.length){const e=document.createElement('p');e.className='empty-copy';e.textContent=empty;root.append(e);return;}
    for(const row of rows){
      const div=document.createElement('div');div.className='insight-entry';
      const label=document.createElement('span');label.textContent=row.label;
      const count=document.createElement('strong');count.textContent=row.detail;
      div.append(label,count);root.append(div);
    }
  }
  function renderUsage(){
    $('#usageEnabled').checked=stats.enabled;
    const total=(stats.totals.gesture||0)+(stats.totals.drag||0)+(stats.totals.wheel||0);
    $('#usageStatus').textContent=stats.enabled
      ?'✓ 统计已开启 · 仅本地存储 · 总计 '+countText(total)+' 次成功操作。网站地址与文字内容均不记录。'
      :'统计已关闭，已有本地次数仍保留；开启后才会继续记录。';
    $('#usageGestureTotal').textContent=countText(stats.totals.gesture);
    $('#usageDragTotal').textContent=countText(stats.totals.drag);
    $('#usageWheelTotal').textContent=countText(stats.totals.wheel);
    const used=Object.entries(stats.gestures).filter(([key])=>MG.isValidGesture(key))
      .sort((a,b)=>b[1]-a[1]).slice(0,8).map(([key,n])=>({label:gestureTitle(key)+' · '+MG.keyToArrows(key),detail:countText(n)+' 次'}));
    fillUsageList($('#usageTop'),used,'暂无使用记录。启用统计并实际画几次手势，就能看到排序。');
    const enough=stats.totals.gesture>=20;
    const unused=Object.keys(cfg.gestures).filter(key=>!stats.gestures[key]).slice(0,8)
      .map(key=>({label:gestureTitle(key)+' · '+MG.ACTIONS[cfg.gestures[key]],detail:'0 次'}));
    fillUsageList($('#usageUnused'),enough?unused:[],enough?'你的手势都使用过了，暂时不用精简。':'至少完成 20 次手势操作后再给出闲置建议，避免新安装时误导。');
    const days=$('#usageDays');days.replaceChildren();
    const items=Array.from({length:14},(_,i)=>{const dt=new Date();dt.setHours(12,0,0,0);dt.setDate(dt.getDate()-(13-i));const date=[dt.getFullYear(),String(dt.getMonth()+1).padStart(2,'0'),String(dt.getDate()).padStart(2,'0')].join('-');return {date,n:stats.days[date]||0};});
    const max=Math.max(1,...items.map(v=>v.n));
    for(const {date,n} of items){
      const item=document.createElement('div');item.className='insight-day';item.title=date+'：'+n+' 次';
      const bar=document.createElement('span');bar.className='insight-day-bar';bar.style.height=Math.max(3,Math.round(n/max*70))+'px';bar.style.opacity=n?'.72':'.16';
      const label=document.createElement('small');label.textContent=date.slice(5);item.append(bar,label);days.append(item);
    }
  }
  async function refreshUsage(){stats=await MG.getUsage();renderUsage();}
  function renderSites() {
    $('#siteCountLabel').textContent=cfg.excludedSites.length+' 个';
    const area=$('#siteList');area.replaceChildren();
    $('#siteEmpty').hidden=cfg.excludedSites.length>0;
    for(const domain of cfg.excludedSites) {
      const row=document.createElement('div');row.className='site-item';
      const label=document.createElement('strong');label.textContent=domain+'（含子域名）';
      const btn=document.createElement('button');btn.type='button';btn.textContent='移除规则';btn.setAttribute('aria-label','移除 '+domain);
      btn.addEventListener('click',()=>{cfg.excludedSites=cfg.excludedSites.filter(x=>x!==domain);void persist();renderSites();updateSummary();showSnack('已移除 '+domain+' 的排除规则');});
      row.append(label,btn);area.append(row);
    }
  }
  function renderAll() {updateSummary();renderRows();renderSettings();renderSites();renderProfiles();renderEfficiency();updateTrainingTargets();updatePadHints();renderUsage();}

  function resizePad(pad,canvas) {
    if(pad.closest('[hidden]')) return;
    const rect=pad.getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    const ratio=devicePixelRatio||1;
    canvas.width=Math.round(rect.width*ratio);canvas.height=Math.round(rect.height*ratio);
    const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);
  }
  function selectedTrigger() {return cfg.settings.triggerMode;}
  function updatePadHints() {
    const mode=selectedTrigger();
    const label=MG.triggerText[mode]||'按住鼠标拖动';
    for(const id of ['practiceTriggerBadge','trainingTriggerBadge','recordTriggerBadge']) $('#'+id).textContent='跟随全局 · '+label;
    for(const id of ['practiceEmpty','trainingEmpty','recordEmpty']) {
      const hint=$('.pad-instruction',$('#'+id));
      if(hint)hint.textContent=label+'画出路径 · 松开识别（不会执行动作）';
    }
    // A change in the real trigger must cancel all in-progress tests.
    if(typeof practice!=='undefined')practice.reset();
    if(typeof training!=='undefined')training.reset();
    if(typeof recorder!=='undefined')recorder.reset();
  }
  function attachPad(pad,canvas,empty,onChange) {
    let drawing=false,rec=null,pointer=null,pressedButton=null;
    function reset() {if(pointer!==null && pad.hasPointerCapture?.(pointer))pad.releasePointerCapture(pointer);drawing=false;rec=null;pointer=null;pressedButton=null;resizePad(pad,canvas);empty.hidden=false;onChange(null,false,'reset');}
    function paint(points) {
      if(!canvas.width)resizePad(pad,canvas);
      const ctx=canvas.getContext('2d'),ratio=devicePixelRatio||1;
      ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);
      ctx.setTransform(ratio,0,0,ratio,0,0);
      if(points.length<2)return;
      ctx.strokeStyle=cfg.settings.trailColor;ctx.lineWidth=Math.max(3,cfg.settings.trailWidth);
      ctx.lineJoin='round';ctx.lineCap='round';ctx.beginPath();ctx.moveTo(points[0].x,points[0].y);
      for(let i=1;i<points.length;i++)ctx.lineTo(points[i].x,points[i].y);
      ctx.stroke();
    }
    const point=e=>{const box=pad.getBoundingClientRect();return {x:e.clientX-box.left,y:e.clientY-box.top};};
    const matches=e=>selectedTrigger()==='right'?e.button===2:selectedTrigger()==='leftShift'?e.button===0&&e.shiftKey:e.button===0;
    pad.addEventListener('contextmenu',e=>{if(selectedTrigger()==='right'){e.preventDefault();e.stopPropagation();}});
    pad.addEventListener('pointerdown',e=>{
      if(drawing || !matches(e))return;
      e.preventDefault();
      resizePad(pad,canvas);
      const p=point(e);
      drawing=true;pointer=e.pointerId;pressedButton=e.button;rec=new MG.Recognizer({minSegment:cfg.settings.minSegment});
      rec.reset(p.x,p.y);
      empty.hidden=true;paint(rec.points);onChange(null,true,'start');
      pad.setPointerCapture?.(e.pointerId);
    });
    pad.addEventListener('pointermove',e=>{
      if(!drawing || e.pointerId!==pointer)return;
      if(typeof e.buttons==='number' && !(e.buttons & (pressedButton===2?2:1))) {reset();return;}
      const p=point(e);rec.move(p.x,p.y);paint(rec.points);
      onChange(rec.previewKey,true,'move');
    });
    pad.addEventListener('pointerup',e=>{
      if(!drawing || e.pointerId!==pointer || e.button!==pressedButton)return;
      const p=point(e);rec.move(p.x,p.y);paint(rec.points);
      const key=rec.finish();drawing=false;pointer=null;pressedButton=null;
      onChange(key,false,'finish');
    });
    pad.addEventListener('pointercancel',()=>{if(drawing)reset();});
    window.addEventListener('keydown',e=>{if(e.key==='Escape' && drawing){reset();if(e.cancelable)e.preventDefault();e.stopPropagation();}},true);
    return {reset,resize:()=>resizePad(pad,canvas)};
  }

  function practiceChanged(key,live) {
    const suffix=key && cfg.gestures[key] ? ' · '+MG.ACTIONS[cfg.gestures[key]] : key?' · 未绑定':'';
    $('#practiceResult').textContent=key ? MG.keyToArrows(key)+suffix : live?'绘制中…':'等待绘制';
  }
  function recordChanged(key,live) {
    pendingKey=live?null:key;
    $('#recordResult').textContent=key ? MG.keyToArrows(key) : live?'绘制中…':'尚未识别 · 可以重画';
    $('#recordWarn').hidden=true;
    if(key&&!live&&cfg.gestures[key]) {
      $('#recordWarn').textContent='这个手势已经绑定「'+MG.ACTIONS[cfg.gestures[key]]+'」，保存后将替换原动作。';
      $('#recordWarn').hidden=false;
      if(!editingKey)$('#recordAction').value=cfg.gestures[key];
    }
    $('#saveRecorder').disabled=!pendingKey||!MG.isValidAction($('#recordAction').value);
  }
  const practice=attachPad($('#practicePad'),$('#practiceCanvas'),$('#practiceEmpty'),practiceChanged);
  const recorder=attachPad($('#recordPad'),$('#recordCanvas'),$('#recordEmpty'),recordChanged);
  function renderTrainingHistory() {
    const box=$('#trainingHistory');box.replaceChildren();
    if(!trainingLog.length){const span=document.createElement('span');span.textContent='还没有练习记录';box.append(span);return;}
    for(const row of trainingLog) {
      const div=document.createElement('div');div.className='training-history-row';
      const value=document.createElement('strong');value.textContent=row.key?MG.keyToArrows(row.key):'—';
      const label=document.createElement('span');label.textContent=row.detail;
      div.append(value,label);box.append(div);
    }
  }
  function trainingChanged(key,live,stage) {
    const action=key && cfg.gestures[key]?MG.ACTIONS[cfg.gestures[key]]:null;
    const target=$('#trainingTarget').value;
    if(live) {
      $('#trainingResult').textContent=key ? MG.keyToArrows(key)+(action?' · '+action:' · 尚未绑定'):'继续绘制…';
      $('#trainingAdvice').textContent=key?'这是当前方向预判，松开以后才是最终识别结果':'画到至少一个完整方向后才会出现预判';
      return;
    }
    if(stage==='reset') {$('#trainingResult').textContent='等待绘制';$('#trainingAdvice').textContent='可以先选择练习目标，也可以自由画。';return;}
    if(stage!=='finish')return;
    trainingAttempts++;
    const matched=!!(key && target && key===target);
    if(matched)trainingMatches++;
    const detail=!key?'未识别':target?(matched?'✓ 与目标匹配':'未匹配目标'):action?'已识别 · '+action:'已识别 · 未绑定';
    $('#trainingResult').textContent=key?MG.keyToArrows(key):'未识别';
    $('#trainingAdvice').textContent=detail+(target&&!matched?' · 目标是 '+MG.keyToArrows(target):'');
    $('#trainingCount').textContent=trainingAttempts+' 次';
    $('#trainingSuccess').textContent=trainingMatches+' 次';
    trainingLog.unshift({key,detail});trainingLog=trainingLog.slice(0,5);renderTrainingHistory();
  }
  const training=attachPad($('#trainingPad'),$('#trainingCanvas'),$('#trainingEmpty'),trainingChanged);
  function openRecorder(key=null) {
    editingKey=key;
    pendingKey=null;
    $('#recTitle').textContent=key?'重画已有手势':'画出你的新手势';
    $('#recHelp').textContent=key?'当前为 '+MG.keyToArrows(key)+'。画出新轨迹后，原来的方向绑定会被替换。':'按住鼠标画出路径，松开即可识别。绘制时不执行任何浏览器操作。';
    buildActionOptions($('#recordAction'),key?cfg.gestures[key]:'',!key);
    recorder.reset();
    $('#recordWarn').hidden=true;
    $('#saveRecorder').disabled=true;
    $('#recDialog').showModal();
    updatePadHints();recorder.resize();
  }
  function confirmAction(message) {
    $('#confirmText').textContent=message;
    $('#confirmDialog').returnValue='cancel';
    return new Promise(resolve=>{confirmResolve=resolve;$('#confirmDialog').showModal();});
  }

  // Wire once. Redraws above never duplicate listeners.
  $$('.nav-item').forEach(btn=>btn.addEventListener('click',()=>choosePage(btn.dataset.view)));
  $$('[data-goto]').forEach(btn=>btn.addEventListener('click',()=>choosePage(btn.dataset.goto)));
  $('#topSettings').addEventListener('click',()=>choosePage('preferences'));
  $('#quickEnabled').addEventListener('change',e=>{cfg.settings.enabled=e.target.checked;void persist();updateSummary();});
  $('#gestureSearch').addEventListener('input',renderRows);
  $$('[data-filter]').forEach(btn=>btn.addEventListener('click',()=>{
    filter=btn.dataset.filter;
    $$('[data-filter]').forEach(x=>{const on=x===btn;x.classList.toggle('selected',on);x.setAttribute('aria-pressed',on?'true':'false');});
    renderRows();
  }));
  $('#addGesture').addEventListener('click',()=>openRecorder());
  $('#emptyAdd').addEventListener('click',()=>openRecorder());
  $('#closeRecorder').addEventListener('click',()=>$('#recDialog').close());
  $('#cancelRecorder').addEventListener('click',()=>$('#recDialog').close());
  $('#retryRecorder').addEventListener('click',()=>recorder.reset());
  $('#clearPractice').addEventListener('click',()=>practice.reset());
  $('#trainingClear').addEventListener('click',()=>training.reset());
  $('#trainingTarget').addEventListener('change',()=>training.reset());
  $('#recordAction').addEventListener('change',()=>{$('#saveRecorder').disabled=!pendingKey||!MG.isValidAction($('#recordAction').value);});
  $('#saveRecorder').addEventListener('click',async()=>{
    if(!pendingKey||!MG.isValidGesture(pendingKey)||!MG.isValidAction($('#recordAction').value))return;
    const duplicate=!!cfg.gestures[pendingKey] && pendingKey!==editingKey;
    if(duplicate && !(await confirmAction('这个方向已经绑定「'+MG.ACTIONS[cfg.gestures[pendingKey]]+'」，确定替换吗？')))return;
    if(editingKey && editingKey!==pendingKey)delete cfg.gestures[editingKey];
    cfg.gestures[pendingKey]=$('#recordAction').value;
    void persist();renderRows();updateSummary();updateTrainingTargets();renderProfiles();
    $('#recDialog').close();showSnack('手势 '+MG.keyToArrows(pendingKey)+' 已保存');
  });
  $('#triggerMode').addEventListener('change',e=>{cfg.settings.triggerMode=e.target.value;updateTriggerHelp();updateSummary();updatePadHints();renderEfficiency();void persist();});
  for(const key of ['skipInteractive','confirmDestructive','showTrail','showTip','showFeedback','livePrediction'])
    $('#'+key).addEventListener('change',e=>{cfg.settings[key]=e.target.checked;void persist();});
  for(const key of ['trailWidth','minSegment','minDistance'])
    {
      $('#'+key).addEventListener('input',e=>{cfg.settings[key]=Number(e.target.value);$('#'+key+'Value').textContent=e.target.value+' px';});
      $('#'+key).addEventListener('change',()=>void persist());
    }
  $('#trailColor').addEventListener('input',e=>{cfg.settings.trailColor=e.target.value;});
  $('#trailColor').addEventListener('change',()=>void persist());
  $$('input[name="theme"]').forEach(x=>x.addEventListener('change',e=>{if(!e.target.checked)return;cfg.settings.theme=e.target.value;setTheme();void persist();}));
  themeQuery.addEventListener?.('change',()=>{if(cfg.settings.theme==='auto')setTheme();});
  $('#grantDownload').addEventListener('click',async()=>{
    try{
      const yes=await chrome.permissions.request({permissions:['downloads']});
      $('#downloadPermissionState').textContent=yes?'✓ 已授权保存图片':'未授权：其他超级拖拽功能不受影响';
    }catch(err){$('#downloadPermissionState').textContent='权限申请失败：'+(err?.message||'未知错误');}
  });
  $('#superDragEnabled').addEventListener('change',e=>{cfg.superDrag.enabled=e.target.checked;void persist();});
  $('#wheelTabsEnabled').addEventListener('change',e=>{cfg.wheelTabs.enabled=e.target.checked;void persist();});
  $('#wheelReverse').addEventListener('change',e=>{cfg.wheelTabs.reverse=e.target.checked;void persist();});
  $('#searchEngine').addEventListener('change',e=>{cfg.superDrag.searchEngine=e.target.value;void persist();});
  $('#dragThreshold').addEventListener('input',e=>{cfg.superDrag.threshold=Number(e.target.value);$('#dragThresholdValue').textContent=e.target.value+' px';});
  $('#dragThreshold').addEventListener('change',()=>void persist());
  $('#dragMappings').addEventListener('change',e=>{
    const el=e.target,kind=el?.dataset?.kind,direction=el?.dataset?.direction;
    if(!kind||!direction||!MG.DRAG_KINDS.includes(kind)||!MG.DRAG_DIRECTIONS.includes(direction))return;
    if(!Object.hasOwn(MG.DRAG_ACTIONS[kind],el.value))return;
    cfg.superDrag.mappings[kind][direction]=el.value;
    void persist();showSnack('拖拽动作已更新');
  });
  $('#siteForm').addEventListener('submit',e=>{
    e.preventDefault();$('#siteError').hidden=true;
    const domain=MG.normalizeDomain($('#siteInput').value);
    if(!domain){$('#siteError').textContent='请输入有效的域名，例如 figma.com';$('#siteError').hidden=false;return;}
    if(cfg.excludedSites.includes(domain)) {$('#siteError').textContent='这个网站已经在排除列表中';$('#siteError').hidden=false;return;}
    cfg.excludedSites.push(domain);$('#siteInput').value='';void persist();renderSites();updateSummary();showSnack('已排除 '+domain);
  });
  $('#profileForm').addEventListener('submit',e=>{
    e.preventDefault();$('#profileError').hidden=true;
    const domain=MG.normalizeDomain($('#profileDomain').value);
    if(!domain){$('#profileError').textContent='请输入有效域名';$('#profileError').hidden=false;return;}
    if(Object.hasOwn(cfg.siteProfiles,domain)){$('#profileError').textContent='网站配置已存在，请在下方编辑';$('#profileError').hidden=false;currentProfile=domain;renderProfiles();return;}
    if(Object.keys(cfg.siteProfiles).length>=MG.MAX_SITE_PROFILES){$('#profileError').textContent='最多配置 '+MG.MAX_SITE_PROFILES+' 个网站';$('#profileError').hidden=false;return;}
    cfg.siteProfiles[domain]={gestures:{}};currentProfile=domain;$('#profileDomain').value='';void persist();renderProfiles();showSnack('已创建 '+domain+' 的专属配置');
  });
  $('#profileSelect').addEventListener('change',e=>{currentProfile=e.target.value;renderProfiles();});
  $('#profileAddForm').addEventListener('submit',e=>{
    e.preventDefault();if(!currentProfile)return;
    const key=$('#profileAddKey').value.trim().toUpperCase().replace(/\s+/g,'');
    if(!MG.isValidGesture(key)) {showSnack('方向代码无效：例如 L、D>R、CW');return;}
    const gestures=cfg.siteProfiles[currentProfile].gestures;
    if(!Object.hasOwn(gestures,key) && Object.keys(gestures).length>=MG.MAX_SITE_OVERRIDES){showSnack('单个网站最多覆盖 '+MG.MAX_SITE_OVERRIDES+' 个方向');return;}
    gestures[key]=Object.hasOwn(cfg.gestures,key)?cfg.gestures[key]:'none';
    $('#profileAddKey').value='';void persist();renderProfiles();showSnack('已添加方向，请从下拉框选择动作');
  });
  $('#removeProfile').addEventListener('click',async()=>{
    if(!currentProfile||!(await confirmAction('确定删除 '+currentProfile+' 的全部专属规则吗？全局手势不会受影响。')))return;
    delete cfg.siteProfiles[currentProfile];currentProfile='';await persist();renderProfiles();showSnack('网站配置已删除');
  });
  $('#usageEnabled').addEventListener('change',async e=>{
    const enabled=e.target.checked;
    e.target.disabled=true;
    try {stats=await MG.enableUsage(enabled);renderUsage();showSnack(enabled?'已开启本地计数':'已暂停本地计数');}
    catch(err){showSnack('统计设置保存失败：'+err.message);await refreshUsage();}
    finally{e.target.disabled=false;}
  });
  $('#usageClear').addEventListener('click',async()=>{
    if(!(await confirmAction('确定清空本机全部使用次数吗？此操作无法撤销，但不会删除手势配置。')))return;
    try{stats=await MG.clearUsage();renderUsage();showSnack('已清空本地统计');}
    catch(err){showSnack('清空失败：'+err.message);}
  });
  $('#exportConfig').addEventListener('click',()=>{
    const {schemaVersion,settings,gestures,excludedSites,siteProfiles,superDrag,wheelTabs}=cfg;
    const blob=new Blob([JSON.stringify({schemaVersion,settings,gestures,excludedSites,siteProfiles,superDrag,wheelTabs},null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='gestureflow-backup.json';document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);showSnack('配置已导出');
  });
  $('#importConfig').addEventListener('click',()=>$('#importFile').click());
  $('#importFile').addEventListener('change',async e=>{
    const file=e.target.files?.[0];if(!file)return;
    e.target.value='';
    try {
      if(file.size>1024*1024)throw Error('配置文件不能超过 1 MB');
      const incoming=MG.normalizeConfig(JSON.parse(await file.text()),true);
      if(!(await confirmAction('导入会替换当前的手势、偏好设置和网站规则。确定继续吗？')))return;
      cfg=incoming;currentProfile='';await persist();renderAll();showSnack('导入成功，已更新所有设置');
    }catch(err){showSnack('导入失败：'+(err?.message||'无效的配置文件'));}
  });
  $('#resetConfig').addEventListener('click',async()=>{
    if(!(await confirmAction('这将清除自定义手势与网站规则，并恢复所有默认值。建议先导出备份。')))return;
    cfg=MG.normalizeConfig(null);currentProfile='';await persist();renderAll();practice.reset();showSnack('已恢复默认设置（本地使用统计保留）');
  });
  $('#cancelConfirm').addEventListener('click',()=>$('#confirmDialog').close('cancel'));
  $('#acceptConfirm').addEventListener('click',()=>$('#confirmDialog').close('accept'));
  $('#confirmDialog').addEventListener('close',()=>{if(confirmResolve){confirmResolve($('#confirmDialog').returnValue==='accept');confirmResolve=null;}});
  $('#snackClose').addEventListener('click',()=>{$('#snackbar').hidden=true;deleted=null;clearTimeout(snackTimer);});
  $('#snackUndo').addEventListener('click',()=>{
    if(!deleted)return;
    cfg.gestures[deleted.key]=deleted.action;void persist();renderRows();updateSummary();updateTrainingTargets();renderProfiles();
    $('#snackbar').hidden=true;deleted=null;clearTimeout(snackTimer);
  });
  $('#runDiagnostics').addEventListener('click',async()=>{
    const lines=[];
    try {const res=await chrome.runtime.sendMessage({type:'ping'});lines.push(res?.ok?'✓ 后台服务正常':'✕ 后台无响应');}
    catch{lines.push('✕ 无法连接后台服务');}
    try {
      await chrome.storage.local.get(MG.STORAGE_KEY);lines.push('✓ 本地存储可用');
    }catch{lines.push('✕ 本地存储不可用');}
    try {
      const tabs=await chrome.tabs.query({currentWindow:true});
      const candidate=tabs.find(t=>t.active && /^https?:/.test(t.url||'')) || tabs.find(t=>/^https?:/.test(t.url||''));
      if(!candidate)lines.push('! 没有可以测试的普通网页标签页');
      else {
        const res=await chrome.tabs.sendMessage(candidate.id,{type:'ping'});
        if(res?.ok && res.version!==MG.VERSION)lines.push('! 该网页仍运行旧版脚本，请刷新标签页');
        else lines.push(res?.ok?`✓ 页面脚本正常（${candidate.title||candidate.url}）`:'✕ 页面脚本未响应');
        if(res?.ok)lines.push('  最近状态：'+(res.lastActivity?.detail||'暂未记录')+'；触发方式：'+(MG.triggerText[res.triggerMode]||'未知'));
      }
    }catch {lines.push('! 无法检查网页脚本；请在普通网页刷新重试');}
    $('#diagResults').textContent=lines.join('\n');
  });
  $('#reinjectAll').addEventListener('click',async()=>{
    $('#diagResults').textContent='正在尝试修复已打开的普通标签页…';
    try {
      const res=await chrome.runtime.sendMessage({type:'reinject'});
      $('#diagResults').textContent=res?.ok?`✓ 已注入 ${res.injected} 个标签页；跳过 ${res.skipped} 个受限页面`:'✕ '+(res?.error||'修复失败');
    }catch(err){$('#diagResults').textContent='✕ 无法重新注入：'+err.message;}
  });

  (async()=>{
    try {cfg=await MG.loadConfig();setStatus('✓ 配置已加载');}
    catch(err){cfg=MG.normalizeConfig(null);setStatus('⚠ 无法读取配置',true);}
    stats=await MG.getUsage();renderAll();
    choosePage(names[location.hash.slice(1)] ? location.hash.slice(1) : 'overview');
  })();
})();
