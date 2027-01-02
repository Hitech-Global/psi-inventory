'use strict';

(() => {
  const STORAGE_KEY = 'shopee-analytics-locale';
  // 由 i18n-langs-v1.js 提供的新语言（id/th/vi）词典与元信息；可能在旧页面未引入。
  // 放进具名函数读取：i18n-langs-v1.js 在本脚本之前以 defer 加载，执行时全局已就绪。
  // i18n 词典按需加载（性能优化）：
  //   - 默认（zh）只加载本文件的核心词典（英文 EXACT + PATTERNS + 翻译引擎）。
  //   - en / id / th / vi 的补全词典由 i18n-langs-v1.js 按需提供（window.ShopeeI18nLangs）。
  //   - pt / es 的词典由 i18n-pt-es-v1.js 按需提供（window.ShopeeI18nPtEs）。
  // LANGS / PTES 都是可变引用，懒加载完成后由 refreshDicts() 重新读取并重译。
  function readLangs() { return window.ShopeeI18nLangs || null; }
  function readPtEs() { return window.ShopeeI18nPtEs || null; }
  let LANGS = readLangs();
  let PTES = readPtEs();
  // 元信息（langTag/title/intlLocale）很小，直接内联，使 SUPPORTED/LANG_TAGS/TITLES
  // 在词典懒加载前就包含全部 7 种语言，切换语言时不会因 SUPPORTED 缺项而失效。
  const LANG_TAGS = Object.freeze({ zh: 'zh-CN', en: 'en', pt: 'pt', es: 'es', id: 'id', th: 'th', vi: 'vi', ja: 'ja' });
  const SUPPORTED = new Set(['zh', 'en', 'pt', 'es', 'id', 'th', 'vi', 'ja']);
  const TITLES = Object.freeze({
    en: 'Shopee Operations Analytics',
    pt: 'Análise de Operações Shopee',
    es: 'Analítica de Operaciones Shopee',
    id: 'Sistem Analitik Operasi Shopee',
    th: 'ระบบวิเคราะห์การดำเนินงาน Shopee',
    vi: 'Hệ thống Phân tích Vận hành Shopee',
    ja: 'Shopee運営分析システム',
  });
  const INTL_LOCALES = Object.freeze({ zh: 'zh-CN', en: 'en-US', pt: 'pt-BR', es: 'es-ES', id: 'id-ID', th: 'th-TH', vi: 'vi-VN', ja: 'ja-JP' });

  // 静态资源版本号：服务端把 web/ 目录内容哈希写进 <meta name="app-script-revision">，
  // 页面里的脚本/样式引用都带 ?v=<hash>。动态插入的词典脚本也必须带同一个版本号 ——
  // 否则线上 CDN 对不带 ?v= 的文件按默认长缓存返回旧词典，切换语言后看到的仍是旧译文。
  function assetRevision() {
    try {
      const meta = document && document.querySelector ? document.querySelector('meta[name="app-script-revision"]') : null;
      return meta && meta.getAttribute ? String(meta.getAttribute('content') || '') : '';
    } catch (error) { return ''; }
  }
  // 词典脚本完整性自愈：CDN / 隧道偶尔会把 2~3MB 的词典响应截断后正常结束，
  // <script> 的 onload 照常触发，但脚本末尾的 window.ShopeeI18nLangs / PtEs 并未赋值，
  // 于是整套日文/东盟/葡西词典静默失效（界面残留大量中英文）。
  // 这里在加载后校验全局对象是否就绪，未就绪就换带随机参数的 URL 绕过坏缓存重试，
  // 并把验证通过的 URL 记入 sessionStorage，避免同一会话反复踩同一个坏响应。
  const DICT_URL_CACHE_KEY = 'shopee-i18n-dict-urls-v1';
  function verifiedDictUrl(src) {
    const revision = assetRevision();
    try {
      const raw = sessionStorage.getItem(DICT_URL_CACHE_KEY + ':' + revision);
      if (!raw) return null;
      const map = JSON.parse(raw);
      const url = map && map[src];
      if (typeof url !== 'string' || url.indexOf(src) !== 0) return null;
      if (revision && url.indexOf('v=' + encodeURIComponent(revision)) === -1) return null;
      return url;
    } catch (error) { return null; }
  }
  function rememberDictUrl(src, url) {
    const revision = assetRevision();
    try {
      const key = DICT_URL_CACHE_KEY + ':' + revision;
      let map = {};
      try { map = JSON.parse(sessionStorage.getItem(key) || '{}') || {}; } catch (error) { map = {}; }
      map[src] = url;
      sessionStorage.setItem(key, JSON.stringify(map));
    } catch (error) {}
  }
  function versionedDictUrl(src) {
    const verified = verifiedDictUrl(src);
    if (verified) return verified;
    const revision = assetRevision();
    if (!revision) return src;
    return src + (src.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(revision);
  }
  function dictReady(src) {
    if (src.indexOf('/i18n-langs-v1.js') !== -1) {
      return !!(window.ShopeeI18nLangs && window.ShopeeI18nLangs.DICTS && window.ShopeeI18nLangs.DICTS.ja);
    }
    if (src.indexOf('/i18n-pt-es-v1.js') !== -1) return !!window.ShopeeI18nPtEs;
    return true;
  }

  // ★ 分片加载大词典：跨境隧道在 2~3MB 单次响应中途断连时，浏览器会把半截脚本
  //   当作完整响应交付（onload/onerror 均可能触发），导致整套翻译静默失效。
  //   服务端提供 ?chunk=N&size=192KB 切片，前端按序拼装后用 Blob URL 执行；
  //   切片失败只重试该切片（带随机参数绕过坏缓存），不重下整个文件。
  //   不支持 fetch/Blob 的环境（含单元测试沙箱）返回 null，回退到 <script> 加载。
  const DICT_CHUNK_SIZE = 196608;
  function dictChunkUrl(src, idx, nonce) {
    const base = versionedDictUrl(src);
    const sep = base.includes('?') ? '&' : '?';
    return base + sep + 'chunk=' + idx + '&size=' + DICT_CHUNK_SIZE + (nonce ? '&_c=' + nonce : '');
  }
  function fetchDictChunk(src, idx, nonce, retries) {
    return fetch(dictChunkUrl(src, idx, nonce), { credentials: 'same-origin' }).then(resp => {
      if (!resp.ok) throw new Error('chunk status ' + resp.status);
      const total = Number(resp.headers.get('X-Chunk-Total'));
      const fileSize = Number(resp.headers.get('X-Chunk-Size'));
      if (!total || !fileSize) throw new Error('chunk headers missing');
      return resp.arrayBuffer().then(buf => {
        const want = Math.min(fileSize, (idx + 1) * DICT_CHUNK_SIZE) - idx * DICT_CHUNK_SIZE;
        if (buf.byteLength !== want) throw new Error('chunk truncated ' + buf.byteLength + '/' + want);
        return { buf, total, fileSize };
      });
    }).catch(() => {
      if (retries <= 0) throw new Error('chunk failed');
      const nextNonce = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      return fetchDictChunk(src, idx, nextNonce, retries - 1);
    });
  }
  function loadDictByChunks(src) {
    if (typeof fetch !== 'function' || typeof Blob !== 'function' || !window.URL || typeof window.URL.createObjectURL !== 'function') {
      return Promise.resolve(null);
    }
    return fetchDictChunk(src, 0, '', 2).then(first => {
      const parts = new Array(first.total);
      parts[0] = first.buf;
      let cursor = 1;
      const worker = () => {
        if (cursor >= first.total) return Promise.resolve();
        const idx = cursor++;
        return fetchDictChunk(src, idx, '', 2).then(r => { parts[idx] = r.buf; }).then(worker);
      };
      // 公网单请求 RTT 约 1.5~3 秒，8 路并发把 16 片大词典从 4 轮压到 2 轮
      const lanes = [];
      for (let i = 0; i < Math.min(8, Math.max(0, first.total - 1)); i++) lanes.push(worker());
      return Promise.all(lanes).then(() => {
        const blob = new Blob(parts, { type: 'application/javascript; charset=UTF-8' });
        const url = window.URL.createObjectURL(blob);
        return new Promise(resolve => {
          const s = document.createElement('script');
          s.src = url;
          const finishChunk = () => {
            if (window.URL.revokeObjectURL) window.URL.revokeObjectURL(url);
            resolve(dictReady(src) ? 'ok' : 'invalid');
          };
          s.onload = finishChunk;
          s.onerror = finishChunk;
          document.head.appendChild(s);
        });
      });
    }).catch(() => null);
  }

  // 懒加载词典：动态插入 <script> 并在 onload 后继续。只在语言切换/首次非中文加载时触发，
  // 不阻塞默认中文首屏。
  // 词典加载的共享 Promise：同一词典并发触发时只加载一次；预取命中的加载也走这里。
  const DICT_LOADED = { langs: false, ptEs: false };
  const DICT_LOADING = { langs: null, ptEs: null };

  function loadDictScripts(needLangs, needPtEs) {
    return new Promise((resolve) => {
      if (!needLangs && !needPtEs) { resolve(); return; }
      let pending = 0;
      let settled = false;
      let softTimedOut = false;
      const finish = () => {
        if (settled) return;
        // ★ 慢网络下 800KB~2.8MB 的词典脚本可能超过 3s 才 onload。软兜底触发时若
        //   脚本仍在加载（pending>0），不能提前 resolve —— 否则调用方会在词典还没
        //   就绪时就刷新/翻译，`window.ShopeeI18nPtEs` 仍为 null，切到 pt/es 界面
        //   会回退成英文或保持原样（「选了西语没切换」）。这里改成等 onload/onerror
        //   真正收尾（pending 归零）再 resolve，由下方硬兜底负责绝对不卡死。
        if (softTimedOut && pending > 0) return;
        settled = true;
        resolve();
      };
      const loadScript = (src, attempt, onDone) => {
        attempt = attempt || 0;
        const s = document.createElement('script');
        s.src = src;
        const done = () => {
          const base = src.split('?')[0];
          if (dictReady(base)) {
            rememberDictUrl(base, src);
            onDone();
            return;
          }
          // 截断响应在浏览器里可能表现为 onload（半截 JS 语法错）或
          // onerror（gzip 解码失败 / 连接中断），两种都要换 URL 重试。
          if (attempt < 3) {
            if (s.parentNode && s.parentNode.removeChild) s.parentNode.removeChild(s);
            const sep = src.includes('?') ? '&' : '?';
            const nonce = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
            loadScript(src + sep + '_dict_retry=' + nonce, attempt + 1, onDone);
            return;
          }
          onDone();
        };
        s.onload = done;
        s.onerror = done;
        document.head.appendChild(s);
      };
      const load = (src) => {
        pending += 1;
        const onDone = () => { pending -= 1; if (pending <= 0) finish(); };
        loadDictByChunks(src).then(status => {
          if (status === 'ok') {
            // 分片加载已验证通过，记住干净的版本化 URL 供后续复用。
            const base = src.split('?')[0];
            const rev = assetRevision();
            if (rev) rememberDictUrl(base, base + (base.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(rev));
            onDone();
          } else {
            loadScript(src, 0, onDone);
          }
        });
      };
      if (needLangs) load(versionedDictUrl('/i18n-langs-v1.js'));
      if (needPtEs) load(versionedDictUrl('/i18n-pt-es-v1.js'));
      // 软兜底：3s 时标记超时；若脚本已 onload/onerror 完成（pending==0）则收尾，
      // 否则继续等脚本真正完成，避免「词典未加载就翻译」。
      setTimeout(() => { softTimedOut = true; finish(); }, 3000);
      // 硬兜底：极端情况下（onload 与 onerror 都不触发）最多再等 7s 强制收尾，
      // 保证语言切换绝不卡死。
      setTimeout(() => { settled = true; resolve(); }, 10000);
    });
  }

  function ensureDict(target) {
    const needLangs = (target === 'en' || target === 'id' || target === 'th' || target === 'vi' || target === 'ja') && !window.ShopeeI18nLangs;
    const needPtEs = (target === 'pt' || target === 'es') && !window.ShopeeI18nPtEs;
    if (!needLangs && !needPtEs) return Promise.resolve();
    // 共享加载 Promise：需要相同词典的并发请求复用同一个加载，避免重复插入 <script>。
    const key = needLangs && needPtEs ? 'both'
      : needLangs ? 'langs'
      : 'ptEs';
    if (DICT_LOADING[key]) return DICT_LOADING[key];
    const p = loadDictScripts(needLangs, needPtEs).then(() => {
      DICT_LOADING[key] = null;
      // 词典脚本被截断时不能标记「已加载」，否则后续切语言不会再次尝试恢复。
      if (needLangs && window.ShopeeI18nLangs) DICT_LOADED.langs = true;
      if (needPtEs && window.ShopeeI18nPtEs) DICT_LOADED.ptEs = true;
    });
    DICT_LOADING[key] = p;
    return p;
  }

  /**
   * 空闲预取词典：默认中文首屏不下载词典；页面 load 后、浏览器空闲时，用
   * <link rel="prefetch"> 把 pt/es 与 en/id/th/vi 的词典脚本提前拉进 HTTP 缓存。
   * 用户之后真正切到这些语言时，脚本已在缓存，几乎瞬间命中，不再卡 3~10 秒。
   */
  function prefetchDicts() {
    if (typeof document === 'undefined' || !document.head) return;
    const prefetch = (href) => {
      const link = document.createElement('link');
      link.rel = 'prefetch';
      link.as = 'script';
      link.href = versionedDictUrl(href);
      document.head.appendChild(link);
    };
    if (!window.ShopeeI18nLangs) prefetch('/i18n-langs-v1.js');
    if (!window.ShopeeI18nPtEs) prefetch('/i18n-pt-es-v1.js');
  }
  function scheduleDictPrefetch() {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(() => prefetchDicts(), { timeout: 4000 });
    } else if (typeof window === 'object' && window.addEventListener) {
      window.addEventListener('load', () => setTimeout(prefetchDicts, 1500), { once: true });
    }
  }
  // 英文译文 → 中文原文 的反向索引。用于「界面已经是英文、再切到西语/葡语等」时，
  // 先把英文反查回中文，再走「中文 → 目标语言」的正向词典。
  // 之前只做「中文 → 目标语言」单向映射，一旦文本节点已经是英文（而非中文原文），
  // 查目标语言词典找不到英文 key，就会原样保留英文 —— 这就是「切西语侧栏还是英文」的根因。
  const EN_TO_ZH = new Map();
  // 所有语言译文 → 中文原文的反向索引。WeakMap 只认旧字符节点；业务模块用
  // textContent / innerHTML 重建节点后，旧映射会丢失，切回中文就会残留日文/英文。
  // 因此同时保留「已翻译节点」标记，并用反向索引把残留译文还原为中文。
  const LOCALE_TO_ZH = new Map();
  function addReverseEntry(map, zh, translated) {
    if (typeof translated !== 'string' || !translated) return;
    if (!map.has(translated)) map.set(translated, zh);
    // 正向翻译会把日文全角标点统一成 ". " / ": " / ", "；反向索引必须收录同一形态。
    const normalized = translated
      .replace(/；\s*/g, '; ')
      .replace(/。\s*/g, '. ')
      .replace(/：\s*/g, ': ')
      .replace(/，\s*/g, ', ')
      .replace(/\.\.\s+/g, '. ')
      .trim();
    if (normalized && !map.has(normalized)) map.set(normalized, zh);
    // 再存一份标点无关的键，兼容翻译器在不同代码路径下产生的 ". " / "。" 差异。
    const canonical = translated
      .replace(/\.\s+/g, '。')
      .replace(/;\s+/g, '；')
      .replace(/:\s+/g, '：')
      .replace(/,\s+/g, '，')
      .replace(/\s+/g, ' ')
      .trim();
    if (canonical && !map.has(canonical)) map.set(canonical, zh);
  }
  function buildLocaleToZhIndexes() {
    for (const target of SUPPORTED) {
      if (target === 'zh') continue;
      const map = new Map();
      if (target === 'en') {
        for (const [zh, en] of EXACT) addReverseEntry(map, zh, en);
      }
      const table = target === 'pt' ? PTES?.EXACT_PT
        : target === 'es' ? PTES?.EXACT_ES
          : LANGS?.DICTS?.[target];
      if (table) {
        for (const [zh, translated] of table) addReverseEntry(map, zh, translated);
      }
      LOCALE_TO_ZH.set(target, map);
    }
  }
  function buildEnToZhIndex() {
    // 幂等：用 !EN_TO_ZH.has(en) 去重，重复调用只补充缺失项（成本很低，refreshDicts 本身就在遍历词典）。
    for (const [zh, en] of EXACT) {
      if (en && !EN_TO_ZH.has(en)) EN_TO_ZH.set(en, zh);
    }
    if (LANGS?.DICTS?.en) {
      for (const [zh, en] of LANGS.DICTS.en) {
        if (en && !EN_TO_ZH.has(en)) EN_TO_ZH.set(en, zh);
      }
    }
  }

  function refreshDicts() {
    LANGS = readLangs();
    PTES = readPtEs();
    if (LANGS && LANGS.DICTS) Object.values(LANGS.DICTS).forEach(addPunctuationAliases);
    if (PTES && PTES.EXACT_PT) addPunctuationAliases(PTES.EXACT_PT);
    if (PTES && PTES.EXACT_ES) addPunctuationAliases(PTES.EXACT_ES);
    buildEnToZhIndex();
    buildLocaleToZhIndexes();
    // ★ 词典到位后必须清掉翻译缓存：词典懒加载完成前页面已经渲染过一轮，
    //   那时查不到词条而缓存的「未翻译」结果如果继续命中，这些文案切到目标语言后
    //   会一直停在中文 / 英文（例如 24时段、展开 72商品）。
    CORE_CACHE.clear();
  }
  const requested = localStorage.getItem(STORAGE_KEY);
  let locale = SUPPORTED.has(requested) ? requested : 'zh';
  const originalText = new WeakMap();
  const originalAttrs = new WeakMap();
  const defaultTitle = document.title || '电商运营系统';
  document.documentElement.lang = LANG_TAGS[locale] || 'zh-CN';

  const EXACT = new Map([
    ['促销价', 'Promotional price'],
    ['活动起止时间', 'Campaign start/end'],
    ['电商运营系统', 'E-Commerce Operations System'],
    ['收起', 'Collapse'],
    ['展开', 'Expand'],
    ['紧凑', 'Compact'],
    ['舒适', 'Comfortable'],
    ['国家 × 品牌 × 店铺统一管理；先看经营，再下钻广告组与 SKU。', 'Country × Brand × Shop management; start with business performance, then drill down to ads and SKUs.'],
    ['检查数据源…', 'Checking data sources…'],
    ['经营总览', 'Business Overview'],
    ['店铺诊断', 'Shop Diagnosis'],
    ['广告诊断', 'Ads Diagnosis'],
    ['流量诊断', 'Traffic Diagnosis'],
    // ★ 下面这几条以前没在表里 ——
    //   所以切成英文时它们还是中文，
    //   一个英文的侧栏里夹着几个中文项，
    //   看着像是没做完。
    ['流量漏斗', 'Traffic Funnel'],
    ['店铺活动', 'Store Activities'],
    ['店铺健康', 'Store Health'],
    ['视频与直播', 'Video & Livestream'],
    ['内容营销', 'Content Marketing'],
    ['经营数据', 'Business Data'],
    ['达人概览', 'Creator Overview'],
    ['用户管理', 'User Management'],
    ['角色管理', 'Role Management'],
    ['数据状态', 'Data Health'],
    // ★ 那张表把次要列收起来了 ——
    //   这两句是收起与展开时按钮上写的。
    ['显示全部指标', 'Show all metrics'],
    ['收起次要指标', 'Hide extra metrics'],
    // ★ 授权出错时说的那几句话 ——
    //   每句单独一行，i18n 的对照表是整串精确匹配，
    //   拼在同一个文本节点里的后缀不会被翻译。
    ['授权未完成', 'The authorization did not finish'],
    ['你的登录状态已过期，请重新登录后再授权', 'Your sign-in has expired — sign in again before authorizing'],
    ['授权链接已过期，请重新点一次「连接」', 'The authorization link has expired — click Connect again'],
    ['这个授权链接已经用过了，请重新点一次「连接」', 'This authorization link has already been used — click Connect again'],
    ['这个授权链接对不上，请重新点一次「连接」', 'This authorization link does not match — click Connect again'],
    ['平台没有把授权码送回来', 'The platform did not send an authorization code back'],
    ['Shopee 拒绝了这次授权', 'Shopee refused this authorization'],
    ['Shopee 返回的授权结果无法识别', 'The authorization result from Shopee could not be read'],
    ['用授权码换取令牌时失败', 'Exchanging the authorization code for a token failed'],
    ['授权的店铺与本系统已配置的店铺不一致', 'The authorized shop is not one of the shops configured here'],
    ['这个应用还没有配置 partner id / partner key', 'This application has no partner id / partner key configured'],
    ['不知道这个应用', 'Unknown application'],
    ['这个应用在后台登记的回调域名不是我们的', 'The redirect domain registered for this application is not ours'],
    ['这个应用的授权被停用了', 'Authorization for this application is turned off'],
    // ★ 订单页
    ['订单', 'Orders'],
    ['订单总数', 'Orders'],
    ['已付款', 'Paid'],
    ['已取消', 'Cancelled'],
    ['取消率', 'Cancellation rate'],
    ['营业额', 'Sales'],
    ['客单价', 'Average order value'],
    ['没有拿到金额', 'No amount was reported'],
    ['平台上给到的订单 —— 多少单、多少钱、取消了多少，按天和按状态分开看。', 'The orders the platform reported — how many, how much, how many cancelled, by day and by status.'],
    ['按状态', 'By status'],
    ['点一个状态，下面的订单明细就只看它。', 'Click a status and the orders below show only that one.'],
    ['按天', 'By day'],
    ['取消掉的订单不算营业额，所以金额那一列只算没取消的。', 'Cancelled orders are not sales, so the amount column counts only the ones that were not cancelled.'],
    ['订单明细', 'Order details'],
    ['订单号', 'Order number'],
    ['下单时间', 'Placed at'],
    ['商品数', 'Items'],
    ['状态', 'Status'],
    ['金额', 'Amount'],
    ['币种', 'Currency'],
    ['占比', 'Share'],
    ['上一页', 'Previous page'],
    ['下一页', 'Next page'],
    ['已完成', 'Completed'],
    ['已发货', 'Shipped'],
    ['待确认收货', 'To confirm receipt'],
    ['待发货', 'To ship'],
    ['待出货', 'Ready to ship'],
    ['待付款', 'Unpaid'],
    ['待退货', 'To return'],
    ['取消中', 'Cancelling'],
    ['退货中', 'Returning'],
    ['待处理', 'Pending'],
    ['没有符合筛选条件的店铺', 'No shops match the filters'],
    ['这个区间没有订单。', 'No orders in this period.'],
    ['授权没有走完 —— 浏览器没有回到这个系统', 'The authorization did not finish — the browser never came back'],
    ['每一次浏览器都停在别处，没有回到我们的回调地址。如果它停在开放平台的页面上，说明那个应用在后台登记的「Redirect URL」不是我们的地址，它没地方可回。请把这个应用的「Redirect URL」登记成：', 'Each time the browser ended somewhere else instead of at our callback. If it ended on the platform\'s own page, the "Redirect URL" registered for this application is not our address, so it had nowhere to send you. Register this in the application\'s "Redirect URL" box:'],
    ['（这里填完整地址，不是上面那个只填域名的框；域名在上方那个「回调域名」里。）', '(The full address goes here — not in the domain-only box above; the domain is the one shown further up.)'],
    ['平台接入', 'Platform Connections'],
    ['店铺接口', 'Shop Connections'],
    ['Shopee', 'Shopee'],
    ['TikTok', 'TikTok'],
    ['设置', 'Settings'],
    ['ERP 已连接', 'ERP connected'],
    ['Brand Portal 已连接', 'Brand Portal connected'],
    ['TikTok Shop 已连接', 'TikTok Shop connected'],
    ['授权未完成', 'Authorization did not complete'],
    ['国家', 'Country'], ['全部国家', 'All Countries'],
    ['品牌', 'Brand'], ['全部品牌', 'All Brands'],
    ['店铺', 'Shop'], ['全部店铺', 'All Shops'],
    ['开始日期', 'Start Date'], ['结束日期', 'End Date'],
    ['读取数据', 'Load Data'], ['读取分析', 'Load Analysis'], ['生成分析', 'Generate Analysis'], ['刷新全部', 'Refresh All'], ['刷新单店', 'Refresh Shop'], ['重置', 'Reset'],
    ['等待数据。', 'Waiting for data.'], ['等待数据', 'Waiting for data'], ['等待', 'Waiting'],
    ['正在读取店铺配置…', 'Loading shop configuration…'], ['读取店铺状态中…', 'Loading shop status…'],
    ['经营变化诊断', 'Business Change Diagnosis'],
    ['与上一等长周期比较；这里显示经营信号，不把相关变化直接当作因果。', 'Compared with the previous equal-length period; signals show correlated changes, not assumed causation.'],
    ['国家 × 品牌汇总', 'Country × Brand Summary'],
    ['先看业务板块，再下钻到具体店铺。金额仍按当地币种展示。', 'Review business segments first, then drill down to shops. Monetary values remain in local currency.'],
    ['店铺经营矩阵', 'Shop Performance Matrix'],
    ['按国家、品牌和店铺比较；跨币种金额不会直接相加。', 'Compare by country, brand and shop; amounts in different currencies are not summed directly.'],
    ['币种', 'Currency'], ['销售额', 'Sales'], ['销售变化', 'Sales Change'], ['订单', 'Orders'],
    ['广告占比', 'Ad Spend Ratio'], ['销售金额占比', 'GMV Share'], ['退款金额', 'Refund Amount'],
    ['主要信号', 'Primary Signal'], ['退货/退款', 'Returns / Refunds'],
    ['销售额变化', 'Sales Change'], ['商品点击变化', 'Product Click Change'], ['点击→订单', 'Click → Order'],
    ['客单价变化', 'AOV Change'], ['估算非广告归因销售变化', 'Estimated Non-Ad Sales Change'], ['广告GMV变化', 'Ad GMV Change'],
    ['店铺诊断需要选择单个店铺', 'Shop Diagnosis requires one shop'],
    ['先按国家/品牌筛选，再选择具体店铺。', 'Filter by country/brand first, then select a shop.'],
    ['店铺经营诊断', 'Shop Performance Diagnosis'], ['与上一等长周期比较。', 'Compared with the previous equal-length period.'],
    ['每日经营趋势', 'Daily Business Trend'],
    ['双日和每月25日单独标记，避免把活动日直接当普通日基线。', 'Double-day campaigns and the 25th are flagged separately so event days are not treated as ordinary-day baselines.'],
    ['日期', 'Date'], ['事件', 'Event'], ['商品点击', 'Product Clicks'], ['客单价', 'AOV'],
    ['估算非广告归因销售', 'Estimated Non-Ad Sales'], ['商品经营矩阵', 'Product Performance Matrix'],
    ['商品总表现 × 广告表现；有 Product Card 时会补充总 CVR / 加购率。', 'Product performance × ad performance; Product Card adds total CVR / Add To Cart Rate when available.'],
    ['商品', 'Product'], ['总销售额', 'Total Sales'], ['总订单', 'Total Orders'], ['商品总转化率', 'Total Product Conversion Rate'],
    ['直接销售金额占比', 'Direct GMV Share'], ['保本ROAS', 'Break-even ROAS'], ['估算非直接归因销售', 'Estimated Non-Direct Sales'], ['商品信号', 'Product Signal'],
  ]);
  [
    ['广告诊断需要选择单个店铺', 'Ads Diagnosis requires one shop'],
    ['国家/品牌可以先筛选，再从“店铺”选择具体店铺。', 'Filter by country/brand first, then select a specific shop.'],
    ['单品广告', 'Single Product Ad'], ['广告组', 'Ad Group'], ['全店推', 'Shop GMV Max'],
    ['广告 Campaign', 'Ad Campaign'], ['按花费排序；点击查看所选周期诊断。', 'Sorted by Expense; click to view diagnosis for the selected period.'],
    ['广告组诊断', 'Ad Group Diagnosis'], ['选择左侧 Campaign。', 'Select a Campaign on the left.'],
    ['还没有选择 Campaign', 'No Campaign selected'],
    ['系统会按订单量 → ROAS → Funnel → SKU结构 → Action 分析。', 'The system analyzes Orders → ROAS → Funnel → SKU Structure → Action.'],
    ['Campaign 明细', 'Campaign Details'], ['单品广告 · Shopee API', 'Single Product Ad · Shopee API'],
    ['全店推 · Shopee API', 'Shop GMV Max · Shopee API'],
    ['广告组明细', 'Ad Group Details'],
    ['Shopee Ad Group 导出字段顺序 · 数据日期 / 商品数为系统补充', 'Shopee Ad Group export column order · Data Date / Product Count are system-added'],
    ['批量导入', 'Batch Import'], ['关闭', 'Close'],
    ['批量导入广告组', 'Batch Import Ad Groups'],
    ['先 preview 全部文件；只有全部通过正式范围校验后才可确认。', 'Preview all files first; confirmation is enabled only after every file passes formal scope validation.'],
    ['拖拽或选择 CSV / XLSX 文件', 'Drag or select CSV / XLSX files'],
    ['Preview 全部文件', 'Preview All Files'], ['确认批量导入', 'Confirm Batch Import'], ['继续导入未完成文件', 'Resume Unfinished Imports'],
    ['尚未选择文件。Preview 不会写入数据。', 'No files selected. Preview does not write data.'],
    ['注册新店铺 · Manual Import Only', 'Register New Shop · Manual Import Only'],
    ['注册店铺并继续', 'Register Shop and Continue'],
    ['全部店铺数据状态', 'All Shop Data Health'],
    ['先看哪个国家 / 品牌 / 店铺出现同步或 Token 异常，再下钻单店详情。', 'Identify sync or token issues by country / brand / shop, then drill into shop details.'],
    ['最后同步', 'Last Sync'], ['错误', 'Errors'], ['提醒', 'Warnings'],
    ['检查 API 同步、新鲜度与 Token 状态。', 'Check API sync, freshness and token status.'],
    ['历史数据完整度', 'History Coverage'], ['未配置起始日期', 'Start date not configured'],
    ['每日明细', 'Daily Details'], ['店铺级 Product Ads 汇总 · 环比上一日', 'Shop-level Product Ads summary · vs previous day'],
    ['等待店铺', 'Waiting for shop'], ['暂无API汇总', 'No API summary'],
    ['请选择单个店铺与日期范围。', 'Select one shop and a date range.'],
    ['当前周期暂无 Product Card 店铺级汇总。', 'No shop-level Product Card summary for the current period.'],
    ['选择店铺后读取 Product Card 总览。', 'Select a shop to load the Product Card overview.'],
    ['商品广告总览与下钻', 'Product Ads overview and drill-down'],
    ['总览', 'Overview'], ['商品明细', 'Product Details'], ['下一步', 'Next Step'],
    ['继续观察。', 'Continue observing.'], ['正在读取 Campaign 明细...', 'Loading Campaign details...'],
    ['单品广告明细', 'Single Product Ad Details'], ['广告明细', 'Ad Details'], ['关闭明细', 'Close details'],
    ['广告状态', 'Ad Status'], ['全部', 'All'], ['进行中', 'Ongoing'], ['暂停中', 'Paused'], ['已结束', 'Ended'], ['已删除', 'Deleted'],
    ['当前状态筛选没有单品广告。', 'No Single Product Ads match the selected status.'],
    ['当前状态筛选没有广告组。', 'No Ad Groups match the selected status.'],
    ["访客、浏览、点击与转化率来自**品牌主体（Brand Portal）**那一类应用的销售表现明细接口 （v2.principal.get_shop_sales_performance_detail，官方公告写明 Indonesia 在支持站点内）—— 在「平台接入」页给「Shopee Brand Portal」点一次「连接」完成授权后，同步与回填会自动带出这一组，不用再手工导入。（平台没有面向单店的访客接口：15 个候选路径实测全是「没有这个接口」。在这家店接品牌应用之前，只能从卖家中心导出「店铺数据（Shop Statistics）」报表后带进来 —— 在「数据状态」页点「导入访客数据」，可以一次选好几份，文件会按文件名自动认店。）", "Visitors, views, clicks and conversion rates come from the sales performance detail interface (v2.principal.get_shop_sales_performance_detail) of the Brand Portal type of application (v2.principal.get_shop_sales_performance_detail, the official announcement states that Indonesia is within the supported site) - After clicking \"Connect\" on \"Shopee Brand Portal\" on the \"Platform Access\" page to complete authorization, synchronization and backfilling will automatically bring out this group, no need to import manually. (The platform does not have a visitor interface for a single store: all 15 candidate paths were measured as \"no such interface\". Before this store received the brand application, it could only export the \"Shop Statistics\" report from the Seller Center and bring it in - \"Import Visitor Data\" on the \"Data Status\" page, you can select several at a time, and the file will automatically identify the store according to the file name.)"],
    ["在「平台接入」页给「Shopee Brand Portal」点一次「连接」完成授权后，同步与回填会自动带出直播场次、直播时长、观看人数与直播成交额。（后台的 Livestream 应用管的是**自己的直播间**——开播、挂商品、看实时点赞；它没有「列出所有直播场次」的接口，所以店铺层面的直播表现取自 Brand Portal。）", "After clicking \"Connect\" to \"Shopee Brand Portal\" on the \"Platform Access\" page to complete the authorization, synchronization and backfilling will automatically bring out the number of live broadcast sessions, live broadcast duration, number of viewers, and live broadcast transaction volume. (The Livestream application in the background manages **its own live broadcast room** - starting broadcasts, listing products, and viewing real-time likes; it does not have an interface to \"list all live broadcast sessions\", so the live broadcast performance at the store level is taken from the Brand Portal.)"],
    ["：退货退款率、取消率、迟发率、客服满意率", ": Return/refund rate, cancellation rate, late dispatch rate, customer service satisfaction rate"],
    ["联盟营销（Affiliate）应用授权后，同步会带出达人带来的销售、订单、佣金、投产比，以及内容播放与商品点击。（这一组以前只能从卖家中心导出后导入 —— 那是**没授权**，不是平台没有这个接口。）★ 但 AMS Free Sample 与 AMS Content Viewers 这两项，平台**根本不提供** —— 它给的是播放量，不是观看人数；也没有免费样品这一口径。这两项会一直显示「—」，不是同步没跑到。", "After the affiliate marketing (Affiliate) application is authorized, it will simultaneously bring out the sales, orders, commissions, production ratio, content playback and product clicks brought by the experts. (This group could only be exported and imported from the Seller Center in the past - that was because there was no authorization, not because the platform did not have this interface.) ★ But the platform **does not provide AMS Free Sample and AMS Content Viewers at all** - it gives the number of views, not the number of viewers; there is no such thing as free samples. These two items will always display \"-\", which means they are not synchronized."],
    ["访客 ↓", "Visitors ↓"],
    ["有", "Yes"],
    ["营业额、订单数、销量、商品点击、商品浏览、访客数、商品转化率、下单转化率、优惠券销售额、用券买家数、用券率、券折扣率、券成本", "Sales, orders, units sold, product clicks, product views, visitors, product conversion rate, order conversion rate, coupon sales, coupon buyers, coupon usage rate, coupon discount rate, coupon cost"],
    ["店铺评分、客服满意率、回复率、迟发率、未履约率、备货时长、取消率、退货退款率、预订单违规率、预订单违规金额、严重商品违规、其他商品违规、违禁商品、假货与侵权、垃圾商品、履约失败、商品下架、客服失败", "Shop rating, CS satisfaction rate, response rate, late dispatch rate, non-fulfilment rate, preparation time, cancellation rate, return/refund rate, pre-order violation rate, pre-order violation amount, severe listing violations, other listing violations, prohibited items, counterfeit & IP infringement, spam listings, fulfilment failure, delisted items, CS failure"],
    ["退货单号、订单号、状态、原因、原因说明、币种、退款金额、申请时间、更新时间、退货商品编号、规格、数量、商品单价、商品退款金额、退货物流单号", "Return ID, order ID, status, reason, reason note, currency, refund amount, requested at, updated at, returned item ID, model, quantity, unit price, item refund amount, return tracking number"],
    ["优惠券编号、券码、券名、券类型、奖励类型、面额 / 折扣、最低消费、折扣上限、发放量、已使用量、生效时间、失效时间、适用商品", "Voucher ID, voucher code, voucher name, voucher type, reward type, face value / discount, minimum spend, discount cap, issued quantity, used quantity, valid from, valid until, applicable products"],
    ["折扣活动编号、活动名、状态、开始时间、结束时间、适用商品数、适用规格数、原价、促销价、促销库存", "Discount ID, campaign name, status, start time, end time, applicable products, applicable models, original price, promo price, promo stock"],
    ["扣分项、原因码、严重程度、发生日期", "Deduction item, reason code, severity, date"],
    ["处罚项、原因码、严重程度、发生日期", "Penalty item, reason code, severity, date"],
    ["商品编号、标题、问题类型、严重程度、发生日期", "Item ID, title, issue type, severity, date"],
    ["订单号、原因码、严重程度、发生日期", "Order ID, reason code, severity, date"],
    ["指标名、原因码、订单明细", "Metric name, reason code, order details"],
    ["商品编号、曝光、点击、访客、加购、下单", "Item ID, impressions, clicks, visitors, add-to-cart, orders"],
    ["订单、商品 SKU、库存、物流面单、退款退货、payout 账单、买家基础订单信息、批量刊登、发货履约", "Orders, item SKUs, stock, shipping labels, refunds & returns, payout bills, basic buyer order info, bulk listing, fulfilment"],
    ["Business Insights 流量、广告数据、AMS 联盟、直播专属绩效", "Business Insights traffic, ads data, AMS affiliate, livestream-specific performance"],
    ["新增 / 编辑商品、修改标题图片价格库存、类目、属性、批量上架下架、商品列表", "Create / edit products, update title/images/price/stock, categories, attributes, bulk publish/unpublish, product list"],
    ["订单、流量、广告、联盟、直播数据", "Orders, traffic, ads, affiliate, livestream data"],
    ["订单明细、订单状态、运单、RTS、取消退款、物流轨迹、面单", "Order details, order status, waybill, RTS, cancellation/refund, tracking history, shipping label"],
    ["商品批量刊登、流量、广告、联盟数据", "Bulk product listing, traffic, ads, affiliate data"],
    ["平台拨款 Payout、手续费、佣金、广告费扣款、退款账单、财务流水对账", "Platform payout, handling fees, commission, ad fee deductions, refund bills, financial reconciliation"],
    ["订单商品详情、流量、广告计划、联盟、直播", "Order item details, traffic, ad campaigns, affiliate, livestream"],
    ["全店 UV/PV、曝光、点击率、转化率、流量来源（搜索 / 推荐）、店铺活动（bundle、折扣）、店铺大盘报表", "Store-wide UV/PV, impressions, CTR, conversion rate, traffic sources (search / recommendation), store campaigns (bundle, discount), store dashboard reports"],
    ["付费广告明细、AMS 联盟佣金达人数据、直播单独绩效", "Paid ads details, AMS affiliate commission & creator data, standalone livestream performance"],
    ["广告计划 / 广告组 / 关键词、花费、曝光、点击、广告订单、ROAS、启停广告、出价调整、广告小时报表", "Campaigns / ad groups / keywords, spend, impressions, clicks, ad orders, ROAS, pause/resume ads, bid adjustments, hourly ad reports"],
    ["自然流量 BI 大盘、联盟达人数据、普通订单库存", "Organic traffic BI dashboard, affiliate creator data, regular order inventory"],
    ["寄售仓库存、寄售订单、寄售结算（很少用到）", "Consignment warehouse stock, consignment orders, consignment settlement (rarely used)"],
    ["普通店铺订单、广告、营销流量", "Regular shop orders, ads, marketing traffic"],
    ["物流报价、物流渠道配置、第三方货代对接", "Shipping quotes, logistics channel setup, third-party forwarder integration"],
    ["创建直播、直播间商品、直播基础观看 / 点击 / 成交、直播场次管理、直播回放信息", "Create livestream, livestream products, basic views / clicks / orders, session management, replay info"],
    ["店铺自然流量、CPC 广告、AMS 联盟佣金", "Store organic traffic, CPC ads, AMS affiliate commission"],
    ["联盟活动、达人列表、联盟渠道成交、联盟佣金、联盟报表、达人计划启停", "Affiliate campaigns, creator list, affiliate channel sales, affiliate commission, affiliate reports, creator plan pause/resume"],
    ["店铺 BI 自然流量、付费广告、普通订单大盘", "Shop BI organic traffic, paid ads, regular order dashboard"],
    ["短视频上传、视频列表、视频基础播放数据、视频商品挂载", "Short video upload, video list, basic video views, product tagging"],
    ["广告、联盟、订单、店铺流量大盘", "Ads, affiliate, orders, shop traffic dashboard"],
    ["品牌旗舰店权限、品牌物料、品牌活动、品牌专属后台数据（品牌方使用）", "Brand flagship store permissions, brand assets, brand campaigns, brand-exclusive backend data (for brand owners)"],
    ["流量结构（广告带来 vs 自然带来）", "Traffic mix (paid vs organic)"],
    ["TikTok Open API 的订单对象没有流量来源字段，无法把订单拆成「广告带来」与「自然带来」。", "The order object of TikTok Open API does not have a traffic source field, and the order cannot be split into \"brought by advertising\" and \"brought by organic matter\"."],
    ["依赖 direct/broad 拆分的规则在 TikTok 侧不适用：流量结构、投放信号稳定性、成熟度分档。", "Rules that rely on direct/broad split do not apply on the TikTok side: traffic structure, delivery signal stability, maturity tiering."],
    ["成熟度分档", "Maturity tier"],
    ["成熟度引擎用 direct 订单的日序列算变异系数、分配稳定性、领头商品延续性，TikTok 侧没有 direct 订单。", "The maturity engine uses the daily series of direct orders to calculate the coefficient of variation, distribution stability, and leading product continuity. There are no direct orders on the TikTok side."],
    ["TikTok 店铺不给成熟度分档，只给效率类结论。", "The TikTok store does not grade maturity levels, only efficiency conclusions."],
    ["直接归因 ROAS", "Direct-attribution ROAS"],
    ["TikTok 订单级没有流量来源字段，拆不出「广告直接带来的订单」，因此没有 direct 口径的 ROAS。", "There is no traffic source field at the TikTok order level, and \"orders directly brought by advertising\" cannot be separated, so there is no direct ROAS."],
    ["与 Shopee 店铺对比 direct ROAS 时，这一项在 TikTok 侧不可得。", "When comparing direct ROAS with Shopee stores, this item is not available on the TikTok side."],
    ["结算净收益", "Net settlement proceeds"],
    ["落地动作", "Action to take"],
    ["把这个净收益作为基线，反推广告需要达到的 ROAS 门槛。", "Use this net income as a baseline to infer the ROAS threshold that advertising needs to reach."],
    ["归因 GMV ÷ 平台归因花费", "Attributed GMV ÷ platform-attributed spend"],
    ["同一张 GMV Max 报表", "The same GMV Max report"],
    ["口径最干净，但它含自然流量，不是广告的净贡献。", "The caliber is the cleanest, but it contains natural traffic and is not the net contribution of advertising."],
    ["花费占归因 GMV 比例", "Spend share of attributed GMV"],
    ["纯付费花费 ÷ 平台归因 GMV", "Paid-only spend ÷ platform-attributed GMV"],
    ["跨两张报表", "Spread across two reports"],
    ["衡量投放强度，不是广告效率。分子分母不同源。", "Measure delivery intensity, not advertising efficiency. The numerator and denominator have different origins."],
    ["结算净收益 ÷ 纯付费花费", "Net settlement proceeds ÷ paid-only spend"],
    ["结算账单 + 整合报表", "Settlement bill + integrated report"],
    ["卖家实际到手的钱，不受归因口径影响，最可靠。", "The actual money received by the seller is not affected by the attribution caliber and is the most reliable."],
    ["这个区间内没有广告相关的口径记录，诊断无法进行。", "There are no advertising-related caliber records in this range, and diagnosis cannot be made."],
    ["先在「TikTok 广告数据」里同步一次广告数据 —— 那需要先完成 TikTok 广告账户的授权。", "First synchronize the advertising data in \"TikTok Advertising Data\" - you need to complete the authorization of the TikTok advertising account first."],
    ["：GMV、订单数、件数、客单价、退款、运费、直播 / 视频 GMV 与达人 / 商家拆分，由官方店铺表现接口按天同步；在「平台接入」完成 TikTok Shop 授权后自动落库，未授权或同步失败时单元格显示「未同步」，不是 0。", ": GMV, number of orders, number of pieces, unit price, refund, freight, live broadcast/video GMV is separated from the master/merchant, and is synchronized on a daily basis by the official store display interface; it will be automatically dropped into the inventory after TikTok Shop authorization is completed in \"Platform Access\". When it is not authorized or the synchronization fails, the cell displays \"Not Synced\", not 0."],
    ["：与前一天同口径相除得到；区间首日或前一天没数据时没有前值，不计算。", ": Obtained by dividing the same caliber with the previous day; if there is no data on the first day of the interval or the previous day, there is no previous value and will not be calculated."],
    ["TikTok 店铺表现接口只回溯有限天数，且不保存历史；超出窗口的日子补不回来，这些格子标为「未同步」，不是 0。", "The TikTok store display interface only goes back a limited number of days and does not save history; days beyond the window cannot be made up, and these grids are marked \"unsynchronized\", not 0."],
    ["印度尼西亚（ID）", "Indonesia (ID)"],
    ["马来西亚（MY）", "Malaysia (MY)"],
    ["泰国（TH）", "Thailand (TH)"],
    ["越南（VN）", "Vietnam (VN)"],
    ["菲律宾（PH）", "Philippines (PH)"],
    ["新加坡（SG）", "Singapore (SG)"],
    ["中国台湾（TW）", "Taiwan, China (TW)"],
    ["巴西（BR）", "Brazil (BR)"],
    ["墨西哥（MX）", "Mexico (MX)"],
    ["平台上没有面向单店的访客接口；这一项由品牌主体（Brand Portal）的 get_shop_sales_performance_detail 提供，拿到品牌授权后自动取，不用手工导入、这个端点给的是 Buybox 商品数据，不是访客；且适用范围是 BR，我们在印尼与马来西亚 —— 拿不到这 2 项，但走「Brand Portal 的 get_shop_sales_performance_detail」可以", "There is no visitor interface for single stores on the platform; this item is provided by the get_shop_sales_performance_detail of the brand entity (Brand Portal). It is automatically obtained after obtaining the brand authorization, and does not need to be imported manually. This endpoint gives the Buybox product data, not the visitor; and the applicable scope is BR. We are in Indonesia and Malaysia - we cannot get these two items, but we can use \"get_shop_sales_performance_detail of the Brand Portal\"."],
    ["这个应用能按 session_id 查单场直播（get_session_detail / get_session_metric / get_session_item_metric 三个端点都在），但平台上没有「列出这家店播过哪几场」的端点，所以拿不到店铺直播总览（几场·几小时·多少人看·多少单）；那要走 Brand Portal 的 get_shop_livestream_performance —— 拿不到这 1 项，但走「Brand Portal 的 get_shop_livestream_performance」可以", "This application can check a single live broadcast by session_id (the three endpoints of get_session_detail / get_session_metric / get_session_item_metric are all there), but there is no endpoint on the platform to \"list which games this store has broadcast\", so you cannot get the store live stream overview (how many games·hours·how many people watched·how many orders); then you have to use Brand Portal's get_shop_livestream_performance - you can't get this 1 item, but you can use \"Brand Portal's get_shop_livestream_performance\""],
    ["Brand Portal 仅对官方店 / Mall 卖家开放，而且要已经开通了品牌主体的账号。★ 有两个页面，别搞混：「品牌门户」（brandportal.shopee.com/seller/login）是品牌运营人员看报表的后台；「授权页」（open.shopee.com/auth）是我们这个应用取令牌的那一步。★ 两个页面用的是同一套 Brand Portal 账号 ——实测 2026-12-06：同一个邮箱在两处都答「Incorrect password」（10009），而没注册的邮箱答的是「The email is not registered」（10008）。★ 所以在授权页填品牌门户那套邮箱与密码就行；不要填店铺主账号 —— 授权页只认「Brand Portal Account」这一种账号类型（平台的账号系统给这一页传的是 login_types=[6]，而 auth_type=seller 那一类是 [1,4,2]，邮箱·手机·用户名都收）。★ 若登录后出现下面几种提示，含义各不相同：「All linked principals are inactive」= 品牌主体没激活（Shopee 侧状态，换账号无用，找 Key Account Manager）；「Internal user login is not supported」= 内部账号，不能在这里登；「Your role is xxx, don't have permission to authorize this app」= 这个账号没有授权角色，要找该品牌主体的管理员（principal_admins）授权。★ 若页面提示「为了安全起见，我们已保护您的帐户，请重设您的密码以继续」—— 那是平台要求先重设密码，重设完再回来登录即可。★ 重设密码要去品牌门户那一页做（brandportal.shopee.com/seller/login，上面的「Forgot Password」）：授权页上那行「Reset Password」是常驻文案，点了没有反应。★ 授权一次，同一品牌下的所有店铺会一起生效；但每家店仍要单独填一次「品牌时区」，否则那一家的同步与回填会被跳过。★ 这一类应用能给出访客、浏览、点击与转化率（v2.principal.get_shop_sales_performance_detail，官方公告写明 Indonesia 在支持站点内）—— 后台那个叫「Marketing」的应用实测调不通，别去那儿找。", "Brand Portal is only open to official store/Mall sellers, and they must have opened an account with the brand owner. ★ There are two pages, don’t confuse them: \"Brand Portal\" (brandportal.shopee.com/seller/login) is the backend for brand operators to view reports; \"Authorization Page\" (open.shopee.com/auth) is the step where our application obtains tokens. ★ The two pages use the same Brand Portal account - actual test 2026-12-06: The same email address answered \"Incorrect password\" (10009) in both places, while the unregistered email address answered \"The email is not registered\" (10008). ★ So just fill in the brand portal’s email address and password on the authorization page; do not fill in the store’s main account – the authorization page only recognizes the account type “Brand Portal Account” (the platform’s account system passes login_types=[6] to this page, and the auth_type=seller type is [1,4,2], including email address, mobile phone, and user name). ★ If the following prompts appear after logging in, they have different meanings: \"All linked principals are inactive\" = the brand principal is not activated (Shopee side status, changing accounts is useless, find Key Account Manager); \"Internal user login is not supported\" = internal account, cannot log in here; \"Your role is xxx, don't have permission to authorize this app\" = This account does not have an authorized role, and needs to be authorized by the administrator of the brand principal (principal_admins). ★ If the page prompts \"For security reasons, we have protected your account, please reset your password to continue\" - that means the platform requires you to reset your password first. Just come back and log in after resetting. ★ To reset the password, you have to go to the brand portal page (brandportal.shopee.com/seller/login, \"Forgot Password\" above): The line \"Reset Password\" on the authorization page is the resident copywriting, but there is no response when I click it. ★ Once authorized, all stores under the same brand will take effect at the same time; however, each store must still fill in the \"Brand Time Zone\" separately, otherwise the synchronization and backfilling of that store will be skipped. ★ This type of application can give visitors, views, clicks and conversion rates (v2.principal.get_shop_sales_performance_detail, the official announcement states that Indonesia is on the supported site) - the application called \"Marketing\" in the background cannot be adjusted according to actual measurements, so don't go there to find it."],
    ["这一组每日数据由 Shopee Brand Portal（品牌主体）提供，需在「平台接入」完成 Brand Portal 授权；未授权时只能靠卖家中心导出，且不会自动更新。「直播应用」授权了也不够：平台上没有「列出这家店播过哪几场」的端点，店铺直播总览（几场·几小时·多少人看·多少单）只能走 Brand Portal。", "This set of daily data is provided by Shopee Brand Portal (brand entity), and Brand Portal authorization needs to be completed in \"Platform Access\"; if not authorized, it can only be exported through the Seller Center and will not be automatically updated. Authorization of the \"live broadcast application\" is not enough: there is no endpoint on the platform to \"list how many games this store has broadcast\", and the store live broadcast overview (how many games, hours, how many people watched, how many orders) can only be obtained through the Brand Portal."],
    ["ERP System 类", "ERP System"],
    ["Marketing 类", "Marketing"],
    ["商品描述", "Product description"],
    ["可用物流", "Available logistics"],
  ].forEach(([zh, en]) => EXACT.set(zh, en));
  [
    ['下一步动作', 'Next Actions'],
    ['按利润约束、订单量和 SKU 结构生成；作为验证动作，不替代人工决策。', 'Generated from profit constraints, order volume and SKU structure; use as validation actions, not as a replacement for human decisions.'],
    ['普通日 BASELINE', 'Ordinary Day BASELINE'], ['双日 / 25日 EVENT', 'Double Day / 25th EVENT'],
    ['SKU 赛马', 'SKU Competition'],
    ['Direct 指标优先判断商品自身；Broad 用于看广告组整体贡献。', 'Use Direct metrics to judge the product itself first; Broad reflects overall ad contribution.'],
    ['状态', 'Status'], ['内部A/B/C', 'Internal A/B/C'], ['放大资格', 'Scale Eligibility'],
    ['最低可接受ROAS', 'Minimum Acceptable ROAS'], ['花费占比', 'Expense Share'], ['平台预估ROAS', 'Platform Estimated ROAS'],
    ['SKU 时间线', 'SKU Timeline'],
    ['点击上面的 SKU，查看 Voucher / Discount / 退款 / 平台预估 ROAS / 操作记录。', 'Click a SKU above to view Voucher / Discount / Refund / Platform Estimated ROAS / operation history.'],
    ['选择一个 SKU 查看时间线。', 'Select a SKU to view the timeline.'],
    ['等待成熟度证据。', 'Waiting for maturity evidence.'],
    ['目标达成', 'Target Met'], ['盈利但低于目标', 'Profitable but Below Target'], ['低于保本', 'Below Break-even'],
    ['盈利但广告占比超限', 'Profitable but Over Ad Spend Limit'], ['目标未设置', 'Target Not Set'],
    ['广告占比正常', 'Ad Spend Ratio Within Limit'], ['广告占比超限', 'Ad Spend Ratio Over Limit'],
    ['暂无归因GMV', 'No Attributed GMV'], ['订单参考量达标', 'Order Reference Met'], ['订单量不足', 'Low Order Volume'],
    ['主力候选', 'Core Candidate'], ['保留探索', 'Keep Exploring'], ['探索样本不足', 'Insufficient Exploration Sample'],
    ['高风险空烧', 'High-risk Spend with Zero Orders'], ['商品优化候选', 'Product Optimization Candidate'],
    ['零订单继续测试', 'Continue Testing with Zero Orders'], ['零订单 / 缺少AOV', 'Zero Orders / Missing AOV'],
    ['继续观察', 'Continue Observing'], ['学习期', 'Learning'], ['收敛观察期', 'Converging'], ['稳定期', 'Stable'], ['长期未稳定', 'Long-term Unstable'],
    ['普通日', 'Ordinary Day'], ['双日', 'Double Day'], ['25日', '25th'],
    ['暂无经营变化信号。', 'No business change signals.'],
    ['等待周期对比数据。', 'Waiting for period comparison data.'],
    ['当前筛选没有国家 × 品牌汇总数据。', 'No Country × Brand summary data for the current filters.'],
    ['这个周期没有每日店铺数据。', 'No daily shop data for this period.'],
    ['当前周期没有商品层数据。', 'No product-level data for the current period.'],
    ['当前周期暂无广告组数据。', 'No Ad Group data for the current period.'],
    ['这个广告组没有保存商品层明细。', 'No saved product-level details for this Ad Group.'],
    ['当前周期没有 GMS 商品层表现。', 'No GMS product-level performance for the current period.'],
    ['当前周期没有全店推 Campaign 数据。', 'No Shop GMV Max Campaign data for the current period.'],
    ['当前周期没有可展示的全店推商品表现。', 'No Shop GMV Max product performance available for display.'],
    ['全店推商品明细暂时读取失败。', 'Shop GMV Max product details could not be loaded.'],
  ].forEach(([zh, en]) => EXACT.set(zh, en));
  [
    ['只读分析服务正常', 'Read-only analytics service healthy'], ['分析服务不可用', 'Analytics service unavailable'],
    ['从未', 'Never'], ['未知', 'Unknown'], ['最新', 'Fresh'], ['待刷新', 'Refresh Due'], ['已过期', 'Stale'], ['无数据', 'No Data'],
    ['未配置', 'Not Configured'], ['正常', 'Healthy'], ['失败', 'Failed'], ['未确认', 'Unconfirmed'], ['需处理', 'Action Needed'],
    ['店铺数', 'Shops'], ['总订单', 'Total Orders'], ['总销量', 'Total Units Sold'], ['退货/退款单', 'Returns / Refunds'],
    ['来自 Shop BI', 'From Shop BI'], ['广告归因', 'Ad-attributed'], ['退款', 'Refund'],
    ['所选范围没有金额数据。', 'No monetary data for the selected scope.'],
    ['当前筛选没有店铺诊断数据。', 'No shop diagnosis data for the current filters.'], ['当前筛选没有店铺数据。', 'No shop data for the current filters.'],
    ['当前为单一币种，可直接比较金额与广告效率。', 'The current scope uses one currency, so amounts and ad efficiency are directly comparable.'],
    ['当前包含多个币种：金额按币种分别汇总，不直接做跨币种 GMV / ROAS 合计。', 'Multiple currencies are present: amounts are summarized by currency and cross-currency GMV / ROAS are not combined.'],
    ['未配置', 'Not Configured'], ['暂无经营变化信号。', 'No business change signals.'],
    ['有花费无订单', 'Spend with No Orders'], ['低于Target', 'Below Target'], ['订单样本较充分', 'Order Sample Sufficient'], ['继续积累样本', 'Keep Building Sample'],
    ['关联商品', 'Linked Product'], ['当前自动选品', 'Current Auto-selected Products'], ['无Target', 'No Target'],
    ['仅真实Membership', 'Real Membership Only'], ['不假设永远只有1个', 'Does not assume only one product'],
    ['当前没有可用的真实 Membership 快照；系统不会用广告表现反推自动选品。', 'No real Membership snapshot is available; the system does not infer auto-selected products from ad performance.'],
    ['读取中', 'Loading'], ['读取失败', 'Load Failed'], ['错误', 'Error'],
    ['当前没有结构性动作，继续观察完整周期。', 'No structural action now; continue observing a full period.'],
    ['最近结构性操作未触发冷却阻断。', 'Recent structural changes did not trigger a cooldown block.'],
    ['数据覆盖未发现明显异常。', 'No obvious data-coverage issue detected.'],
    ['没有商品层数据。', 'No product-level data.'], ['这个周期没有已记录的运营事件。', 'No recorded operational events in this period.'],
    ['加入广告组', 'Added to Ad Group'], ['移出广告组', 'Removed from Ad Group'],
    ['正常店铺', 'Healthy Shops'], ['异常店铺', 'Shops with Issues'], ['提醒数量', 'Warnings'], ['覆盖国家', 'Countries Covered'], ['最近NAS备份', 'Latest NAS Backup'],
    ['恢复验证尚未记录', 'Restore verification not recorded'], ['同步链路无严重错误；仍请关注单个数据源的新鲜度。', 'No critical sync-chain errors; continue monitoring individual source freshness.'],
    ['发现需要处理的数据连接问题，诊断结论可能不完整。', 'Data connection issues require attention; diagnosis may be incomplete.'],
  ].forEach(([zh, en]) => EXACT.set(zh, en));

  [
    ['1 直接转化', '1 Direct Conversions'], ['2 ROAS/盈亏', '2 ROAS / Profitability'], ['3 SKU分配', '3 SKU Allocation'],
    ['4 CTR/CVR', '4 CTR/CVR'], ['5 Signal×Confidence', '5 Signal × Confidence'], ['6 Action', '6 Action'],
    ['当前阶段', 'Current Stage'], ['稳定证据', 'Stability Evidence'], ['SKU花费日均变动', 'Avg Daily SKU Spend Change'],
    ['直接转化样本', 'Direct Conversion Sample'], ['SKU花费分配', 'SKU Spend Allocation'], ['订单来源持续性', 'Order Source Continuity'],
    ['CVR稳定性', 'CVR Stability'], ['ROAS稳定性', 'ROAS Stability'], ['扩量承接', 'Scale Absorption'],
    ['当前卡点', 'Current Blockers'], ['已形成证据', 'Evidence Established'], ['暂无主要稳定性卡点', 'No major stability blocker'], ['继续累计数据', 'Keep accumulating data'],
    ['连续主力 SKU', 'Continuous Core SKU'], ['主力连续率', 'Core Continuity'], ['扩量 CVR 保持', 'Scale CVR Retention'], ['扩量 ROAS 保持', 'Scale ROAS Retention'],
    ['商品层花费覆盖', 'Product-level Spend Coverage'], ['成员 Performance 覆盖', 'Member Performance Coverage'], ['广告组成员', 'Ad Group Members'], ['有表现商品', 'Products with Performance'],
    ['STRUCTURAL ACTION GATES · 结构性动作前置条件', 'STRUCTURAL ACTION GATES · Preconditions'], ['允许受控验证', 'Controlled Validation Allowed'], ['当前阻断', 'Currently Blocked'],
    ['操作观察期', 'Operation Observation Period'], ['可受控验证', 'Controlled Validation'], ['暂不放大', 'Do Not Scale Yet'],
    ['商品自身保本ROAS；0表示尚未配置', 'Product break-even ROAS; 0 means not configured'],
    ['内部分析模型，不是 Shopee 官方字段', 'Internal analysis model, not an official Shopee field'],
    ['Signal 与 Confidence 分开；高ROAS小样本不会自动成为主力', 'Signal and Confidence are separate; high ROAS with a small sample does not automatically become a core SKU'],
    ['用于观察广告商品自身', 'Used to assess the advertised product itself'], ['预算利用率', 'Budget Utilization'], ['未读取日预算', 'Daily budget unavailable'],
    ['MATURITY · 成熟度判断', 'MATURITY · Maturity Assessment'], ['已满足', 'Met'], ['未满足', 'Not Met'], ['待更多数据', 'More Data Needed'],
    ['7天仅为最低观察窗口；25 Direct Orders 为内部成熟度参考，不是 Shopee 官方“学习完成”规则。', '7 days is only the minimum observation window; 25 Direct Orders is an internal maturity reference, not an official Shopee learning-completion rule.'],
    ['国家 *（例如 MY）', 'Country * (e.g. MY)'], ['品牌 *', 'Brand *'], ['内部显示名称（可选）', 'Internal Display Name (Optional)'],
  ].forEach(([zh, en]) => EXACT.set(zh, en));

  // ★ 视频与直播页的列名与卡片文案 —— 原先这一页几乎一句都没进表，
  //   切成英文时表头还是中文。表头是各自独立的文本节点，所以逐条精确匹配。
  [
    ['视频表现', 'Video performance'], ['视频按天', 'Video daily'], ['店铺直播日报', 'Shop livestream daily'],
    ['视频数', 'Videos'], ['直播场次', 'Live sessions'], ['直播', 'Livestream'], ['视频', 'Video'],
    ['数据日期', 'Data date'], ['观看', 'Views'], ['有效观看', 'Effective views'], ['访客', 'Viewers'],
    ['平均观看', 'Avg watch time'], ['观看时长', 'Watch time'], ['点赞', 'Likes'], ['分享', 'Shares'],
    ['评论', 'Comments'], ['买家', 'Buyers'], ['加购', 'Add to cart'], ['销量', 'Units sold'],
    ['新增粉丝', 'New followers'], ['互动', 'Interactions'], ['总观看', 'Total views'],
    ['峰值在线', 'Peak viewers'], ['时长', 'Duration'], ['点击', 'Clicks'],
    ['直播时长', 'Live hours'], ['确认订单', 'Confirmed orders'], ['确认销售额', 'Confirmed sales'],
    ['销售额（折人民币）', 'Sales (CNY)'], ['金额显示', 'Amount display'],
    // ★ 三个页签与联盟营销页签
    ['短视频', 'Short Videos'], ['联盟营销', 'Affiliate Marketing'], ['联盟营销日报', 'Affiliate daily'],
    ['来源', 'Source'], ['联盟 GMV', 'Affiliate GMV'], ['预估佣金', 'Est. commission'],
    ['新买家', 'New buyers'], ['内容数', 'Content items'], ['内容播放', 'Content views'], ['播放', 'Views'],
    ['内容观众', 'Content viewers'], ['内容点赞', 'Content likes'], ['内容评论', 'Content comments'],
    ['内容订单', 'Content orders'], ['内容销量', 'Content units'], ['达人人数', 'Affiliates'],
    ['达人销售额', 'Affiliate sales'], ['达人订单', 'Affiliate orders'], ['达人点击', 'Affiliate clicks'],
    ['达人佣金', 'Affiliate commission'], ['API 同步', 'API sync'], ['导出导入', 'Export import'],
    ['直播天数', 'Live days'], ['单场峰值最高', 'Highest peak viewers'],
    ['全部状态', 'All statuses'], ['有订单', 'Has orders'], ['无订单', 'No orders'],
    ['全部渠道', 'All channels'], ['全部来源', 'All sources'], ['在售', 'Live'],
    ['按视频 ID 去重', 'Unique by video ID'], ['按观看量加权', 'Weighted by views'],
    ['日报覆盖的不同日期数', 'Distinct days covered by the daily report'],
    ['没有符合筛选条件的记录。', 'No rows match the current filters.'],
    ['没有符合筛选条件的记录', 'No rows match the current filters.'],

    ['联盟 GMV（折人民币）', 'Affiliate GMV (CNY)'], ['预估佣金（折人民币）', 'Est. commission (CNY)'],
    ['封面', 'Cover'], ['完播率', 'Completion rate'], ['发布', 'Posted'], ['渠道', 'Channel'],
    ['内容', 'Content'], ['达人', 'Affiliate'], ['达人明细', 'By affiliate'], ['内容明细', 'By content'],
    ['社媒', 'Social media'], ['视频链接', 'Video link'], ['确认销量', 'Confirmed units'],
    ['平均完播率', 'Avg. completion rate'], ['联盟营销达人明细', 'Affiliate partners'],
    ['联盟营销内容明细', 'Affiliate content'],
    ['联盟营销转化订单明细', 'Affiliate conversion orders'],
    ['下单买家', 'Placed buyers'], ['确认买家', 'Confirmed buyers'], ['下单订单', 'Placed orders'], ['下单销量', 'Placed units'],
    ['下单销售额', 'Placed sales'], ['下单转化率', 'Placed conversion rate'], ['确认转化率', 'Confirmed conversion rate'],
    ['点击率', 'CTR'], ['下单 ABS', 'Placed ABS'], ['确认 ABS', 'Confirmed ABS'], ['下单 GPM', 'Placed GPM'], ['确认 GPM', 'Confirmed GPM'],
    ['转化单', 'Conversion orders'], ['转化单销售额', 'Conversion sales'], ['确认转化单', 'Confirmed conversion orders'],
    ['确认转化单销售额', 'Confirmed conversion sales'], ['发现场单', 'Discovery orders'], ['发现场销售额', 'Discovery sales'],
    ['确认发现场单', 'Confirmed discovery orders'], ['确认发现场销售额', 'Confirmed discovery sales'],
    ['带货视频', 'Revenue-generating videos'], ['确认带货视频', 'Confirmed revenue-generating videos'], ['挂车视频', 'Videos with products'],
    ['订单趋势', 'Order trend'], ['销售趋势', 'Sales trend'], ['类型', 'Type'], ['上传 ID', 'Upload ID'],
    ['转化订单明细', 'Conversion order details'], ['订单号', 'Order SN'], ['订单状态', 'Order status'],
    ['核验状态', 'Verification status'], ['买家状态', 'Buyer status'], ['订单类型', 'Order type'],
    ['品牌佣金', 'Brand commission'], ['下单时间', 'Placed time'], ['完成时间', 'Completed time'],
    ['转化完成时间', 'Conversion completed time'], ['关联 MCN', 'Linked MCN'], ['活动合作方', 'Campaign partner'],
    ['商品数', 'Items'], ['件数', 'Units'], ['成交金额', 'Purchase value'], ['退款', 'Refund'],
    ['MCN 佣金', 'MCN commission'], ['服务费', 'Service fee'],
    ['商品明细', 'Item details'], ['成交来源', 'Conversion sources'], ['成交订单明细', 'Conversion orders'],
    ['导入直播报表', 'Import livestream report'], ['直播报表导入历史', 'Livestream report import history'],
    ['直播报表', 'Livestream report'],
  ].forEach(([zh, en]) => EXACT.set(zh, en));

  // 葡萄牙语 / 西班牙语词典：以中文原文为键，与上面的英文词典一一对应。
  EXACT.set('排序（系统）', 'Sequence (System)');

  // 组合拆分会把「；。：」等分隔符从片段尾部剥离；为词典里带尾标点的键
  // 建立「去尾标点」别名，使拆分后的片段仍能命中整句译文（六种语言一致）。
  const TRAIL_PUNCT = /[；。：，;.,:]\s*$/;
  const PUNCT_TO_HALF = [['：', ': '], ['；', '; '], ['，', ', '], ['。', '. ']];
  function addPunctuationAliases(map) {
    if (!map || typeof map.entries !== 'function') return;
    for (const [key, value] of Array.from(map.entries())) {
      const strippedKey = key.replace(TRAIL_PUNCT, '');
      if (strippedKey !== key && !map.has(strippedKey)) {
        map.set(strippedKey, typeof value === 'string' ? value.replace(TRAIL_PUNCT, '') : value);
      }
      // 组合译文会把全角标点归一成半角（「：→: 」「；→; 」「，→, 」「。→. 」）。
      // 已经归一过的 DOM 文本 / 属性再走词典时用全角键查不到，这里补一条半角别名。
      let halfKey = key;
      let compactKey = key;
      let mixedKey = key;
      for (const [full, half] of PUNCT_TO_HALF) {
        halfKey = halfKey.split(full).join(half);
        compactKey = compactKey.split(full).join(half.trimEnd());
        // DOM 里大量说明文本是「分号/冒号后带空格，句尾句号不带空格」的半角格式，
        // 既不等于 halfKey（句号后多空格）也不等于 compactKey（分号后少空格），需单列别名。
        mixedKey = mixedKey.split(full).join(full === '。' ? '.' : half);
      }
      if (halfKey !== key && !map.has(halfKey)) map.set(halfKey, value);
      if (compactKey !== key && !map.has(compactKey)) map.set(compactKey, value);
      if (mixedKey !== key && !map.has(mixedKey)) map.set(mixedKey, value);
    }
  }
  // ★ 产品管理「折扣活动」页签与 ERP 商品折扣活动正名（六语言对齐）
  EXACT.set("商品折扣活动", "Product Discount Campaigns");
  EXACT.set("活动与商品规格逐行对应，表格支持左右滚动查看价格、折扣、库存和限购；折扣无需领券。想按商品反查请到「产品管理 → 折扣活动」。", "Each row maps a campaign to a product variation. Scroll horizontally to view prices, discounts, stock and purchase limits; no voucher claim is needed. To look up by product, go to Products → Discounts.");
  EXACT.set("商品折扣活动（ERP）", "Product Discount Campaigns (ERP)");
  EXACT.set("Shopee 同步下来的商品折扣活动：状态、起止时间、覆盖的商品与规格数，以及原价 → 促销价示例。点击「展开全部明细」可在当前列表查看完整商品与规格；与「优惠券」不同，折扣活动直接改规格促销价，无需领券。想按商品反查请到「产品管理 → 折扣活动」。日期区间按「活动期与区间有交集」筛选。", "Product discount campaigns synced from Shopee: status, start/end time, covered products and spec count, plus an original → promo price example. Click \"Show all details\" to view every product and variant in the current list. Unlike vouchers, discount campaigns change the variant promo price directly with no claim needed; to look up by product, go to \"Products → Discounts\". Date range filters by \"overlap with campaign period\".");
  EXACT.set("按商品反查 ERP 同步的折扣活动：关联活动、规格、原价 → 促销价与折扣力度。与「优惠券」不同，折扣活动直接改规格促销价，无需领券；这里只列出有折扣记录的商品，点商品名可看完整详情。", "Look up ERP-synced discount campaigns by product: linked campaigns, specs, original → promo price and discount rate. Unlike vouchers, discount campaigns change the spec promo price directly with no claim needed; only products with discount records are listed. Click a product name for full details.");
  EXACT.set("活动与价格明细", "Campaign & Price Details");
  EXACT.set("待开始", "Upcoming");
  EXACT.set("折扣活动状态", "Discount campaign status");
  EXACT.set("最大力度", "Max discount");
  EXACT.set("个活动", "campaigns");
  EXACT.set("个规格行", "spec rows");
  EXACT.set("（未命名活动）", "(Unnamed campaign)");
  EXACT.set("当前筛选下没有折扣活动。可在状态下拉切换「全部 / 已结束」，或调整顶部国家、品牌、店铺与商品筛选。", "No discount campaigns match the current filters. Try \"All / Ended\" in the status dropdown, or adjust the country, brand, shop and product filters at the top.");
  EXACT.set("来源：ERP 商品折扣活动（get_discount_list / get_discount），按商品反查；只列出有折扣记录的商品，不折人民币。活动总览见「ERP 数据 → 商品折扣活动」，单品完整活动与限购见商品详情「营销活动」。", "Source: ERP product discount campaigns (get_discount_list / get_discount), looked up by product; only products with discount records are listed, in shop currency. For the campaign overview, see \"ERP Data → Product Discount Campaigns\"; for full per-item campaigns and purchase limits, see \"Marketing\" in item details.");
  EXACT.set("切到本页后自动加载。", "Loads automatically when you open this tab.");
  EXACT.set("加载失败", "Failed to load");
  EXACT.set("折扣活动加载失败", "Failed to load discount campaigns");
  EXACT.set("促销库存", "Promotional stock");

  // ★ 产品管理「折扣活动」页签与 ERP 商品折扣活动正名（六语言对齐）

  // ★ 产品管理「折扣活动」页签与 ERP 商品折扣活动正名（六语言对齐）

  // ★ ERP 折扣活动「展开全部明细」弹窗（六语言对齐）
  EXACT.set("折扣活动明细", "Discount campaign details");
  EXACT.set("正在读取明细…", "Loading details…");
  EXACT.set("搜索商品 / 规格 / SKU", "Search product / spec / SKU");
  EXACT.set("常规库存", "Regular stock");
  EXACT.set("没有匹配的明细", "No matching items");
  EXACT.set("重试", "Retry");

  // ★ ERP 页签分组导航（六语言对齐）
  EXACT.set("数据总览", "Overview");
  EXACT.set("商品折扣", "Product Discounts");
  EXACT.set("授权说明", "Authorization Guide");
  EXACT.set("店铺活动分组", "Store Activity Sections");

  // ★ TikTok 店铺活动页：商品折扣表头与活动详情字段（Promotion API + Product API 补全口径）
  EXACT.set("商品名称", "Product name");
  EXACT.set("规格名称", "Variation name");
  EXACT.set("商品 SKU", "Seller SKU");
  EXACT.set("原价", "Original price");
  EXACT.set("促销价", "Promo price");
  EXACT.set("折扣", "Discount");
  EXACT.set("限购", "Purchase limit");
  EXACT.set("起止时间", "Start - end time");
  EXACT.set("活动类型", "Campaign type");
  EXACT.set("商品层级", "Product level");
  EXACT.set("持续时间", "Duration");
  EXACT.set("持续时间类型", "Duration type");
  EXACT.set("折扣摘要", "Discount summary");
  EXACT.set("参与限制", "Purchase rule");
  EXACT.set("目标人群", "Target audience");
  EXACT.set("库存模式", "Inventory mode");
  EXACT.set("活动指令", "Activity commands");
  EXACT.set("商品 / 规格明细", "Products / variations");
  EXACT.set("活动详情", "Campaign details");
  EXACT.set("商品目录补全（Product API：商品名 / 规格 / SKU / 原价 / 库存）", "Product catalog enrichment (Product API: name / variation / SKU / original price / stock)");
  EXACT.set("官方详情响应（Get Activity）", "Official detail response (Get Activity)");
  EXACT.set("已落库字段（列表接口）", "Stored fields (list API)");
  EXACT.set("查看原始 JSON", "View raw JSON");
  EXACT.set("向官方补全", "Fetch from TikTok");
  EXACT.set("重新拉取官方详情", "Refetch official detail");
  EXACT.set("补全中…", "Fetching…");
  EXACT.set("拉取中…", "Loading…");
  EXACT.set("官方未返回商品明细", "No product details returned");
  EXACT.set("官方未返回该活动的商品明细。", "TikTok returned no product details for this campaign.");
  EXACT.set("列表接口不含商品与规格价格，点「向官方补全」从 TikTok 拉取。", "The list API has no product or variation prices. Click \"Fetch from TikTok\" to pull them.");
  EXACT.set("正在向官方拉取商品 / 规格明细…", "Loading products and variations from TikTok…");
  EXACT.set("查看全部明细", "View all details");
  EXACT.set("商品 / 规格数", "Products / variations");
  EXACT.set("完整详情", "Full details");
  EXACT.set("优惠券与商品折扣明细；活动字段纵向合并，一个商品 ID 一行、同商品多规格行内对齐展开，自动从官方补全。", "Vouchers and product discounts; campaign fields are merged vertically, each product ID gets one row with its variations aligned inline, and details are auto-enriched from TikTok.");
  EXACT.set("优惠券与商品折扣明细；参考 Shopee 折扣活动，活动字段与商品 / 规格明细同表逐行平铺，自动从官方补全。", "Vouchers and product discounts; like Shopee discount campaigns, campaign fields and product/variation details are flattened into one table and auto-enriched from TikTok.");
  EXACT.set("已补全", "Enriched");
  EXACT.set("不限", "Unlimited");
  EXACT.set("加载明细…", "Loading details…");
  EXACT.set("明细加载失败", "Failed to load details");
  EXACT.set("需超级管理员权限", "Super admin only");
  EXACT.set("待加载", "Pending");
  EXACT.set("立即加载", "Load now");
  EXACT.set("尚未加载明细", "Details not loaded");
  EXACT.set("完整详情与原始 JSON", "Full details & raw JSON");
  EXACT.set("正在向 TikTok 官方补全商品 / 规格明细…", "Loading products and variations from TikTok…");
  EXACT.set("当前账号不是超级管理员，无法向官方拉取商品 / 规格明细。", "This account is not a super admin and cannot fetch product or variation details from TikTok.");
  EXACT.set("官方未返回该活动的商品明细（全店级 / 多买多优惠 / 购物赠礼类活动通常不含商品与规格）。", "TikTok returned no product details for this campaign (shop-wide, multi-buy or gift campaigns usually have none).");
  EXACT.set("仅超级管理员可向官方补全商品 / 规格明细。", "Only super admins can fetch product and variation details from TikTok.");
  EXACT.set("仅超级管理员可向官方补全商品 / 规格明细", "Only super admins can fetch product and variation details from TikTok");

  // ★ ERP 页签分组导航（六语言对齐）

  // ★ ERP 页签分组导航（六语言对齐）

  addPunctuationAliases(EXACT);

  const PATTERNS = [
    [/^当前页明细已加载 (\d+) \/ (\d+)$/, 'Page details loaded $1 / $2'],
    [/^查看全部（另 (\d+) 条）$/, 'View all (and $1 more)'],
    [/^(\d+) 个商品 \/ (\d+) 个规格$/, '$1 products / $2 variations'],
    [/^明细拉取失败：(.+)$/, 'Failed to load details: $1'],
    [/^已授权店铺数 (\d+)$/, 'Authorized $1 shops'],
    [/^已连接店铺数 (\d+)$/, 'Connected $1 shops'],
    [/^尝试授权次数：(\d+)$/, 'Authorization attempts: $1'],
    [/^(\d+) 需关注$/, '$1 need attention'],
    [/^(\d+) 组$/, '$1 groups'], [/^(\d+) 店$/, '$1 shops'], [/^(\d+) 商品$/, '$1 products'], [/^(\d+) 天$/, '$1 days'],
    [/^(\d+) 个$/, '$1'], [/^(\d+) SKU$/, '$1 SKU'],
    [/^较上期 (.+)$/, 'vs previous $1'], [/^环比 (.+)$/, 'vs previous $1'],
    [/^当前 (.+) → (.+)，对比上一等长周期 (.+) → (.+)。$/, 'Current $1 → $2; previous equal-length period $3 → $4.'],
    [/^Seller Centre 覆盖 (\d+)\/(\d+) 天$/, 'Seller Centre coverage $1/$2 days'],
    [/^当前周期没有单品广告数据。$/, 'No Single Product Ad data for the current period.'],
    [/^当前周期没有全店推数据。$/, 'No Shop GMV Max data for the current period.'],
    [/^(.+) · 环比上一周期 · (\d+) 商品$/, '$1 · vs previous period · $2 products'],
    [/^(\d{4}-\d{2}-\d{2}) · (\d+) 商品 · 环比上一周期$/, '$1 · $2 products · vs previous period'],
    [/^全店推 · GMS Item Performance · 环比上一周期 · (\d+) 商品$/, 'Shop GMV Max · GMS Item Performance · vs previous period · $1 products'],
    [/^Campaign #(\d+) · 正在读取$/, 'Campaign #$1 · Loading'],
    [/^最新数据：(.+)$/, 'Latest data: $1'], [/^同步：(.+)$/, 'Synced: $1'], [/^过期：(.+)$/, 'Expires: $1'], [/^上次刷新：(.+)$/, 'Last refresh: $1'],
    [/^最近成功：(.+)$/, 'Latest success: $1'], [/^最近失败：(.+)$/, 'Latest failure: $1'],
    [/^恢复验证 (.+)$/, 'Restore verified $1'], [/^日预算 (.+) \/ 日均花费 (.+)$/, 'Daily budget $1 / Avg daily spend $2'],
    [/^周等效 (.+)$/, 'Weekly equivalent $1'], [/^门槛 (.+)$/, 'Threshold $1'],
    [/^当前自动选品范围 · (\d+) 个商品$/, 'Current auto-selected scope · $1 products'],
    [/^当前 (\d{4}-\d{2}-\d{2}) → (\d{4}-\d{2}-\d{2})，对比上一等长周期 (\d{4}-\d{2}-\d{2}) → (\d{4}-\d{2}-\d{2})。经营信号用于定位下钻方向，不直接视为因果结论。$/, 'Current $1 → $2; previous equal-length period $3 → $4. Business signals guide drill-down and are not treated as causal conclusions.'],
    [/^已匹配当前周期 Product Card；店内总CVR中位数 (.+)，(\d+) 个商品需优先关注。$/, 'Product Card matched for the current period; shop median total CVR $1, $2 products need priority attention.'],
    [/^当前周期没有精确匹配的 Product Card；先显示 API 广告数据，(\d+) 个商品出现广告侧风险信号。$/, 'No exact Product Card match for the current period; API ad data is shown first, with $1 products showing ad-side risk signals.'],
    // ★ 视频与直播页：面板右上角与名称列第二行的小字
    [/^共 (\d+) 条 · 数据截至 (.+)$/, '$1 rows · latest $2'],
    [/^共 (\d+) 条 · 数据截至 (.+) · (.+)$/, '$1 rows · latest $2 · $3'],
    [/^状态 (.+)$/, 'Status $1'], [/^发布 (.+)$/, 'Published $1'],
    [/^场次 (.+)$/, 'Session $1'], [/^开播 (.+)$/, 'Started $1'], [/^下播 (.+)$/, 'Ended $1'],
    [/^视频已连 (\d+) · 直播已连 (\d+)$/, 'Video connected $1 · Livestream connected $2'],
    [/^视频已连 (\d+)$/, 'Video connected $1'],
    [/^未配汇率：(.+)，未计入$/, 'FX missing: $1 (excluded)'],
    [/^点击 (.+?) 次 · 每次 (.+?)$/, 'Click $1 times · $2 each time'],
    [/^直接订单 (.+?) 笔 · 宽口径 (.+?) 笔$/, 'Direct order $1 pen · Wide bore $2 pen'],
    [/^直接 ROAS · 宽口径 (.+?)$/, 'Direct ROAS · Wide bore $1'],
    [/^点击率 (.+?)$/, 'CTR $1'],
    [/^曝光 (.+?)$/, 'exposure $1'],
    [/^曝光 (.+?) · 平台没有格式维度，拆不出是店铺广告、品牌广告还是直播广告$/, 'Exposure $1 · The platform has no format dimension and cannot distinguish whether it is a store advertisement, a brand advertisement or a live broadcast advertisement.'],
    [/^最近同步：(.+?)$/, 'Recently synced: $1'],
    [/^最新数据日：(.+?) · 快照 (.+?) 份$/, 'Latest data date: $1 · Snapshot $2 copies'],
    [/^全部 (.+?) 店汇总$/, 'All $1 ​​stores summary'],
    [/^(.+?) · 平台店铺级广告合计：花费、曝光、点击、订单、GMV、ROAS 按天汇总。$/, '$1 · Total platform store-level advertising: spending, exposure, clicks, orders, GMV, and ROAS are summarized by day.'],
    [/^（(.+?)）—— 这是(.+?)的广告$/, '($1)——This is the advertisement of $2'],
    [/^—— 所以下面第三块是「看得见总额、看不见明细」的那部分。(.+?) (.+?)$/, '——So the third block below is the part where "the total amount can be seen, but the details cannot be seen". $1 $2'],
    [/^每日明细（(.+?) 天）$/, 'Daily details ($1 days)'],
    [/^分时表现（(.+?) 个时段）$/, 'Time-sharing performance ($1 periods)'],
    [/^日期覆盖：(.+?) \/ (.+?) 天； 缺失 (.+?) 天(.+?)$/, 'Date coverage: $1 / $2 days; $3 days missing$4'],
    [/^；无数据店铺 ID：(.+?)$/, ';No data store ID: $1'],
    [/^(.+?) 行$/, '$1 row'],
    [/^(.+?) 份$/, '$1 serving'],
    [/^接口状态已确认（(.+?)）$/, 'Interface status confirmed ($1)'],
    [/^单次最多 (.+?) 个文件$/, 'Maximum $1 files at a time'],
    [/^不支持的文件：(.+?)$/, 'Unsupported files: $1'],
    [/^(.+?) 超过 10 MB$/, '$1 exceeds 10 MB'],
    [/^(.+?) · (.+?)，未授权 · Manual Import Only$/, '$1 · $2, Unauthorized · Manual Import Only'],
    [/^已选择 (.+?) 个文件，共 (.+?) MB；开始串行 Preview。$/, '$1 files selected, totaling $2 MB; starting Serial Preview.'],
    [/^已导入 (.+?) 个文件；后台重型任务始终单文件串行。$/, '$1 files imported; background heavy tasks are always single file serial.'],
    [/^批量导入完成：(.+?) \/ (.+?)。$/, 'Batch import completed: $1/$2.'],
    [/^已选择 (.+?) 个文件，共 (.+?) MB。点击 Preview 全部文件。$/, '$1 files selected, totaling $2 MB. Click to Preview all files.'],
    [/^已选择 (.+?) 个文件，尚未 Preview。$/, '$1 files selected and not yet Previewed.'],
    [/^读取店铺失败：(.+?)$/, 'Failed to read store: $1'],
    [/^(.+?) 还没有可导入的店铺记录，请先完成授权。$/, '$1 There are no store records that can be imported, please complete authorization first.'],
    [/^响应不完整（已收到 (.+?) 字符）$/, 'Incomplete response ($1 characters received)'],
    [/^平台履约方式：(.+?)$/, 'Platform fulfillment method: $1'],
    [/^当前 (.+?) → (.+?)，对比上一等长周期 (.+?) → (.+?)。经营信号用于定位下钻方向，不直接视为因果结论。$/, 'The current $1 → $2, compared with the previous equal-length period $3 → $4. Operating signals are used to determine the drilling direction and are not directly regarded as causal conclusions.'],
    [/^BI 已覆盖 (.+?) 天$/, 'BI covered $1 days'],
    [/^（共 (.+?) 行）$/, '($1 lines total)'],
    [/^同步变化最大：(.+?) (.+?)$/, 'Maximum synchronous changes: $1 $2'],
    [/^经营约束 ≤ (.+?)$/, 'Operational constraints ≤ $1'],
    [/^本期 Product Card 已匹配；店铺 CVR 中位数 (.+?)，(.+?) 个商品需要优先关注。$/, 'This issue\'s Product Card has been matched; the store\'s median CVR is $1, and $2 products need priority attention.'],
    [/^读取失败：(.+?)$/, 'Read failed: $1'],
    [/^店铺 #(.+?)$/, 'Store #$1'],
    [/^加载失败：(.+?)$/, 'Loading failed: $1'],
    [/^第 (.+?)–(.+?) 条 · 共 (.+?) 条$/, 'Articles $1–$2 · $3 in total'],
    [/^店铺活动读取失败：(.+?)$/, 'Store activity read failed: $1'],
    [/^当前筛选：(.+?)（合计与明细按筛选；能力覆盖为累计）$/, 'Current filter: $1 (total and detail are filtered; capability coverage is cumulative)'],
    [/^未配置汇率：(.+?)$/, 'No exchange rate configured: $1'],
    [/^(.+?) · 按当前汇率折算$/, '$1 · Converted according to current exchange rate'],
    [/^(.+?) · 已用 (.+?) 次$/, '$1 · Used $2 times'],
    [/^(.+?) · 进行中 (.+?) 个$/, '$1 · $2 in progress'],
    [/^(.+?) 家 · (.+?) 条$/, '$1 home · $2 items'],
    [/^后台应用：(.+?)$/, 'Background application: $1'],
    [/^展开 (.+?) 项$/, 'Expand $1 items'],
    [/^(.+?) 张(.+?)$/, '$1 Zhang$2'],
    [/^(.+?) 个(.+?)$/, '$1$2'],
    [/^共 (.+?) 单$/, 'Total $1 ​​orders'],
    [/^· 未配置汇率：(.+?)（这些币种只显示原币）$/, '· Unconfigured exchange rate: $1 (only the original currency is displayed for these currencies)'],
    [/^(.+?) · 当前筛选 (.+?) 单$/, '$1 · Current filter $2 single'],
    [/^退货物流 (.+?)$/, 'Return Logistics $1'],
    [/^物流 (.+?)$/, 'Logistics $1'],
    [/^方案 (.+?)$/, 'Solution $1'],
    [/^订单 (.+?)$/, 'Order $1'],
    [/^更新 (.+?)$/, 'Update $1'],
    [/^· 限购 (.+?)$/, '· Purchase limit $1'],
    [/^收起（(.+?) 条）$/, 'Collapse ($1 items)'],
    [/^· 区间整体：进行中 (.+?) · 未开始 (.+?) · 已结束 (.+?)$/, '· Overall interval: in progress $1 · Not started $2 · Ended $3'],
    [/^(.+?) · 当前筛选 (.+?) 张(.+?)$/, '$1 · Currently filtering $2 pictures $3'],
    [/^类型 (.+?)$/, 'Type $1'],
    [/^奖励 (.+?)$/, 'Reward $1'],
    [/^立减 (.+?)$/, 'Instant discount $1'],
    [/^(.+?)% 折扣$/, '$1% discount'],
    [/^满 (.+?)$/, 'Full $1'],
    [/^上限 (.+?)$/, 'upper limit $1'],
    [/^发放 (.+?)$/, 'Issue $1'],
    [/^已用 (.+?)$/, 'Used $1'],
    [/^· 区间整体：进行中 (.+?) · 已结束 (.+?)$/, '· Overall interval: in progress $1 · Ended $2'],
    [/^(.+?) · 当前筛选 (.+?) 个(.+?)$/, '$1 · Currently filtering $2 $3'],
    [/^(.+?) 个商品$/, '$1 items'],
    [/^全部类型（(.+?)）$/, 'All types ($1)'],
    [/^(.+?) · 当前筛选 (.+?) 条$/, '$1 · Currently filtering $2 items'],
    [/^原因码 (.+?)$/, 'Reason code $1'],
    [/^绩效与违规事件 · (.+?)$/, 'Performance and Violations · $1'],
    [/^共 (.+?) 条$/, 'Total $1 ​​items'],
    [/^ERP-绩效事件-店铺(.+?)-(.+?)\.csv$/, 'ERP-Performance Event-Store$1-$2.csv'],
    [/^导出已截断：本次导出前 (.+?) 条，筛选内共 (.+?) 条。请缩小日期区间或加搜索词后再导出。$/, 'The export has been truncated: the first $1 items in this export, and the total number of $2 items in the filter. Please narrow the date range or add search terms before exporting.'],
    [/^已导出 (.+?) 条（ERP-绩效事件）。$/, '$1 items (ERP-Performance Events) exported.'],
    [/^导出失败：(.+?)$/, 'Export failed: $1'],
    [/^已导出 (.+?) 条（(.+?)）。$/, '$1 items exported ($2).'],
    [/^同步失败（HTTP (.+?)）$/, 'Sync failed (HTTP $1)'],
    [/^同步完成，但有 (.+?) 个广告主失败。$/, 'Sync completed but $1 advertisers failed.'],
    [/^成功写入 (.+?) 行。失败原因见同步结果。$/, '$1 rows written successfully. See the synchronization result for the failure reason.'],
    [/^成功写入 (.+?) 行，广告主 (.+?) 个。$/, '$1 rows successfully written, $2 advertisers.'],
    [/^同步完成，但有 (.+?) 项失败。$/, 'Sync completed but $1 items failed.'],
    [/^写入 (.+?) 条订单（(.+?) 至 (.+?)）。$/, 'Write $1 orders ($2 to $3).'],
    [/^写入 (.+?) 行，搜到 (.+?) 个达人。$/, 'Write $1 line and find $2 experts.'],
    [/^同步完成，但有 (.+?) 天失败。$/, 'Sync completed but failed for $1 days.'],
    [/^写入 (.+?) 天（(.+?) 至 (.+?)）。$/, 'Write $1 days ($2 to $3).'],
    [/^当前周期没有(.+?)数据。$/, 'There is no $1 data in the current period.'],
    [/^: '无Target'\)\} (.+?)$/, ': \'No Target\')} $1'],
    [/^(.+?) · (.+?) → (.+?) · (.+?) 个数据日$/, '$1 · $2 → $3 · $4 data days'],
    [/^硬约束 ≤ (.+?) \/ 对应ROAS ≥ (.+?)$/, 'Hard constraint ≤ $1 / corresponding ROAS ≥ $2'],
    [/^⚠ 操作观察期：(.+?)$/, '⚠ Operation observation period: $1'],
    [/^折扣 (.+?)%$/, 'Discount $1%'],
    [/^固定减免 (.+?)$/, 'Fixed deduction $1'],
    [/^原价 (.+?)$/, 'Original price $1'],
    [/^活动价 (.+?)$/, 'Activity price $1'],
    [/^(.+?) 件$/, '$1 items'],
    [/^退款 (.+?)$/, 'Refund $1'],
    [/^预估范围 (.+?) \/ (.+?) \/ (.+?)$/, 'Estimated range $1 / $2 / $3'],
    [/^原价 (.+?) → (.+?)$/, 'Original price $1 → $2'],
    [/^预算 (.+?) → (.+?)$/, 'Budget $1 → $2'],
    [/^出价方式 (.+?) → (.+?)$/, 'Bidding method $1 → $2'],
    [/^折扣 (.+?) → (.+?)$/, 'Discount $1 → $2'],
    [/^固定减免 (.+?) → (.+?)$/, 'Fixed reduction $1 → $2'],
    [/^活动价 (.+?) → (.+?)$/, 'Activity price $1 → $2'],
    [/^SKU 时间线 · #(.+?)$/, 'SKU Timeline · #$1'],
    [/^读取店铺状态失败：(.+?)$/, 'Failed to read store status: $1'],
    [/^按 country_code 推断（(.+?)）$/, 'Infer by country_code ($1)'],
    [/^· 档案标注 (.+?)$/, '· File annotation $1'],
    [/^店铺时区 · (.+?) · (.+?)(.+?)$/, 'Store time zone · $1 · $2$3'],
    [/^数据状态 · (.+?)$/, 'Data status · $1'],
    [/^有 (.+?) 个历史回填状态仍记录错误。$/, 'There are $1 historical backfill states still logging errors.'],
    [/^数据状态读取失败：(.+?)$/, 'Data status read failed: $1'],
    [/^正在读取数据 (.+?)%$/, 'Reading data $1%'],
    [/^API 抓取完成：(.+?) 至 (.+?)。页面已刷新。$/, 'API crawl completed: $1 to $2. The page has been refreshed.'],
    [/^API 抓取完成，但有 (.+?) 个数据步骤失败$/, 'API fetch completed but $1 data steps failed'],
    [/^读取中（网络波动，重试 (.+?)）$/, 'Reading (network fluctuation, retry $1)'],
    [/^读取中 (.+?)%$/, 'Reading $1%'],
    [/^这个店铺没有可用的 Shopee (.+?) 授权；当前只读取数据库中已有数据。$/, 'There is no Shopee $1 authorization available for this store; currently only data existing in the database is read.'],
    [/^(.+?) 至 (.+?)$/, '$1 to $2'],
    [/^API 抓取失败：(.+?)$/, 'API fetch failed: $1'],
    [/^(.+?) 已连接$/, '$1 is connected'],
    [/^已授权广告账户数 (.+?)$/, 'Number of authorized advertising accounts $1'],
    [/^(.+?) 年 (.+?) 月$/, '$1 year $2 month'],
    [/^全部店铺汇总（(.+?) 家）$/, 'Summary of all stores ($1 stores)'],
    [/^店铺 (.+?)$/, 'Shop $1'],
    [/^· (.+?) 计日（(.+?)）$/, '· $1 Count days ($2)'],
    [/^(.+?) · (.+?) 至 (.+?) · (.+?) 天(.+?)$/, '$1 · $2 to $3 · $4 days$5'],
    [/^统计区间自 (.+?) 起，为整段期间合计，不是逐日数据。$/, 'The statistical interval starts from $1 and is the total for the entire period, not daily data.'],
    [/^人 · 买家率 (.+?)%$/, 'People · Buyer rate $1%'],
    [/^加购了却没买（(.+?)）$/, 'I added but didn’t buy it ($1)'],
    [/^加购访客 ≥ (.+?) 且买家占比 &lt; (.+?)% 判为未转化，按流失人数排序。$/, 'Visitors who add purchases ≥ $1 and the proportion of buyers < $2% are judged as not converted, and are sorted by the number of lost people.'],
    [/^商品表现-(.+?)\.csv$/, 'Product performance-$1.csv'],
    [/^等 (.+?) 天$/, 'Wait $1 days'],
    [/^店铺健康有 (.+?) 天没有日读数：(.+?)(.+?)。$/, 'Store Health has had no daily readings for $1 days: $2$3.'],
    [/^订单 (.+?) 笔$/, 'Order $1 items'],
    [/^1 人民币（RMB） = \? (.+?)$/, '1 Renminbi (RMB) = ? $1'],
    [/^(.+?) \/ (.+?) 个币种已配置$/, '$1 / $2 currencies have been configured'],
    [/^汇率配置未取到：(.+?)$/, 'Exchange rate configuration not retrieved: $1'],
    [/^(.+?) 的汇率必须是大于 0 的数字（1 人民币兑多少 (.+?)）。$/, 'The exchange rate of $1 must be a number greater than 0 (how much is 1 RMB to $2).'],
    [/^删除 (.+?) 失败（HTTP (.+?)）$/, 'Deletion of $1 failed (HTTP $2)'],
    [/^已保存 (.+?) 条汇率(.+?)$/, '$1 exchange rates saved$2'],
    [/^保存失败：(.+?)$/, 'Save failed: $1'],
    [/^(.+?) · (.+?) 行(.+?) · (.+?)$/, '$1 · $2 row $3 · $4'],
    [/^◇ (.+?) 家店的访客 \/ 店铺 BI \/ 直播总览需要 Brand Portal 授权$/, '◇ $1 store visitors/store BI/live broadcast overview require Brand Portal authorization'],
    [/^(.+?)（未配置汇率）$/, '$1 (no exchange rate configured)'],
    [/^(.+?) → (.+?)（(.+?) 天）$/, '$1 → $2 ($3 days)'],
    [/^近 (.+?) 天$/, 'Last $1 days'],
    [/^(.+?)没有「花了钱零订单」的商品。$/, '$1There are no products with "no money spent and zero orders".'],
    [/^(.+?)没有 ROAS ≥ 3 的商品。$/, '$1There are no products with ROAS ≥ 3.'],
    [/^未配置汇率：(.+?)（这些币种的花费未折算，显示原币）$/, 'Unconfigured exchange rate: $1 (the costs in these currencies are not converted, and the original currency is displayed)'],
    [/^(.+?)没有实际发生设置变更的 Campaign。$/, '$1Campaigns with no actual settings changes.'],
    [/^浪费花费 (.+?)$/, 'Wasteful Spending $1'],
    [/^放量候选 (.+?)$/, 'High Volume Candidate $1'],
    [/^设置变更 (.+?)$/, 'Setting changes $1'],
    [/^(.+?) · (.+?) · 点击展开$/, '$1 · $2 · Click to expand'],
    [/^未配置汇率：(.+?)（未计入合计）$/, 'Unconfigured exchange rates: $1 (not included in total)'],
    [/^另有 (.+?) 条费用缺币种，未计入合计$/, 'There are also $1 fees that are missing currency and are not included in the total.'],
    [/^费用闭环读取失败：(.+?)$/, 'Cost closed loop read failed: $1'],
    [/^直播数据状态读取失败：(.+?)$/, 'Failed to read live data status: $1'],
    [/^· (.+?) 个域陈旧\/过期$/, '· $1 domains are stale/expired'],
    [/^新鲜度读取失败：(.+?)$/, 'Freshness read failed: $1'],
    [/^第 (.+?) \/ (.+?) 页 · 共 (.+?) 条$/, 'Page $1 / $2 · Total $3 items'],
    [/^退货退款未取到：(.+?)$/, 'Return refund not received: $1'],
    [/^已导出 (.+?) 条退货记录。$/, '$1 return records exported.'],
    [/^全部订单 (.+?)$/, 'All orders $1'],
    [/^全部销量 (.+?)$/, 'All sales $1'],
    [/^退款率 (.+?)$/, 'Refund rate $1'],
    [/^取消率 (.+?)$/, 'Cancellation rate $1'],
    [/^按月汇总 · 全历史订单（(.+?)）；与上方近 7 天 KPI 口径不同，请勿混读。$/, 'Summary by month · Full historical orders ($1); it is different from the KPI caliber of the last 7 days above, please do not read it confusingly.'],
    [/^(.+?) · 订单 (.+?) 单（有效 (.+?)）$/, '$1 · Order $2 (valid $3)'],
    [/^· 销量 (.+?) \/ (.+?) 件$/, '· Sales volume $1 / $2 pieces'],
    [/^· 取消 (.+?) 单（(.+?)%）$/, '· Cancel $1 ​​orders ($2%)'],
    [/^· 退款 (.+?) 单（(.+?)%）$/, '· Refund $1 orders ($2%)'],
    [/^· 销售额 (.+?)$/, '· Sales $1'],
    [/^· 客单价 (.+?)$/, '·Price per customer $1'],
    [/^共 (.+?) 个月 · (.+?) ~ (.+?) · 全历史口径$/, 'Total $1 ​​months · $2 ~ $3 · Full historical caliber'],
    [/^按(.+?)排序$/, 'Sort by $1'],
    [/^Shopee 未标注地区 (.+?) 单$/, 'Shopee Unmarked Region $1 Single'],
    [/^TikTok 未标注国家 (.+?) 单$/, 'TikTok does not mark the country $1 single'],
    [/^共 (.+?) 条 · Shopee (.+?) 单 \/ TikTok (.+?) 单$/, 'Total $1 ​​items · Shopee $2 orders / TikTok $3 orders'],
    [/^· 未计入具体地区（已归入「未标注地区」）：(.+?)$/, '· Not included in specific regions (already classified as "unmarked regions"): $1'],
    [/^· TikTok 收货地址被平台清空、已按店铺国家回填 (.+?) 单$/, '· TikTok’s delivery address has been cleared by the platform, and $1 orders have been backfilled according to the store country.'],
    [/^省份中心点按订单量分级标注；共 (.+?) 个标记。$/, 'Provincial center points are marked hierarchically according to order volume; there are $1 marks in total.'],
    [/^国家区域按订单量着色分级（颜色越深订单越多）；共 (.+?) 个国家 \/ 地区着色。点击国家名或排名行查看该国订单信息。$/, 'Country regions are colored and graded by order volume (the darker the color, the more orders); a total of $1 countries/regions are colored. Click on a country name or ranking row to view order information for that country.'],
    [/^(.+?) 订单 (.+?) · 销量 (.+?) · 取消 (.+?) 单 销售额 (.+?)$/, '$1 Order $2 · Sales $3 · Cancel $4 Order Sales $5'],
    [/^订单统计未取到：(.+?)$/, 'Order statistics not retrieved: $1'],
    [/^全历史趋势未取到：(.+?)$/, 'The entire historical trend has not been obtained: $1'],
    [/^订单地区分布未取到：(.+?)$/, 'The regional distribution of the order has not been received: $1'],
    [/^最近状态：(.+?)$/, 'Recent status: $1'],
    [/^退货退款 (.+?) 笔$/, 'Returns and Refunds $1'],
    [/^退货明细 · (.+?)$/, 'Return details · $1'],
    [/^该订单共关联 (.+?) 笔退货退款，金额按原币展示并附人民币折算。$/, 'There are $1 returns and refunds associated with this order, and the amounts are displayed in the original currency with RMB conversion.'],
    [/^订单 (.+?) · 正在读取退货明细…$/, 'Order $1 · Loading return details…'],
    [/^接口返回 HTTP (.+?)，未展示任何数据。$/, 'The interface returns HTTP $1 without displaying any data.'],
    [/^规格：(.+?)$/, 'Specifications: $1'],
    [/^已退 (.+?) 件$/, '$1 items returned'],
    [/^退货申请 (.+?) 件$/, 'Return request $1 items'],
    [/^取消 (.+?) 件$/, 'Cancel $1 ​​items'],
    [/^关联退货 (.+?) 笔$/, 'Related returns $1 items'],
    [/^退货 \/ 退货申请 (.+?) 件$/, 'Return/Return Request $1 items'],
    [/^（(.+?) 天）$/, '($1 days)'],
    [/^买家留言：(.+?)$/, 'Buyer\'s message: $1'],
    [/^下单 (.+?)$/, 'Place an order $1'],
    [/^共 (.+?) 种 · (.+?) 件$/, 'Total $1 ​​species · $2 items'],
    [/^共 (.+?) 笔$/, 'Total $1 ​​items'],
    [/^第 (.+?) \/ (.+?) 页$/, 'Page $1/$2'],
    [/^状态：(.+?)$/, 'Status: $1'],
    [/^售后：(.+?)$/, 'After-sales service: $1'],
    [/^搜索：「(.+?)」$/, 'Search: "$1"'],
    [/^订单管理列表未取到：(.+?)$/, 'Order management list not retrieved: $1'],
    [/^(.+?) 条\/页$/, '$1 items/page'],
    [/^已连接 · (.+?) 个广告账户$/, 'Connected · $1 ad accounts'],
    [/^已连接 · (.+?) 个自有账号$/, 'Connected · $1 own accounts'],
    [/^访问令牌 (.+?) 自动续期$/, 'Access token $1 automatically renews'],
    [/^更新于 (.+?)$/, 'Updated on $1'],
    [/^当前令牌只授权了 (.+?)，缺少 (.+?)，粉丝数、账号洞察与视频深度数据取不到。请重新授权并全选权限。$/, 'The current token only authorizes $1, and $2 is missing. The number of fans, account insights, and video depth data cannot be obtained. Please reauthorize and select all permissions.'],
    [/^广告账户 (.+?)$/, 'Advertising account $1'],
    [/^自有账号 (.+?)$/, 'Own account $1'],
    [/^待处理 (.+?) 项$/, '$1 items pending'],
    [/^(.+?) 家店 · 已连 (.+?) \/ (.+?) 项$/, '$1 store · Connected to $2 / $3 items'],
    [/^(.+?) 家店缺时区$/, '$1 store lacks time zone'],
    [/^只看待处理 (.+?) 项$/, 'Only treat $1 items'],
    [/^需处理 (.+?) 项$/, '$1 items need to be processed'],
    [/^展开 (.+?) 项待处理明细$/, 'Expand $1 pending details'],
    [/^(.+?) 项授权已失效$/, '$1 authorizations have expired'],
    [/^(.+?) 项授权未回跳$/, '$1 authorizations not bounced back'],
    [/^(.+?) 项回调失败$/, '$1 callbacks failed'],
    [/^还有 (.+?) 项$/, '$1 more'],
    [/^刷新于 (.+?)$/, 'Updated on $1'],
    [/^缺 (.+?) 项$/, 'Missing $1 items'],
    [/^(.+?) 个应用$/, '$1 apps'],
    [/^(.+?) 种连接$/, '$1 connections'],
    [/^(.+?) \/ (.+?) 已连$/, '$1 / $2 Connected'],
    [/^同账号 (.+?) 家$/, 'Same account $1 home'],
    [/^卖家账号：(.+?) 这个账号下共 (.+?) 家店：(.+?)$/, 'Seller account: $1 Total $2 stores under this account: $3'],
    [/^将删除 (.+?) 张表、共 (.+?) 条记录：$/, '$1 tables with $2 records will be deleted:'],
    [/^请输入店名「(.+?)」以确认删除：$/, 'Please enter the store name "$1" to confirm deletion:'],
    [/^删除前已备份：delete-backups\/(.+?)$/, 'Backed up before deletion: delete-backups/$1'],
    [/^这家店属于卖家账号「(.+?)」，该账号下共 (.+?) 家店： (.+?)$/, 'This store belongs to the seller account "$1", and there are a total of $2 stores under this account: $3'],
    [/^(.+?) 项连接$/, '$1 connections'],
    [/^已连 (.+?)$/, 'Connected $1'],
    [/^待处理 (.+?)$/, 'Pending $1'],
    [/^(.+?) 个平台上取不到（接了也没数） · (.+?) 个换个应用可以拿到$/, 'Can’t get it on $1 platforms (can’t count even if it’s picked up) · $2 can get it by changing the app'],
    [/^(.+?) 个平台上取不到（接了也没数）$/, 'Unavailable on $1 platforms (even if picked up, not counted)'],
    [/^后台那个应用叫「(.+?)」$/, 'The application in the background is called "$1"'],
    [/^—— 拿不到这 (.+?) 项，但走「(.+?)」可以$/, '——You can’t get this $1 item, but you can get it by doing "$2"'],
    [/^—— 授权它也拿不到这 (.+?) 项$/, '—— Even if you authorize it, it will not be able to get these $1 items.'],
    [/^这 (.+?) 项拿不到 · 走「(.+?)」可以$/, 'You cannot get these $1 items · You can go to "$2"'],
    [/^这 (.+?) 项拿不到 · 授权它也拿不到$/, 'This $1 item cannot be obtained · Even if it is authorized, it cannot be obtained'],
    [/^（当前推断：(.+?)）$/, '(Current inference: $1)'],
    [/^当前分组里的其它店：(.+?)$/, 'Other stores in the current group: $1'],
    [/^当前周期没有 Product Card 店铺级 CPC API 数据(.+?)$/, 'There is no Product Card store-level CPC API data for the current cycle$1'],
    [/^(.+?)\/(.+?) 天$/, '$1/$2 days'],
    [/^Product Card 汇总数据不完整：当前 (.+?)\/(.+?) 天，缺失 (.+?) 天(.+?)$/, 'Product Card summary data is incomplete: current $1/$2 days, missing $3 days$4'],
    [/^Product Card 数据覆盖检查失败：(.+?)$/, 'Product Card data coverage check failed: $1'],
    [/^当前仍处学习期（(.+?)\/(.+?) 天，(.+?)\/(.+?) 直接订单）。$/, 'Currently still in the learning period ($1/$2 days, $3/$4 direct orders).'],
    [/^当前处于(.+?)。$/, 'Currently at $1.'],
    [/^广告组 ROAS (.+?)(.+?)广告花费占比上限 (.+?)% 对应的最低 ROAS (.+?) 经营约束。$/, 'The ad group ROAS $1$2 advertising spending upper limit $3% corresponds to the minimum ROAS $4 operating constraints.'],
    [/^(.+?) 是当前(.+?)$/, '$1 is the current $2'],
    [/^: ' '\}核心转化 SKU（(.+?) 个直接订单(.+?)$/, ': \' \'}Core conversion SKU ($1 direct orders$2'],
    [/^当前无直接订单 SKU 合计占 (.+?)% 花费，其中 (.+?) 占 (.+?)%，是当前最主要的无转化消耗点。$/, 'Currently, SKUs without direct orders account for $1% of the total expenditure, of which $2 accounts for $3%, which is currently the most important non-conversion consumption point.'],
    [/^读取最近分析报告失败：(.+?)$/, 'Failed to read recent analysis report: $1'],
    [/^已关联 Campaign #(.+?)$/, 'Linked Campaign #$1'],
    [/^匹配状态：(.+?)$/, 'Match status: $1'],
    [/^全部 (.+?) 店 · 金额按系统汇率折算为人民币（CNY）后汇总(.+?)$/, 'All $1 ​​stores · The amount is converted into RMB (CNY) according to the system exchange rate and summarized $2'],
    [/^(.+?) 个时段$/, '$1 periods'],
    [/^当前周期暂无 Product Card (.+?)汇总。$/, 'There is no summary of Product Card $1 in the current period.'],
    [/^(.+?) 花费 (.+?) · 销售额 (.+?) · ROAS (.+?)$/, '$1 Spend $2 · Sales $3 · ROAS $4'],
    [/^ROAS 峰值 (.+?)$/, 'ROAS peak $1'],
    [/^(.+?):00 · 花费 (.+?) · 订单 (.+?) · 点击 (.+?) · 销售额 (.+?)$/, '$1:00 · Spend $2 · Orders $3 · Clicks $4 · Sales $5'],
    [/^(.+?)（按小时）$/, '$1 (by hour)'],
    [/^数据口径：(.+?)$/, 'Data size: $1'],
    [/^覆盖 (.+?)\/(.+?) 天$/, 'Covers $1/$2 days'],
    [/^最近同步 (.+?)$/, 'Recently synced $1'],
    [/^补充证据：(.+?)(.+?)$/, 'Additional evidence: $1$2'],
    [/^没有找到匹配“(.+?)”的(.+?)。$/, 'No $2 found matching \'$1\'.'],
    [/^当前状态筛选没有(.+?)。$/, 'Current status filter does not have $1.'],
    [/^Shopee API · 手动出价设置 · (.+?) 个关键词$/, 'Shopee API · Manual bid settings · $1 keywords'],
    [/^Shopee API · 手动出价设置 · (.+?) 个广告位$/, 'Shopee API · Manual bidding settings · $1 ad slots'],
    [/^全店推 · GMS Item Performance · 环比上一周期 · (.+?) 商品$/, 'Whole store promotion · GMS Item Performance · Compared with the previous cycle · $1 products'],
    [/^明细快照 (.+?) · AI 分析周期 (.+?) → (.+?) · (.+?) 商品$/, 'Detailed snapshot $1 · AI analysis cycle $2 → $3 · $4 products'],
    [/^(.+?) → (.+?) · (.+?) 商品 · (.+?)$/, '$1 → $2 · $3 items · $4'],
    [/^(.+?) 规格缺货$/, '$1 specifications out of stock'],
    [/^联盟近(.+?)天$/, 'Alliance last $1 days'],
    [/^联盟 (.+?)$/, 'Alliance $1'],
    [/^· 区间 (.+?)$/, '·Interval $1'],
    [/^卖家中心 (.+?)(.+?)$/, 'Seller Center $1$2'],
    [/^0 条 · (.+?)$/, '0 items · $1'],
    [/^(.+?) 条$/, '$1 items'],
    [/^类目 (.+?)（ID (.+?)）$/, 'Category $1 (ID $2)'],
    [/^规格 (.+?)$/, 'Specifications $1'],
    [/^库存 (.+?)$/, 'Inventory $1'],
    [/^(.+?) 个规格价格$/, 'Price for $1 specifications'],
    [/^有 (.+?) 家店还没授权 Product Management 应用 —— 商品的刊登状态、类目与库存以它为准，页面上现有的部分来自广告应用的商品读数。$/, 'There are $1 stores that have not authorized the Product Management application - the product listing status, category and inventory are based on it, and the existing part of the page comes from the product readings of the advertising application.'],
    [/^(.+?) 个商品 · 第 (.+?) 页$/, '$1 items · Page $2'],
    [/^商品 (.+?)$/, 'Product $1'],
    [/^诊断阈值：未同步 ≥ (.+?) 天 · 价差 ≥ (.+?) 倍。数据生成于 (.+?)。「数据事实」来自平台原始字段，「建议动作」为规则库推测，请人工判断。$/, 'Diagnostic threshold: Out of sync ≥ $1 days · Price difference ≥ $2 times. Data generated at $3. "Data facts" come from the original fields of the platform, and "recommended actions" are speculations from the rule base, please make manual judgments.'],
    [/^诊断失败：(.+?)$/, 'Diagnosis failed: $1'],
    [/^风险诊断失败：(.+?)$/, 'Risk diagnosis failed: $1'],
    [/^(.+?) 星$/, '$1 star'],
    [/^适用 (.+?)$/, 'Applies to $1'],
    [/^▶ 视频 (.+?)$/, '▶ Video $1'],
    [/^第 (.+?) \/ (.+?) 页 · 共 (.+?) 条已同步评论$/, 'Page $1 / $2 · $3 synced comments in total'],
    [/^已同步 (.+?) 条评论(.+?)$/, '$1 comments$2 synced'],
    [/^(.+?) · 商品 ID (.+?)$/, '$1 · Product ID $2'],
    [/^· (.+?) 秒$/, '· $1 seconds'],
    [/^最少 (.+?) 件$/, 'Minimum $1 items'],
    [/^· 最多 (.+?) 件$/, '· Maximum $1 items'],
    [/^现价 (.+?)$/, 'Current price $1'],
    [/^原价划线 (.+?)$/, 'Original price crossed out $1'],
    [/^卖家仓 (.+?)$/, 'Seller warehouse $1'],
    [/^Shopee 仓 (.+?)$/, 'Shopee warehouse $1'],
    [/^预留 (.+?)$/, 'Reserve $1'],
    [/^可用 (.+?)$/, 'Available $1'],
    [/^在途可售 (.+?)$/, 'Available for sale in transit $1'],
    [/^在途运输 (.+?)$/, 'Transport in transit $1'],
    // ★ 只接「有 + 数值」这类数量短语。原写法 /^有(.+?)$/ 会把「有效销售额」「有效订单量占比」
    //   等正常词切成 "There are 效销售额"，造成半中半英；词典命中的词条本就优先于 PATTERNS，
    //   这里再收紧一层，保证未收录的「有效…」也不会被误伤。
    [/^有(\s*[\d,.]+\s*.*)$/, 'There are $1'],
    [/^是(.+?)$/, 'is $1'],
    [/^(.+?) 个规格$/, '$1 specs'],
    [/^(.+?) 档$/, '$1 file'],
    [/^(.+?) 条活动$/, '$1 events'],
    [/^(.+?) 项$/, '$1 items'],
    [/^商品描述(.+?)$/, 'Product Description$1'],
    [/^(.+?) 种(.+?)$/, '$1 species$2'],
    [/^物流 ID (.+?) ·$/, 'Logistics ID $1 ·'],
    [/^尺寸模板 ID (.+?) ·$/, 'Size Template ID $1 ·'],
    [/^· 平台区间 (.+?)$/, '· Platform interval $1'],
    [/^AMS 联盟 · 最近 (.+?) 天$/, 'AMS Alliance · Last $1 days'],
    [/^来自 shopee_product_performance_daily（官方 AMS get_product_performance 逐日同步，最近 (.+?) 天，最新在上）。$/, 'From shopee_product_performance_daily (official AMS get_product_performance is synchronized daily, the last $1 days, the latest is at the top).'],
    [/^近 30 天 · 最近 (.+?) 条$/, 'Last 30 days · Latest $1 items'],
    [/^· 活动 (.+?)$/, '· Activity $1'],
    [/^· 促销 (.+?)$/, '· Promotion $1'],
    [/^· 合作方 (.+?)$/, '· Partner $1'],
    [/^近7天(.+?)$/, 'Last 7 days$1'],
    [/^官方 API · 最近 (.+?)$/, 'Official API · Latest $1'],
    [/^来自官方全站推广商品级日报（shopee_ad_promotion_item_daily，仅 SHOP_GMV_MAX 且 API 来源；逐日汇总最近 (.+?) 天）。该表与 CPC 广告商品表（shopee_ad_item_daily）逐行同源，数值与上方「广告表现」一致，请勿相加；来源 ROAS 取自 shopee_ad_promotion_daily\.source_roas。$/, 'From the official site-wide promotion item-level daily report (shopee_ad_promotion_item_daily, only SHOP_GMV_MAX and API source; daily summary of the last $1 days). This table has the same origin as the CPC advertising product table (shopee_ad_item_daily) row by row. The values ​​are consistent with the "Advertising Performance" above, please do not add them together; the source ROAS is taken from shopee_ad_promotion_daily.source_roas.'],
    [/^(.+?) 个活动$/, '$1 events'],
    [/^卖家中心导出 · (.+?) 条规格行$/, 'Seller Center export · $1 specification lines'],
    [/^最近 (.+?) 天$/, 'Last $1 days'],
    [/^最近 (.+?) 条$/, 'Recent $1 items'],
    [/^行 (.+?)$/, 'Row $1'],
    [/^· 对账单 (.+?)$/, '· Statement $1'],
    [/^来自联盟结算对账报表（shopee_affiliate_validation_report_item，按结算月倒序最近 (.+?) 条）。$/, 'From the affiliate settlement reconciliation report (shopee_affiliate_validation_report_item, most recent $1 items in descending order of settlement month).'],
    [/^所属系列 · 近 7 天 · 最近 (.+?) 个小时段$/, 'Series · Last 7 days · Last $1 hours'],
    [/^(.+?) 张$/, '$1 pieces'],
    [/^数据来自已入库的商品档案(.+?)$/, 'The data comes from the stored product files $1'],
    [/^详情加载失败：(.+?)$/, 'Details loading failed: $1'],
    [/^第 (.+?) \/ (.+?) 页 · 共 (.+?) 个商品$/, 'Page $1 / $2 · $3 items in total'],
    [/^类目 (.+?)$/, 'Category $1'],
    [/^(.+?) \| 价 (.+?) \| 库存 (.+?)$/, '$1 | Price $2 | Stock $3'],
    [/^商品清单-(.+?)\.csv$/, 'Product list-$1.csv'],
    [/^（注意：超过 5000 行上限，已截断，共 (.+?) 条）$/, '(Note: Exceeded the 5000 line limit, truncated, $1 in total)'],
    [/^已导出 (.+?) 条商品(.+?)$/, 'Exported $1 items$2'],
    [/^商品加载失败：(.+?)$/, 'Product loading failed: $1'],
    [/^不一致（文件是 (.+?)）$/, 'Inconsistent (file is $1)'],
    [/^来源店铺 (.+?)$/, 'Source store $1'],
    [/^已同步 (.+?) 天$/, 'Synced for $1 days'],
    [/^数据到 (.+?)$/, 'Data to $1'],
    [/^上次授权被平台拒绝（(.+?)）$/, 'The last authorization was rejected by the platform ($1)'],
    [/^旧数据 (.+?) 天，授权已失效$/, '$1 days old data, authorization has expired'],
    [/^需先在服务端配置 (.+?) 的 Partner ID \/ Key$/, 'The Partner ID / Key of $1 needs to be configured on the server first.'],
    [/^连接(.+?)$/, 'Connect $1'],
    [/^开放平台应用 Partner ID：(.+?)$/, 'Open platform application Partner ID: $1'],
    [/^(.+?) 秒$/, '$1 seconds'],
    [/^(.+?) 分$/, '$1 points'],
    [/^(.+?) 小时 (.+?) 分$/, '$1 hours $2 minutes'],
    [/^(.+?) 小时$/, '$1 hours'],
    [/^已同步 (.+?) 行$/, '$1 rows synced'],
    [/^粉丝 (.+?)$/, 'Fans $1'],
    [/^播放 (.+?)$/, 'Play $1'],
    [/^赞 (.+?)$/, 'Like $1'],
    [/^评 (.+?)$/, 'Comment $1'],
    [/^内容 (.+?)$/, 'Content $1'],
    [/^(.+?) 尚未授权 Affiliate Marketing 应用（联盟营销）：在「平台接入」页授权该应用后，AMS 的数据会按天同步过来。$/, '$1 The Affiliate Marketing application (affiliate marketing) has not been authorized yet: After authorizing the application on the "Platform Access" page, AMS data will be synchronized on a daily basis.'],
    [/^AMS 官方平台最新可出数日期：(.+?)（店铺约 T\+2 更新，晚于该日期的联盟活动 \/ 商品 \/ 结算数据尚未出数(.+?)$/, 'The latest available date on the AMS official platform: $1 (The store will be updated around T+2, and alliance activities/products/settlement data later than this date have not yet been released $2'],
    [/^(.+?) 尚未连接 Livestream。在「平台接入」页的「按店铺授权」那一块里，点「连接直播」即可授权。$/, '$1 has not connected to Livestream. In the "Authorization by Store" section of the "Platform Access" page, click "Connect to Live Broadcast" to authorize.'],
    [/^(.+?) 尚未连接 Video。在「平台接入」页的「按店铺授权」那一块里，点「连接视频」即可授权。$/, '$1 Video is not connected yet. In the "Authorization by Store" section of the "Platform Access" page, click "Connect Video" to authorize.'],
    [/^系统设置里还没有 (.+?) 的汇率：这些币种的折人民币显示为「未配置汇率」，原币金额照常显示。$/, 'There is no exchange rate for $1 in the system settings: the converted RMB in these currencies is displayed as "unconfigured exchange rate", and the original currency amount is displayed as usual.'],
    [/^(.+?) 库中共 (.+?) 条，本次载入最近 (.+?) 条$/, 'There are $2 items in the $1 database, and the latest $3 items are loaded this time.'],
    [/^数据量超过单次载入上限，已截断：(.+?)。请缩小日期范围后查看全部。$/, 'The amount of data exceeds the single load limit and has been truncated: $1. Please narrow the date range to see them all.'],
    [/^当前日期范围（(.+?) ~ (.+?)）内没有(.+?)数据 —— 数据没有丢，只是落在别的日期：库中共 (.+?) 条，覆盖 (.+?) ~ (.+?)。$/, 'There is no $3 data in the current date range ($1 ~ $2) - the data is not lost, it just falls on other dates: there are $4 items in the database, covering $5 ~ $6.'],
    [/^查看有数据的日期（(.+?) ~ (.+?)）$/, 'View dates with data ($1 ~ $2)'],
    [/^正在读取 (.+?) 的全部合作记录…$/, 'Reading all cooperation records of $1...'],
    [/^该达人本周期有 (.+?) 笔合作成交，但 Shopee 未下发对应的视频或直播内容明细。$/, 'This expert has $1 cooperation transactions this cycle, but Shopee has not released the corresponding video or live broadcast content details.'],
    [/^成交订单明细（最近 (.+?) 笔）$/, 'Transaction order details (last $1 transactions)'],
    [/^合作内容（(.+?) 条）$/, 'Cooperation content ($1 items)'],
    [/^· 第 (.+?) \/ (.+?) 页$/, '· Page $1 / $2'],
    [/^共 (.+?) 条(.+?)$/, 'Total $1 ​​items$2'],
    [/^视频 (.+?)$/, 'Video $1'],
    [/^达人 (.+?)$/, 'Master $1'],
    [/^(.+?) 件商品$/, '$1 items'],
    [/^活动 (.+?)$/, 'Activity $1'],
    [/^商品明细（(.+?) 件商品）$/, 'Product details ($1 items)'],
    [/^合计（(.+?) 件商品）$/, 'Total ($1 items)'],
    [/^数量(.+?)$/, 'Quantity$1'],
    [/^单价(.+?)$/, 'Unit price $1'],
    [/^成交(.+?)$/, 'Deal $1'],
    [/^退款(.+?)$/, 'Refund$1'],
    [/^品牌佣金(.+?)$/, 'Brand Commission $1'],
    [/^达人佣金(.+?)(.+?)$/, 'Expert commission$1$2'],
    [/^MCN佣金(.+?)(.+?)$/, 'MCN commission$1$2'],
    [/^服务费(.+?)(.+?)$/, 'Service fee$1$2'],
    [/^促销 (.+?)$/, 'Promotion $1'],
    [/^每页 (.+?) 条$/, '$1 items per page'],
    [/^共 (.+?) 笔订单 · 第 (.+?) \/ (.+?) 页(.+?)$/, 'Total $1 ​​orders · Page $2 / $3 $4'],
    [/^每页 (.+?) 行$/, '$1 rows per page'],
    [/^账单 (.+?)$/, 'Bill $1'],
    [/^搜索「(.+?)」$/, 'Search for "$1"'],
    [/^共 (.+?) 行 · 第 (.+?) \/ (.+?) 页(.+?)$/, 'Total $1 ​​lines · Page $2 / $3 $4'],
    [/^结算对账明细 · (.+?)$/, 'Settlement reconciliation details · $1'],
    [/^对账明细 (.+?)$/, 'Reconciliation details $1'],
    [/^联盟营销转化订单明细（共 (.+?) 笔，导出当前页 (.+?) 笔）$/, 'Affiliate marketing conversion order details ($1 items in total, export $2 items on the current page)'],
    [/^结算对账明细（弹窗当前页，共 (.+?) 行，导出 (.+?) 行(.+?)$/, 'Settlement reconciliation details (current page of pop-up window, total $1 ​​rows, export $2 rows $3'],
    [/^视频与直播-(.+?)-(.+?)\.csv$/, 'Video and live broadcast-$1-$2.csv'],
    [/^数从哪来(.+?)$/, 'Where do numbers come from $1'],
    [/^平台这次没有返回「(.+?)」这项读数$/, 'The platform did not return the reading "$1" this time'],
    [/^(.+?) 项未达标$/, '$1 items not meeting standards'],
    [/^事件 (.+?) 条 →$/, 'Event $1 →'],
    [/^查看 (.+?) 项指标$/, 'View $1 metrics'],
    [/^扣分 (.+?) 条$/, '$1 points deducted'],
    [/^处罚 (.+?) 条$/, 'Penalty $1'],
    [/^还没有读数的店铺（(.+?)）$/, 'Stores that have no readings yet ($1)'],
    [/^，数据到 (.+?) 为止$/, ', data up to $1'],
    [/^(.+?) (.+?) 条$/, '$1 $2 items'],
    [/^已呈现的来源明细：(.+?)。0 条表示平台这次没有返回这类明细，不等于问题不存在。$/, 'Rendered source details: $1. 0 items means that the platform did not return such details this time, which does not mean that the problem does not exist.'],
    [/^(.+?) 条明细$/, '$1 details'],
    [/^(.+?) 的明细（(.+?) 条）$/, 'Details of $1 ($2 items)'],
    [/^店铺健康-(.+?)\.csv$/, 'Store health-$1.csv'],
    [/^认到的列：(.+?)$/, 'Recognized columns: $1'],
    [/^共 (.+?) 份报表$/, '$1 reports in total'],
    [/^读不到导入历史：(.+?)$/, 'Unable to read import history: $1'],
    [/^（像 (.+?)%）$/, '(like $1%)'],
    [/^盖掉 (.+?) 天$/, 'Cover $1 days'],
    [/^新增 (.+?) 天$/, 'Added $1 days'],
    [/^正在写入 (.+?) 份…$/, 'Writing $1 copies...'],
    [/^已写入 (.+?) 份：$/, '$1 copies written:'],
    [/^(.+?)（(.+?) 天）$/, '$1 ($2 days)'],
    [/^(.+?) 份没写成：$/, '$1 copies were not written:'],
    [/^有金额 (.+?) 单$/, 'There are orders with amount $1'],
    [/^· 无金额 (.+?) 单$/, '· No amount $1 order'],
    [/^占订单 (.+?)$/, 'Accounting for order $1'],
    [/^客单价 (.+?)$/, 'Price per customer $1'],
    [/^营业额 · (.+?)$/, 'Turnover · $1'],
    [/^订单 (.+?) · 已付款 (.+?)$/, 'Order $1 · Paid $2'],
    [/^(.+?) 笔订单没有拿到金额（平台只在明确要求时才给金额）—— 下面的金额只算了有金额的那些。$/, '$1 No amount was received for the order (the platform only gives the amount when explicitly requested) - the amounts below only count those with amount.'],
    [/^(.+?) · 合计 (.+?) 单 · 折人民币 (.+?)$/, '$1 · Total $2 single · Discount in RMB $3'],
    [/^共 (.+?) 笔 · 第 (.+?) \/ (.+?) 页$/, 'Total $1 ​​items · Page $2 / $3'],
    [/^· 状态：(.+?)$/, '· Status: $1'],
    [/^已退 (.+?)$/, 'Retired $1'],
    [/^退货申请 (.+?)$/, 'Return request $1'],
    [/^取消 (.+?)$/, 'Cancel $1'],
    [/^重量 (.+?)$/, 'Weight $1'],
    [/^包裹已于 (.+?) 完成取件$/, 'Package pickup completed on $1'],
    [/^预计发货 (.+?)$/, 'Estimated shipment $1'],
    [/^备货 (.+?) 天$/, 'In stock $1 days'],
    [/^取消原因 (.+?)$/, 'Reason for cancellation $1'],
    [/^取消方 (.+?)$/, 'Cancellation Party $1'],
    [/^买家取消原因 (.+?)$/, 'Buyer cancellation reason $1'],
    [/^包裹号 (.+?)$/, 'Package number $1'],
    [/^运单号 (.+?)$/, 'Waybill number $1'],
    [/^取件码 (.+?)$/, 'Pickup code $1'],
    [/^首程 (.+?)$/, 'First trip $1'],
    [/^尾程 (.+?)$/, 'End leg $1'],
    [/^发货 (.+?)$/, 'Shipping $1'],
    [/^预计送达 (.+?)$/, 'Estimated delivery $1'],
    [/^计费重量 (.+?) g$/, 'Billing weight $1 g'],
    [/^包裹商品：(.+?)$/, 'Packaged items: $1'],
    [/^其他：(.+?)$/, 'Others: $1'],
    [/^包裹 (.+?)$/, 'Package $1'],
    [/^(.+?) 项 · 收货地址、时效、运费、平台标记等$/, '$1 items · Shipping address, time limit, freight, platform mark, etc.'],
    [/^(.+?) 个包裹$/, '$1 packages'],
    [/^订单列表留言（message_to_seller）：(.+?)$/, 'Order list message (message_to_seller): $1'],
    [/^其余平台费用字段（(.+?) 项：商品成本、运费补贴、各类券、税费、保障、分期等）$/, 'The remaining platform fee fields ($1 items: product cost, freight subsidy, various coupons, taxes, guarantees, installments, etc.)'],
    [/^(.+?) 项(.+?)$/, '$1 items$2'],
    [/^支付方式(.+?)$/, 'Payment method$1'],
    [/^分期方案：(.+?)$/, 'Installment plan: $1'],
    [/^租期 \/ 分期信息(.+?)$/, 'Lease term/installment information$1'],
    [/^订单明细 · (.+?)$/, 'Order details · $1'],
    [/^每日抓取存库于 (.+?) UTC$/, 'Fetch repository daily at $1 UTC'],
    [/^本次实时抓取于 (.+?) UTC$/, 'This real-time capture is at $1 UTC'],
    [/^费用来源：Shopee ERP (.+?) · (.+?)；商品明细来自 (.+?)$/, 'Cost source: Shopee ERP $1 · $2; product details come from $3'],
    [/^费用来源：Shopee ERP (.+?) · 本次未取到数据$/, 'Source of fee: Shopee ERP $1 · No data was obtained this time'],
    [/^以上数字均为 Shopee 接口本次实时返回的原始字段值：系统未做估算、未用费率反推、未用其它日期或其它订单的数据填充。平台未提供的字段显示为「—」，值为 0 是平台给的真值。金额单位：(.+?)。$/, 'The above numbers are all the original field values ​​returned by the Shopee interface in real time this time: the system has not made estimates, has not used rate inference, and has not been filled with data from other dates or other orders. Fields not provided by the platform are displayed as "—", and a value of 0 is the true value given by the platform. Amount unit: $1.'],
    [/^(.+?) 天有数据$/, '$1 days data available'],
    [/^区间 (.+?) 起$/, 'From range $1'],
    [/^区间 (.+?) 至 (.+?) 内没有任何口径的记录。$/, 'There are no records of any caliber in the interval $1 ​​to $2.'],
    [/^(.+?)。三个 GMV 口径互不推导，把它们加总会得到一个没有业务含义的数字。$/, '$1. The three GMV calibers do not derive from each other. Adding them up will always result in a number with no business meaning.'],
    [/^区间 (.+?) ~ (.+?)$/, 'Interval $1 ​​~ $2'],
    [/^· 最近同步 (.+?)$/, '· Recently synchronized $1'],
    [/^· 广告账户 (.+?) · 计划 (.+?)$/, '· Ad Account $1 · Plan $2'],
    [/^转化率 (.+?)$/, 'Conversion rate $1'],
    [/^纯付费 · (.+?) ~ (.+?)$/, 'Purely paid · $1 ~ $2'],
    [/^平台归因 · (.+?) ~ (.+?)$/, 'Platform attribution · $1 ~ $2'],
    [/^账户 (.+?)$/, 'Account $1'],
    [/^纯付费·(.+?)$/, 'Purely paid·$1'],
    [/^广告计划（(.+?)）· 元数据 \+ 区间汇总$/, 'Advertising plan ($1)·Metadata + interval summary'],
    [/^共 (.+?) 项$/, 'Total $1 ​​items'],
    [/^(.+?) 单$/, '$1 Single'],
    [/^店铺表现接口里的达人成交（直播 (.+?)、$/, 'The expert\'s transaction in the store display interface (live broadcast $1,'],
    [/^视频 (.+?)）已显示在上方；$/, 'Video $1) is shown above;'],
    [/^归因 (.+?)$/, 'Attribution $1'],
    [/^(.+?) 天已同步$/, '$1 days synced'],
    [/^· (.+?) 天 · 数据来自 TikTok 官方店铺表现接口（API 同步，按天落库）$/, '· $1 days · Data comes from TikTok official store display interface (API synchronization, stored by day)'],
    [/^流量数据有 (.+?) 天没有日读数：(.+?)(.+?)。$/, 'Traffic data has $1 days without daily readings: $2$3.'],
    [/^… 其余 (.+?) 个 SKU$/, '… remaining $1 SKUs'],
    [/^当前筛选 (.+?) 个$/, 'Currently filtering $1'],
    [/^已删除 (.+?) 个$/, '$1 deleted'],
    [/^审核 (.+?)$/, 'Review $1'],
    [/^显示 (.+?) \/ (.+?) 个商品$/, 'Showing $1 / $2 products'],
    [/^最近一次同步：(.+?)。$/, 'Last sync: $1.'],
    [/^,价格(.+?)$/, ', price $1'],
    [/^,库存(.+?)$/, ',Inventory$1'],
    [/^最近 (.+?) 天存在结构性操作 (.+?)（(.+?)），先观察操作后的完整数据再做下一次结构调整。$/, 'There has been a structural operation $2 ($3) in the last $1 days. Please observe the complete data after the operation before making the next structural adjustment.'],
    [/^当前有 (.+?) 个 SKU 进入空烧\/商品优化候选。$/, 'Currently, $1 SKUs are candidates for empty burning/product optimization.'],
    [/^(.+?) 已经授权，但这一类的投放数据仍不在其中。$/, '$1 has been authorized, but this type of delivery data is still not included.'],
    [/^(.+?) 已经授权，这一类可以接入它的数据了。$/, '$1 has been authorized and this category can access its data.'],
    [/^需先授权 (.+?)$/, 'Need to authorize $1 first'],
    [/^到「平台接入」里给 (.+?) 点一次「连接」，授权后这一类才能取到数。$/, 'Go to "Platform Access" and click "Connect" for $1. Only this category can get the data after authorization.'],
    [/^这个应用在后台登记的回调域名不是 (.+?) ——$/, 'The callback domain name registered by this application in the background is not $1——'],
    [/^（现在系统发的是 (.+?)）$/, '(The system now sends $1)'],
    [/^(.+?) 至 (.+?) 的真实日读数无法回溯，系统不会把今天的读数倒填到过去。$/, 'The real daily readings from $1 to $2 cannot be traced back, and the system will not backfill today\'s readings into the past.'],
    [/^(.+?) 尚无同步记录。$/, '$1 There are no sync records yet.'],
    [/^(.+?) 数据已超过 30 小时未更新。$/, '$1 Data has not been updated in over 30 hours.'],
    [/^(.+?) Token 过期时间未知。$/, '$1 Token expiration time is unknown.'],
    [/^(.+?) Token 已过期，下一次同步需要自动刷新。$/, '$1 Token has expired and needs to be automatically refreshed for the next synchronization.'],
    [/^(.+?) Token 将在 1 小时内过期，系统会在同步前自动刷新。$/, '$1 Token will expire within 1 hour and the system will automatically refresh before synchronization.'],
    [/^(.+?) 最近一次 Token 刷新失败：(.+?)$/, '$1 The latest Token refresh failed: $2'],
    [/^等 (.+?) 天$/, 'Wait $1 days'],
    [/^店铺健康在 (.+?)(.+?) 没有日读数；该端点只返回当期\/上期读数，$/, 'Store health does not have daily readings on $1$2; this endpoint only returns current/previous period readings,'],
    [/^授权的店铺（(.+?)）不在本系统已配置的店铺里，请在授权页勾选已配置的店铺后重试。$/, 'The authorized store ($1) is not among the stores configured in this system. Please check the configured store on the authorization page and try again.'],
    [/^(.+?) 授权未完成$/, '$1 Authorization not completed'],
    [/^授权的店铺里没有 (.+?)，需要用能访问该店铺的账号重新授权$/, 'There is no $1 in the authorized store. You need to re-authorize it with an account that can access the store.'],
    [/^(.+?) 家 · (.+?) (.+?)$/, '$1 Home · $2 $3'],
    [/^(.+?) 汇率必须是大于 0 的数字（1 人民币 = X (.+?)）$/, '$1 The exchange rate must be a number greater than 0 (1 RMB = X $2)'],
    [/^未配置汇率：(.+?)$/, 'No exchange rate configured: $1'],
    [/^认不出这份报表是哪家店的（文件名说的是「(.+?)」）$/, 'I don’t recognize which store this report belongs to (the file name says "$1")'],
    [/^全店推历史数据（Campaign #(.+?)）$/, 'Storewide push historical data (Campaign #$1)'],
    [/^(.+?)\/(.+?) 个时间段$/, '$1/$2 time periods'],
    [/^运行 (.+?) 天，尚未达到最低 (.+?) 天观察窗口$/, 'Running for $1 days, minimum $2 day observation window not reached'],
    [/^Direct Orders (.+?)，低于内部成熟度参考 (.+?)$/, 'Direct Orders $1, below internal maturity reference $2'],
    [/^当前窗口直接订单已达到内部周订单参考（≥(.+?)）；A 仍需结合连续性和 Scale Stability 判断是否适合放大。$/, 'The current window direct orders have reached the internal weekly order reference (≥$1); A still needs to combine continuity and Scale Stability to determine whether it is suitable for enlargement.'],
    [/^近 42 天历史存在 (.+?) 个直接订单，但当前窗口为 0；历史 A\/B 身份不能覆盖当前状态，按 B 重新验证。$/, 'There are $1 direct orders in the past 42 days, but the current window is 0; historical A/B identity cannot overwrite the current status, press B to re-verify.'],
    [/^Broad ROAS (.+?) (.+?)广告花费占比上限 (.+?)% 对应的最低 Broad ROAS (.+?)。$/, 'Broad ROAS $1 $2 The minimum Broad ROAS $4 corresponding to the upper limit of advertising spending $3%.'],
    [/^当前成熟度窗口有效观察 (.+?) 天；内部最低观察参考为 (.+?) 天。$/, 'The current maturity window is valid for $1 days of observation; the internal minimum observation reference is $2 days.'],
    [/^当前成熟度窗口累计 (.+?) 个直接订单；内部周订单参考为 (.+?)。$/, 'Current maturity window totals $1 direct orders; internal weekly order reference is $2.'],
    [/^(.+?)已观察 (.+?) 个自然日。$/, '$1has been observed for $2 calendar days.'],
    [/^(.+?)累计 (.+?) 个直接订单。$/, '$1Accumulated $2 direct orders.'],
    [/^当前成熟度窗口尚未同时达到 (.+?) 天和 (.+?) 个直接订单的内部参考，因此 Campaign 维持学习期。$/, 'The current maturity window has not yet reached both the internal reference of $1 days and $2 direct orders, so Campaign maintains a learning period.'],
    [/^当前 Broad ROAS (.+?)(.+?)广告花费占比上限 (.+?)% 对应的经营约束（最低 Broad ROAS (.+?)）。$/, 'The operating constraints corresponding to the current Broad ROAS $1$2 advertising spending upper limit $3% (minimum Broad ROAS $4).'],
    [/^(.+?)已达到内部成熟度参考：至少 (.+?) 天且累计不少于 (.+?) 个直接订单，因此阶段至少进入收敛期。$/, '$1 Reached internal maturity reference: at least $2 days and accumulated no less than $3 direct orders, so the stage is at least in convergence.'],
    [/^ERP 应用无该接口权限（(.+?)）$/, 'The ERP application does not have permission for this interface ($1)'],
    [/^ERP 令牌不可用或已过期（(.+?)）$/, 'ERP token is unavailable or has expired ($1)'],
    [/^平台接口未返回费用明细（(.+?)）$/, 'The platform interface did not return the fee details ($1)'],
    [/^平台返回错误 (.+?)：(.+?)$/, 'Platform returned error $1:$2'],
    [/^「(.+?)」加购 (.+?) 人、成交 (.+?) 人、流失 (.+?) 人$/, '"$1" added $2 people, made $3 transactions, and lost $4 people'],
    [/^(.+?) 个商品出现加购后未成交，合计 (.+?) 位加购访客未购买。流失最多：(.+?)。$/, '$1 products have not been sold after additional purchase, and a total of $2 additional purchase visitors have not purchased. Most lost: $3.'],
    [/^逐个核对这 (.+?) 个商品的价格、运费与库存：这些访客已经想买，卡在哪一步数据无法判断，需要人工确认。$/, 'Check the price, shipping cost and inventory of these $1 products one by one: these visitors already want to buy, and the data cannot be judged at which step they are stuck, so manual confirmation is required.'],
    [/^(.+?) 个商品访客量足够但跳出率高且销量低，合计 (.+?) 位访客离开未购买。$/, '$1 products had enough visitors but had high bounce rates and low sales. A total of $2 visitors left without purchasing.'],
    [/^最严重：「(.+?)」(.+?) 位访客、跳出率 (.+?)%、仅售出 (.+?) 件。$/, 'Worst: $1$2 visitors, $3% bounce rate, only $4 items sold.'],
    [/^检查这 (.+?) 个商品的详情页：主图、规格、到手价与库存状态是否说清；跳出高但销量不低的不在此列。$/, 'Check the details page of these $1 products: the main picture, specifications, price and stock status are clearly stated; products with high bounce but not low sales are not included in this list.'],
    [/^当前广告花费 \/ BI销售额为 (.+?)%，高于 (.+?)% 约束。$/, 'The current advertising spend/BI sales is $1%, which is higher than the $2% constraint.'],
    [/^同步增长信号：(.+?)。$/, 'Synchronous growth signal: $1.'],
    [/^全店推 #(.+?)$/, 'Storewide recommendation #$1'],
    [/^(.+?) 个规格库存为 0$/, '$1 specifications are in stock at 0'],
    [/^商品状态为 (.+?)$/, 'Product status is $1'],
    [/^已 (.+?) 天未同步$/, 'Not synced for $1 days'],
    [/^规格价差 (.+?) 倍（(.+?) ~ (.+?)）$/, 'Specification price difference $1 times ($2 ~ $3)'],
    [/^商品 (.+?)$/, 'Product $1'],
    [/^自动刷新：每天 (.+?) 次全量 API 抓取（UTC (.+?)），另有每小时增量（每小时第 (.+?) 分）$/, 'Auto-refresh: $1 full API crawls per day (UTC $2), plus hourly increments ($3 minutes per hour)'],
    [/^等 (.+?) 个$/, 'Waiting for $1'],
    [/^违规类型 (.+?)$/, 'Violation type $1'],
    [/^处罚类型 (.+?)$/, 'Penalty type $1'],
    [/^理由码 (.+?)$/, 'Reason code $1'],
    [/^这份文件里没有直播数据 —— 里面的表是「(.+?)」，$/, 'There is no live broadcast data in this file - the table inside is "$1",'],
    [/^这家店的时区在档案里填的是 (.+?)。改了国家之后它不会再自动跟着变 —— 请确认它是否还正确。$/, 'The time zone of this store is $1 in the file. After changing the country it will no longer automatically change - please make sure it is still correct.'],
    [/^这份文件里没有访客数据 —— 里面的表是「(.+?)」，$/, 'There is no visitor data in this file - the table inside is "$1",'],
    [/^Direct ROAS (.+?)，低于商品保本 ROAS (.+?)。$/, 'Direct ROAS $1, lower than breakeven ROAS $2.'],
    [/^广告花费 \/ 商品总销售额为 (.+?)%，高于当前店铺 (.+?)% 约束。$/, 'Advertising spend/total product sales is $1%, which is higher than the current store\'s $2% constraint.'],
    [/^迟发 (.+?) 天$/, 'Delayed $1 days'],
    [/^备货 (.+?) 天$/, 'In stock $1 days'],
    [/^类型 (.+?)$/, 'Type $1'],
    [/^SPX 状态 (.+?)$/, 'SPX status $1'],
    [/^扣 (.+?) 分$/, 'Deduct $1 points'],
    [/^申诉调整前 (.+?) 分$/, '$1 minutes before appeal adjustment'],
    [/^记于 (.+?)$/, 'Note in $1'],
    [/^自 (.+?)$/, 'Since $1'],
    [/^至 (.+?)$/, 'to $1'],
    [/^商品上限 (.+?)$/, 'Product limit $1'],
    [/^订单上限 (.+?)$/, 'Order limit $1'],
    [/^计划 (.+?)$/, 'Plan $1'],
    [/^\/ 实际 (.+?)$/, '/ actual $1'],
    [/^AMS 联盟营销取数失败：(.+?)$/, 'AMS affiliate marketing failed: $1'],
    [/^AMS 活动表现取数失败：(.+?)$/, 'AMS activity performance retrieval failed: $1'],
    [/^AMS 优化建议取数失败：(.+?)$/, 'AMS optimization suggestion retrieval failed: $1'],
    [/^AMS 商品绩效取数失败：(.+?)$/, 'AMS product performance retrieval failed: $1'],
    [/^AMS 商品绩效多周期取数失败：(.+?) (.+?)$/, 'AMS product performance multi-period retrieval failed: $1 $2'],
    [/^未同步 · 缺 advertiserId → \(shopId, shopCipher\) 映射（(.+?) 未配置）；授权时系统只保存 advertiser_id，无法自动推导，绝不臆造 shop_id$/, 'Not synchronized · Missing advertiserId → (shopId, shopCipher) mapping ($1 is not configured); the system only saves advertiser_id during authorization, cannot automatically derive it, and will never fabricate shop_id'],
    [/^退货退款_(.+?)_(.+?)\.csv$/, 'Return and refund_$1_$2.csv'],
    [/^当前窗口已有直接转化，但 (.+?)<(.+?)，因此只能处于 B 验证状态，不能升级为 A。$/, 'There has been direct conversion in the current window, but $1<$2, so it can only be in B verification status and cannot be upgraded to A.'],
    [/^（占店铺总花费 (.+?)）：平台店铺总账包含店铺广告 \/ 直播广告 \/ 品牌广告等，但不提供格式维度，无法归到具体活动；未归因曝光 (.+?)。$/, '($1 of total shop spend): The platform shop ledger includes shop ads / live ads / brand ads, etc., but has no format dimension, so it cannot be attributed to a specific campaign; unattributed impressions $2.'],
    [/^（占店铺总花费 (.+?)）：平台店铺总账包含店铺广告 \/ 直播广告 \/ 品牌广告等，但不提供格式维度，无法归到具体活动。$/, '($1 of total shop spend): The platform shop ledger includes shop ads / live ads / brand ads, etc., but has no format dimension, so it cannot be attributed to a specific campaign.'],
    [/^：平台店铺总账包含店铺广告 \/ 直播广告 \/ 品牌广告等，但不提供格式维度，无法归到具体活动；未归因曝光 (.+?)。$/, ': The platform shop ledger includes shop ads / live ads / brand ads, etc., but has no format dimension, so it cannot be attributed to a specific campaign; unattributed impressions $1.'],
    [/^：平台店铺总账包含店铺广告 \/ 直播广告 \/ 品牌广告等，但不提供格式维度，无法归到具体活动。$/, ': The platform shop ledger includes shop ads / live ads / brand ads, etc., but has no format dimension, so it cannot be attributed to a specific campaign.'],
    [/^日期覆盖：(.+?) \/ (.+?) 天； 缺失 (.+?) 天(.+?)。 (.+?)$/, 'Dates covered: $1 / $2 days; $3 days $4 missing. $5'],
    [/^当前周期没有 Product Card 店铺级 CPC API 数据(.+?)。可点击【读取数据】从 Shopee API 抓取；系统不会使用单品广告、全店推或广告组数据替代总览。$/, 'There is no Product Card store-level CPC API data for the current cycle$1. You can click [Read Data] to grab it from the Shopee API; the system will not use single product ads, store-wide promotions or ad group data to replace the overview.'],
    [/^Product Card 汇总数据不完整：当前 (.+?)\/(.+?) 天，缺失 (.+?) 天(.+?)。可点击【读取数据】从 Shopee API 补抓缺失周期；补齐前当前汇总只代表已落库日期，不能当作完整周期总盘。$/, 'Product Card summary data is incomplete: current $1/$2 days, $3 days are missing$4. You can click [Read Data] to catch the missing cycle from the Shopee API; the current summary before completion only represents the dropped date and cannot be regarded as the complete cycle total.'],
    [/^(.+?) 是当前(.+?)核心转化 SKU（(.+?) 个直接订单(.+?)(.+?)）。$/, '$1 is the current $2 core conversion SKU ($3 direct orders $4$5).'],
    [/^已同步 (.+?) 条评论(.+?) · 第 (.+?) \/ (.+?) 页$/, '$1 comments$2 synchronized · Page $3 / $4'],
    [/^数据来自已入库的商品档案(.+?) · 不实时调平台接口$/, 'The data comes from the stored product files $1 · No real-time adjustment of the platform interface'],
    [/^AMS 官方平台最新可出数日期：(.+?)（店铺约 T\+2 更新，晚于该日期的联盟活动 \/ 商品 \/ 结算数据尚未出数(.+?)）。$/, 'The latest available date on the AMS official platform: $1 (the store will be updated around T+2, and alliance activities/products/settlement data later than this date have not yet been released $2).'],
    [/^(.+?)筛选后 (.+?) \/ 全部 (.+?) 条$/, '$1After filtering $2 / All $3 items'],
    [/^(.+?)库中共 (.+?) 条，仅载入最近 (.+?) 条$/, 'There are $2 items in the $1 library, only the latest $3 items are loaded.'],
    [/^共 (.+?) 条(.+?)(.+?)(.+?)$/, 'Total $1 ​​items$2$3$4'],
    [/^结算对账明细（弹窗当前页，共 (.+?) 行，导出 (.+?) 行(.+?)）$/, 'Settlement reconciliation details (current page of pop-up window, total $1 ​​rows, export $2 rows $3)'],
    [/^(.+?) · 平台返回的全部指标$/, '$1 · All indicators returned by the platform'],
    [/^(.+?)直接订单 (.+?)，Direct ROAS (.+?)，花费份额 (.+?)，直接订单份额 (.+?)。$/, '$1Direct Order $2, Direct ROAS $3, Spend Share $4, Direct Order Share $5.'],
    [/^(.+?)(.+?) 次点击、0 个直接订单，花费份额 (.+?)，当前尚无直接转化证据。$/, '$1$2 clicks, 0 direct orders, spend share $3, no direct conversion evidence yet.'],
    [/^(.+?)(.+?) 次展示，当前没有点击或直接订单证据。$/, '$1$2 impressions, no current evidence of clicks or direct orders.'],
    [/^(.+?)没有有效流量或转化样本。$/, '$1No valid traffic or conversion samples.'],
    [/^\d{4}-\d{2}-\d{2} · 订单 (.+?) 单（有效 (.+?)） · 销量 (.+?) \/ (.+?) 件 · 取消 (.+?) 单（(.+?)%） · 退款 (.+?) 单（(.+?)%） · 销售额 (.+?) · 客单价 (.+?)$/, '$1 · Orders $2 (valid $3) · Units $4 / $5 pcs · Cancelled $6 orders ($7%) · Refunded $8 orders ($9%) · Sales $10 · AOV $11'],
    [/^曝 (.+?) · 击 (.+?) · CTR (.+?)$/, 'Impr. $1 · Clicks $2 · CTR $3'],
    [/^花费 (.+?) · GMV (.+?) · ROAS (.+?)$/, 'Spend $1 · GMV $2 · ROAS $3'],
    [/^(.+?) 粉丝 (.+?)$/, '$1 $2 followers'],
    [/^粉丝 (.+?)$/, '$1 followers'],
    [/^(.+?) \/ 播放 (.+?) \/ 赞 (.+?) \/ 评 (.+?)$/, '$1 / $2 views / $3 likes / $4 comments'],
    [/^(.+?)（新 (.+?)）$/, '$1 (new $2)'],
    [/^<\s*([\d.]+) 天$/, '< $1 days'],
    [/^([\d.]+) 天$/, '$1 days'],
    [/^(.+?) 小时前$/, '$1 h ago'],
    [/^(.+?)\s*规格价格$/, '$1 spec prices'],
    [/^近(.+?)天无广告数据$/, 'No ad data in the last $1 days'],
    [/^无广告数据$/, 'No ad data'],
    [/^共 (.+?) 笔订单$/, '$1 orders'],
    [/^数据截至 (.+?)$/, 'Data as of $1'],
    [/^区间 (.+?)$/, 'Range $1'],
    [/^(.+?) 单 \/ (.+?) 单$/, '$1 orders / $2 orders'],
    [/^TikTok 收货地址被平台清空、已按店铺国家回填 (.+?) 单$/, 'TikTok shipping address cleared by platform; backfilled by shop country $1 orders'],
    [/^(.+?) 单$/, '$1 orders'],
    [/^(.+?) 库中共 (.+?) 条，本次载入最近 (.+?) 条$/, '$1: $2 rows in DB, latest $3 loaded'],
    [/^(.+?) 库中共 (.+?) 条，仅载入最近 (.+?) 条$/, '$1: $2 rows in DB, only latest $3 loaded'],
    [/^当前 (.+?) → (.+?)，对比上一等长周期 (.+?) → ([^。]+?)$/, 'Current $1 → $2; previous equal-length period $3 → $4'],
    [/^未计入具体地区（已归入「未标注地区」）：(.+)$/, 'Not counted in specific regions (grouped under "Unlabeled region"): $1'],
    [/^当前 (.+?) → (.+?)，对比上一等长周期 (.+?) → (.+?)。经营信号用于定位下钻方向，不直接视为因果结论。 ⚠ 当前周期与上一周期的大促日构成不同，环比只作为经营信号；请结合普通日与活动日明细验证。[。.]?$/, 'Current $1 → $2; previous equal-length period $3 → $4. Operating signals guide drill-down and are not treated as causal conclusions. ⚠ The composition of major sale days differs between the current and previous periods; period-over-period change is only a business signal. Verify with regular-day and campaign-day details.'],
    [/^共 (.+?) 种$/, 'Total $1 species'],
    [/^库中共 (.+?) 条，仅载入最近 (.+?) 条$/, '$1 rows in DB, only latest $2 loaded'],
    [/^库中共 (.+?) 条，本次载入最近 (.+?) 条$/, '$1 rows in DB, latest $2 loaded'],
    [/^点击按(.+?)排序$/, "Sort by $1"],
    [/^进行中 (\d+) 个$/, "$1 in progress"],
    [/^点击查看 (\d+) 条明细$/, "Click to view $1 details"],
    [/^已用 (\d+) 次$/, "Used $1 times"],
    [/^展开 (\d+) 个商品$/, "Show $1 products"],
    [/^销量 (\d+) 件$/, "$1 units sold"],
    [/^▶ 商品视频 · (\d+) 秒$/, "▶ Product video · $1 s"],
    [/^数据来自已入库的商品档案 · 同步于 (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) · 不实时调平台接口$/, "Data from stored product files · synced $1 · no real-time platform API calls"],
    [/^查看第 (\d+) 张$/, "View image $1"],
    [/^1 人民币兑多少 ([A-Z]{3})$/, "How many $1 per 1 RMB"],
    [/^揽收 (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) · 备货 ([\d.]+) 天$/, "Picked up $1 · in stock $2 days"],
    [/^接收 (\d{4}-\d{2}-\d{2} \d{2}:\d{2})$/, "Received $1"],
    [/^指标来源（(\d+)）$/, "Metric sources ($1)"],
    [/^罚分（(\d+)）$/, "Demerit points ($1)"],
    [/^处罚（(\d+)）$/, "Penalties ($1)"],
    [/^加购访客 ≥ (\d+) 且买家占比 < (\d+)% 判为未转化，按流失人数排序。$/, "Add-to-cart visitors ≥ $1 with buyer share < $2% are treated as unconverted, sorted by lost visitors."],
    [/^订单 (\d+) 笔，销量 (\d+) 件，订单实付 ([\d,.]+)，客单价 ([\d,.]+)。这些数字来自订单本身，不含任何广告归因，因此不受投放归因方式影响。$/, "Orders: $1, units sold: $2, order amount paid: $3, average order value: $4. These figures come from the orders themselves and contain no ad attribution, so they are unaffected by the attribution method."],
    [/^结算收入 ([\d,.]+)，扣掉佣金、物流与退款后净收益 ([\d,.]+)。结算是卖家实际到手的钱，不受平台归因口径影响，是判断店铺是否真的赚钱最可靠的依据。$/, "Settlement revenue $1; net proceeds after commission, shipping and refunds $2. Settlement is the money the seller actually receives, independent of platform attribution, and is the most reliable basis for judging whether the shop is truly profitable."],
    [/^(\d{4}-\d{2}-\d{2}) 至 (\d{4}-\d{2}-\d{2}) · (\d+) 天 · 数据来自 TikTok 官方店铺表现接口（API 同步，按天落库）$/, "$1 to $2 · $3 days · data from TikTok official shop performance API (API sync, stored daily)"],
    [/^(.+?) · 账单 (\d+) · 对账明细 已同步 (\d+) 行 · 逐订单 × 商品行；金额为原币与折人民币$/, "$1 · Bill $2 · Reconciliation details: $3 rows synced · order × item lines; amounts in original currency and converted RMB"],
    [/^TikTok 官方 SPS 店铺健康分目前只对 US 区域店铺开放，当前店铺所在区域不支持该接口（平台返回 (\d+)）。$/, "TikTok official SPS shop health score is currently available only for US-region shops; this shop's region is not supported (platform returned $1)."],
    [/^店铺表现接口里的达人成交（直播 ([\d.]+) MYR、视频 ([\d.]+) MYR）已显示在上方；逐个达人的名单需要 TikTok 联盟授权（Read Seller Affiliate Collaboration）。$/, "Creator sales from the shop performance API (livestream $1 MYR, video $2 MYR) are shown above; creator-by-creator lists require TikTok Alliance authorization (Read Seller Affiliate Collaboration)."],
    [/^名称、状态、SKU、售价与库存都取自商品接口返回的 SKU 结构：售价是各 SKU 不含税价（tax_exclusive_price）的区间，库存是 SKU 库存快照、不是库存查询接口的实时值。商品数与状态按全部已落库商品统计。最近一次同步：(\d{4}-\d{2}-\d{2})。$/, "Name, status, SKU, price and stock all come from the SKU structure returned by the product API: price is the tax-exclusive price (tax_exclusive_price) range across SKUs; stock is a SKU stock snapshot, not a real-time value from the stock query API. Product counts and statuses cover all stored products. Last sync: $1."],
    [/^(\d+) 张图$/, "$1 images"],
    [/^可用物流 (\d+) 种 · 启用 (\d+) 种$/, "Available logistics: $1 types · $2 enabled"],
    [/^可用物流 (\d+) 种$/, "Available logistics: $1 types"],
    [/^尺寸模板 ID (\d+)$/, "Size template ID $1"],
    [/^物流 ID (\d+)$/, "Logistics ID $1"],
    [/^日均\s+(.+)$/, "Daily avg $1"],
    [/^第 (\d+) \/ (\d+) 页 · 共 (\d+) 个有折扣商品$/, "Page $1/$2 · $3 discounted products"],
    [/^显示 (\d+) \/ (\d+) 条明细$/, "Showing $1 / $2 items"],
    // ★ 经营总览驾驶舱的动态拼接文案（数值 / 币种 / 国家名由运行时填入）。
    //   追加在数组末尾：其他语言的 PATTERNS 替换串按索引对齐，长度不足时会自然跳过，
    //   不会把 id/th/vi/ja 的既有规则错位。
    [/^昨日\s*(.+?)$/, 'Yesterday $1'],
    [/^月度业绩\((\d+)月\)$/, 'Monthly performance (month $1)'],
    [/^订单分布\(近(\d+)天\)$/, 'Order distribution (last $1 days)'],
    [/^距离月底还有 (\d+) 天$/, '$1 days until month end'],
    [/^(.+?)（(印度尼西亚|印尼|马来西亚|泰国|新加坡|越南|菲律宾)）$/, '$1 ($2)'],
    [/^印尼 (.+?)$/, 'Indonesia $1'],
    [/^目标销售额 (.+?)$/, 'Target sales $1'],
    [/^销售额\(([A-Z]{3})\)$/, 'Sales ($1)'],
    [/^利润\(([A-Z]{3})\)$/, 'Profit ($1)'],
  ];
  const CJK_RE = /[\u3400-\u9fff]/;
  const KANA_RE = /[\u3040-\u30ff]/;
  const PATTERNS_EN = PATTERNS.map(([, replacement]) => replacement);

  /**
   * 依次尝试 PATTERNS（与替换串按顺序对应）。
   * ★ 早期规则里有不少宽松模式（如 /^有(.+?)$/、/^(.+?) 件$/），会只替换开头/结尾，
   *   把后半截中文留在译文里。这里把"替换后仍含中文"的结果先记作备选，继续往后找，
   *   优先返回能把中文全部消掉的更具体规则；都消不掉才用第一条匹配结果兜底。
   */
  function replaceByPatterns(candidates, replacements, target, depth) {
    if (!replacements) return null;
    // 日语译文合法地含汉字，不能用「替换后是否还含 CJK」当作「是否翻译干净」的代理，
    // 否则宽松规则（只替换开头/结尾）的结果会和精确规则的结果混淆，被 CJK 数量误导。
    // 日语改为「取正则源码最长（最具体）的匹配规则」：更长更具体的模式优先于宽松外壳规则。
    if (target === 'ja') {
      const canRecurse = typeof depth === 'number' && depth < 3;
      let bestLen = -1;
      let bestResult = null;
      const tryRule = (pattern, replacement) => {
        if (typeof replacement !== 'string') return;
        for (const candidate of candidates) {
          if (!pattern.test(candidate)) continue;
          const patLen = pattern.source.length;
          if (patLen <= bestLen) continue;
          // 捕获组里若残留中文（动态数据），递归翻译后再返回。
          if (canRecurse && replacement.includes('$') && /\$\d+/.test(replacement)) {
            bestResult = candidate.replace(pattern, (...m) => {
              const caps = m.slice(1, -2);
              return replacement.replace(/\$(\d+)/g, (token, num) => {
                const group = caps[Number(num) - 1];
                if (group == null) return token;
                const lead = (group.match(/^\s*/) || [''])[0];
                const trail = (group.match(/\s*$/) || [''])[0];
                const core = group.trim();
                if (!core || !CJK_RE.test(core)) return group;
                let inner = translateCoreInner(core, target, depth + 1);
                // 捕获组是「、」并列的短名（如「粉丝数据、账号流量洞察、短视频深度数据」）时
                // 整段词典里没有，逐个短名翻译后再拼回去，避免并列项只剩中文。
                if (inner === core && core.includes('、')) {
                  inner = core.split('、').map(part => {
                    const token = part.trim();
                    if (!token || !CJK_RE.test(token)) return part;
                    const translated = translateCoreInner(token, target, depth + 1);
                    return part.replace(token, translated);
                  }).join('、');
                }
                // 捕获组带前导/尾随标点（如「：这个应用能按…」「…；」）时整串查不到词典：
                // 剥掉外层标点再译正文、再接回标点，避免长说明类捕获组整段停在中文。
                const leadP = (core.match(/^[：:;；,，。.\-—–·\s]+/) || [''])[0];
                const trailP = (core.match(/[：:;；,，。.\-—–·\s]+$/) || [''])[0];
                const mid = core.slice(leadP.length, core.length - trailP.length);
                if (mid && mid !== core && CJK_RE.test(mid)) {
                  let midOut = translateCoreInner(mid, target, depth + 1);
                  if (midOut === mid && mid.includes('、')) {
                    midOut = mid.split('、').map(part => {
                      const token = part.trim();
                      if (!token || !CJK_RE.test(token)) return part;
                      const translated = translateCoreInner(token, target, depth + 1);
                      return part.replace(token, translated);
                    }).join('、');
                  }
                  if (midOut !== mid) inner = leadP + midOut + trailP;
                }
                return lead + inner + trail;
              });
            });
          } else {
            bestResult = candidate.replace(pattern, replacement);
          }
          bestLen = patLen;
          break;
        }
      };
      for (let index = 0; index < PATTERNS.length; index += 1) {
        if (index >= replacements.length) continue;
        tryRule(PATTERNS[index][0], replacements[index]);
      }
      // 日语补充模式：与 PATTERNS 的固定对齐解耦，成对给出 [正则, 替换串]，覆盖动态拼接的中文文案。
      const extraJa = LANGS?.PATTERNS_EXTRA?.ja;
      if (Array.isArray(extraJa)) {
        for (const pair of extraJa) {
          if (Array.isArray(pair) && pair[0] instanceof RegExp) tryRule(pair[0], pair[1]);
        }
      }
      return bestResult;
    }
    let fallback = null;
    let fallbackCjk = Infinity;
    const canRecurse = typeof target === 'string' && typeof depth === 'number' && depth < 3;
    for (let index = 0; index < PATTERNS.length; index += 1) {
      if (index >= replacements.length) break;
      const pattern = PATTERNS[index][0];
      const replacement = replacements[index];
      if (typeof replacement !== 'string') continue;
      for (const candidate of candidates) {
        if (!pattern.test(candidate)) continue;
        const out = candidate.replace(pattern, replacement);
        if (!CJK_RE.test(out)) return out;
        let best = out;
        // 规则只管外壳、把中文塞回 $1 时（如「数据量超过…：${截断列表}」），
        // 把捕获组里残留的中文再翻一遍，避免半中半英。
        if (canRecurse && replacement.includes('$') && /\$\d+/.test(replacement)) {
          const nested = candidate.replace(pattern, (...m) => {
            const caps = m.slice(1, -2);
            return replacement.replace(/\$(\d+)/g, (token, num) => {
              const group = caps[Number(num) - 1];
              if (group == null) return token;
              const lead = (group.match(/^\s*/) || [''])[0];
              const trail = (group.match(/\s*$/) || [''])[0];
              const core = group.trim();
              if (!core || !CJK_RE.test(core)) return group;
              const inner = translateCoreInner(core, target, depth + 1);
              return lead + inner + trail;
            });
          });
          if (!CJK_RE.test(nested)) return nested;
          if (cjkCount(nested) < cjkCount(out)) best = nested;
        }
        const bestCjk = cjkCount(best);
        if (bestCjk < fallbackCjk) { fallback = best; fallbackCjk = bestCjk; }
      }
    }
    return fallback;
  }

  function translateEnglish(text, depth = 0) {
    if (EXACT.has(text)) return EXACT.get(text);
    // 英文补全：EXACT 未覆盖的词条由 i18n-langs-v1.js 提供
    if (LANGS) {
      const extra = LANGS.DICTS?.en;
      if (extra?.has(text)) return extra.get(text);
    }
    return replaceByPatterns([text], PATTERNS_EN, 'en', depth);
  }

  function cjkCount(value) {
    let count = 0;
    for (let i = 0; i < value.length; i += 1) {
      if (CJK_RE.test(value[i])) count += 1;
    }
    return count;
  }

  const CORE_CACHE = new Map();
  const CORE_CACHE_LIMIT = 40000;
  const COMPOSITE_SPLIT_PRIMARY = /(\s*·\s+|；|\s+\|\s+)/;
  const COMPOSITE_SPLIT_SECONDARY = /(：|。)/;

  /** 只查目标语言自己的词典与模式（英文查 EXACT / EN_EXTRA / PATTERNS）。 */
  function translateOwn(candidates, target, depth) {
    if (target === 'en') {
      for (const candidate of candidates) {
        const hit = translateEnglish(candidate, depth);
        if (hit !== null) return hit;
      }
      return null;
    }
    // pt / es 沿用原有词典；id / th / vi 来自 i18n-langs-v1.js
    let table = null;
    let replacements = null;
    if (target === 'pt') { table = PTES?.EXACT_PT; replacements = PTES?.PATTERNS_PT; }
    else if (target === 'es') { table = PTES?.EXACT_ES; replacements = PTES?.PATTERNS_ES; }
    else if (LANGS) {
      table = LANGS.table ? LANGS.table(target) : LANGS.DICTS?.[target];
      replacements = LANGS.PATTERNS?.[target];
    }
    if (!table) return null;
    for (const candidate of candidates) {
      if (table.has(candidate)) return table.get(candidate);
      // ★ 反向翻译：界面文本可能已经是英文（如侧栏 "Shop Diagnosis"），
      //   目标语言词典是「中文 → 目标语言」，查不到英文 key。这里把英文
      //   反查回中文原文，再用中文查目标语言词典，实现「英文 → 目标语言」。
      if (EN_TO_ZH.has(candidate)) {
        const zh = EN_TO_ZH.get(candidate);
        if (zh && table.has(zh)) return table.get(zh);
      }
    }
    return replaceByPatterns(candidates, replacements, target, depth);
  }

  /** 按分隔符拆组合文案，但括号里的分隔符不算（「（预算 / 已花费；设置逐活动同步）」要整体保留）。 */
  function splitTopLevel(text, sepRe) {
    const depthAt = new Int16Array(text.length + 1);
    let depth = 0;
    for (let i = 0; i < text.length; i += 1) {
      depthAt[i] = depth;
      const ch = text[i];
      if (ch === '（' || ch === '(' || ch === '「' || ch === '【' || ch === '[') depth += 1;
      else if (ch === '）' || ch === ')' || ch === '」' || ch === '】' || ch === ']') depth = Math.max(0, depth - 1);
    }
    depthAt[text.length] = depth;
    const re = new RegExp(sepRe.source, 'g');
    const out = [];
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (!m[0].length) { re.lastIndex += 1; continue; }
      if (depthAt[m.index] !== 0) continue;
      out.push(text.slice(last, m.index));
      out.push(m[0]);
      last = m.index + m[0].length;
    }
    out.push(text.slice(last));
    return out;
  }

  /**
   * 组合文案：模板把多个独立片段用「 · 」「；」「 | 」「：」「。」拼在一起时，
   * 整句往往不在词典里。按分隔符拆开逐段翻译，能覆盖大量动态拼出来的界面文字。
   */
  function translateComposite(core, target, depth) {
    if (depth >= 3) return null;
    // 先按「 · / ； / |」这种列表分隔拆；拆出来的每一段仍可递归走词典/模式，
    // 只有整段还是中文时才在更深一层按「： / 。」再拆，避免把「平台履约方式：Others」这类
    // 本就带冒号的模式拆坏。
    let parts = splitTopLevel(core, COMPOSITE_SPLIT_PRIMARY);
    if (parts.length < 3 && depth <= 1) parts = splitTopLevel(core, COMPOSITE_SPLIT_SECONDARY);
    if (parts.length < 3) return null;
    let changed = false;
    const out = [];
    const SEP_MAP = { '；': '; ', '。': '. ', '：': ': ', '，': ', ' };
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (i % 2 === 1) {
        if (target !== 'zh') {
          const mapped = SEP_MAP[part.trim()];
          if (mapped) { out.push(mapped); changed = true; continue; }
        }
        out.push(part);
        continue;
      }
      if (!part || !CJK_RE.test(part)) { out.push(part); continue; }
      const trimmed = part.trim();
      if (!trimmed) { out.push(part); continue; }
      const idx = part.indexOf(trimmed);
      const lead = part.slice(0, idx);
      const tail = part.slice(idx + trimmed.length);
      const translated = translateCoreInner(trimmed, target, depth + 1);
      if (translated !== trimmed) changed = true;
      out.push(lead + translated + tail);
    }
    if (!changed) return null;
    let joined = out.join('');
    if (target !== 'zh') joined = joined.replace(/\.\s*;\s*/g, '; ');
    return joined;
  }

  /** 把任一语言的界面译文反查回中文；先整句命中，再按标点拆开逐段还原。 */
  function reverseToZh(text, depth = 0) {
    const raw = typeof text === 'string' ? text : String(text ?? '');
    const core = raw.trim();
    if (!core) return raw;
    const canonical = core
      .replace(/\.\s+/g, '。')
      .replace(/;\s+/g, '；')
      .replace(/:\s+/g, '：')
      .replace(/,\s+/g, '，')
      .replace(/\s+/g, ' ')
      .trim();
    for (const target of SUPPORTED) {
      if (target === 'zh') continue;
      const map = LOCALE_TO_ZH.get(target);
      const zh = map?.get(core) || map?.get(canonical);
      if (zh) {
        const start = raw.slice(0, raw.indexOf(core));
        const end = raw.slice(raw.indexOf(core) + core.length);
        return `${start}${zh}${end}`;
      }
    }
    if (depth >= 2) return raw;
    const parts = splitTopLevel(core, /[·；|：。]/);
    let changed = false;
    const restored = parts.map(part => {
      if (/^[·；|：。]$/.test(part.trim())) return part;
      const next = reverseToZh(part, depth + 1);
      if (next !== part) changed = true;
      return next;
    });
    if (!changed) return raw;
    const joined = restored.join('');
    const start = raw.slice(0, raw.indexOf(core));
    const end = raw.slice(raw.indexOf(core) + core.length);
    return `${start}${joined}${end}`;
  }

  function translateCoreInner(text, target, depth) {
    if (target === 'zh') return reverseToZh(text, depth);
    const raw = typeof text === 'string' ? text : String(text ?? '');
    if (!raw) return raw;
    // 缓存必须带 depth：深层递归受 depth 预算限制，结果可能比浅层保守，
    // 混用会把「深层没翻完」的结果喂给浅层调用。
    const cacheKey = `${target}\u0001${depth}\u0001${raw}`;
    const cached = CORE_CACHE.get(cacheKey);
    if (cached !== undefined) return cached;
    // 模板渲染出来的文本节点带换行/缩进时，按折叠空白后的规范文本再查一次。
    const normalized = raw.replace(/\s+/g, ' ').trim();
    const candidates = normalized && normalized !== raw ? [raw, normalized] : [raw];
    const results = [];
    const own = translateOwn(candidates, target, depth);
    if (own !== null) results.push(own);
    // 日语译文本身合法地含汉字（CJK），不能被下面的「残留中文最少」启发式误判为
    // 未翻译干净而回退成英文。词典命中即权威译文，直接采用。
    if (own !== null && target === 'ja') return own;
    if (depth < 3 && CJK_RE.test(raw)) {
      const composite = translateComposite(normalized, target, depth);
      if (composite !== null) results.push(composite);
    }
    if (target !== 'en') {
      // 非英文语境缺译文时回退英文，避免中英文之外的语言里夹出中文。
      for (const candidate of candidates) {
        const fallback = translateEnglish(candidate, depth);
        if (fallback !== null) { results.push(fallback); break; }
      }
    }
    let result = text;
    let best = Infinity;
    for (const candidate of results) {
      if (!CJK_RE.test(candidate)) { result = candidate; best = 0; break; }
      const count = cjkCount(candidate);
      if (count < best) { best = count; result = candidate; }
    }
    if (results.length && best === Infinity) result = text;
    if (typeof result === 'string' && target !== 'zh' && result !== text) {
      // 拼接出来的译文里常残留全角标点（「；」。」）或重复句号（「.. 」），统一收一下。
      result = result
        .replace(/；\s*/g, '; ')
        .replace(/。\s*/g, '. ')
        .replace(/：\s*/g, ': ')
        .replace(/，\s*/g, ', ')
        .replace(/\.\.\s+/g, '. ');
    }
    if (CORE_CACHE.size >= CORE_CACHE_LIMIT) CORE_CACHE.clear();
    CORE_CACHE.set(cacheKey, result);
    return result;
  }

  function translateCore(text, target = locale) {
    return translateCoreInner(text, target, 0);
  }

  /** 当前节点里的文字是否仍是原文或我们任一语言的译文 —— 用来在切换语言时从原文重译。 */
  function renderedByAnyLocale(original, value) {
    if (value === original) return true;
    for (const target of SUPPORTED) {
      if (target === 'zh') continue;
      // 必须与写入时一致地保留首尾空白（模板文本节点普遍带换行/缩进）；
      // 且当前语言也要比较：否则同语言补扫/二次翻译会把原文映射误删，导致切语言失效。
      if (translatedRaw(original, target) === value) return true;
    }
    return false;
  }

  function translatedRaw(raw, target = locale) {
    const core = String(raw || '').trim();
    if (!core) return raw;
    const translated = translateCore(core, target);
    if (translated === core) return raw;
    const start = raw.slice(0, raw.indexOf(core));
    const end = raw.slice(raw.indexOf(core) + core.length);
    return `${start}${translated}${end}`;
  }

  // 写回保护：极端情况下（词典里存在互相归一化的旧/新文案、或动态节点反复重建），
  // 同一节点/属性的翻译写回可能来回震荡让 MutationObserver 卡死主线程。
  // 用 2 秒滑动窗口限流：同一节点 2 秒内写回达 8 次才判定为震荡并停止；
  // 不按「目标译文是否与上次相同」去重 —— 业务代码把节点改回原文后，
  // 重新写回同一个译文是正常且必需的。
  const NODE_WRITE_GUARD = new WeakMap();
  const ATTR_WRITE_GUARD = new WeakMap();
  function guardWrite(map, owner, _key, _value, apply) {
    const now = Date.now();
    let state = map.get(owner);
    if (!state) { state = { locale, times: [] }; map.set(owner, state); }
    if (state.locale !== locale) { state.locale = locale; state.times = []; }
    state.times = state.times.filter(t => now - t < 2000);
    if (state.times.length >= 8) return;
    state.times.push(now);
    apply();
  }

  function translateTextNode(node) {
    if (!node || node.nodeType !== Node.TEXT_NODE) return;
    const parent = node.parentElement;
    if (!parent || parent.closest('script,style,[data-i18n-skip]')) return;
    if (locale === 'zh') {
      let original = originalText.get(node);
      if (original === undefined && parent.getAttribute('data-i18n-auto') === 'true') {
        // 字符节点可能已被业务代码重建：用反向索引恢复，而不是把日文/英文留在中文界面。
        const restored = translatedRaw(node.nodeValue, 'zh');
        if (restored !== node.nodeValue) original = restored;
      }
      if (original === undefined) return;
      originalText.delete(node);
      if (node.nodeValue !== original) node.nodeValue = original;
      return;
    }
    if (originalText.has(node)) {
      const original = originalText.get(node);
      const current = node.nodeValue || '';
      if (renderedByAnyLocale(original, current)) {
        let translated = translatedRaw(original);
        // 业务改过中文文案时，词典里会留「旧中文 → 新中文」的归一化词条；
        // 一次翻译只走到新中文（仍含中文）时，从当前文本继续翻到目标语言，
        // 并把原文同步为当前文本，避免 observer 再从旧中文归一化回去形成死循环。
        if (translated === current && CJK_RE.test(current) && !KANA_RE.test(current)) {
          const next = translatedRaw(current);
          if (next !== current) {
            originalText.set(node, current);
            guardWrite(NODE_WRITE_GUARD, node, '', next, () => { node.nodeValue = next; });
          }
          return;
        }
        if (translated !== current) {
          guardWrite(NODE_WRITE_GUARD, node, '', translated, () => { node.nodeValue = translated; });
        }
        return;
      }
      originalText.delete(node);
    }
    const raw = node.nodeValue || '';
    const translated = translatedRaw(raw);
    if (translated === raw) return;
    originalText.set(node, raw);
    // 标记该元素包含自动翻译文案；即使字符节点被重建，切回中文时仍可反向还原。
    parent.setAttribute('data-i18n-auto', 'true');
    guardWrite(NODE_WRITE_GUARD, node, '', translated, () => { node.nodeValue = translated; });
  }

  function translateElementAttributes(element) {
    if (!(element instanceof Element) || element.matches('[data-i18n-skip]')) return;
    const attrs = ['placeholder', 'title', 'aria-label'];
    if (locale === 'zh') {
      const saved = originalAttrs.get(element);
      if (!saved) return;
      for (const attr of attrs) {
        if (!saved.has(attr)) continue;
        const original = saved.get(attr);
        if (element.getAttribute(attr) !== original) element.setAttribute(attr, original);
      }
      originalAttrs.delete(element);
      return;
    }
    let saved = originalAttrs.get(element);
    for (const attr of attrs) {
      const value = element.getAttribute(attr);
      if (!value) continue;
      if (saved?.has(attr)) {
        const previous = saved.get(attr);
        if (renderedByAnyLocale(previous, value)) {
          const translated = translatedRaw(previous);
          if (translated === value && CJK_RE.test(value) && !KANA_RE.test(value)) {
            const next = translatedRaw(value);
            if (next !== value) {
              saved.set(attr, value);
              guardWrite(ATTR_WRITE_GUARD, element, attr, next, () => { element.setAttribute(attr, next); });
            }
          } else if (translated !== value) {
            guardWrite(ATTR_WRITE_GUARD, element, attr, translated, () => { element.setAttribute(attr, translated); });
          }
          continue;
        }
        saved.delete(attr);
      }
      const translated = translatedRaw(value);
      if (translated === value) continue;
      if (!saved) { saved = new Map(); originalAttrs.set(element, saved); }
      saved.set(attr, value);
      guardWrite(ATTR_WRITE_GUARD, element, attr, translated, () => { element.setAttribute(attr, translated); });
    }
  }

  function translateTree(root = document) {
    if (!root) return;
    if (root.nodeType === Node.TEXT_NODE) translateTextNode(root);
    if (root.nodeType === Node.ELEMENT_NODE) translateElementAttributes(root);
    const scope = root.nodeType === Node.DOCUMENT_NODE ? root.documentElement : root;
    if (!scope?.querySelectorAll) return;
    scope.querySelectorAll('*').forEach(translateElementAttributes);
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) translateTextNode(walker.currentNode);
    document.documentElement.lang = LANG_TAGS[locale] || 'zh-CN';
    document.title = locale === 'zh' ? defaultTitle : (TITLES[locale] || TITLES.en);
    window.ShopeeMetricLabels?.apply?.(scope);
  }

  function setLocale(next) {
    if (!SUPPORTED.has(next)) return;
    // 词典已就绪时同步切换（保持原有同步语义）；仅在首次切到需要额外词典的语言时异步加载。
    const needLangs = (next === 'en' || next === 'id' || next === 'th' || next === 'vi' || next === 'ja') && !window.ShopeeI18nLangs;
    const needPtEs = (next === 'pt' || next === 'es') && !window.ShopeeI18nPtEs;
    if (needLangs || needPtEs) {
      ensureDict(next).then(() => { refreshDicts(); doSetLocale(next); });
      return;
    }
    refreshDicts();
    doSetLocale(next);
  }
  function doSetLocale(next) {
    const changed = next !== locale;
    locale = next;
    if (changed) localStorage.setItem(STORAGE_KEY, next);
    document.documentElement.lang = LANG_TAGS[locale] || 'zh-CN';
    updateToggle();
    // 立即整树翻译一次，切换即时生效（不再整页软重载）。
    translateTree(document);
    // 通知各模块就地重建语言相关组件（地图、侧栏标签、工具栏等），无需刷新页面。
    window.dispatchEvent(new CustomEvent('shopee:localechange', { detail: { locale } }));
    // 仅在下一帧补一轮：捕捉事件处理器里同步重建出的新节点（如地图底图、工具栏按钮）。
    // 之前的 180ms / 650ms 双重延时重译已删除 —— MutationObserver 会兜底后续动态节点。
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => { if (locale === next) translateTree(document); });
    }
  }

  function updateToggle() {
    const host = document.getElementById('languageSwitch');
    if (!host) return;
    // 下拉形式：让当前语言成为选中项。
    if (host.tagName === 'SELECT') {
      if (host.value !== locale) host.value = locale;
      return;
    }
    // 自定义下拉形式：同步高亮项与触发按钮上的当前语言文案。
    host.querySelectorAll('[data-locale]').forEach(button => {
      const value = button.getAttribute('data-locale');
      const isActive = value === locale;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      if (button.getAttribute('role') === 'option') {
        button.setAttribute('aria-selected', isActive ? 'true' : 'false');
      }
    });
    // 触发按钮上显示当前语言名。
    const trigger = host.querySelector('.language-switch-current');
    if (trigger) {
      const active = host.querySelector('[data-locale].active');
      if (active) trigger.textContent = active.textContent;
    }
  }

  function mountToggle() {
    const host = document.getElementById('languageSwitch');
    if (!host) return;
    // 下拉形式：监听 change，切换语言。
    if (host.tagName === 'SELECT') {
      host.addEventListener('change', () => setLocale(host.value));
    } else {
      // 自定义下拉：点击某一语言项即切换并收起菜单。
      host.querySelectorAll('[data-locale]').forEach(button => {
        button.addEventListener('click', () => {
          setLocale(button.getAttribute('data-locale'));
          closeLanguageMenu();
        });
      });
      // 触发按钮控制菜单开合；点击菜单外则关闭。
      const trigger = host.querySelector('.language-switch-trigger');
      const menu = host.querySelector('.language-menu');
      if (trigger && menu) {
        trigger.addEventListener('click', (e) => {
          e.stopPropagation();
          const willOpen = menu.hidden;
          menu.hidden = !willOpen;
          trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        });
        document.addEventListener('click', (e) => {
          if (!host.contains(e.target)) closeLanguageMenu();
        });
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') closeLanguageMenu();
        });
      }
    }
    updateToggle();
  }

  function closeLanguageMenu() {
    const host = document.getElementById('languageSwitch');
    if (!host || host.tagName === 'SELECT') return;
    const trigger = host.querySelector('.language-switch-trigger');
    const menu = host.querySelector('.language-menu');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    if (menu) menu.hidden = true;
  }

  const api = Object.freeze({
    locale: () => locale,
    isEnglish: () => locale === 'en',
    isChinese: () => locale === 'zh',
    intlLocale: () => INTL_LOCALES[locale] || 'zh-CN',
    translate: translateCore,
    apply: translateTree,
    setLocale,
  });
  window.ShopeeI18n = api;
  // 词典若已随页面预先加载（同步脚本 / 测试环境），这里直接补标点别名；懒加载场景仍走 refreshDicts()。
  if (LANGS || PTES) refreshDicts();

  function boot() {
    mountToggle();
    // 若上次会话选了非中文语言，首次加载时按需补齐词典后再翻译，避免半译。
    if (locale !== 'zh') {
      ensureDict(locale).then(() => {
        refreshDicts();
        translateTree(document);
      });
    } else {
      translateTree(document);
    }
    // ★ 性能：详情弹窗等一次会插入成百上千节点，原来每条 mutation 都对新增子树做全量遍历，
    //   单次打开要多花几十毫秒，还会和翻译自身写回形成空转。
    //   · zh：新增节点本来就是中文原文，无需翻译（切语言时 setLocale 已整体还原），
    //         只处理此前保存过译文的字符/属性节点；
    //   · 其他语言：把同一轮记录合并成一批处理，祖先已覆盖的节点不重复扫描，
    //         处理完用 takeRecords() 丢弃翻译自身产生的写回记录。
    const pendingAdded = new Set();
    const pendingText = new Set();
    const pendingAttrs = new Set();
    let scheduled = false;
    let observer = null;
    const flush = () => {
      scheduled = false;
      const added = Array.from(pendingAdded);
      const texts = Array.from(pendingText);
      const attrs = Array.from(pendingAttrs);
      pendingAdded.clear(); pendingText.clear(); pendingAttrs.clear();
      const connected = added.filter(node => node && node.isConnected);
      const roots = connected.filter(node => !connected.some(other =>
        other !== node && typeof other.contains === 'function' && other.contains(node)));
      for (const root of roots) translateTree(root);
      for (const node of texts) { if (node.isConnected) translateTextNode(node); }
      for (const element of attrs) { if (element.isConnected) translateElementAttributes(element); }
      // ★ 不要在这里调用 observer.takeRecords()：它会把「本轮 flush 排队期间、别的微任务刚改过
      //   但还没送达回调」的合法变更一起丢掉（按钮文案恢复、异步表格刷新会因此漏译）。
      //   翻译自己写回的变更会再触发一次回调，但第二次都是缓存命中的空操作，不会循环。
    };
    observer = new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'characterData') pendingText.add(record.target);
        else if (record.type === 'attributes') pendingAttrs.add(record.target);
        else if (record.addedNodes && record.addedNodes.length) record.addedNodes.forEach(node => pendingAdded.add(node));
      }
      if (locale === 'zh') {
        pendingAdded.clear();
        if (pendingText.size || pendingAttrs.size) {
          const texts = Array.from(pendingText); pendingText.clear();
          const attrs = Array.from(pendingAttrs); pendingAttrs.clear();
          for (const node of texts) { if (originalText.has(node)) translateTextNode(node); }
          for (const element of attrs) { if (originalAttrs.has(element)) translateElementAttributes(element); }
        }
        return;
      }
      if (!scheduled) {
        scheduled = true;
        queueMicrotask(flush);
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label'] });
    // 启动阶段脚本先渲染再挂载翻译的节点可能漏在首轮 DOMContentLoaded 之外；
    // 加载完成后补两轮整树翻译（命中缓存，成本很低），把漏网的静态文案补齐。
    const lateSweep = () => { if (locale !== 'zh') translateTree(document); };
    if (document.readyState === 'complete') setTimeout(lateSweep, 1200);
    else window.addEventListener('load', () => setTimeout(lateSweep, 1200), { once: true });
    setTimeout(lateSweep, 3200);
    // 空闲预取词典脚本到 HTTP 缓存，让首次切换到 pt/es、id/th/vi 也几乎瞬间命中。
    scheduleDictPrefetch();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
