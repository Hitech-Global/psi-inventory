/* ============================================================================
 * app-perf.js — 全系统页面切换性能层（SYSTEM-WIDE PAGE SWITCH PERFORMANCE）
 * ----------------------------------------------------------------------------
 * 纯前端数据生命周期优化，不改动任何后端业务口径 / PAY / WAC / Forecast 计算。
 *
 * 三层缓存：
 *   A. Reference Cache (AppStore.ref)    —— session-long 跨页共享 reference data + inflight 去重
 *   B. Page Data Cache  (AppStore.page)  —— 页面业务列表快照，signature 分键，stale-while-revalidate
 *   C. Ephemeral UI State                —— 滚动/筛选态，不进上述两层
 *
 * Mutation-aware invalidation：api() 成功非 GET 后按 URL→page 依赖图 markDirty。
 * 禁止 clearAllCaches()；仅 invalidation 受影响页面。
 *
 * 加载顺序：必须在 app.js 之前（index.html）。本文件加载时禁止触碰 document。
 * 所有网络/缓存操作均 try/catch 包裹，缓存层任何异常都降级为「透传网络」，绝不阻断业务。
 * ==========================================================================*/
(function (global) {
  'use strict';

  // ---------- 性能 instrumentation（默认关闭，不污染生产 console）----------
  // 开启：?perf=1 或 localStorage perf=1
  function perfEnabled() {
    try {
      if (/[?&]perf=1/.test((typeof location !== 'undefined' && location.search) || '')) return true;
      if (typeof localStorage !== 'undefined' && localStorage.getItem('psi_perf') === '1') return true;
    } catch (e) {}
    return false;
  }
  var PERF = perfEnabled();
  function perf(layer, key, event, extra) {
    if (!PERF) return;
    try {
      var tag = '[APP PERF] ' + layer + ' ' + (key || '') + ' ' + event;
      if (extra != null) tag += ' ' + (typeof extra === 'object' ? JSON.stringify(extra) : extra);
      // eslint-disable-next-line no-console
      console.log(tag);
    } catch (e) {}
  }

  function langHeader() {
    try { return (typeof global.getLang === 'function' && global.getLang()) || 'zh'; } catch (e) { return 'zh'; }
  }

  // 内部 raw fetch（不带缓存，吞 status 仅供调试）；ref() 已改为带 HTTP status 检查的独立请求，
  // 页面数据后台刷新由调用方传入 fetcher（app.js 传 apiRaw，自带 401/403/error 处理）
  function rawFetch(url, opts) {
    var h = { 'Content-Type': 'application/json', 'Accept-Language': langHeader() };
    return fetch(url, { method: (opts && opts.method) || 'GET', headers: h, credentials: 'same-origin', body: opts && opts.body ? JSON.stringify(opts.body) : null })
      .then(function (r) { return r.json(); });
  }

  // ==========================================================================
  // A. Reference Cache
  // ==========================================================================
  var REF_ENDPOINTS = {
    countries: '/api/countries',
    brands: '/api/brands/all',
    warehouses: '/api/warehouses',
    skus: '/api/skus',
    suppliers: '/api/suppliers',
    currencies: '/api/currencies',
    permissions: '/api/permissions',
    warehouseCountries: '/api/warehouses/countries'
  };
  var refCache = new Map();    // key -> data
  var refInflight = new Map(); // key -> Promise（inflight 去重）
  // Ignore responses started before a mutation/logout, even when they finish afterward.
  var refGenerations = new Map(); // key -> generation
  var refEpoch = 0;               // global session generation
  var refBooted = false;

  function ref(key) {
    var url = REF_ENDPOINTS[key];
    if (!url) return Promise.reject(new Error('AppStore.ref: unknown key ' + key));
    if (refCache.has(key)) { perf('ref', key, 'HIT'); return Promise.resolve(refCache.get(key)); }
    if (refInflight.has(key)) { perf('ref', key, 'INFLIGHT'); return refInflight.get(key); }
    perf('ref', key, 'MISS');
    var requestGeneration = refGenerations.get(key) || 0;
    var requestEpoch = refEpoch;
    function stillCurrent() {
      return refEpoch === requestEpoch && (refGenerations.get(key) || 0) === requestGeneration;
    }
    // 健壮性：不使用 rawFetch（它吞掉 HTTP status）。与 api() 语义对齐：
    // 401→doLogout；非 2xx / {error:...}→抛错；任何失败都不写缓存（refCache/refInflight 清理），
    // 调用方（api() GET reference 路径 / bootstrapRefs）可安全重试。
    var p = fetch(url, { method: 'GET', headers: { 'Content-Type': 'application/json', 'Accept-Language': langHeader() }, credentials: 'same-origin' })
      .then(function (r) {
        if (r.status === 401) {
          try { if (typeof global.doLogout === 'function') global.doLogout(); } catch (e) {}
          throw new Error('HTTP 401 ' + url);
        }
        if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
        return r.json();
      })
      .then(function (d) {
        if (d && typeof d === 'object' && d.error) throw new Error(String(d.error));
        if (stillCurrent()) { try { refCache.set(key, d); } catch (e) {} }
        return d;
      })
      .catch(function (e) {
        if (stillCurrent()) { try { refCache.delete(key); } catch (e2) {} }
        throw e;
      });
    // inflight 在整条链 settle（成功写缓存后 / 失败）后才清：
    // fetch 返回 → 缓存写入之间存在窗口，过早删除会让并发调用者重复发同一请求；
    // 失败路径同样 settle 后即清，不留下 rejected inflight（调用方可安全重试）。
    var wrapped = p.then(
      function (d) { if (refInflight.get(key) === wrapped) refInflight.delete(key); return d; },
      function (e) { if (refInflight.get(key) === wrapped) refInflight.delete(key); throw e; }
    );
    refInflight.set(key, wrapped);
    return wrapped;
  }
  function invalidateRef(key) {
    try {
      if (key) {
        refGenerations.set(key, (refGenerations.get(key) || 0) + 1);
        refCache.delete(key);
        refInflight.delete(key); // new GET must never reuse a pre-mutation request
      } else {
        refEpoch++;
        refGenerations.clear();
        refCache.clear();
        refInflight.clear();
      }
    } catch (e) {}
  }
  // 登录/startup 一次拉取跨页共享 reference data（fire-and-forget，不阻塞首屏）
  function bootstrapRefs() {
    if (refBooted) return;
    refBooted = true;
    var keys = ['countries', 'brands', 'warehouses', 'skus', 'suppliers', 'currencies', 'permissions', 'warehouseCountries'];
    keys.forEach(function (k) {
      ref(k).catch(function () { /* 单条失败不影响其它；页面仍可各自回退 api() */ });
    });
    perf('ref', 'bootstrap', 'START', keys.length);
  }

  // ==========================================================================
  // B. Page Data Cache（stale-while-revalidate）
  // ==========================================================================
  var PAGE_TTL_DEFAULT = 30000; // 30s
  var PAGE_MAX = 6;            // LRU 上限（无界 cache 禁止）
  var PAGE_ESTIMATED_BYTES_MAX = 8 * 1024 * 1024;
  var PAGE_ESTIMATE_WORK_MAX = 50000;
  var pageCache = new Map();   // pageKey -> { signature, data, fetchedAt, dirty, ttl }
  var pageBackgroundPending = new Map(); // one refresh per current page cache entry
  var pageForegroundPending = new Map(); // one latest foreground read per cache key
  var PAGE_PENDING_MAX = 24;
  var pageOrder = [];          // LRU 顺序（最近使用在前）
  var revalidators = new Map();// pageKey -> fn() 后台刷新成功后重渲染当前页

  function nowMs() { return Date.now(); }

  // Conservative insertion-time estimate of JSON-shaped data, not actual JS heap bytes.
  // Limit traversal work and avoid allocating a full JSON string or copying the payload.
  function estimatePageBytes(data) {
    var bytes=0,visited=0;
    function walk(value,depth){
      if(++visited>PAGE_ESTIMATE_WORK_MAX||depth>32){bytes=PAGE_ESTIMATED_BYTES_MAX+1;return;}
      if(value===null||typeof value!=='object'){
        bytes+=typeof value==='string'?24+value.length*2:16;
        return;
      }
      bytes+=48;
      if(Array.isArray(value)){
        for(var i=0;i<value.length&&bytes<=PAGE_ESTIMATED_BYTES_MAX;i++){bytes+=8;walk(value[i],depth+1);}
      }else{
        for(var key in value){
          if(!Object.prototype.hasOwnProperty.call(value,key))continue;
          bytes+=24+key.length*2;walk(value[key],depth+1);
          if(bytes>PAGE_ESTIMATED_BYTES_MAX)break;
        }
      }
    }
    try{walk(data,0);}catch(e){return PAGE_ESTIMATED_BYTES_MAX+1;}
    return Math.min(bytes,PAGE_ESTIMATED_BYTES_MAX+1);
  }
  function pageCacheStats(){
    var bytes=0;
    pageCache.forEach(function(entry){bytes+=entry.estimatedBytes||0;});
    return {entries:pageCache.size,estimatedBytes:bytes,budgetBytes:PAGE_ESTIMATED_BYTES_MAX,entryLimit:PAGE_MAX,foregroundPending:pageForegroundPending.size,backgroundPending:pageBackgroundPending.size};
  }
  function touch(pageKey) {
    pageOrder = pageOrder.filter(function (k) { return k !== pageKey; });
    pageOrder.unshift(pageKey);
    // Retain at least the newest entry, even when it alone exceeds the estimate budget.
    var bytes=pageCacheStats().estimatedBytes;
    while (pageOrder.length > PAGE_MAX || (pageOrder.length > 1 && bytes > PAGE_ESTIMATED_BYTES_MAX)) {
      var evicted = pageOrder.pop();
      var entry=pageCache.get(evicted);
      bytes-=entry?entry.estimatedBytes||0:0;
      pageCache.delete(evicted);
      pageBackgroundPending.delete(evicted);
      pageForegroundPending.delete(evicted);
      perf('page', evicted, 'LRU-EVICT');
    }
  }

  function peek(pageKey, signature) {
    if (!pageCache.has(pageKey)) return null;
    var e = pageCache.get(pageKey);
    if (e.signature !== signature) return null; // C7 不同 filter key 不串数据
    return e;
  }
  function isFresh(e, ttl) {
    if (!e || e.dirty) return false;
    return (nowMs() - e.fetchedAt) < (ttl || e.ttl || PAGE_TTL_DEFAULT);
  }
  function setPage(pageKey, signature, data, opts) {
    opts = opts || {};
    var ttl = opts.ttl || PAGE_TTL_DEFAULT;
    pageBackgroundPending.delete(pageKey); // a newer foreground snapshot supersedes an older refresh
    pageForegroundPending.delete(pageKey);
    pageCache.set(pageKey, { signature: signature, data: data, fetchedAt: nowMs(), dirty: false, ttl: ttl, estimatedBytes:estimatePageBytes(data) });
    touch(pageKey); // LRU 维护（含逐出）
    perf('page', pageKey, 'SET', { ttl: ttl });
  }
  function markDirty(pageKey) {
    if (pageKey) {
      var e = pageCache.get(pageKey);
      pageBackgroundPending.delete(pageKey);
      pageForegroundPending.delete(pageKey);
      if (e) { e.dirty = true; perf('page', pageKey, 'DIRTY'); }
    } else {
      pageBackgroundPending.clear();
      pageForegroundPending.clear();
      pageCache.forEach(function (e, k) { e.dirty = true; perf('page', k, 'DIRTY'); });
    }
  }
  function getPage(pageKey) { return pageCache.get(pageKey) || null; }
  function onRefresh(pageKey, fn) { try { revalidators.set(pageKey, fn); } catch (e) {} }

  // Cold/expired cache reads: share only the exact same URL, signature and language.
  // Token identity protects the cache against mutations, newer loads and logout.
  function loadPage(pageKey, signature, url, fetcher, ttl) {
    var language = langHeader();
    var existing = pageForegroundPending.get(pageKey);
    if (existing && existing.signature === signature && existing.url === url && existing.language === language) {
      perf('page', pageKey, 'FG-INFLIGHT');
      return existing.promise;
    }
    pageBackgroundPending.delete(pageKey);
    var request = { signature: signature, url: url, language: language, promise: null };
    pageForegroundPending.delete(pageKey);
    pageForegroundPending.set(pageKey, request);
    while (pageForegroundPending.size > PAGE_PENDING_MAX) {
      pageForegroundPending.delete(pageForegroundPending.keys().next().value);
    }
    request.promise = Promise.resolve().then(fetcher).then(function (d) {
      if (pageForegroundPending.get(pageKey) === request && langHeader() === language && d && !d.error) {
        setPage(pageKey, signature, d, { ttl: ttl });
      }
      return d;
    }).finally(function () {
      if (pageForegroundPending.get(pageKey) === request) pageForegroundPending.delete(pageKey);
    });
    return request.promise;
  }

  // 后台刷新：成功则更新 cache；若仍是当前可见页且 signature 未变，调 revalidator 重渲染
  function background(pageKey, signature, fetcher, ttl) {
    var entry = peek(pageKey, signature);
    if (!entry || pageForegroundPending.has(pageKey)) return;
    var existing = pageBackgroundPending.get(pageKey);
    if (existing && existing.entry === entry) {
      perf('page', pageKey, 'BG-INFLIGHT');
      return existing.promise;
    }
    var request = { entry: entry, promise: null };
    pageBackgroundPending.set(pageKey, request);
    // A mutation, replacement snapshot, eviction or logout removes the token.
    // An obsolete response must not repopulate cache or redraw a different session.
    function stillCurrent() {
      return pageBackgroundPending.get(pageKey) === request && pageCache.get(pageKey) === entry;
    }
    request.promise = Promise.resolve().then(function () {
      if (!stillCurrent()) return;
      return fetcher();
    }).then(function (d) {
      if (!stillCurrent() || d === undefined || (d && d.error)) return;
      setPage(pageKey, signature, d, { ttl: ttl });
      var rv = revalidators.get(pageKey);
      if (rv && typeof global.currentPage !== 'undefined' && global.currentPage === pageKey) {
        try { rv(); } catch (e) { perf('page', pageKey, 'REVALIDATE-ERR', String(e && e.message)); }
      }
    }).catch(function (e) {
      perf('page', pageKey, 'BG-ERR', String(e && e.message));
    }).finally(function () {
      if (pageBackgroundPending.get(pageKey) === request) pageBackgroundPending.delete(pageKey);
    });
    return request.promise;
  }

  // ==========================================================================
  // C. Mutation-aware invalidation（URL → page 依赖图）
  // ==========================================================================
  // 依赖图：成功 mutation 后只 dirty 受影响页面 + 失效相关 reference key。
  // 不相关 mutation 不会 clear 其它页面（C5）。
  function pagesForMutation(url, method) {
    var pages = [];
    var refs = [];
    var u = url || '';
    function has(p) { return u.indexOf(p) !== -1; }
    function isMasterRecordMutation(prefix) {
      var path = u.split('?')[0].replace(/\/+$/, '');
      if (method === 'POST' && path === prefix) return true;
      if (method !== 'PUT' || path.indexOf(prefix + '/') !== 0) return false;
      var recordId = path.slice(prefix.length + 1);
      return recordId.length > 0 && recordId.indexOf('/') === -1;
    }
    if (has('/api/inventory-imports')) { pages.push('inventory', 'inv-filter-options', 'replenishment', 'consignment', 'dashboard'); }
    if (has('/api/inventory') && method !== 'GET') { pages.push('inventory', 'inv-filter-options', 'replenishment'); }
    if (has('/api/proforma-invoices')) {
      pages.push('pi', 'po', 'payable-list', 'payable-cockpit', 'replenishment');
      if (isMasterRecordMutation('/api/proforma-invoices')) refs.push('brands');
    }
    if (has('/api/commercial-invoices')) {
      pages.push('ci', 'pi', 'payable-list', 'payable-cockpit', 'replenishment');
      if (isMasterRecordMutation('/api/commercial-invoices')) refs.push('brands');
    }
    // historical CI：与 CI 同链路（createHistoricalCI 写 historical_commercial_invoices/items + payment_requests +
    // payment_request_items + payment_settlement_logs + proforma_invoice_items.shipped_qty + payable_items）。
    // 注意：URL 不含子串 /api/commercial-invoices，必须单列，否则 payable-list 最多陈旧 30s。
    if (has('/api/historical-commercial-invoices')) { pages.push('ci', 'pi', 'payable-list', 'payable-cockpit', 'payment', 'replenishment'); }
    // 物流批次 —— 精准失效（route-by-route 写表审计 2026-09-07，server.js 实测）：
    // 真实费用/付款 mutation 只有 3 条（写 payable_items / ci_cost_items / payment_requests / commercial_invoices）：
    //   PUT  /api/logistics-batches/:id                → syncLogisticsCostFactsCore：payable_items + ci_cost_items +
    //                                                    commercial_invoices.import_duty_total + logistics_batches.fee_status
    //   POST /api/logistics-batches/:id/generate-cost-items      → payment_requests + ci_cost_items + import_duty_total
    //   POST /api/logistics-batches/:id/backfill-freight-payment → payment_requests + ci_cost_items + payment_settlement_logs
    //   （PUT :id 是唯一 PUT 路由；只改 ETA 等非费用字段时后端 NO_CHANGE 不产生 mutation，
    //     客户端无法区分 URL → 保守打脏，属可接受范围）
    // 其余 mutation 不写 payable/payment/CI cost，禁止打脏四页（负向测试覆盖）：
    //   POST /api/logistics-batches            → 仅 logistics_batches + business_participants + transit 重算
    //   POST /api/logistics-batches/create-with-pl → 另写 packing_lists(+items) + commercial_invoices.ci_status
    //   POST /:id/listing | /:id/notify | /:id/backfill-arrival → 仅 listing 状态/通知/到达补录，零费用链路写入
    var isLogi = has('/api/logistics-batches');
    // LOGISTICS-WARM-RETURN-P1：列表页缓存失效——任何物流批次写操作都影响列表展示
    // （状态/费用/Listing/到货/时效），必须打脏 logistics 页缓存；onMutation 仅非 GET 触发，navigation 不打脏。
    // 例外：/notify 为纯通知（不改列表任何展示列）→ 不打脏，避免无效刷新。
    if (isLogi && !has('/notify')) { pages.push('logistics'); pages.push('logistics-decision-summary'); }
    if (isLogi && (method === 'PUT' || has('generate-cost-items') || has('backfill-freight-payment'))) {
      pages.push('payable-list', 'payable-cockpit', 'ci', 'payment');
    }
    // 创建类（根路径 / create-with-pl）触发 updateInventoryTransitDataAsync 在途重算 → inventory 族；
    // listing/notify/backfill-arrival 无 transit 影响，不打脏任何页面。
    if (isLogi && method === 'POST' && !has('generate-cost-items') && !has('backfill-freight-payment') &&
        !has('/listing') && !has('/notify') && !has('/backfill-arrival')) {
      pages.push('inventory', 'replenishment', 'dashboard');
      if (has('create-with-pl')) pages.push('ci'); // 写 commercial_invoices.ci_status='ci_pl_uploaded'
    }
    if (has('/api/packing-lists')) { pages.push('ci', 'replenishment'); }
    if (has('/api/payment-requests')) { pages.push('payment', 'payable-list', 'payable-cockpit', 'ci', 'pi'); }
    if (has('/api/payable-items')) { pages.push('payable-list', 'payable-cockpit', 'payment'); }
    if (has('/api/purchase-orders')) {
      pages.push('po', 'pi');
      if (isMasterRecordMutation('/api/purchase-orders')) refs.push('brands');
    }
    if (has('/api/consignment')) { pages.push('consignment', 'inventory', 'inv-filter-options'); }
    if (has('/api/skus')) { pages.push('skus', 'inventory', 'inv-filter-options', 'pi', 'ci'); refs.push('skus', 'brands'); }
    if (has('/api/suppliers')) { refs.push('suppliers'); }
    if (has('/api/warehouses')) { pages.push('inv-filter-options'); refs.push('warehouses', 'warehouseCountries'); }
    if (has('/api/countries')) { refs.push('countries'); }
    if (has('/api/brands')) { refs.push('brands'); }
    if (has('/api/currencies')) { refs.push('currencies'); }
    if (has('/api/sales')) { pages.push('outbound', 'replenishment'); }
    return { pages: Array.from(new Set(pages)), refs: Array.from(new Set(refs)) };
  }
function onMutation(method, url, body) {
  if (!method || method === 'GET') return;
  try {
    var m = pagesForMutation(url, method);
    m.pages.forEach(function (p) { markDirty(p); });
    m.refs.forEach(function (r) {
      invalidateRef(r);
      // PI create/edit has its own 5-minute session master cache outside AppStore.
      // Keep the two cache layers coherent without clearing unrelated master data.
      try { if (window._masterCache && Object.prototype.hasOwnProperty.call(window._masterCache, r)) window._masterCache[r] = null; } catch (e2) {}
    });
    // 物流决策 detail 缓存按 combo 分键（logistics-decision-detail|range|country|transport），
    // 无法预知具体 combo，故按前缀精准打脏所有已缓存的 detail 桶（不全局清 AppStore）。
    if (url && url.indexOf('/api/logistics-batches') !== -1 && url.indexOf('/notify') === -1) {
      try { pageCache.forEach(function (e, k) { if (typeof k === 'string' && (k.indexOf('logistics-decision-summary|') === 0 || k.indexOf('logistics-decision-detail|') === 0)) markDirty(k); }); } catch (e2) {}
    }
    perf('mutation', method, url, { pages: m.pages, refs: m.refs });
  } catch (e) {}
}

  // ==========================================================================
  // 会话级清空（logout / 用户切换）
  // ==========================================================================
  function clearSession() {
    try {
      pageCache.clear(); pageBackgroundPending.clear(); pageForegroundPending.clear(); pageOrder = []; revalidators.clear();
      invalidateRef(); refBooted = false;
    } catch (e) {}
  }

  // ==========================================================================
  // D. Opt-in page/API diagnostics (default OFF; reuse ?perf=1 / psi_perf=1)
  // --------------------------------------------------------------------------
  // Read-only instrumentation: no request payloads, query strings, or business data
  // are retained. It wraps existing global functions only when diagnostics is enabled.
  var DIAG_PAGE_RENDERERS = {
    dashboard: 'renderDashboard',
    skus: 'renderSKUs',
    inventory: 'renderInventory',
    'price-system': 'renderPriceSystem',
    consignment: 'renderConsignment',
    outbound: 'renderOutbound',
    replenishment: 'renderReplenishment',
    stagnant: 'renderStagnant',
    check: 'renderCheck',
    po: 'renderPO',
    pi: 'renderPI',
    ci: 'renderCI',
    inbound: 'renderInbound',
    'wac-history': 'renderWacHistoryMatrix',
    cost: 'renderCost',
    payment: 'renderPayment',
    'payable-cockpit': 'renderPayableCockpit',
    'payable-list': 'renderPayableList',
    forwarder: 'renderForwarderAnalysis',
    'logistics-decision': 'renderLogisticsDecision',
    countries: 'renderCountries',
    warehouses: 'renderWarehouses',
    suppliers: 'renderSuppliers',
    'freight-forwarders': 'renderFreightForwarders',
    currencies: 'renderCurrencies',
    config: 'renderConfig',
    'payment-terms': 'renderPaymentTerms',
    'approval-flows': 'renderApprovalFlows',
    'approval-center': 'renderApprovalCenter',
    'expense-types': 'renderExpenseTypes',
    'allocation-rules': 'renderAllocationRules',
    users: 'renderUsers',
    roles: 'renderRoles',
    'batch-tasks': 'renderBatchTasks',
    'brand-settings': 'renderBrandSettings',
    'operation-logs': 'renderOperationLogs',
    'payment-categories': 'renderPaymentCategories',
    'payer-entities': 'renderPayerEntities'
  };
  var diagData = {
    currentPage: null,
    pageRender: [],
    navigation: [],
    api: [],
    interactionEvents: [],
    longTasks: [],
    networkResources: [],
    observerTypes: [],
    installedPages: [],
    missingPages: []
  };
  var DIAG_SAMPLE_LIMIT = 2000;

  function diagNow() {
    try {
      if (global.performance && typeof global.performance.now === 'function') return global.performance.now();
    } catch (e) {}
    return Date.now();
  }
  function diagPush(list, item) {
    list.push(item);
    if (list.length > DIAG_SAMPLE_LIMIT) list.shift();
  }
  // Browser-native measurements are opt-in, bounded, and never retain DOM targets or full URLs.
  function diagInstallObservers() {
    var Observer=global.PerformanceObserver;
    if(typeof Observer!=='function')return;
    var supported=Observer.supportedEntryTypes;
    function observe(type,options,record){
      if(supported&&supported.indexOf(type)<0)return;
      try{
        var observer=new Observer(function(list){
          list.getEntries().forEach(function(entry){try{record(entry);}catch(e){}});
        });
        observer.observe(options);
        diagData.observerTypes.push(type);
      }catch(e){}
    }
    function duration(entry){var n=Number(entry.duration);return Number.isFinite(n)&&n>=0?Math.round(n*10)/10:null;}
    observe('event',{type:'event',durationThreshold:16},function(entry){
      var ms=duration(entry);
      if(ms===null||!entry.interactionId)return;
      // Do not retain interaction IDs, text, selectors, input values or event target.
      var name=/^(click|pointerdown|pointerup|keydown|keyup|mousedown|mouseup|touchstart|touchend)$/.test(entry.name)?entry.name:'other';
      diagPush(diagData.interactionEvents,{name:name,durationMs:ms});
    });
    observe('longtask',{type:'longtask'},function(entry){
      var ms=duration(entry);if(ms!==null)diagPush(diagData.longTasks,{durationMs:ms});
    });
    observe('resource',{type:'resource'},function(entry){
      if(entry.initiatorType!=='fetch'&&entry.initiatorType!=='xmlhttprequest')return;
      var url=new URL(entry.name,global.location.href);
      if(url.origin!==new URL(global.location.href).origin||url.pathname.indexOf('/api/')!==0)return;
      var ms=duration(entry);if(ms===null)return;
      diagPush(diagData.networkResources,{path:diagApiPath(url.pathname),durationMs:ms});
    });
  }
  function diagApiPath(url) {
    var path = String(url || '').split(/[?#]/)[0];
    var match = path.match(/^(?:https?:\/\/[^/]+)?(\/api\/[^/]+)/i);
    return match ? match[1] : path;
  }
  function diagRecordPage(page, started, syncMs, failed) {
    var durationMs = Math.max(0, diagNow() - started);
    var item = {
      page: page,
      durationMs: Math.round(durationMs * 10) / 10,
      syncMs: Math.round(Math.max(0, syncMs || 0) * 10) / 10,
      failed: !!failed
    };
    diagPush(diagData.pageRender, item);
    perf('page-render', page, failed ? 'ERROR' : 'DONE', {
      duration_ms: item.durationMs,
      sync_ms: item.syncMs
    });
  }
  function diagRecordNavigation(page, started, failed) {
    var durationMs = Math.max(0, diagNow() - started);
    var item = {
      page: page || 'unknown',
      durationMs: Math.round(durationMs * 10) / 10,
      failed: !!failed
    };
    diagPush(diagData.navigation, item);
    perf('navigation', item.page, failed ? 'ERROR' : 'DONE', { duration_ms: item.durationMs });
  }
  function diagApiStart(url, method) {
    return {
      page: diagData.currentPage || global.currentPage || 'unknown',
      path: diagApiPath(url),
      method: String(method || 'GET').toUpperCase(),
      started: diagNow()
    };
  }
  function diagApiEnd(token, failed) {
    if (!token) return;
    var durationMs = Math.max(0, diagNow() - token.started);
    var item = {
      page: token.page,
      path: token.path,
      method: token.method,
      durationMs: Math.round(durationMs * 10) / 10,
      failed: !!failed
    };
    diagPush(diagData.api, item);
    perf('api-timing', token.method + ' ' + token.path, failed ? 'ERROR' : 'DONE', {
      page: token.page,
      duration_ms: item.durationMs
    });
  }
  function diagStats(rows) {
    var values = rows.map(function (row) { return Number(row.durationMs) || 0; }).sort(function (a, b) { return a - b; });
    var total = values.reduce(function (sum, value) { return sum + value; }, 0);
    function percentile(p) {
      if (!values.length) return 0;
      return Math.round(values[Math.max(0,Math.ceil(values.length*p)-1)] * 10) / 10;
    }
    return {
      count: rows.length,
      avgMs: values.length ? Math.round((total / values.length) * 10) / 10 : 0,
      p50Ms: percentile(0.5),
      p95Ms: percentile(0.95),
      maxMs: values.length ? Math.round(values[values.length - 1] * 10) / 10 : 0,
      errors: rows.filter(function (row) { return row.failed; }).length
    };
  }
  function diagGroup(rows, keyFn) {
    var groups = Object.create(null);
    rows.forEach(function (row) {
      var key = keyFn(row);
      if (!groups[key]) groups[key] = [];
      groups[key].push(row);
    });
    return Object.keys(groups).map(function (key) {
      var stats = diagStats(groups[key]);
      stats.key = key;
      return stats;
    }).sort(function (a, b) { return b.p95Ms - a.p95Ms; });
  }
  function diagReport(print) {
    var report = {
      enabled: PERF,
      generatedAt: new Date().toISOString(),
      pageCoverage: {
        configured: Object.keys(DIAG_PAGE_RENDERERS).length,
        installed: diagData.installedPages.length,
        missing: diagData.missingPages.slice()
      },
      pageRender: diagGroup(diagData.pageRender, function (row) { return row.page; }),
      navigation: diagGroup(diagData.navigation, function (row) { return row.page; }),
      apiByRoute: diagGroup(diagData.api, function (row) { return row.method + ' ' + row.path; }),
      apiByPage: diagGroup(diagData.api, function (row) { return row.page; }),
      browserMeasurements: {
        supported: diagData.observerTypes.slice(),
        // Sampled Event Timing durations are not the web-vitals INP metric.
        sampledInteractionEvents: diagGroup(diagData.interactionEvents,function(row){return row.name;}),
        longTasks: diagStats(diagData.longTasks),
        networkByRoute: diagGroup(diagData.networkResources,function(row){return row.path;})
      },
      recentPageRender: diagData.pageRender.slice(-30),
      recentApi: diagData.api.slice(-50),
      pageCache: pageCacheStats(),
      // Chromium-only optional estimate; never substitute server memory or invent a value.
      browserHeap: (function(){try{var m=global.performance&&global.performance.memory;return PERF&&m&&Number.isFinite(m.usedJSHeapSize)?{usedBytes:m.usedJSHeapSize,totalBytes:m.totalJSHeapSize,limitBytes:m.jsHeapSizeLimit}:null;}catch(e){return null;}})()
    };
    if (print && global.console) {
      try {
        if (typeof global.console.groupCollapsed === 'function') global.console.groupCollapsed('[PSI PERF] Diagnostic report');
        if (typeof global.console.log === 'function') global.console.log('Page coverage:', report.pageCoverage);
        if (typeof global.console.table === 'function') {
          global.console.table(report.pageRender);
          global.console.table(report.navigation);
          global.console.table(report.apiByRoute);
          global.console.table(report.apiByPage);
          global.console.table(report.browserMeasurements.sampledInteractionEvents);
          global.console.table(report.browserMeasurements.networkByRoute);
        }
        if (typeof global.console.groupEnd === 'function') global.console.groupEnd();
      } catch (e) {}
    }
    return report;
  }
  function diagReset() {
    diagData.pageRender.length = 0;
    diagData.navigation.length = 0;
    diagData.api.length = 0;
    diagData.interactionEvents.length = 0;
    diagData.longTasks.length = 0;
    diagData.networkResources.length = 0;
    return true;
  }
  function diagWrapRenderer(page, functionName) {
    var original = global[functionName];
    if (typeof original !== 'function' || original.__psiPerfWrapped) {
      if (typeof original !== 'function') diagData.missingPages.push(page);
      return;
    }
    var wrapped = function () {
      var started = diagNow();
      var result;
      try {
        result = original.apply(this, arguments);
      } catch (error) {
        diagRecordPage(page, started, diagNow() - started, true);
        throw error;
      }
      var syncMs = diagNow() - started;
      if (result && typeof result.then === 'function') {
        return result.then(function (value) {
          diagRecordPage(page, started, syncMs, false);
          return value;
        }, function (error) {
          diagRecordPage(page, started, syncMs, true);
          throw error;
        });
      }
      diagRecordPage(page, started, syncMs, false);
      return result;
    };
    wrapped.__psiPerfWrapped = true;
    wrapped.__psiPerfOriginal = original;
    global[functionName] = wrapped;
    diagData.installedPages.push(page);
  }
  function diagInstall() {
    if (!PERF) return;
    diagInstallObservers();
    Object.keys(DIAG_PAGE_RENDERERS).forEach(function (page) {
      diagWrapRenderer(page, DIAG_PAGE_RENDERERS[page]);
    });

    var originalShowPage = global.showPage;
    if (typeof originalShowPage === 'function' && !originalShowPage.__psiPerfWrapped) {
      var wrappedShowPage = function (page) {
        diagData.currentPage = page || 'unknown';
        var started = diagNow();
        try {
          var result = originalShowPage.apply(this, arguments);
          diagRecordNavigation(diagData.currentPage, started, false);
          return result;
        } catch (error) {
          diagRecordNavigation(diagData.currentPage, started, true);
          throw error;
        }
      };
      wrappedShowPage.__psiPerfWrapped = true;
      wrappedShowPage.__psiPerfOriginal = originalShowPage;
      global.showPage = wrappedShowPage;
    }

    var originalApi = global.api;
    if (typeof originalApi === 'function' && !originalApi.__psiPerfWrapped) {
      var wrappedApi = function (url, method, body, opts) {
        var token = diagApiStart(url, method);
        var result;
        try {
          result = originalApi.apply(this, arguments);
        } catch (error) {
          diagApiEnd(token, true);
          throw error;
        }
        if (result && typeof result.then === 'function') {
          return result.then(function (value) {
            diagApiEnd(token, false);
            return value;
          }, function (error) {
            diagApiEnd(token, true);
            throw error;
          });
        }
        diagApiEnd(token, false);
        return result;
      };
      wrappedApi.__psiPerfWrapped = true;
      wrappedApi.__psiPerfOriginal = originalApi;
      global.api = wrappedApi;
    }
  }

  global.PSIPerfDiagnostics = {
    enabled: PERF,
    report: function () { return diagReport(true); },
    snapshot: function () { return diagReport(false); },
    reset: diagReset
  };
  if (PERF && typeof global.addEventListener === 'function') {
    global.addEventListener('DOMContentLoaded', diagInstall, { once: true });
  }

  // 暴露 API（挂到全局，供 app.js 的 api() 与页面调用）
  global.AppStore = {
    ref: ref,
    invalidateRef: invalidateRef,
    bootstrapRefs: bootstrapRefs,
    clearSession: clearSession,
    perf: perf,
    onMutation: onMutation,
    page: {
      peek: peek,
      isFresh: isFresh,
      set: setPage,
      get: getPage,
      stats: pageCacheStats,
      markDirty: markDirty,
      onRefresh: onRefresh,
      background: background,
      load: loadPage,
      // 供 api() 使用：命中且新鲜则返回 data；否则返回 undefined（调用方走网络）
      hit: function (pageKey, signature, ttl) {
        var e = peek(pageKey, signature);
        if (isFresh(e, ttl)) { touch(pageKey); perf('page', pageKey, 'HIT'); return e.data; }
        return undefined;
      },
      // 供 api() 使用：命中但接近过期 → 后台刷新（不阻塞）
      maybeBackground: function (pageKey, signature, ttl, fetcher) {
        var e = peek(pageKey, signature);
        if (!e || e.dirty) return;
        var t = ttl || e.ttl || PAGE_TTL_DEFAULT;
        if ((nowMs() - e.fetchedAt) >= t * 0.8) background(pageKey, signature, fetcher, t);
      }
    },
    _internal: { pagesForMutation: pagesForMutation, REF_ENDPOINTS: REF_ENDPOINTS, rawFetch: rawFetch }
  };

  perf('init', 'app-perf', 'LOADED');
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));

// CI detail logistics presentation patch.
// app-perf.js is loaded before app.js; install only after DOMContentLoaded so the app.js
// function declarations already exist. No document access occurs during app-perf.js load.
(function (global) {
  'use strict';
  if (!global || typeof global.addEventListener !== 'function') return;

  global.addEventListener('DOMContentLoaded', function () {
    if (typeof global.renderCILogisticsShell !== 'function' || typeof global.renderCILogisticsTable !== 'function') return;

    // Preserve the canonical app.js shell (including permission-gated shared fees).
    // The fast path only changes the initial accordion state to expanded.
    // Rebuilding the whole shell here previously deleted newly added action buttons.
    var originalCILogisticsShell = global.renderCILogisticsShell;
    global.renderCILogisticsShell = function (ciId) {
      var shell = originalCILogisticsShell(ciId);
      return shell
        .replace('id="ci-caret-logi">▶</span>', 'id="ci-caret-logi">▼</span>')
        .replace('id="ci-acc-body-logi" data-rendered="0" hidden', 'id="ci-acc-body-logi" data-rendered="0"');
    };

    global.renderCILogisticsTable = function (batches, ciId) {
      var escFn = typeof global.esc === 'function' ? global.esc : function (v) { return String(v == null ? '' : v); };
      var tFn = typeof global.t === 'function' ? global.t : function (_key, fallback) { return fallback || _key; };
      var fmtDateFn = typeof global.fmtDate === 'function' ? global.fmtDate : function (v) { return v || ''; };
      var fmtMoneyFn = typeof global.fmtMoney === 'function' ? global.fmtMoney : function (v, c) { return (c ? c + ' ' : '') + Number(v || 0).toFixed(2); };
      if (!batches || !batches.length) {
        return '<div class="empty-state" style="padding:12px">' + tFn('logistics.no_batch', '该CI暂无关联物流批次') + '</div>';
      }
      var rows = batches.map(function (b) {
        var cbm = (b.pls || []).reduce(function (s, p) { return s + (Number(p.total_cbm) || 0); }, 0);
        var fv = b.freight_value_ratio == null ? '—' : (Number(b.freight_value_ratio).toFixed(2) + '%');
        var cargoValue = b.cargo_value == null ? '—' : fmtMoneyFn(b.cargo_value, b.ci_currency || '');
        return '<tr>'
          + '<td class="cell-id">' + escFn(b.batch_no || '') + '</td>'
          + '<td>' + escFn(b.forwarder_name || '—') + '</td>'
          + '<td>' + escFn(b.transport_mode || '') + '</td>'
          + '<td>' + fmtDateFn(b.eta_date) + '</td>'
          + '<td>' + fmtDateFn(b.actual_arrival_date) + '</td>'
          + '<td class="text-right">' + (b.actual_transit_days != null ? b.actual_transit_days : '—') + '</td>'
          + '<td class="text-right">' + (b.total_cartons || 0) + '</td>'
          + '<td class="text-right">' + cbm.toFixed(2) + '</td>'
          + '<td class="text-right">' + cargoValue + '</td>'
          + '<td class="text-right">' + fmtMoneyFn(b.total_freight, b.freight_currency) + '</td>'
          + '<td class="text-right">' + fv + '</td>'
          + '<td>' + escFn(b.logistics_display_status || b.logistics_status || '') + '</td>'
          + '<td>' + escFn(b.listing_status || 'pending_plan') + '</td>'
          + '<td>' + (b.listing_owner_names && b.listing_owner_names.length ? escFn(b.listing_owner_names.join('、')) : '—') + '</td>'
          + '<td class="cell-actions"><button class="action-btn" title="编辑" onclick="editLogFromCI(\'' + escFn(b.id) + '\',\'' + escFn(ciId) + '\')">✏️</button> <button class="action-btn" title="导出" onclick="toggleBatchExportMenu(\'' + escFn(b.id) + '\')">⬇️</button>'
          + '<div id="ci-logi-export-' + escFn(b.id) + '" style="display:none;margin-top:6px"></div></td>'
          + '</tr>';
      }).join('');
      return '<div class="table-container"><table class="data-table" style="font-size:12px"><thead><tr>'
        + '<th>' + tFn('logistics.col.batch_no', '物流单号') + '</th>'
        + '<th>' + tFn('logistics.col.forwarder', '货代') + '</th>'
        + '<th>' + tFn('logistics.col.transport', '运输方式') + '</th>'
        + '<th>' + tFn('logistics.col.eta', '预计到港') + '</th>'
        + '<th>' + tFn('logistics.col.arrival', '到货日期') + '</th>'
        + '<th>' + tFn('logistics.col.transit_days', '运输时效') + '</th>'
        + '<th>' + tFn('logistics.col.cartons', '箱数') + '</th>'
        + '<th>' + tFn('logistics.col.cbm', 'CBM') + '</th>'
        + '<th>' + tFn('logistics.col.cargo_value', '总货值') + '</th>'
        + '<th>' + tFn('logistics.col.freight', '综合运费') + '</th>'
        + '<th>' + tFn('logistics.col.freight_ratio', '运费/货值') + '</th>'
        + '<th>' + tFn('logistics.col.status', '状态') + '</th>'
        + '<th>' + tFn('logistics.col.listing_status', 'Listing状态') + '</th>'
        + '<th>' + tFn('logistics.col.owners', '负责人') + '</th>'
        + '<th>' + tFn('common.actions', '操作') + '</th>'
        + '</tr></thead><tbody>' + rows + '</tbody></table></div>';
    };
  }, { once: true });
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
