/* Local-first, conflict-aware sync mirror. Explicit empty mappings stay empty. */
(() => {
  const MG = globalThis.MG = globalThis.MG || {};
  const own = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
  const isObject = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
  const num = (v,min,max,fall) => (typeof v==='number' || (typeof v==='string' && v.trim()!=='')) && Number.isFinite(Number(v)) ? Math.min(max,Math.max(min,Number(v))) : fall;
  const checkNum = (strict,key,value) => { if (strict && (typeof value!=='number' || !Number.isFinite(value))) throw Error('设置值无效：' + key); };
  let lastStamp = 0;

  function normalize(raw, strict = false) {
    if (strict && (!isObject(raw) || !isObject(raw.gestures) || !isObject(raw.settings))) throw Error('配置需包含 settings 和 gestures 对象');
    const source = isObject(raw) ? raw : {};
    const originSettings = isObject(source.settings) ? source.settings : {};
    const settings = { ...MG.DEFAULT_SETTINGS };
    for (const key of Object.keys(settings)) {
      if (!own(originSettings,key)) continue;
      const value = originSettings[key];
      if (['enabled','showTrail','showTip','showFeedback','livePrediction','skipInteractive','confirmDestructive'].includes(key)) {
        if (strict && typeof value !== 'boolean') throw Error('设置类型错误：' + key);
        if (typeof value === 'boolean') settings[key] = value;
      } else if (key === 'triggerMode' && ['left','leftShift','right'].includes(value)) settings[key] = value;
      else if (key === 'theme' && ['auto','light','dark'].includes(value)) settings[key] = value;
      else if (key === 'trailColor' && typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) settings[key] = value;
      else if (key === 'trailWidth') { checkNum(strict,key,value); settings[key] = num(value,1,10,MG.DEFAULT_SETTINGS.trailWidth); }
      else if (key === 'minSegment') { checkNum(strict,key,value); settings[key] = num(value,15,120,MG.DEFAULT_SETTINGS.minSegment); }
      else if (key === 'minDistance') { checkNum(strict,key,value); settings[key] = num(value,5,40,MG.DEFAULT_SETTINGS.minDistance); }
      else if (strict) throw Error('设置值无效：' + key);
    }
    if (strict && Object.keys(source.gestures).length > 100) throw Error('手势条目过多');
    const from = own(source,'gestures') && isObject(source.gestures) ? source.gestures : MG.DEFAULT_GESTURES;
    const gestures = {};
    for (const [key,action] of Object.entries(from)) {
      if (action === 'none' && MG.isValidGesture(key)) continue; // V1 allowed 'none' = unbound
      if (!MG.isValidGesture(key) || !MG.isValidAction(action)) {
        if (strict) throw Error('不支持的手势或动作：' + key);
        continue;
      }
      gestures[key] = action;
    }
    if (strict && !Array.isArray(source.excludedSites) && own(source,'excludedSites')) throw Error('网站排除列表格式错误');
    const excludedSites = [];
    for (const entry of (Array.isArray(source.excludedSites) ? source.excludedSites : [])) {
      const normalized = MG.normalizeDomain(entry);
      if (strict && !normalized) throw Error('无效的网站域名：' + String(entry).slice(0,50));
      if (normalized && !excludedSites.includes(normalized) && excludedSites.length < 300) excludedSites.push(normalized);
    }
    const rawDrag=isObject(source.superDrag)?source.superDrag:{};
    if(strict && own(source,'superDrag') && !isObject(source.superDrag))throw Error('超级拖拽设置格式错误');
    const mappings={};
    for(const kind of MG.DRAG_KINDS){
      mappings[kind]={};
      const current=isObject(rawDrag.mappings) && isObject(rawDrag.mappings[kind])?rawDrag.mappings[kind]:{};
      for(const direction of MG.DRAG_DIRECTIONS){
        const candidate=own(current,direction)?current[direction]:MG.DEFAULT_DRAG.mappings[kind][direction];
        if(!Object.hasOwn(MG.DRAG_ACTIONS[kind],candidate)){
          if(strict)throw Error('无效的超级拖拽动作：'+kind+'/'+direction);
          mappings[kind][direction]=MG.DEFAULT_DRAG.mappings[kind][direction];
        }else mappings[kind][direction]=candidate;
      }
    }
    const superDrag={
      enabled:typeof rawDrag.enabled==='boolean'?rawDrag.enabled:MG.DEFAULT_DRAG.enabled,
      threshold:num(rawDrag.threshold,18,120,MG.DEFAULT_DRAG.threshold),
      searchEngine:Object.hasOwn(MG.SEARCH_ENGINES,rawDrag.searchEngine)?rawDrag.searchEngine:'google',
      mappings
    };
    if(strict && own(rawDrag,'enabled')&&typeof rawDrag.enabled!=='boolean')throw Error('超级拖拽开关类型错误');
    if(strict && own(rawDrag,'threshold')) checkNum(true,'superDrag.threshold',rawDrag.threshold);
    if(strict && own(rawDrag,'searchEngine')&&!Object.hasOwn(MG.SEARCH_ENGINES,rawDrag.searchEngine))throw Error('搜索引擎无效');
    const rawWheel=isObject(source.wheelTabs)?source.wheelTabs:{};
    if(strict && own(source,'wheelTabs')&&!isObject(source.wheelTabs))throw Error('滚轮手势设置格式错误');
    const wheelTabs={enabled:typeof rawWheel.enabled==='boolean'?rawWheel.enabled:false,
      reverse:typeof rawWheel.reverse==='boolean'?rawWheel.reverse:false};
    if(strict && Object.keys(rawWheel).some(k=>['enabled','reverse'].includes(k)&&typeof rawWheel[k]!=='boolean'))throw Error('滚轮设置类型错误');
    const inputProfiles = isObject(source.siteProfiles) ? source.siteProfiles : {};
    if(strict && own(source,'siteProfiles') && !isObject(source.siteProfiles))throw Error('网站专属规则格式错误');
    if(strict && Object.keys(inputProfiles).length>MG.MAX_SITE_PROFILES)throw Error('网站专属规则过多');
    const siteProfiles={};
    for(const [rawDomain, profile] of Object.entries(inputProfiles)){
      const domain=MG.normalizeDomain(rawDomain);
      if(!domain || !isObject(profile) || !isObject(profile.gestures)){
        if(strict)throw Error('网站专属配置无效：'+String(rawDomain).slice(0,70));
        continue;
      }
      const entries=Object.entries(profile.gestures);
      if(strict && entries.length>MG.MAX_SITE_OVERRIDES)throw Error('单个网站配置过多：'+domain);
      const overrides={};
      for(const [key,action] of entries){
        if(!MG.isValidGesture(key) || !(action==='none'||MG.isValidAction(action))){
          if(strict)throw Error('网站动作无效：'+domain+' / '+key);
          continue;
        }
        if(Object.keys(overrides).length<MG.MAX_SITE_OVERRIDES)overrides[key]=action;
      }
      if(!siteProfiles[domain] && Object.keys(siteProfiles).length>=MG.MAX_SITE_PROFILES)break;
      siteProfiles[domain]={gestures:overrides};
    }
    return {schemaVersion:MG.SCHEMA_VERSION,settings,gestures,excludedSites,siteProfiles,superDrag,wheelTabs,
      _updatedAt:Math.max(0,Number(source._updatedAt)||0)};
  }

  async function read(area) {
    try { const result = await chrome.storage[area].get(MG.STORAGE_KEY); return result[MG.STORAGE_KEY] || null; }
    catch (err) { console.warn('[GestureFlow] ' + area + ' unavailable',err); return null; }
  }

  async function loadConfig() {
    const [local,sync] = await Promise.all([read('local'), read('sync')]);
    // Old backups without a timestamp are still supported. Local wins a tie.
    const chosen = local && sync ? ((Number(sync._updatedAt)||0) > (Number(local._updatedAt)||0) ? sync : local) : (local || sync);
    const config = normalize(chosen);
    lastStamp = Math.max(lastStamp,config._updatedAt);
    return config;
  }

  // Always write a durable local copy first. Sync is a best-effort replica;
  // a failed sync cannot roll back local, and loads compare update timestamps.
  async function saveConfig(input) {
    const config = normalize(input,true);
    config._updatedAt = lastStamp = Math.max(Date.now(),lastStamp+1);
    await chrome.storage.local.set({[MG.STORAGE_KEY]:config});
    let synced = false;
    try { await chrome.storage.sync.set({[MG.STORAGE_KEY]:config}); synced = true; }
    catch (err) { console.warn('[GestureFlow] sync mirror unavailable',err); }
    return {config,synced};
  }
  MG.normalizeConfig = normalize;
  MG.loadConfig = loadConfig;
  MG.saveConfig = saveConfig;
})();
