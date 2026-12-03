/* Shared pure data / helpers. Loaded by worker, content script and settings. */
(() => {
  const MG = globalThis.MG = globalThis.MG || {};
  MG.DIRS = ['U','UR','R','DR','D','DL','L','UL'];
  MG.DIR_LABELS = { U:'↑', UR:'↗', R:'→', DR:'↘', D:'↓', DL:'↙', L:'←', UL:'↖' };
  MG.CIRCLE_LABELS = { CW:'顺时针圆圈', CCW:'逆时针圆圈' };
  MG.DEFAULT_GESTURES = {
    L:'back', R:'forward', U:'scrollUp', D:'scrollDown',
    UR:'scrollTop', DR:'scrollBottom', DL:'newTab', UL:'switchLeftTab',
    'D>R':'closeTab', 'L>U':'reopenTab', 'D>U':'scrollTop'
  };
  MG.DEFAULT_SETTINGS = {
    enabled:true,
    triggerMode:'left', // V1-compatible; switch to Shift+left or right if preferred
    showTrail:true, showTip:true, showFeedback:true, livePrediction:true,
    trailColor:'#5b72ff', trailWidth:4,
    minSegment:40, minDistance:10,
    skipInteractive:true, confirmDestructive:true,
    theme:'auto'
  };
  // Optional efficiency tools are OFF by default to preserve the verified V2.2.2 behavior.
  // Super drag listens to native HTML drag events; it never hijacks ordinary clicks.
  MG.DRAG_DIRECTIONS = ['U','R','D','L'];
  MG.DRAG_KINDS = ['text','link','image'];
  MG.DRAG_ACTIONS = {
    text:{none:'不执行',searchText:'搜索所选文字',copyText:'复制文字'},
    link:{none:'不执行',openLinkBg:'后台打开链接',openLinkFg:'前台打开链接',copyLink:'复制链接地址'},
    image:{none:'不执行',openImageBg:'后台打开原图',openImageFg:'前台打开原图',copyImageUrl:'复制图片地址',saveImage:'保存原图'}
  };
  MG.DEFAULT_DRAG = {
    enabled:false,threshold:36,searchEngine:'google',
    mappings:{
      text:{U:'none',R:'searchText',D:'none',L:'copyText'},
      link:{U:'none',R:'openLinkBg',D:'none',L:'copyLink'},
      image:{U:'none',R:'openImageBg',D:'saveImage',L:'copyImageUrl'}
    }
  };
  MG.DEFAULT_WHEEL = {enabled:false,reverse:false};
  MG.SEARCH_ENGINES = {google:'Google',bing:'Bing',duckduckgo:'DuckDuckGo',baidu:'百度'};
  MG.DRAG_KIND_LABELS = {text:'选中文字',link:'网页链接',image:'网页图片'};
  MG.ACTIONS = {
    back:'后退', forward:'前进', reload:'刷新页面', hardReload:'强制刷新',
    stopLoading:'停止加载', newTab:'新建标签页', closeTab:'关闭当前标签页',
    closeOtherTabs:'关闭其他标签页', reopenTab:'恢复关闭的标签页',
    switchLeftTab:'切换到左侧标签', switchRightTab:'切换到右侧标签',
    moveTabLeft:'标签页左移', scrollUp:'页面向上滚动', scrollDown:'页面向下滚动',
    scrollTop:'滚动到页面顶部', scrollBottom:'滚动到页面底部',
    zoomIn:'页面放大', zoomOut:'页面缩小', copyUrl:'复制当前网址',
    openOptions:'打开设置'
  };
  MG.ACTION_GROUPS = {
    '浏览导航':['back','forward','reload','hardReload','stopLoading'],
    '标签管理':['newTab','closeTab','closeOtherTabs','reopenTab','switchLeftTab','switchRightTab','moveTabLeft'],
    '页面操作':['scrollUp','scrollDown','scrollTop','scrollBottom','zoomIn','zoomOut','copyUrl'],
    '其他':['openOptions']
  };
  MG.STORAGE_KEY = 'mgConfig'; // Legacy backups use the same key/shape.
  MG.SCHEMA_VERSION = 5;
  MG.VERSION = '2.4.0';
  MG.USAGE_KEY = 'mgUsageStats';
  MG.MAX_SITE_PROFILES = 24;
  MG.MAX_SITE_OVERRIDES = 24;
  const DIR = '(?:U|UR|R|DR|D|DL|L|UL)';
  MG.GESTURE_RE = new RegExp('^(?:CW|CCW|' + DIR + '(?:>' + DIR + '){0,3})$');
  MG.isValidGesture = (key) => typeof key === 'string' && MG.GESTURE_RE.test(key);
  MG.isValidAction = (action) => Object.hasOwn(MG.ACTIONS, action);
  MG.triggerText = {left:'按住左键拖动', leftShift:'Shift + 左键拖动', right:'按住右键拖动'};
  MG.isExcluded = (hostname, domains) => {
    const host = String(hostname || '').toLowerCase();
    return Array.isArray(domains) && domains.some((item) =>
      typeof item === 'string' && (host === item || host.endsWith('.' + item)));
  };
  MG.resolveGesture = (config,hostname,key) => {
    let result = config.gestures?.[key] || null;
    const host = String(hostname||'').toLowerCase();
    const rules = config.siteProfiles || {};
    // Broad rules are applied first; the most specific matching domain wins.
    const matches = Object.keys(rules).filter(d=>host===d || host.endsWith('.'+d)).sort((a,b)=>a.length-b.length);
    for(const domain of matches){
      const gestures = rules[domain]?.gestures;
      if(gestures && Object.hasOwn(gestures,key))result=gestures[key]==='none'?null:gestures[key];
    }
    return result;
  };
  MG.profileForHost = (config,hostname) => {
    const host = String(hostname || '').toLowerCase();
    return Object.keys(config.siteProfiles||{}).filter(d=>host===d || host.endsWith('.'+d)).sort((a,b)=>b.length-a.length)[0]||null;
  };
  MG.normalizeDomain = (value) => {
    let input = String(value || '').trim().toLowerCase();
    if (!input) return null;
    if (/^https?:\/\//.test(input)) {
      try { input = new URL(input).hostname; } catch { return null; }
    }
    input = input.replace(/^\*\./, '').replace(/\.$/, '');
    if (!/^(?=.{1,253}$)[a-z\d-]+(?:\.[a-z\d-]+)*$/.test(input) || input.startsWith('-') || input.endsWith('-')) return null;
    return input;
  };
})();
