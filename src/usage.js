/* Opt-in, local-only aggregate usage counters. No URLs, page titles, text or timestamps per action. */
(() => {
  const MG = globalThis.MG;
  let pending = Promise.resolve();
  const DAY_MS=86400000;
  const limitedCount=v=>Number.isSafeInteger(v)&&v>=0?Math.min(v,99999999):0;
  const validKey=(kind,key)=>kind==='gesture'?MG.isValidGesture(key):kind==='drag'?/^(?:text|link|image):[URDL]$/.test(key):kind==='wheel'?['left','right'].includes(key):false;
  const isoDay=(date)=>{const d=new Date(date);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
  function emptyStats(){return {schemaVersion:1,enabled:false,startedAt:0,totals:{gesture:0,drag:0,wheel:0},gestures:{},drags:{},wheels:{},days:{}};}
  function cleanMap(obj,allowed){
    const result={};
    if(obj&&typeof obj==='object'&&!Array.isArray(obj))for(const [key,value] of Object.entries(obj)){
      if(allowed(key) && limitedCount(value)>0)result[key]=limitedCount(value);
    }
    return result;
  }
  function normalizeStats(raw){
    const v=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};
    const totals=v.totals||{};
    const oldest=isoDay(Date.now()-29*DAY_MS);
    return {schemaVersion:1,enabled:v.enabled===true,startedAt:Number.isFinite(v.startedAt)&&v.startedAt>0?v.startedAt:0,
      totals:{gesture:limitedCount(totals.gesture),drag:limitedCount(totals.drag),wheel:limitedCount(totals.wheel)},
      gestures:cleanMap(v.gestures,k=>MG.isValidGesture(k)),drags:cleanMap(v.drags,k=>validKey('drag',k)),
      wheels:cleanMap(v.wheels,k=>validKey('wheel',k)),
      days:cleanMap(v.days,k=>/^\d{4}-\d{2}-\d{2}$/.test(k)&&k>=oldest&&k<=isoDay(Date.now()))};
  }
  async function getUsage(){
    try {const record=await chrome.storage.local.get(MG.USAGE_KEY);return normalizeStats(record[MG.USAGE_KEY]);}
    catch(err){console.warn('[GestureFlow] local statistics unavailable',err);return emptyStats();}
  }
  // Serialize read-modify-write so parallel gestures cannot overwrite each other's counts.
  function modify(fn){
    const work=pending.catch(()=>{}).then(async()=>{
      const data=await getUsage();
      const changed=fn(data);
      if(changed!==false)await chrome.storage.local.set({[MG.USAGE_KEY]:data});
      return data;
    });
    pending=work.catch(err=>{console.warn('[GestureFlow] cannot save local usage',err);});
    return work;
  }
  async function recordUsage({kind,key}){
    if(!validKey(kind,key))return false;
    try{
      let didRecord=false;
      await modify(stats=>{
        if(!stats.enabled)return false;
        const field={gesture:'gestures',drag:'drags',wheel:'wheels'}[kind];
        const day=isoDay(Date.now());
        stats.totals[kind]=limitedCount(stats.totals[kind]+1);
        stats[field][key]=limitedCount((stats[field][key]||0)+1);
        stats.days[day]=limitedCount((stats.days[day]||0)+1);
        if(!stats.startedAt)stats.startedAt=Date.now();
        didRecord=true;
      });
      return didRecord;
    }catch{return false;} // Statistics must never break browser actions.
  }
  const enableUsage=enabled=>modify(s=>{s.enabled=Boolean(enabled);if(enabled && !s.startedAt)s.startedAt=Date.now();});
  const clearUsage=()=>modify(s=>{const enabled=s.enabled;Object.assign(s,emptyStats(),{enabled,startedAt:enabled?Date.now():0});});
  Object.assign(MG,{emptyUsageStats:emptyStats,normalizeUsageStats:normalizeStats,getUsage,recordUsage,enableUsage,clearUsage});
})();
