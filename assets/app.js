'use strict';
(function () {
  // ---------- 對照表 ----------
  var TZ = 'Asia/Taipei';
  var STAGES = [
    ['interested', '有興趣'], ['quoting', '詢價中'], ['preparing', '備標中'],
    ['submitted', '已投標'], ['awaiting', '待開標'], ['won', '得標'], ['lost', '未得標']
  ];
  var STAGE_LABEL = {};
  STAGES.forEach(function (s) { STAGE_LABEL[s[0]] = s[1]; });
  var BUCKET = { tender: '招標中', inquiry: '公開徵求', preview: '公開閱覽', closed_pending: '已截止待結果', awarded: '已決標', failed: '無法決標' };
  var BUCKET_ORDER = ['tender', 'inquiry', 'preview', 'closed_pending', 'awarded', 'failed'];
  var CAT = { valve: '閥', pipe: '鋼管', fitting: '管配件', other: '其他' };
  var CAT_ORDER = ['valve', 'pipe', 'fitting', 'other', null];
  var NOTICE = { formal: '正式招標', inquiry: '公開徵求', preview: '公開閱覽', result: '結果公告', award: '決標公告' };
  var EXCL = { user: '人工排除', out_of_scope: '範圍外', below_threshold: '低於門檻' };
  var REL = { inquiry_of: '對應的徵求案', tender_of: '對應的正式招標', retender_of: '前次流標或廢標' };
  var VERIFY = { official: ['公告', 'v-ok'], local: ['初篩待核', 'v-warn'], guess: ['推測', 'v-guess'] };
  var FIELD_LABEL = {
    deadline: '截止日', budget: '預算', notice_version: '公告版本', version: '公告版本', published_at: '公告日', title: '案名',
    notice_type: '公告類型', attachments: '附件', opening_at: '開標日', agency: '機關', case_no: '案號', bucket: '狀態',
    category: '類別', quantity: '數量', key_spec: '主要規範', origin_limit: '產地限制', qualification: '投標資格',
    result_kind: '結果類型', result_text: '結果說明', failed_count: '流標次數', retender: '續招', source_url: '來源連結'
  };
  var H = 3600 * 1000, D = 24 * H;

  var DATA = null, ALL = [], ACTIVE = [], EXCLUDED = [], NOW = new Date();
  var rendered = {};

  // ---------- 工具 ----------
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    append(el, Array.prototype.slice.call(arguments, 2));
    return el;
  }
  function append(el, kids) {
    kids.forEach(function (k) {
      if (k == null || k === false) return;
      if (Array.isArray(k)) append(el, k);
      else el.append(k instanceof Node ? k : String(k));
    });
  }
  var SVGNS = 'http://www.w3.org/2000/svg';
  function s(tag, attrs, text) {
    var el = document.createElementNS(SVGNS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { if (attrs[k] != null) el.setAttribute(k, attrs[k]); });
    if (text != null) el.textContent = String(text);
    return el;
  }
  function pd(v) {
    if (!v) return null;
    var d = new Date(String(v).replace(/(\.\d{3})\d+/, '$1'));
    return isNaN(d.getTime()) ? null : d;
  }
  var fDate = new Intl.DateTimeFormat('zh-TW', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  var fDT = new Intl.DateTimeFormat('zh-TW', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  var fKey = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  var fWd = new Intl.DateTimeFormat('zh-TW', { timeZone: TZ, weekday: 'short' });
  function dayKey(d) { return d ? fKey.format(d) : null; }
  var fMD = new Intl.DateTimeFormat('zh-TW', { timeZone: TZ, month: 'numeric', day: 'numeric' });
  function fmtDate(d) { return d ? fDate.format(d) : null; }
  function fmtMD(d) { return d ? fMD.format(d) : null; }
  function fmtDT(d) { return d ? fDT.format(d) : null; }
  function money(n) { return (typeof n === 'number' && isFinite(n)) ? n.toLocaleString('zh-TW') + ' 元' : null; }
  function moneyShort(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '預算未公告';
    if (n >= 1e8) return (n / 1e8).toFixed(2) + ' 億元';
    if (n >= 1e4) return Math.round(n / 1e4).toLocaleString('zh-TW') + ' 萬元';
    return n.toLocaleString('zh-TW') + ' 元';
  }
  // 空值狀態：依 budget_status／deadline_status 顯示「未公告」或「未取得」；欄位缺少或代碼不明時保守顯示「未取得」
  var ST_NONE = ['not_published', 'not_announced', 'unpublished', 'not_disclosed', 'not_listed', 'none', 'absent', 'official_none', '未公告'];
  function statusText(st) {
    if (typeof st !== 'string' || !st) return '未取得';
    var k = st.trim().toLowerCase();
    if (ST_NONE.indexOf(k) >= 0 || st.indexOf('未公告') >= 0) return '未公告';
    return '未取得';
  }
  function budgetEmpty(c) { return statusText(c.budget_status); }
  function deadlineEmpty(c) { return statusText(c.deadline_status); }
  function budgetShort(c) {
    var n = c.budget;
    if (typeof n !== 'number' || !isFinite(n)) return '預算' + budgetEmpty(c);
    if (n >= 1e8) return '預算 ' + (n / 1e8).toFixed(2) + ' 億';
    if (n >= 1e4) return '預算 ' + Math.round(n / 1e4).toLocaleString('zh-TW') + ' 萬';
    return '預算 ' + n.toLocaleString('zh-TW') + ' 元';
  }
  function txt(v, fb) { return (v == null || v === '') ? fb : String(v); }
  function caseName(c) { return txt(c.title, '（案名未載）'); }
  function remainInfo(c) {
    if (!c._dl) return { text: '截止' + deadlineEmpty(c), cls: '' };
    var ms = c._dl - NOW;
    if (ms <= 0) return { text: '已截止', cls: '' };
    var hours = Math.floor(ms / H), days = Math.floor(ms / D);
    var t = days >= 1 ? '剩 ' + days + ' 天 ' + (hours - days * 24) + ' 小時' : '剩 ' + (hours ? hours + '時' : '') + Math.floor((ms % H) / 60000) + '分';
    if (ms <= 48 * H) return { text: t, cls: 'urgent', badge: '48小時內' };
    if (ms <= 7 * D) return { text: t, cls: 'soon', badge: '7天內' };
    return { text: t, cls: '' };
  }
  function changeTags(c) {
    if (c.change_flag === 'new') return [h('span', { class: 'badge b-blue' }, '新')];
    if (c.change_flag === 'new_backlog') return [h('span', { class: 'badge b-gray' }, '新納入')];
    if (c.change_flag === 'changed') {
      var f = Array.isArray(c.changed_fields) ? c.changed_fields.filter(Boolean) : [];
      var names = f.map(function (k) { return FIELD_LABEL[k]; }).filter(Boolean)
        .filter(function (n, i, arr) { return arr.indexOf(n) === i; });
      return [h('span', { class: 'badge b-violet' }, '變更' + (names.length ? '：' + names.join('、') : ''))];
    }
    return [];
  }
  // 首頁只顯示招標中、公開徵求，以及看板上有進度階段的案件
  function onHome(c) { return c.bucket === 'tender' || c.bucket === 'inquiry' || !!c.stage; }
  function isOpenNow(c) { return (c.bucket === 'tender' || c.bucket === 'inquiry') && c._dl && c._dl > NOW; }
  function vtag(c, field) {
    var v = c.verify && c.verify[field];
    if(v==='official')return null;
    var m = v && VERIFY[v];
    return m ? h('span', { class: 'v ' + m[1] }, m[0]) : null;
  }
  function vtagVal(v) { if(v==='official')return null;var m = v && VERIFY[v]; return m ? h('span', { class: 'v ' + m[1] }, m[0]) : null; }
  function safeUrl(u) { return (typeof u === 'string' && /^https?:\/\//i.test(u)) ? u : null; }
  function bucketLabel(b) { return b ? (BUCKET[b] || b) : '狀態未取得'; }
  function catLabel(k) { return k ? (CAT[k] || k) : '未分類'; }

  // ---------- 載入 ----------
  function load() {
    fetch('data/dashboard-data.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(init)
      .catch(function (e) {
        var m = document.getElementById('loadmsg');
        m.replaceChildren('目前無法讀取案件資料。',h('button',{class:'reset',type:'button',onclick:function(){location.reload();}},'重新載入'));
        m.className = 'loadmsg err';
      });
  }

  var paths = {
    home:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    stack:'m3 7 9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4',
    chart:'M4 20V10m7 10V4m7 16v-7M2 20h20',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
    moon:'M21 14A9 9 0 1 1 10 3a7.3 7.3 0 0 0 11 11Z',
    sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 1v2m0 18v2M1 12h2m18 0h2M4 4l1 1m14 14 1 1M4 20l1-1M19 5l1-1',
    refresh:'M21 4v6h-6M3 20v-6h6M4 9a8.5 8.5 0 0 1 14-3l3 4M3 14l3 4a8.5 8.5 0 0 0 14-3',
    urgent:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
    new:'M14 3H5v18h14V8l-5-5ZM14 3v5h5M9 14h6m-3-3v6',
    changed:'M3 6h13m-4-4 4 4-4 4m9 8H8m4-4-4 4 4 4',
    progress:'M5 5h14a2 2 0 0 1 2 2v12H3V7a2 2 0 0 1 2-2ZM9 5V3h6v2M3 11q9 4 18 0m-9 1v3',
    right:'m9 5 7 7-7 7', down:'m5 9 7 7 7-7', arrow:'M4 12h16m-7-7 7 7-7 7',
    warning:'M10 4a2.3 2.3 0 0 1 4 0l8 14a2 2 0 0 1-2 3H4a2 2 0 0 1-2-3ZM12 9v4m0 4h.01',
    check:'m5 12 5 5L20 6', open:'M14 4h6v6m0-6-10 10m0-10H4v16h16v-6',
    copy:'M8 8h12v13H8zM4 16V3h12', close:'m6 6 12 12M6 18 18 6',
    calendar:'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M7 14h2m4 0h2m-8 3h2',
    sliders:'M3 7h6m4 0h8M3 17h10m4 0h4M13 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm4 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
    list:'M9 5h12M9 12h12M9 19h12M3 5h1m-1 7h1m-1 7h1',
    star:'m12 3 2.9 5.9 6.6 1-4.75 4.6 1.1 6.5L12 18l-5.85 3 1.1-6.5L2.5 9.9l6.6-1z'
  };
  function icon(key, size) {
    var node=s('svg', { viewBox:'0 0 24 24', width:size||18, height:size||18, fill:'none', stroke:'currentColor', 'stroke-width':1.8, 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':'true', class:'icon' });
    node.append(s('path', {d:paths[key]}));
    return node;
  }
  function initHeader() {
    document.querySelectorAll('[data-icon]').forEach(function(el){el.prepend(icon(el.dataset.icon));});
    var theme=document.getElementById('theme');
    function paint(value) {
      document.documentElement.dataset.theme=value;
      theme.replaceChildren(icon(value==='dark'?'sun':'moon',19));
      var label=value==='dark'?'切換淺色':'切換深色';
      theme.title=label;
      theme.setAttribute('aria-label',label);
    }
    var scheme=matchMedia('(prefers-color-scheme: dark)');
    var saved;
    try { saved=localStorage.getItem('procurement-theme'); } catch(e) {}
    paint(saved==='dark'||saved==='light'?saved:(scheme.matches?'dark':'light'));
    theme.onclick=function(){
      saved=document.documentElement.dataset.theme==='dark'?'light':'dark';
      paint(saved);
      try { localStorage.setItem('procurement-theme',saved); } catch(e) {}
    };
    if(scheme.addEventListener) scheme.addEventListener('change',function(){ if(!saved) paint(scheme.matches?'dark':'light'); });
    document.getElementById('reload').onclick=function(){ location.reload(); };
    document.getElementById('find').disabled=true;
  }

  // 自製的閘閥線稿，僅為裝飾，沒有外部資源。
  function blueprint() {
    var svg=s('svg',{class:'blueprint', viewBox:'0 0 350 158',fill:'none',stroke:'currentColor','stroke-width':1,'stroke-linejoin':'round','aria-hidden':'true'});
    function line(d,a){svg.append(s('path',{d:d,opacity:a||1}));}
    function ellipse(x,y,rx,ry,a){svg.append(s('ellipse',{cx:x,cy:y,rx:rx,ry:ry,opacity:a||1}));}
    line('M0 99h350M182 0v158M65 41H314M45 132H333M82 34v111M285 35v109',.22);
    line('M81 48H285M79 52l6-8m196 8 6-8M297 22v116M292 28l10-8m-10 119 10-8',.52);
    for(var i=0;i<2;i++){
      var sign=i?1:-1;
      function side(x){return 182+sign*x;}
      [72,77,87,92].forEach(function(x){ellipse(side(x),102,7.2,32,.85);});
      [70,134].forEach(function(y){line('M'+side(72)+' '+y+'H'+side(92));});
      [78,83,87,94,106,118,121,126].forEach(function(y){line('M'+side(97)+' '+y+'H'+side(185),.54);});
      [83,88,91,110,116,121].forEach(function(y){line('M'+side(71)+' '+y+'H'+side(38),.9);});
      [76,88,114,128].forEach(function(y){
        line('M'+side(63)+' '+y+'h'+sign*24+'v3h'+(-sign*24)+'z m'+sign*1+' -1h'+sign*6+'v5h'+(-sign*6)+'z');
      });
      for(var l=0;l<11;l++)line('M'+side(39+l*2)+' 116l'+sign*3+' 5',.4);
    }
    line('M143 83Q151 80 154 69H210Q214 79 221 83V121Q210 123 208 132Q181 145 156 132Q152 122 143 121Z');
    ellipse(182,65,37,6);ellipse(182,71,37,6);ellipse(182,67,37,6,.6);
    line('M145 65v6M219 65v6M157 62V55l10-7V33h30v15l10 7v7M165 61V55l9-6V37h16v12l9 6v6M180 18v42m4-42v42M166 31h32v5h-32z');
    for(var j=0;j<7;j++)line('M178 '+(26+j*4)+'l8 -1',.82);
    ellipse(182,17,42,8);ellipse(182,20,42,8);ellipse(182,17,37,6);ellipse(182,16,8,3);
    line('M140 17v3M224 17v3M150 14l24 2m13 1 26 4m-24-6 17-3m-31 6-16 4M176 16V12h12v4M156 77C153 90 162 125 170 133M160 78Q164 122 174 135M207 78Q209 115 194 134M149 107Q154 125 171 130M200 130Q207 126 212 115');
    [151,161,175,189,203,213].forEach(function(x){var y=(x<154||x>210)?63:66;line('M'+x+' '+y+'v-4h5v4z m0 9v4h5v-4z');});
    ellipse(182,102,21,23,.36);ellipse(182,102,18,20,.5);
    return svg;
  }
  function init(data) {
    if (!data || !Array.isArray(data.cases)) throw new Error('invalid data');
    DATA=data;
    ALL=data.cases;
    ALL.forEach(function(c,i){
      c._i=i;
      c._dl=pd(c.deadline);
      c._open=pd(c.opening_at);
      c._pub=pd(c.published_at);
      c._since=pd(c.stage_since);
      c._search=[c.case_no,c.title,c.agency,c.key_spec,c.quantity].filter(Boolean).join(' ').toLowerCase();
    });
    ACTIVE=ALL.filter(function(c){return c.excluded===false||c.excluded==null;});
    EXCLUDED=ALL.filter(function(c){return c.excluded===true;});
    document.getElementById('overview').hidden=false;
    document.getElementById('asof').textContent=DATA.snapshot_label||('更新於 '+(fmtDT(pd(data.data_as_of))||'時間未載'));
    var find=document.getElementById('find');
    find.disabled=false;
    find.onclick=function(){
      if(location.hash!=='#pool') location.hash='pool';
      route();
      var input=document.querySelector('#view-pool .filters input[type=search]:not([disabled])');
      var active=document.querySelector('#view-pool .subtabs button');
      if (!input || !input.getClientRects().length) { active.click(); input=document.querySelector('#view-pool input[type=search]'); }
      input.focus();
      input.select();
    };
    window.addEventListener('hashchange', route);
    document.getElementById('overlay').addEventListener('click',closeCase);
    document.addEventListener('keydown',function(e){
      var dr=document.getElementById('drawer');
      if(e.key==='Escape'&&!dr.hidden){e.preventDefault();closeCase();return;}
      if(e.key==='Tab'&&!dr.hidden){
        var controls=dr.querySelectorAll('button:not([disabled]),a[href]');
        var first=controls[0],last=controls[controls.length-1];
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
      }
      if(e.key==='/'&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.isComposing&&document.getElementById('drawer').hidden&&!e.target.matches('input,select,textarea,[contenteditable]')){
        e.preventDefault(); find.click();
      }
    });
    route();
    document.getElementById('loadmsg').remove();
    // 保持倒數更新，不重新下載資料。保留正在查看的分頁、清單與焦點。
    setInterval(updateClock,60000);
    document.addEventListener('visibilitychange',function(){if(!document.hidden)updateClock();});
  }
  var views={home:'今日行動',pool:'案件池',charts:'情報圖表'};
  var currentView='',refreshPool=[];
  function viewTitle(){
    var display=currentView==='home' ? fmtMD(NOW)+' '+fWd.format(NOW)+'・今日行動' : views[currentView];
    document.getElementById('page-name').textContent=display;
    var cov=document.getElementById('coverage');
    var asOf=pd(DATA.data_as_of);
    var stale=asOf&&dayKey(NOW)>dayKey(asOf);
    var gap=!asOf||DATA.coverage==='partial'||(Array.isArray(DATA.source_health)&&DATA.source_health.some(function(x){return x&&x.level==='red';}));
    cov.hidden=!stale&&!gap;
    cov.replaceChildren();
    if(stale||gap) cov.append(icon('warning',15),h('span',null,stale?'資料截至 '+fmtDate(asOf)+'，後續公告與異動請以原公告為準。':'部分公告尚未查全，可能漏列新案或異動。'));
  }
  function route(){
    var v=location.hash.slice(1);
    if(!Object.prototype.hasOwnProperty.call(views,v)) v='home';
    if(currentView===v)return;
    closeCase();
    currentView=v;
    Object.keys(views).forEach(function(k){
      document.getElementById('view-'+k).hidden=k!==v;
      var a=document.querySelector('.tabs a[data-view="'+k+'"]');
      if(k===v)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
    });
    viewTitle();
    if(!rendered[v]){({home:renderHome,pool:renderPool,charts:renderCharts})[v]();rendered[v]=true;}
    window.scrollTo(0,0);
  }
  function updateClock(){
    var prev=NOW;
    NOW=new Date();
    var changed=dayKey(prev)!==dayKey(NOW)||ACTIVE.some(function(c){
      return c._dl && [0,48*H,7*D].some(function(d){return c._dl-prev>d&&c._dl-NOW<=d;});
    });
    if(changed){
      viewTitle();
      if(rendered.home)renderHome();
      refreshPool.forEach(function(f){f();});
      if(rendered.charts)renderCharts();
    }
    document.querySelectorAll('[data-countdown]').forEach(function(el){
      var c=ALL[Number(el.dataset.countdown)];
      if(c)el.textContent=remainInfo(c).text;
    });
  }
  function byDeadline(a,b) {
    return (a._dl||Infinity)-(b._dl||Infinity) || (b._pub||0)-(a._pub||0);
  }
  function dateLabel(d) {
    if (!d) return '日期未載';
    var days=Math.round((Date.parse(dayKey(d))-Date.parse(dayKey(NOW)))/D);
    return days===0?'今天':days===1?'明天':dayKey(d).slice(0,4)!==dayKey(NOW).slice(0,4)?fmtDate(d):fmtMD(d);
  }
  function timeOnly(d){return fmtDT(d).slice(-5);}
  function deadlineLabel(c) {
    return c._dl?(c.deadline_time_default?'預設 ':'')+timeOnly(c._dl):'';
  }
  function flags(c){
    var values=changeTags(c);
    if(c.inquiry_to_tender)values.unshift(h('span',{class:'badge b-violet'},'徵求轉招標'));
    if(c.bucket==='tender'&&c.retender===true)values.push(h('span',{class:'badge b-amber'},'續招'));
    if(c.classification_pending)values.push(h('span',{class:'badge b-amber'},'類別待確認'));
    return values;
  }
  function caseInfo(c){
    return h('span',{class:'case-info'},
      h('span',{class:'identity'},c._pub?'公告 '+(dayKey(c._pub).slice(0,4)===dayKey(NOW).slice(0,4)?fmtMD(c._pub):fmtDate(c._pub)):'公告日未載',h('span',{class:'no'},txt(c.case_no,'案號未載'))),
      h('span',{class:'case-title'},caseName(c)),
      h('span',{class:'agency'},txt(c.agency,'機關未載')));
  }
  function caseRow(c){
    var r=remainInfo(c);
    var open=isOpenNow(c);
    var type=c.bucket==='inquiry'?'公開徵求':bucketLabel(c.bucket);
    var showTime=c._dl&&c._dl>NOW;
    return h('button',{type:'button',class:'case-row '+(open?r.cls:''),onclick:function(){openCase(c);}},
      h('span',{class:'due'},
        h('strong',null,c._dl?dateLabel(c._dl):'待確認'),
        h('span',null,c._dl?deadlineLabel(c):'截止日'),
        showTime&&!c.deadline_time_default&&r.cls==='urgent'?h('span',{class:'remaining','data-countdown':c._i},r.text):c._dl&&!showTime?h('span',{class:'remaining'},'已截止'):null),
      h('span',{class:'subject'},caseInfo(c),h('span',{class:'tags'},flags(c)),c.quantity?h('span',{class:'qty'},'初篩 '+c.quantity):null),
      h('span',{class:'value'},
        h('span',{class:'badge '+(c.bucket==='inquiry'?'b-green':'b-blue')},type),
        h('span',{class:'budget'+(c.budget==null?' dim':''),title:money(c.budget)||''},c.budget==null&&budgetEmpty(c)==='未取得'?'':budgetShort(c))),
      icon('right',15));
  }
  function stagePending(c){return ['won','lost'].indexOf(c.stage)<0&&(c.bucket==='awarded'||c.bucket==='failed'||c.bucket==='closed_pending'||(c._dl&&c._dl<=NOW));}
  function progressRow(c){
    var stale=stagePending(c);
    var state=STAGE_LABEL[c.stage]||c.stage;
    var status=stale?(c.bucket==='tender'||c.bucket==='inquiry'?'已過截止日':bucketLabel(c.bucket)):
      c._dl?dateLabel(c._dl)+' '+deadlineLabel(c)+' 截止':bucketLabel(c.bucket);
    return h('button',{type:'button',class:'progress-row',onclick:function(){openCase(c);}},
      h('span',{class:'progress-meta'},h('span',{class:'stage '+c.stage},state),h('span',{class:stale?'flagged':''},status)),
      caseInfo(c),icon('right',15));
  }
  var homeState={filter:'all',type:'',shown:8,stage:''};
  var homeLists;
  function goTo(panel){
    var target=document.querySelector(panel);
    if(!target)return;
    target.focus({preventScroll:true});
    if(target.getBoundingClientRect().top>innerHeight*.48||target.getBoundingClientRect().top<document.querySelector('.top').offsetHeight)target.scrollIntoView({block:'start'});
  }
  function choose(filter,move){
    homeState.filter=filter;homeState.shown=8;homeState.type='';
    drawAgenda();
    if(move)goTo('.agenda');
  }
  function metric(key,label,list,hint){
    return h('button',{class:'metric',type:'button','data-filter':key,onclick:function(){
      if(key==='progress'){homeState.stage='';drawProgress();goTo('.pipeline');}else choose(key,true);
    }},h('span',{class:'metric-label'},icon(key,18),label),h('span',{class:'metric-count'},list.length,h('small',null,'件'),icon('right',15)),
      h('span',{class:'metric-hint'},hint));
  }
  function renderHome(){
    var root=document.getElementById('view-home');
    var open=ACTIVE.filter(isOpenNow).sort(byDeadline);
    var urgent=open.filter(function(c){return c._dl-NOW<=48*H;});
    var today=urgent.filter(function(c){return dayKey(c._dl)===dayKey(NOW);});
    var nw=ACTIVE.filter(function(c){return c.change_flag==='new';}).sort(byDeadline);
    var changed=ACTIVE.filter(function(c){return c.change_flag==='changed'||c.inquiry_to_tender;}).sort(function(a,b){return Number(!!b.inquiry_to_tender)-Number(!!a.inquiry_to_tender)||byDeadline(a,b);});
    var extra=ACTIVE.filter(function(c){return c.change_flag==='new_backlog'&&onHome(c);}).sort(byDeadline);
    var undated=ACTIVE.filter(function(c){return (c.bucket==='tender'||c.bucket==='inquiry')&&!c._dl;}).sort(byDeadline);
    var progress=ACTIVE.filter(function(c){return !!c.stage;}).sort(function(a,b){
      return Number(!!stagePending(a))-Number(!!stagePending(b))||poolSort(a,b);
    });
    var important=changed.filter(function(c){return c.inquiry_to_tender;});
    var closing=changed.filter(function(c){return (c.changed_fields||[]).includes('deadline');});
    var pending=progress.filter(stagePending);
    function split(list){
      var t=list.filter(function(c){return c.bucket==='tender';}).length;
      var i=list.filter(function(c){return c.bucket==='inquiry';}).length;
      return '招標 '+t+' · 徵求 '+i+(list.length>t+i?' · 其他 '+(list.length-t-i):'');
    }
    homeLists={all:open,urgent:urgent,new:nw,changed:changed,undated:undated,backlog:extra,progress:progress};
    root.replaceChildren(h('div',{class:'metrics'},blueprint(),
        metric('urgent','48 小時內截止',urgent,'今天 '+today.length+' 件到期'),
        metric('new','本輪新案',nw,split(nw)),
        metric('changed','公告異動',changed,important.length?'徵求轉招標 '+important.length+' 件':closing.length?'截止日變更 '+closing.length+' 件':changed.length?'查看變更項目':'本輪尚無異動'),
        metric('progress','案件進度',progress,pending.length?pending.length+' 件需確認進度':'查看投標進度')),
      h('div',{class:'home-grid'},
        h('section',{class:'panel agenda',tabindex:'-1','aria-label':'商機清單'}),
        h('section',{class:'panel pipeline',tabindex:'-1','aria-label':'投標進度'})));
    if(important.length){
      root.firstChild.after(h('button',{class:'banner',type:'button',onclick:function(){choose('changed',true);}},icon('star'),'已追蹤的徵求轉正式招標 · '+important.length+' 件',icon('arrow')));
    }
    drawAgenda();drawProgress();
  }
  function drawAgenda(){
    var box=document.querySelector('.agenda'),k=homeState.filter;
    var titles={all:'近期截止',urgent:'48 小時內截止',new:'本輪新案',changed:'公告異動',undated:'截止日未明',backlog:'新納入舊案'};
    var list=homeLists[k];
    var full=homeState.type?list.filter(function(c){return c.bucket===homeState.type;}):list;
    var amount=homeState.shown;
    var type=h('select',{'aria-label':'公告類型',class:'mini-select',onchange:function(e){homeState.type=e.target.value;homeState.shown=8;drawAgenda();box.querySelector('select').focus({preventScroll:true});}},
      h('option',{value:''},'全部類型'),h('option',{value:'tender'},'正式招標'),h('option',{value:'inquiry'},'公開徵求'));
    type.value=homeState.type;
    var tabs=['all','new','changed','undated'];
    if(homeLists.backlog.length)tabs.push('backlog');
    var tabRow=h('div',{class:'tabs-row'},tabs.map(function(f){
      return h('button',{type:'button','data-key':f,'aria-pressed':String(k===f||(f==='all'&&k==='urgent')),onclick:function(){choose(f);box.querySelector('[data-key="'+f+'"]').focus({preventScroll:true});}},
        ({all:'未截止',new:'新案',changed:'異動',undated:'截止未明',backlog:'新納入'})[f],h('span',null,homeLists[f].length));
    }));
    var disclosed=full.filter(function(c){return isOpenNow(c)&&typeof c.budget==='number';});
    var total=budgetSum(disclosed);
    var brief=disclosed.length?h('span',{class:'amount',title:money(total)},'未截止 '+disclosed.length+' 件已公告預算',h('strong',null,'約 '+moneyShort(total))):null;
    box.replaceChildren(h('div',{class:'section-head'},h('h2',null,icon('list',20),'商機清單'),brief,type),tabRow);
    if(k==='urgent'||homeState.type){
      box.append(h('div',{class:'filter-note'},titles[k]+' · '+full.length+' 件',h('button',{type:'button',class:'linkbtn',onclick:function(){choose('all');}},'清除篩選',icon('close',14))));
    }
    if(k==='undated')box.append(h('p',{class:'notice'},'未取得截止日，請先確認原公告。'));
    if(full.length){
      box.append(h('div',{class:'case-list'},full.slice(0,amount).map(caseRow)));
      if(full.length>8)box.append(h('button',{class:'expand',type:'button',onclick:function(){
        var start=homeState.shown;
        homeState.shown=start<full.length?start+8:8;
        drawAgenda();
        if(start>=full.length)goTo('.agenda');
        else box.querySelectorAll('.case-row')[start].focus({preventScroll:true});
      }},amount<full.length?'再看 '+Math.min(8,full.length-amount)+' 件（還有 '+(full.length-amount)+' 件）':'收合清單',icon('down',16)));
    }else box.append(h('p',{class:'empty'},homeState.type?'此類型目前沒有符合項目':'本輪資料中沒有這類案件'));
    document.querySelectorAll('.metric:not([data-filter="progress"])').forEach(function(m){m.setAttribute('aria-pressed',String(m.dataset.filter===k));});
  }
  function drawProgress(){
    var box=document.querySelector('.pipeline'),all=homeLists.progress;
    var stage=h('select',{class:'mini-select','aria-label':'投標階段',onchange:function(e){homeState.stage=e.target.value;drawProgress();box.querySelector('select').focus({preventScroll:true});}},
      h('option',{value:''},'全部階段'),STAGES.map(function(st){return h('option',{value:st[0]},st[1]+' '+all.filter(function(c){return c.stage===st[0];}).length);}));
    stage.value=homeState.stage;
    var list=all.filter(function(c){return !homeState.stage||c.stage===homeState.stage;});
    box.replaceChildren(h('div',{class:'section-head'},h('h2',null,icon('progress',20),'投標進度',h('small',null,list.length)),stage));
    var groups=[['進行中',list.filter(function(c){return !stagePending(c)&&!['won','lost'].includes(c.stage);})],
      ['已截止或有結果，需確認進度',list.filter(stagePending)],['已結案',list.filter(function(c){return ['won','lost'].includes(c.stage);})]];
    groups.forEach(function(pair){if(pair[1].length)box.append(h('h3',{class:'group-heading'},pair[0],h('span',null,pair[1].length)),h('div',null,pair[1].map(progressRow)));});
    if(!list.length)box.append(h('p',{class:'empty'},'目前沒有這個階段的案件'));
  }
  function timeline() {
    var start = new Date(dayKey(NOW) + 'T00:00:00+08:00');
    var DAYS = 30;
    var days = [];
    for (var i = 0; i < DAYS; i++) {
      var d = new Date(start.getTime() + i * D);
      days.push({ d: d, k: dayKey(d), dead: [], open: [] });
    }
    var idx = {};
    days.forEach(function (x, i) { idx[x.k] = i; });
    ACTIVE.filter(onHome).forEach(function (c) {
      var kd = dayKey(c._dl), ko = dayKey(c._open);
      if (kd in idx && c._dl > NOW) days[idx[kd]].dead.push(c);
      if (ko in idx && c._open > NOW) days[idx[ko]].open.push(c);
    });
    var W = 1000, PAD = 20, colW = (W - PAD * 2) / DAYS, AX = 90;
    var maxN = Math.max(1, Math.max.apply(null, days.map(function (x) { return Math.max(x.dead.length, x.open.length); })));
    var unit = Math.min(14, 60 / maxN);
    var svg = s('svg', { viewBox: '0 0 ' + W + ' 190', role: 'img', 'aria-label': '未來 30 天截標與開標時間軸' });
    svg.append(s('line', { x1: PAD, x2: W - PAD, y1: AX, y2: AX, class: 'tl-axis' }));
    days.forEach(function (x, i) {
      var cx = PAD + colW * i + colW / 2;
      svg.append(s('line', { x1: cx, x2: cx, y1: AX - 3, y2: AX + 3, class: i === 0 ? 'tl-today' : 'tl-tick' }));
      var dt = x.d;
      var md = x.k.slice(5).replace('-', '/');
      if (i === 0 || i % 3 === 0) svg.append(s('text', { x: cx, y: 180, 'text-anchor': 'middle', class: 'tl-label' }, i === 0 ? '今天' : md));
      if (x.dead.length) {
        var hgt = Math.max(4, unit * x.dead.length);
        var g = s('g');
        g.append(s('title', null, md + ' 截標 ' + x.dead.length + ' 件'));
        g.append(s('rect', { x: cx - colW * 0.3, y: AX - 6 - hgt, width: colW * 0.6, height: hgt, rx: 3, class: 'tl-dead' }));
        g.append(s('text', { x: cx, y: AX - 10 - hgt, 'text-anchor': 'middle', class: 'tl-count' }, x.dead.length));
        svg.append(g);
      }
      if (x.open.length) {
        var hg2 = Math.max(4, unit * x.open.length);
        var g2 = s('g');
        g2.append(s('title', null, md + ' 開標 ' + x.open.length + ' 件'));
        g2.append(s('rect', { x: cx - colW * 0.3, y: AX + 6, width: colW * 0.6, height: hg2, class: 'tl-open' }));
        g2.append(s('text', { x: cx, y: AX + 18 + hg2, 'text-anchor': 'middle', class: 'tl-count' }, x.open.length));
        svg.append(g2);
      }
      void dt;
    });
    var list = days.filter(function (x) { return x.dead.length || x.open.length; }).map(function (x) {
      var md = x.k.slice(5).replace('-', '/') + '（' + fWd.format(x.d).replace('週', '') + '）';
      function links(arr) {
        return arr.map(function (c, j) {
          return [j ? '、' : '', h('button', { type: 'button', class: 'linkbtn', onclick: function () { openCase(c); } }, txt(c.case_no, '案號未載')+' '+caseName(c))];
        });
      }
      return h('div', { class: 'tl-day' }, h('b', null, md),
        x.dead.length ? h('div', null, h('span', { class: 'badge b-red' }, '截標'), ' ', links(x.dead)) : null,
        x.open.length ? h('div', null, h('span', { class: 'badge b-blue' }, '開標'), ' ', links(x.open)) : null);
    });
    return [
      h('div', { class: 'panel-head' }, h('h3', null, '未來 30 天時間軸'),
        h('div', { class: 'legend' },
          h('span', null, h('span', { class: 'sw dead' }), '軸上方：截標'),
          h('span', null, h('span', { class: 'sw open' }), '軸下方：開標'))),
      h('div',{class:'plot'},svg),
      list.length ? h('details', { class: 'date-details' }, h('summary',null,'查看每日案件',icon('down')), h('div',{class:'tl-list'},list)) : h('p', { class: 'empty' }, '未來 30 天沒有截標或開標')
    ];
  }

  // ---------- 案件池 ----------
  function poolSort(a, b) {
    // 尚未截止者依截止時間由近到遠，其次已截止者依最近截止，最後為無截止時間
    var ga = !a._dl ? 2 : (a._dl > NOW ? 0 : 1), gb = !b._dl ? 2 : (b._dl > NOW ? 0 : 1);
    if (ga !== gb) return ga - gb;
    if (ga === 0) return a._dl - b._dl;
    if (ga === 1) return b._dl - a._dl;
    return 0;
  }

  function renderPool() {
    var root = document.getElementById('view-pool');
    var activeBox = h('div');
    var exclBox = h('div', { hidden: true });
    var exclDone = false;
    var btnA = h('button', { type: 'button', 'aria-pressed': 'true' }, '追蹤案件（' + ACTIVE.length + '）');
    var btnE = h('button', { type: 'button', 'aria-pressed': 'false' }, '已排除');
    btnA.onclick = function () { btnA.setAttribute('aria-pressed', 'true'); btnE.setAttribute('aria-pressed', 'false'); activeBox.hidden = false; exclBox.hidden = true; };
    btnE.onclick = function () {
      btnE.setAttribute('aria-pressed', 'true'); btnA.setAttribute('aria-pressed', 'false'); activeBox.hidden = true; exclBox.hidden = false;
      if (!exclDone) { exclDone = true; buildPool(exclBox, EXCLUDED, true); }
    };
    root.append(h('div', { class: 'subtabs' }, btnA, btnE), activeBox, exclBox);
    buildPool(activeBox, ACTIVE, false);
  }

  function buildPool(box, src, isExcl) {
    var agCount = {};
    src.forEach(function (c) { var a = txt(c.agency, ''); if (a) agCount[a] = (agCount[a] || 0) + 1; });
    var ags = Object.keys(agCount).sort(function (a, b) { return agCount[b] - agCount[a] || a.localeCompare(b, 'zh-Hant'); });

    function sel(label, opts) {
      var el = h('select', null, opts.map(function (o) { return h('option', { value: o[0] }, o[1]); }));
      return { el: el, wrap: h('label', null, label, el) };
    }
    var kw = h('input', { type: 'search', placeholder: '案名、案號、機關、規範' });
    var fCat = sel('類別', [['', '全部']].concat(CAT_ORDER.map(function (k) { return [k || '__null', catLabel(k)]; })));
    var fAg = sel('機關', [['', '全部（' + ags.length + ' 個）']].concat(ags.map(function (a) { return [a, a + '（' + agCount[a] + '）']; })));
    var fSt = sel('狀態', [['', '全部']].concat(BUCKET_ORDER.map(function (k) { return [k, BUCKET[k]]; })).concat([['__null', '狀態未取得']]));
    var fMin = h('input', { type: 'number', min: '0', step: '1', inputmode: 'numeric', placeholder: '不限' });
    var fMax = h('input', { type: 'number', min: '0', step: '1', inputmode: 'numeric', placeholder: '不限' });
    var fFail = sel('是否流標過', [['', '全部'], ['y', '是'], ['n', '否']]);
    var fReason = isExcl ? sel('排除原因', [['', '全部']].concat(Object.keys(EXCL).map(function (k) { return [k, EXCL[k]]; }))) : null;
    var fSort = sel('排序', [['', '依截止日'], ['pub-desc', '公告日：新到舊'], ['pub-asc', '公告日：舊到新']]);
    var reset = h('button', { type: 'button', class: 'reset' }, '清除篩選');

    var filters = h('div', { class: 'filters' },
      h('label', { class: 'kw' }, '關鍵字', kw), fCat.wrap, fSt.wrap, fSort.wrap, reset);
    var advanced=h('details',{class:'advanced'},h('summary',null,icon('sliders',15),'更多條件',icon('down',14)),h('div',{class:'filters more-filters'}, fAg.wrap,
      h('label', null, '預算下限（萬元）', fMin), h('label', null, '預算上限（萬元）', fMax),
      fReason ? fReason.wrap : null, fFail.wrap));
    var countLine = h('p', { class: 'count-line', 'aria-live':'polite' });
    var tbody = h('tbody');
    var cols = ['案號', '案名', '機關', '公告日', '類別', '預算', '狀態', '截標日'];
    if (isExcl) cols.push('排除原因');
    var pubTh = null;
    var table = h('table', { class: 'list' },
      h('thead', null, h('tr', null, cols.map(function (c) {
        if (c !== '公告日') return h('th', { class: c === '預算' ? 'num' : null }, c==='截標日'?'截止時間':c);
        pubTh = h('th', { class: 'sortable nowrap', tabindex: '0', title: '點擊依公告日排序' }, c, h('span', { class: 'sort-ind' }));
        return pubTh;
      }))), tbody);
    function pubCmp(dir) {
      return function (a, b) {
        if (a._pub && b._pub) return dir * (a._pub - b._pub) || poolSort(a, b);
        if (a._pub) return -1;
        if (b._pub) return 1;
        return poolSort(a, b);
      };
    }
    function cycleSort() {
      fSort.el.value = fSort.el.value === 'pub-desc' ? 'pub-asc' : (fSort.el.value === 'pub-asc' ? '' : 'pub-desc');
      apply();
    }
    pubTh.addEventListener('click', cycleSort);
    pubTh.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cycleSort(); } });
    var more = h('div', { class: 'more' });
    box.append(h('div', { class: 'panel pool-panel' }, filters, advanced, countLine, table, more));

    var PAGE = 50, shown = PAGE, current = [];
    function apply(keepPage) {
      clearTimeout(t);
      var k = kw.value.trim().toLowerCase();
      var kws = k ? k.split(/\s+/) : [];
      var cat = fCat.el.value, ag = fAg.el.value, st = fSt.el.value, fl = fFail.el.value;
      advanced.querySelector('summary').classList.toggle('has-filter',!!(ag||fl||fMin.value||fMax.value||(fReason&&fReason.el.value)));
      var rs = fReason ? fReason.el.value : '';
      var mn = fMin.value === '' ? null : Number(fMin.value) * 1e4;
      var mx = fMax.value === '' ? null : Number(fMax.value) * 1e4;
      current = src.filter(function (c) {
        if (kws.length && !kws.every(function (w) { return c._search.indexOf(w) >= 0; })) return false;
        if (cat && (cat === '__null' ? c.category != null : c.category !== cat)) return false;
        if (ag && c.agency !== ag) return false;
        if (st && (st === '__null' ? c.bucket != null : c.bucket !== st)) return false;
        if (fl === 'y' && !(c.failed_count > 0)) return false;
        if (fl === 'n' && c.failed_count > 0) return false;
        if (rs && c.exclude_reason !== rs) return false;
        if ((mn != null || mx != null)) {
          if (typeof c.budget !== 'number') return false;
          if (mn != null && c.budget < mn) return false;
          if (mx != null && c.budget > mx) return false;
        }
        return true;
      });
      var so = fSort.el.value;
      current.sort(so === 'pub-desc' ? pubCmp(-1) : (so === 'pub-asc' ? pubCmp(1) : poolSort));
      pubTh.setAttribute('aria-sort', so === 'pub-desc' ? 'descending' : (so === 'pub-asc' ? 'ascending' : 'none'));
      pubTh.lastChild.textContent = so === 'pub-desc' ? ' ▼' : (so === 'pub-asc' ? ' ▲' : ' ⇅');
      if (keepPage!==true) shown=PAGE;
      draw();
    }
    function draw() {
      var withBudget = current.filter(function (c) { return isOpenNow(c) && !isExcl && typeof c.budget === 'number'; });
      var sum = withBudget.reduce(function (a, c) { return a + c.budget; }, 0);
      countLine.textContent='共 '+current.length.toLocaleString()+' 件'+(withBudget.length?' · 未截止 '+withBudget.length+' 件已公告預算，合計約 '+moneyShort(sum):'');
      tbody.textContent = '';
      var frag = document.createDocumentFragment();
      current.slice(0, shown).forEach(function (c) {
        var r = remainInfo(c);
        var dlCell = c._dl ? [h('span',{class:'cut-date'},fmtDate(c._dl)),h('span',{class:'cut-time'},deadlineLabel(c)),
          r.badge && isOpenNow(c) ? h('div', null, h('span', { class: 'badge ' + (r.cls === 'urgent' ? 'b-red' : 'b-amber') }, r.badge)) : null] : h('span', { class: 'dim' }, deadlineEmpty(c));
        var tr = h('tr', { onclick: function () { openCase(c); } },
          h('td', { 'data-label': '案號', class: 'mono nowrap' }, h('button', { type: 'button', class: 'linkbtn', onclick: function (e) { e.stopPropagation(); openCase(c); } }, txt(c.case_no, '案號未載'))),
          h('td', { 'data-label': '案名' }, caseName(c), flags(c).map(function (b) { return [' ', b]; }), c.failed_count > 0 && !c.retender ? [' ', h('span', { class: 'badge b-amber' }, '流標 ' + c.failed_count + ' 次')] : null),
          h('td', { 'data-label': '機關' }, txt(c.agency, '機關未載')),
          h('td', { 'data-label': '公告日', class: 'nowrap' }, c._pub ? fmtDate(c._pub) : null),
          h('td', { 'data-label': '類別', class: 'nowrap' }, catLabel(c.category)),
          h('td', { 'data-label': '預算', class: 'num' }, money(c.budget) || h('span', { class: 'dim' }, budgetEmpty(c))),
          h('td', { 'data-label': '狀態', class: 'nowrap' }, bucketLabel(c.bucket)),
          h('td', { 'data-label': '截標日' }, h('div',null,dlCell)),
          isExcl ? h('td', { 'data-label': '排除原因' }, c.exclude_reason ? (EXCL[c.exclude_reason] || c.exclude_reason) : '原因未載') : null);
        frag.append(tr);
      });
      tbody.append(frag);
      more.textContent = '';
      if (current.length > shown) {
        more.append(h('button', { type: 'button', onclick: function () { shown += PAGE; draw(); } }, '再顯示 ' + Math.min(PAGE, current.length - shown) + ' 筆（尚有 ' + (current.length - shown) + ' 筆）'));
      }
      if (!current.length) more.append(h('p', { class: 'empty' }, '沒有符合條件的案件'));
    }
    refreshPool.push(function(){apply(true);});
    var t;
    kw.addEventListener('input', function () { clearTimeout(t); t = setTimeout(apply, 150); });
    [fCat.el, fAg.el, fSt.el, fFail.el, fSort.el, fReason && fReason.el].forEach(function (el) { if (el) el.addEventListener('change', apply); });
    [fMin, fMax].forEach(function (el) { el.addEventListener('input', function () { clearTimeout(t); t = setTimeout(apply, 250); }); });
    reset.addEventListener('click', function () {
      kw.value = ''; fMin.value = ''; fMax.value = '';
      [fCat.el, fAg.el, fSt.el, fFail.el, fSort.el, fReason && fReason.el].forEach(function (el) { if (el) el.value = ''; });
      apply();
    });
    apply();
  }

  // ---------- 情報圖表 ----------
  function budgetSum(list) { return list.reduce(function (a, c) { return a + (typeof c.budget === 'number' ? c.budget : 0); }, 0); }

  function renderCharts() {
    var root = document.getElementById('view-charts');
    root.replaceChildren(h('div',{class:'panel timeline'},timeline()),h('div', { class: 'charts-grid' },
      h('div', { class: 'panel' }, failedView()),
      h('div', { class: 'panel' }, stageStats())
    ));
  }

  function hbars(entries, emptyText) {
    if (!entries.length) return h('p', { class: 'empty' }, emptyText || '沒有資料');
    var max = Math.max.apply(null, entries.map(function (e) { return e[1]; }));
    return h('div', { class: 'hbars' }, entries.map(function (e) {
      var fill = h('div', { class: 'fill' });
      fill.style.width = (100 * e[1] / max).toFixed(1) + '%';
      return h('div', { class: 'hbar' }, h('span', { class: 'name' }, e[0]), h('div', { class: 'track' }, fill), h('span', { class: 'n' }, e[1]));
    }));
  }

  function failedView() {
    var f = ACTIVE.filter(function (c) { return c.bucket === 'failed'; });
    var byAg = {}, byCat = {};
    f.forEach(function (c) {
      var a = txt(c.agency, '機關未載'); byAg[a] = (byAg[a] || 0) + 1;
      var k = catLabel(c.category); byCat[k] = (byCat[k] || 0) + 1;
    });
    var agE = Object.keys(byAg).map(function (k) { return [k, byAg[k]]; }).sort(function (a, b) { return b[1] - a[1]; });
    var catE = CAT_ORDER.map(function (k) { return [catLabel(k), byCat[catLabel(k)] || 0]; }).filter(function (e) { return e[1] > 0; });
    var topF = f.filter(function (c) { return c.failed_count > 0; }).sort(function (a, b) { return b.failed_count - a.failed_count || byDeadline(a, b); }).slice(0, 10);
    return [
      h('div', { class: 'panel-head' }, h('h2', null, '流標觀察'), h('span', { class: 'note' }, '無法決標案件 ' + f.length + ' 件')),
      h('h3', { class: 'sub-title' }, '依機關（前 10）'), hbars(agE.slice(0, 10)),
      agE.length > 10 ? h('p', { class: 'note' }, '其餘 ' + (agE.length - 10) + ' 個機關未列出') : null,
      h('h3', { class: 'sub-title' }, '依類別'), hbars(catE),
      h('h3', { class: 'sub-title' }, '流標／廢標次數最高'),
      topF.length ? h('ul', { class: 'plain' }, topF.map(function (c) {
        return h('li', null, h('span', { class: 'badge b-amber' }, c.failed_count + ' 次'), ' ',
          h('button', { type: 'button', class: 'linkbtn', onclick: function () { openCase(c); } }, txt(c.case_no, '案號未載') + '　' + caseName(c)),
          h('div', { class: 'dim' }, txt(c.agency, '機關未載')));
      })) : h('p', { class: 'empty' }, '沒有流標次數資料')
    ];
  }

  function stageStats() {
    var rows = STAGES.map(function (st) {
      var list = ACTIVE.filter(function (c) { return c.stage === st[0]; });
      var wb = list.filter(function (c) { return typeof c.budget === 'number'; }).length;
      return h('tr', {hidden:!list.length}, h('td', { 'data-label': '階段' }, st[1]), h('td', { 'data-label': '件數', class: 'num' }, list.length),
        h('td', { 'data-label': '預算合計', class: 'num' }, wb ? money(budgetSum(list)) : '—'),
        h('td', { 'data-label': '有預算', class: 'num' }, wb + ' / ' + list.length));
    });
    
    return [
      h('div', { class: 'panel-head' }, h('h2', null, '各階段統計'), h('span', { class: 'note' }, '僅計有預算資料的案件')),
      h('table', { class: 'list stage-table' },
        h('thead', null, h('tr', null, h('th', null, '階段'), h('th', { class: 'num' }, '件數'), h('th', { class: 'num' }, '已公告預算合計'), h('th', { class: 'num' }, '有預算／件數'))),
        h('tbody', null, rows)),
      ACTIVE.some(function(c){return !!c.stage;})?null:h('p',{class:'empty'},'尚無投標進度'),
      null
    ];
  }

  // ---------- 案件頁 ----------
  var lastFocus = null;
  function kv(label, value, tag) {
    return [h('dt', null, label), h('dd', null, value, tag)];
  }
  function relItem(r, guess) {
    var url = safeUrl(r.source_url);
    var label = (REL[r.type] || r.type || '關聯') + '：';
    var body = [txt(r.agency, '機關未載'), '　', txt(r.case_no, '案號未載'),
      r.notice_type ? '（' + (NOTICE[r.notice_type] || r.notice_type) + '）' : '',
      r.published_at ? '　公告 ' + fmtDate(pd(r.published_at)) : ''];
    return h('li', null, h('b', null, label), body,
      guess ? h('span', { class: 'v v-guess' }, '推測') : vtagVal(r.verify),
      url ? [' ', h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, '原頁')] : null);
  }
  function fmtAny(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return v.toLocaleString('zh-TW');
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) { var d = pd(v); return d ? fmtDate(d) : v; }
    if (typeof v === 'object') return null;
    return String(v);
  }

  function openCase(c){
    var dr=document.getElementById('drawer');
    if(dr.hidden)lastFocus=document.activeElement;

    var src=safeUrl(c.source_url);
    var close=h('button',{class:'icon-btn close',type:'button','aria-label':'關閉',onclick:closeCase},icon('close',21));
    var copy=h('button',{type:'button',class:'copy','aria-label':'複製案號',title:'複製案號',onclick:async function(){
      try{await navigator.clipboard.writeText(String(c.case_no));copy.replaceChildren(icon('check',15),'已複製');}
      catch(e){var range=document.createRange();range.selectNodeContents(dr.querySelector('.no'));var sel=getSelection();sel.removeAllRanges();sel.addRange(range);copy.textContent='已選取案號';}
    }},icon('copy',15));
    var heading=h('div',{class:'drawer-head'},
      h('div',{class:'drawer-toolbar'},h('span',{class:'badge b-blue'},c.excluded?'已排除':bucketLabel(c.bucket)),
        h('span',{class:'no'},txt(c.case_no,'案號未載')),c.case_no?copy:null,close),
      h('h2',{id:'drawer-title'},caseName(c)),h('div',{class:'agency'},txt(c.agency,'機關未載')));
    var sec=[];
    function block(label,items){
      var valid=items.filter(Boolean);
      if(valid.length)sec.push(h('section',null,h('h3',null,label),h('dl',{class:'kv'},valid)));
    }
    var date=c._dl?[fmtDate(c._dl)+' '+deadlineLabel(c),isOpenNow(c)&&!c.deadline_time_default?h('span',{class:'v v-warn','data-countdown':c._i},remainInfo(c).text):null]:deadlineEmpty(c);
    var tags=flags(c);
    if(tags.length)sec.push(h('div',{class:'tags'},tags));
    block('採購重點',[
      kv(c.bucket==='inquiry'?'徵求截止':'截止時間',date,c.deadline_time_default?null:vtag(c,'deadline')),
      c.deadline_time_default?kv('時間說明','僅取得截止日，請以公告或機關確認的時間為準。'):null,
      c._open?kv('開標時間',fmtDT(c._open),vtag(c,'opening_at')):null,
      kv('公告預算',money(c.budget)||budgetEmpty(c),vtag(c,'budget')),
      kv('分項數量',c.quantity||'未取得完整數量',c.quantity?vtag(c,'quantity'):null),
      c.key_spec?kv('主要規格',c.key_spec,vtag(c,'key_spec')):null,
      c.origin_limit?kv('產地限制',c.origin_limit,vtag(c,'origin_limit')):null,
      c.qualification?kv('投標資格',c.qualification,vtag(c,'qualification')):null,
      kv('公告日期',fmtDate(c._pub)||'未取得',vtag(c,'published_at')),
      c.excluded?kv('排除原因',EXCL[c.exclude_reason]||c.exclude_reason||'未提供'):null]);
    var issues=Array.isArray(c.anomalies)?Array.from(new Set(c.anomalies.filter(Boolean))):[];
    var hist=Array.isArray(c.stage_history)?c.stage_history.filter(Boolean):[];
    block('進度與結果',[
      c.stage?kv('目前進度',(STAGE_LABEL[c.stage]||c.stage)+(c._since?' · 自 '+fmtDate(c._since):'')):null,
      stagePending(c)&&c.stage?kv('請確認','採購狀態已有變化，請確認是否需更新進度。'):null,
      c.result_kind?kv('採購結果',c.result_kind,vtag(c,'result_kind')):null,
      c.result_text&&c.result_text!==c.result_kind?kv('結果說明',c.result_text,vtag(c,'result_text')):null,
      c.failed_count>0?kv('流標紀錄',c.failed_count+' 次'):null,
      c.retender?kv('續招','已續招',vtag(c,'retender')):null,
      issues.length?kv('請留意',issues.join('、')):null,
      hist.length>1?kv('歷次進度',hist.map(function(x){return h('div',null,(fmtDate(pd(x.at))||'')+' '+(STAGE_LABEL[x.stage]||x.stage||''));})):null]);
    var rel=Array.isArray(c.related)?c.related:[],cand=Array.isArray(c.related_candidates)?c.related_candidates:[];
    if(rel.length||cand.length)sec.push(h('section',null,h('h3',null,'關聯案件'),h('ul',{class:'plain'},rel.map(function(r){return relItem(r,false);}),cand.map(function(r){return relItem(r,true);}))));
    var aw=Array.isArray(c.award_history)?c.award_history:[];
    if(aw.length)sec.push(h('section',null,h('h3',null,'歷史決標'),h('ul',{class:'plain'},aw.map(function(x){
      if(x==null||typeof x!=='object')return h('li',null,fmtAny(x)||'');
      var u=safeUrl(x.source_url);
      return h('li',null,Object.keys(x).filter(function(k){return k!=='source_url';}).map(function(k){return fmtAny(x[k]);}).filter(Boolean).join(' · '),u?h('a',{href:u,target:'_blank',rel:'noopener noreferrer'},' 查看公告'):null);
    }))));
    dr.replaceChildren(heading,h('div',{class:'drawer-body'},sec),
      src?h('div',{class:'drawer-foot'},h('a',{class:'primary',href:src,target:'_blank',rel:'noopener noreferrer'},'查看原公告',icon('open',16))):h('p',{class:'notice'},'尚無原公告連結'));
    dr.hidden=false;
    document.getElementById('overlay').hidden=false;
    document.querySelectorAll('body > header,body > main,body > footer,.skip').forEach(function(el){el.inert=true;});
    document.body.classList.add('detail-open');
    dr.scrollTop=0;
    close.focus({preventScroll:true});
  }
  function closeCase(){
    var dr=document.getElementById('drawer');
    if(dr.hidden)return;

    dr.hidden=true;
    document.getElementById('overlay').hidden=true;
    document.querySelectorAll('body > header,body > main,body > footer,.skip').forEach(function(el){el.inert=false;});
    document.body.classList.remove('detail-open');
    if(lastFocus&&lastFocus.isConnected)lastFocus.focus({preventScroll:true});
  }
  initHeader();
  load();
})();
