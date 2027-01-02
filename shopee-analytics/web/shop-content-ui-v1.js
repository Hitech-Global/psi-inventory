'use strict';

/**
 * 视频与直播页：短视频 / 直播 / 联盟营销 三个页签。
 *
 * ★ 每个页签的数据粒度不同，各摆各的表，不混着加 ——
 *   短视频：视频表现（一个视频 × 一天一条，视频应用）、视频按天（一家店一天一条）；
 *   直播：直播场次（一场一条，Livestream 应用）、店铺直播日报（一家店一天一条，Brand Portal）；
 *   联盟营销：联盟营销日报（一家店一天一条，Admin 的 Affiliate Marketing 应用 · AMS 模块）、
 *             达人明细、内容明细。
 * ★ 平台没报的数显示为「—」而不是 0 —— 0 会说「没人看」，破折号只说「没报」。
 * ★ 金额带币种，折人民币跟着系统设置的汇率走（没配汇率的显示未配置，不拿别的币种顶）。
 * ★ 所有表格共用一套「列定义驱动」的渲染器：分页、排序、搜索/筛选、空态、CSV 导出
 *   都从同一份列定义出来，页面列与导出的列不会再各写各的。
 */

(function () {
  let current = null;
  let fxBound = false;
  let tabsBound = false;
  let affiliateSubtabsBound = false;
  let filtersBound = false;
  let sortDelegationBound = false;
  let coverageActionBound = false;
  let historyBound = false;
  let historyRequestSeq = 0;
  const TABS = ['video', 'live', 'affiliate'];
  const TAB_LABELS = { video: '短视频', live: '直播', affiliate: '联盟营销' };
  // ★ 联盟营销的下级板块页签：18 张表按信息类型分 8 块，避免一页纵向堆到底。
  const AFFILIATE_SUBTABS = ['overview', 'partners', 'contents', 'conversions', 'open', 'targeted', 'optimization', 'bills'];
  // ★ 受顶部联盟搜索 / 渠道 / 来源筛选影响的表（转化订单有自己的服务端搜索，不在此列）。
  const AFFILIATE_TABLES = [
    'affiliate', 'partners', 'contents',
    'campaignMetrics', 'openPerf', 'targetedPerf', 'campaignProducts', 'validationBills',
    'targetedCampaigns', 'targetedCampaignItems', 'targetedCampaignAffiliates', 'shopSettings',
    'notAddedProducts', 'targetedAddable', 'profiles', 'optimizationSuggestions', 'suggestedRates',
  ];
  const PAGER_DEFAULT_SIZE = 20;
  const pager = {
    videos: { page: 1, size: PAGER_DEFAULT_SIZE },
    daily: { page: 1, size: PAGER_DEFAULT_SIZE },
    sessions: { page: 1, size: PAGER_DEFAULT_SIZE },
    live: { page: 1, size: PAGER_DEFAULT_SIZE },
    affiliate: { page: 1, size: PAGER_DEFAULT_SIZE },
    partners: { page: 1, size: PAGER_DEFAULT_SIZE },
    contents: { page: 1, size: PAGER_DEFAULT_SIZE },
    campaignMetrics: { page: 1, size: PAGER_DEFAULT_SIZE },
    openPerf: { page: 1, size: PAGER_DEFAULT_SIZE },
    targetedPerf: { page: 1, size: PAGER_DEFAULT_SIZE },
    campaignProducts: { page: 1, size: PAGER_DEFAULT_SIZE },
    validationBills: { page: 1, size: PAGER_DEFAULT_SIZE },
    targetedCampaigns: { page: 1, size: PAGER_DEFAULT_SIZE },
    targetedCampaignItems: { page: 1, size: PAGER_DEFAULT_SIZE },
    targetedCampaignAffiliates: { page: 1, size: PAGER_DEFAULT_SIZE },
    shopSettings: { page: 1, size: PAGER_DEFAULT_SIZE },
    notAddedProducts: { page: 1, size: PAGER_DEFAULT_SIZE },
    targetedAddable: { page: 1, size: PAGER_DEFAULT_SIZE },
    profiles: { page: 1, size: PAGER_DEFAULT_SIZE },
    optimizationSuggestions: { page: 1, size: PAGER_DEFAULT_SIZE },
    suggestedRates: { page: 1, size: PAGER_DEFAULT_SIZE },
  };
  const sortState = {
    videos: null, daily: null, sessions: null, live: null,
    affiliate: null, partners: null, contents: null,
    campaignMetrics: null, openPerf: null, targetedPerf: null,
    campaignProducts: null, validationBills: null,
    targetedCampaigns: null, targetedCampaignItems: null, targetedCampaignAffiliates: null,
    shopSettings: null, notAddedProducts: null, targetedAddable: null,
    profiles: null, optimizationSuggestions: null, suggestedRates: null,
  };
  const filters = {
    videoQuery: '', videoStatus: '', videoConverted: '',
    liveQuery: '', liveDate: '',
    affiliateQuery: '', affiliateChannel: '', affiliateSource: '',
  };
  let statusOptionsSignature = null;

  function readSavedTab() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return 'video';
      const saved = window.localStorage.getItem('shopee-content-tab');
      return TABS.includes(saved) ? saved : 'video';
    } catch (error) { return 'video'; }
  }

  function rememberTab(tab) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem('shopee-content-tab', tab);
      }
    } catch (error) { /* 隐私模式 / 存储被禁用时忽略 */ }
  }

  function readSavedAffiliateSubtab() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return 'overview';
      const saved = window.localStorage.getItem('shopee-affiliate-subtab');
      return AFFILIATE_SUBTABS.includes(saved) ? saved : 'overview';
    } catch (error) { return 'overview'; }
  }

  function rememberAffiliateSubtab(subtab) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem('shopee-affiliate-subtab', subtab);
      }
    } catch (error) { /* 隐私模式 / 存储被禁用时忽略 */ }
  }

  let activeTab = readSavedTab();
  let activeAffiliateSubtab = readSavedAffiliateSubtab();

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  /** 商品列缩略图（由 app.js 统一提供，拿不到位图时退回占位块）。 */
  function productThumb(row) {
    return typeof window.productThumbHtml === 'function' ? window.productThumbHtml(row) : '';
  }

  /** 联盟各表的「商品」列：缩略图 + 商品名。 */
  function itemNameCell(row) {
    const rawName = row.itemName || '';
    return `<span class="product-cell">${productThumb(row)}<span class="conversion-item-name" title="${escapeHtml(rawName)}">${escapeHtml(rawName || '—')}</span></span>`;
  }

  function shopOf(shopId) {
    const shops = (current && current.shops) || [];
    return shops.find(shop => Number(shop.shopId) === Number(shopId)) || null;
  }

  /** The name a shop is known by on the page. */
  function shopTitle(shopId) {
    const shop = shopOf(shopId);
    return shop ? (shop.displayName || shop.shopId) : shopId;
  }

  /** 店铺所在国家的中文名（页面与导出共用）；缺国家代码时返回空串。 */
  function countryOf(row) {
    const shop = shopOf(row.shopId);
    const raw = (row && row.countryCode) || (shop && shop.countryCode) || '';
    const code = String(raw).trim().toUpperCase();
    if (!code) return '';
    const names = typeof window !== 'undefined' ? window.CountryNames : null;
    if (names && typeof names.countryLabel === 'function') return names.countryLabel(code);
    if (typeof window !== 'undefined' && typeof window.countryLabel === 'function') return window.countryLabel(code);
    return code;
  }

  function isMissing(value) {
    return value === null || value === undefined || value === '';
  }

  function formatNumber(value) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return number.toLocaleString('zh-CN');
  }

  function cnyCell(value) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return `¥${number.toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`;
  }

  /**
   * 一个时间值 → Date。平台给的可能是 ISO 串，也可能是秒 / 毫秒的字符串。
   * 认不出来就返回 null，让调用方原样显示，而不是显示 Invalid Date。
   */
  function toDate(value) {
    if (isMissing(value)) return null;
    const text = String(value).trim();
    if (/^\d{10}$/.test(text)) return new Date(Number(text) * 1000);
    if (/^\d{13}$/.test(text)) return new Date(Number(text));
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function pad2(number) { return String(number).padStart(2, '0'); }

  function formatDateTime(value) {
    if (isMissing(value)) return '—';
    const date = toDate(value);
    if (!date) return String(value);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }

  /** 一个时长（秒），写成小时与分钟；一分钟以下按秒写。 */
  function formatDuration(value) {
    if (isMissing(value)) return '—';
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds <= 0) return '—';
    if (seconds < 60) return `${Math.round(seconds)} 秒`;
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (!hours) return `${minutes} 分`;
    return `${hours} 小时 ${minutes} 分`;
  }

  /** 一个比例（0.1564）写成百分比（15.6%）。 */
  function formatPercent(value) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return `${(number * 100).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}%`;
  }

  /** 联盟内容的渠道：平台的枚举 → 中文。 */
  function channelLabel(channel) {
    if (channel === 'ShopeeVideo') return '视频';
    if (channel === 'LiveStreaming') return '直播';
    if (channel === 'SocialMedia') return '社媒';
    if (channel === 'Shopeevideo-Shopee') return 'Shopee 视频';
    if (channel === 'Shopeelive-Shopee') return 'Shopee 直播';
    return channel || '—';
  }

  /** 外链只放行 http/https —— 平台数据里若混进 javascript: 之类的链接不能直接进 href。 */
  function safeHttpUrl(value) {
    if (isMissing(value)) return '';
    const text = String(value).trim();
    return /^https?:\/\//i.test(text) ? text : '';
  }

  /**
   * Shopee 图片地址归一化。
   *
   * ★ 平台接口返回的头像 / 封面经常只是裸 CDN 文件 ID（如
   *   `id-11134233-822wt-mnjx8vlfzd36d8`），不是完整 URL；直接塞进 <img src>
   *   会被浏览器当成相对路径，于是头像永远是首字母兜底、封面永远是占位块。
   *   这里把裸 ID 拼成可直连的 Shopee CDN 地址（cf.shopee.co.id 全球可用，
   *   实测 ID/MY/TH/SG 站点图片都能取到）；已是 http(s) 的原样放行，其余返回空。
   */
  function shopeeImageUrl(value) {
    const direct = safeHttpUrl(value);
    if (direct) return direct;
    if (isMissing(value)) return '';
    const text = String(value).trim();
    // 只认形如 id-xxxx / https 之外的裸文件 ID，避免把任意文本拼进 src。
    if (/^id-[A-Za-z0-9_-]{6,}$/.test(text)) return `https://cf.shopee.co.id/file/${text}`;
    return '';
  }

  /**
   * 视频封面缩略图。点击打开原图（有视频链接时打开视频）；
   * 没有封面 / 加载失败时用同尺寸占位块显示「暂无封面」小字，避免留白让人误以为同步漏了。
   *
   * ★ 这里只返回 <td> 里面的内容 —— 单元格的 <td> 由 renderTable 统一包一层。
   *   以前这里自带 <td class="content-thumb-cell">，renderTable 又包了一层，
   *   变成 <td><td>…</td></td>：浏览器解析时会把每行拆成多一个单元格，
   *   整张表的数据比表头往右错一列（表头和内容就对不上了）。
   *   列宽 / 内边距改由列定义上的 cellClass 挂到外层 <td> 上。
   */
  function thumbCell(row) {
    const url = safeHttpUrl(row.coverImageUrl);
    // 平台没给封面时给个小字占位，别留一个让人误以为同步漏了的空灰块。
    // 有 URL 时占位垫在图片底下，图片加载失败（onerror）后露出来的还是这句说明。
    const placeholder = '<span class="content-thumb content-thumb--empty" title="平台暂未提供封面，系统后续会重试">暂无封面</span>';
    if (!url) return placeholder;
    const videoUrl = safeHttpUrl(row.videoUrl);
    const href = videoUrl || url;
    const label = escapeHtml(row.title || '视频封面');
    // 平台封面取的是视频首帧。视频若从白场淡入，首帧就是一张纯白图 ——
    // 图片本身能加载，所以 onerror 不会触发，看起来像「封面丢了」。
    // 带上 videoUrl，页面渲染后若检测到封面近乎全白，就抽视频中段画面补上。
    const fallbackAttrs = videoUrl
      ? ` crossorigin="anonymous" data-video-url="${escapeHtml(videoUrl)}"`
      : '';
    return `<a class="content-thumb-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" title="${label}">${placeholder}<img class="content-thumb" src="${escapeHtml(url)}"${fallbackAttrs} alt="${label}" loading="lazy" referrerpolicy="no-referrer" onerror="this.classList.add('content-thumb--failed')"></a>`;
  }

  // ── 视频封面兜底：白场首帧 / 坏链封面 → 抽视频画面替换 ────────────────
  // 平台按第一帧生成封面图；不少短视频开头有 0.5–2 秒白场淡入，
  // 封面必然是一张纯白 450×800 JPEG。这里在浏览器里判断封面是否几乎全白，
  // 再用 <video> 跳到中段抽一帧画成 JPEG 换上去，并缓存在 localStorage，
  // 同一浏览器后续渲染直接命中缓存，不再重复拉视频。
  const VIDEO_COVER_CACHE_PREFIX = 'shopee:video-cover-frame:v1:';
  const videoCoverFrames = new Map();
  const videoCoverPending = new Map();

  function videoCoverCacheKey(coverUrl, videoUrl) {
    const text = `${coverUrl || ''}|${videoUrl || ''}`;
    let hash = 5381;
    for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
    return `${VIDEO_COVER_CACHE_PREFIX}${(hash >>> 0).toString(36)}`;
  }

  function readVideoCoverFrame(key) {
    if (videoCoverFrames.has(key)) return videoCoverFrames.get(key);
    try {
      const value = window.localStorage.getItem(key);
      if (value && /^data:image\/jpeg;base64,/.test(value)) {
        videoCoverFrames.set(key, value);
        return value;
      }
    } catch (error) { /* 无痕模式 / 配额不足：不缓存，不影响显示 */ }
    return null;
  }

  function rememberVideoCoverFrame(key, dataUrl) {
    videoCoverFrames.set(key, dataUrl);
    try { window.localStorage.setItem(key, dataUrl); } catch (error) { /* 忽略缓存失败 */ }
  }

  /** 把任意可绘制源缩到 12×12 采样，返回近白像素占比（拿不到像素时返回 null）。 */
  function nearWhiteShare(source) {
    if (!source || typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 12;
      canvas.height = 12;
      const ctx = canvas.getContext('2d', { willReadFrequently: true }) || canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const total = data.length / 4;
      if (!total) return null;
      let white = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] >= 238 && data[i + 1] >= 238 && data[i + 2] >= 238) white += 1;
      }
      return white / total;
    } catch (error) {
      return null; // 跨域图片污染画布：无法判断，保持原样
    }
  }

  /**
   * 从视频里抽一帧做封面：优先 18% 处，仍是白场再试 35%、55%；
   * 失败/超时返回 null，页面保留原封面，不做破坏性替换。
   */
  function captureVideoFrame(videoUrl) {
    return new Promise(resolve => {
      if (!videoUrl || typeof document === 'undefined' || typeof document.createElement !== 'function') {
        resolve(null);
        return;
      }
      const ratios = [0.18, 0.35, 0.55];
      const tried = [];
      const requestedAt = Date.now();
      let video = null;
      let index = 0;
      let settled = false;
      let timer = null;
      const finish = value => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        try {
          if (video) {
            video.removeAttribute('src');
            if (typeof video.load === 'function') video.load();
            if (typeof video.remove === 'function') video.remove();
          }
        } catch (error) { /* 释放解码器 */ }
        resolve(value);
      };
      const seekTimes = duration => {
        const limit = Number.isFinite(duration) && duration > 0 ? duration : 3;
        const list = [];
        for (const ratio of ratios) {
          const seconds = Math.min(Math.max(limit * ratio, 1.2), Math.max(limit - 0.2, 1.2));
          const rounded = Math.round(seconds * 10) / 10;
          if (!list.some(value => Math.abs(value - rounded) < 0.2) && rounded < limit) list.push(rounded);
        }
        return list.length ? list : [1.2];
      };
      const grab = () => {
        if (settled || !video) return;
        try {
          const width = video.videoWidth;
          const height = video.videoHeight;
          if (!width || !height) { finish(null); return; }
          const canvas = document.createElement('canvas');
          const targetHeight = 400;
          canvas.height = targetHeight;
          canvas.width = Math.max(1, Math.round(width * (targetHeight / height)));
          const ctx = canvas.getContext('2d');
          if (!ctx) { finish(null); return; }
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const share = nearWhiteShare(canvas);
          if (share !== null && share >= 0.9) {
            // 这一帧仍是白场：换下一个时间点；都不行就放弃，不拿白图覆盖。
            if (index + 1 >= tried.length) { finish(null); return; }
            index += 1;
            try { video.currentTime = tried[index]; } catch (error) { finish(null); }
            return;
          }
          finish(canvas.toDataURL('image/jpeg', 0.82));
        } catch (error) {
          finish(null);
        }
      };
      const begin = () => {
        if (settled) return;
        try { video = document.createElement('video'); } catch (error) { finish(null); return; }
        video.crossOrigin = 'anonymous';
        video.muted = true;
        video.playsInline = true;
        video.preload = 'auto';
        try {
          video.style.position = 'fixed';
          video.style.width = '1px';
          video.style.height = '1px';
          video.style.left = '-9999px';
          video.style.opacity = '0';
          video.setAttribute('aria-hidden', 'true');
          if (document.body && typeof document.body.appendChild === 'function') document.body.appendChild(video);
        } catch (error) { /* 挂不进文档时按原样尝试 */ }
        video.addEventListener('loadedmetadata', () => {
          if (settled || !video) return;
          tried.length = 0;
          tried.push(...seekTimes(video.duration));
          try { video.currentTime = tried[0]; } catch (error) { finish(null); }
        }, { once: true });
        video.addEventListener('seeked', grab);
        video.addEventListener('error', () => finish(null), { once: true });
        timer = setTimeout(() => finish(null), 12000);
        video.src = videoUrl;
      };
      // ★ 文档仍在加载（或正处在 load 事件回调里）时，新建的 <video> 会被浏览器挂起：
      //   currentTime 赋值不生效、seeked 立刻以 0 触发，抽到的永远是首帧。
      //   等页面加载完成、让出当前任务后再开始抽帧。
      const scheduleBegin = () => {
        if (settled) return;
        const ready = !document.readyState || document.readyState === 'complete';
        if (!ready && Date.now() - requestedAt < 3000) {
          timer = setTimeout(scheduleBegin, 120);
          return;
        }
        timer = setTimeout(begin, 0);
      };
      scheduleBegin();
    });
  }

  /** 单张视频封面：坏链直接补；纯白封面检测后抽帧替换（带缓存与去重）。 */
  function upgradeVideoCover(img) {
    if (!img || img.dataset.coverQueued === '1') return;
    img.dataset.coverQueued = '1';
    const coverUrl = img.getAttribute('src') || '';
    const videoUrl = safeHttpUrl(img.getAttribute('data-video-url') || '');
    if (!videoUrl) return;
    const key = videoCoverCacheKey(coverUrl, videoUrl);
    const cached = readVideoCoverFrame(key);
    if (cached) {
      img.src = cached;
      img.classList.add('content-thumb--frame');
      img.classList.remove('content-thumb--failed');
      return;
    }
    const swapInFrame = () => {
      let pending = videoCoverPending.get(key);
      if (!pending) {
        pending = captureVideoFrame(videoUrl).then(dataUrl => {
          videoCoverPending.delete(key);
          if (dataUrl) rememberVideoCoverFrame(key, dataUrl);
          return dataUrl;
        });
        videoCoverPending.set(key, pending);
      }
      pending.then(dataUrl => {
        if (!dataUrl) {
          // 抽帧也失败：露出底下的「暂无封面」占位，不留一块看不出原因的纯白。
          img.classList.add('content-thumb--failed');
          return;
        }
        img.src = dataUrl;
        img.classList.add('content-thumb--frame');
        img.classList.remove('content-thumb--failed');
      });
    };
    const inspect = () => {
      if (img.classList.contains('content-thumb--failed')) { swapInFrame(); return; }
      if (!img.naturalWidth) return;
      const share = nearWhiteShare(img);
      if (share !== null && share >= 0.9) swapInFrame();
    };
    if (img.complete) {
      inspect();
    } else {
      img.addEventListener('load', inspect, { once: true });
      img.addEventListener('error', () => swapInFrame(), { once: true });
    }
  }

  function upgradeVideoCovers(body) {
    if (!body || typeof body.querySelectorAll !== 'function') return;
    const images = body.querySelectorAll('img.content-thumb[data-video-url]');
    for (let i = 0; i < images.length; i += 1) upgradeVideoCover(images[i]);
  }

  /** 稳定地把一段文本映射成 0–359 的色相：同一个达人每次打开都是同一个颜色。 */
  function hashHue(text) {
    let hash = 0;
    for (const ch of String(text || '')) hash = (hash * 31 + ch.codePointAt(0)) % 360;
    return Math.abs(hash) % 360;
  }

  /** 没有头像 URL 时的首字母（最多两个字符，中文取首字）。 */
  function initialsFor(row) {
    const raw = String(row.affiliateName || row.userName || row.affiliateUsername || row.affiliateId || '?').trim();
    const words = raw.split(/\s+/).filter(Boolean);
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    return raw.slice(0, 2).toUpperCase();
  }

  /**
   * 达人头像：有头像地址就显示图片，加载失败或无地址时用首字母色块兜底。
   * ★ 平台给的 portrait_url 是裸 CDN 文件 ID，用 shopeeImageUrl 拼成完整地址后才能显示。
   */
  function avatarHtml(row, extraClass) {
    const url = shopeeImageUrl(row.avatarUrl || row.avatar_url || row.portraitUrl || row.portrait_url);
    const hue = hashHue(row.affiliateUsername || row.affiliateId || row.affiliateName);
    const initials = escapeHtml(initialsFor(row || {}));
    const cls = `affiliate-avatar${extraClass ? ` ${extraClass}` : ''}`;
    const fallback = `<span class="affiliate-avatar-fallback" aria-hidden="true">${initials}</span>`;
    if (url) {
      return `<span class="${cls} has-image" style="--avatar-hue:${hue}"><img src="${escapeHtml(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none'" />${fallback}</span>`;
    }
    return `<span class="${cls} is-fallback" style="--avatar-hue:${hue}" aria-hidden="true">${fallback}</span>`;
  }

  /** 渠道 → 占位封面上的短标签。 */
  function coverChannelLabel(channel) {
    if (channel === 'LiveStreaming') return '直播';
    if (channel === 'ShopeeVideo') return '视频';
    if (channel === 'SocialMedia') return '社媒';
    return channelLabel(channel);
  }

  /**
   * 内容封面：有 coverImageUrl 显示缩略图，没有或失败时用渠道色块占位（不留白）。
   */
  function coverHtml(row) {
    const url = safeHttpUrl(row.coverImageUrl || row.cover_image_url);
    const channel = escapeHtml(String(row.channel || 'other'));
    const fallback = '<span class="affiliate-cover-fallback" aria-hidden="true"><span class="affiliate-cover-icon"></span><span class="affiliate-cover-status">暂无封面</span></span>';
    if (url) {
      const alt = escapeHtml(row.title || '内容封面');
      return `<span class="affiliate-cover has-image channel-${channel}" title="封面加载失败时显示占位提示"><img src="${escapeHtml(url)}" alt="${alt}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.classList.add('is-failed')" />${fallback}</span>`;
    }
    return `<span class="affiliate-cover is-placeholder channel-${channel}" role="img" aria-label="暂无封面，系统会定期重试" title="公开视频页暂未提供封面，系统会定期重试">${fallback}</span>`;
  }

  /** 点开达人历史记录所需的 data-* 属性。 */
  function historyAttrs(row) {
    return `data-affiliate-history data-shop-id="${escapeHtml(row.shopId)}" data-affiliate-id="${escapeHtml(row.affiliateId || '')}" data-affiliate-username="${escapeHtml(row.affiliateUsername || '')}" data-affiliate-name="${escapeHtml(row.affiliateName || row.affiliateUsername || '')}"`;
  }

  function formatHours(value) {
    if (isMissing(value)) return '—';
    const hours = Number(value);
    if (!Number.isFinite(hours)) return '—';
    return `${hours.toLocaleString('zh-CN', { maximumFractionDigits: 1 })} 小时`;
  }

  /** ROI 是倍数（平台给 25.3 就是 25.3 倍），不是百分比。 */
  function formatRoi(value) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return `${number.toLocaleString('zh-CN', { maximumFractionDigits: 1 })}×`;
  }

  function sourceLabel(source) {
    if (source === 'PLATFORM_API') return 'API 同步';
    if (source === 'SELLER_EXPORT') return '导出导入';
    return '—';
  }

  /** 活动关键指标 / 活动表现的活动类型：AMS 的 open / targeted。 */
  function campaignTypeLabel(type) {
    if (type === 'open') return '开放推广';
    if (type === 'targeted') return '定向活动';
    return type || '—';
  }

  /** 账单月：AMS 给 YYYYMM 整数，页面上写成 YYYY-MM。 */
  function validationMonthLabel(month) {
    if (isMissing(month)) return '—';
    const text = String(month).trim();
    if (/^\d{6}$/.test(text)) return `${text.slice(0, 4)}-${text.slice(4)}`;
    return text;
  }

  /** 结算账单的对账明细同步状态。 */
  function billReportLabel(row) {
    if (!row || !row.reportStatus) return '—';
    if (row.reportStatus === 'synced') {
      return row.reportRows !== null && row.reportRows !== undefined
        ? `已同步 ${formatNumber(row.reportRows)} 行`
        : '已同步';
    }
    if (row.reportStatus === 'failed') return '同步失败';
    if (row.reportStatus === 'pending') return '待同步';
    return String(row.reportStatus);
  }

  /** 佣金率：平台给的是百分数数值（5 表示 5%），原样带上 %。 */
  function formatRatePercent(value) {
    if (isMissing(value)) return '—';
    const text = String(value).trim();
    if (/%$/.test(text)) return text;
    const number = Number(text);
    if (!Number.isFinite(number)) return text;
    return `${number.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}%`;
  }

  /** 活动周期 / 终止时间：平台用 2999 年（时间戳 32503651199）表示长期有效。 */
  function formatPeriodTime(value) {
    if (isMissing(value)) return '—';
    const date = toDate(value);
    if (!date) return String(value);
    if (date.getFullYear() >= 2999) return '长期有效';
    return formatDateTime(value);
  }

  function protectionCount(list) {
    if (!Array.isArray(list)) return '—';
    if (!list.length) return '0';
    return formatNumber(list.length);
  }

  function protectionTitle(list) {
    if (!Array.isArray(list) || !list.length) return '';
    try { return JSON.stringify(list); } catch (error) { return ''; }
  }

  /** 布尔值 → 是 / 否 / —。 */
  function boolLabel(value) {
    if (value === true) return '是';
    if (value === false) return '否';
    return '—';
  }

  function boolCell(value) {
    const label = boolLabel(value);
    if (label === '—') return escapeHtml('—');
    const cls = value === true ? 'content-src' : 'content-sub';
    return `<span class="${cls}">${escapeHtml(label)}</span>`;
  }

  /** 区间（订单数 / GMV）：两端都有才显示「起 ~ 止」。 */
  function rangeLabel(min, max) {
    if (isMissing(min) && isMissing(max)) return '—';
    if (isMissing(min)) return `≤ ${formatNumber(max)}`;
    if (isMissing(max)) return `≥ ${formatNumber(min)}`;
    return `${formatNumber(min)} ~ ${formatNumber(max)}`;
  }

  function jsonTitle(value) {
    try {
      const text = JSON.stringify(value == null ? null : value);
      return text && text.length > 4000 ? `${text.slice(0, 4000)}…` : (text || '');
    } catch (error) { return ''; }
  }

  function settingsStatusLabel(status) {
    if (status === 'synced') return '已同步';
    if (status === 'pending') return '待同步';
    if (status === 'failed') return '同步失败';
    if (status === 'unsupported') return '平台不支持查询';
    return status || '—';
  }

  /** 社媒账号列表 → 紧凑文本；platformOnly=true 时只列平台名（用于搜索）。 */
  function profileSocialText(row, platformOnly) {
    const list = Array.isArray(row.socialMedias) ? row.socialMedias : [];
    if (!list.length) {
      const popular = row.popularSocialMedia && typeof row.popularSocialMedia === 'object' ? row.popularSocialMedia : null;
      if (popular && popular.platform) {
        return platformOnly
          ? String(popular.platform)
          : `${popular.platform}${popular.follower_count != null ? `（粉丝 ${formatNumber(popular.follower_count)}）` : ''}`;
      }
      return '—';
    }
    return list.map(item => {
      if (!item || typeof item !== 'object') return String(item);
      if (platformOnly) return String(item.platform || '');
      const parts = [];
      if (item.platform) parts.push(String(item.platform));
      if (item.social_media_user_name) parts.push(`@${item.social_media_user_name}`);
      if (item.follower_count != null) parts.push(`粉丝 ${formatNumber(item.follower_count)}`);
      return parts.join(' ') || '—';
    }).join('；');
  }

  function profilePopularSocialText(row) {
    const popular = row.popularSocialMedia && typeof row.popularSocialMedia === 'object' ? row.popularSocialMedia : null;
    if (!popular || !popular.platform) return '—';
    const parts = [String(popular.platform)];
    if (popular.follower_count != null) parts.push(`粉丝 ${formatNumber(popular.follower_count)}`);
    return parts.join(' · ');
  }

  function profileCategoriesText(row) {
    const ids = Array.isArray(row.promoteCategoryIds) ? row.promoteCategoryIds : [];
    return ids.length ? ids.map(id => String(id)).join(', ') : '—';
  }

  function profileContentsText(row) {
    const list = Array.isArray(row.topPopularContents) ? row.topPopularContents : [];
    if (!list.length) return '—';
    return list.map(item => {
      if (!item || typeof item !== 'object') return String(item);
      const parts = [];
      if (item.platform) parts.push(String(item.platform));
      if (item.view_count != null) parts.push(`播放 ${formatNumber(item.view_count)}`);
      if (item.like_count != null) parts.push(`赞 ${formatNumber(item.like_count)}`);
      if (item.comment_count != null) parts.push(`评 ${formatNumber(item.comment_count)}`);
      return parts.join(' / ') || '—';
    }).join('；');
  }

  function profileContentLinks(row) {
    const list = Array.isArray(row.topPopularContents) ? row.topPopularContents : [];
    const links = [];
    list.forEach((item, index) => {
      if (!item || typeof item !== 'object') return;
      const url = safeHttpUrl(item.media_url);
      if (!url) return;
      const platform = escapeHtml(item.platform ? String(item.platform) : `内容 ${index + 1}`);
      links.push(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${platform}</a>`);
    });
    return links.join(' · ');
  }

  function profileSellingProductsText(row) {
    const list = Array.isArray(row.topSellingProducts) ? row.topSellingProducts : [];
    const ids = list.map(item => (item && item.item_id != null ? String(item.item_id) : '')).filter(Boolean);
    return ids.length ? ids.join(', ') : '—';
  }

  function profileSourceLabel(row) {
    const tags = [];
    if (row.isRecommended) tags.push('平台推荐');
    if (row.isManaged) tags.push('已管理');
    if (row.isQueried) tags.push('定向活动关联');
    return tags.length ? tags.join(' / ') : '查询';
  }

  function optimizationFilterLabel(key) {
    if (key === 'product_opportunities') return '新增高潜力商品';
    if (key === 'optimize_increase_commission_rate') return '优化提高佣金率';
    if (key === 'optimize_extend_promotion_period') return '延长推广期';
    return key || '—';
  }

  function optimizationReasonLabel(reason) {
    if (reason === 'severe_shortage') return '严重缺货';
    if (reason === 'high_popularity') return '高热度';
    if (reason === 'optimize_commission_rate') return '建议调整佣金率';
    if (reason === 'extend_time_period') return '建议延长推广期';
    return reason == null ? '—' : String(reason);
  }

  function optimizationReasonsText(row) {
    const list = Array.isArray(row.rcmdReason) ? row.rcmdReason : [];
    return list.length ? list.map(optimizationReasonLabel).join(' / ') : '—';
  }

  function formatMoney(value, currency, countryCode) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    const api = window.ShopeeCurrency;
    if (api && typeof api.format === 'function') {
      return api.format(number, { currency: currency || '', countryCode: countryCode || '' });
    }
    const text = number.toLocaleString('zh-CN', { maximumFractionDigits: 0 });
    return currency ? `${text} ${currency}` : text;
  }

  /** 金额单元格 —— 沿用订单页的「原币 / 人民币 / 双显示」口径。 */
  function moneyCell(amount, currency, cnyAmount, digits) {
    if (isMissing(amount)) return escapeHtml('—');
    const number = Number(amount);
    if (!Number.isFinite(number)) return escapeHtml('—');
    const fx = window.FxUi;
    if (fx && typeof fx.money === 'function') {
      return fx.money(number, currency || '', cnyAmount, { digits: digits === undefined ? 2 : digits });
    }
    return escapeHtml(formatMoney(number, currency));
  }

  /** 行里的币种：优先接口给的 currency，没有就按店铺资料推。 */
  function rowCurrency(row) {
    if (row.currency) return row.currency;
    const shop = shopOf(row.shopId);
    if (shop && shop.currency) return shop.currency;
    const api = window.ShopeeCurrency;
    if (api && typeof api.resolveCurrency === 'function') {
      return api.resolveCurrency({ countryCode: row.countryCode || (shop && shop.countryCode) || '' });
    }
    return '';
  }

  function sumOf(rows, key) {
    let total = 0;
    let seen = false;
    for (const row of rows || []) {
      if (isMissing(row[key])) continue;
      const value = Number(row[key]);
      if (!Number.isFinite(value)) continue;
      total += value;
      seen = true;
    }
    return seen ? total : null;
  }

  function sumPair(a, b) {
    if (a === null && b === null) return null;
    return (a || 0) + (b || 0);
  }

  function sumOfKeys(rows, keys) {
    let total = null;
    for (const key of keys) total = sumPair(total, sumOf(rows, key));
    return total;
  }

  function sumCny(rows, key) {
    let total = 0;
    let seen = false;
    for (const row of rows || []) {
      const value = row[key];
      if (isMissing(value)) continue;
      const number = Number(value);
      if (!Number.isFinite(number)) continue;
      total += number;
      seen = true;
    }
    return seen ? total : null;
  }

  // ── 原始行与筛选 ─────────────────────────────────────────────

  function rawRows(name, data) {
    switch (name) {
      case 'videos': return (data && data.videos) || [];
      case 'daily': return (data && data.videoDaily) || [];
      case 'sessions': return (data && data.sessions) || [];
      case 'live': return (data && data.shopLivestreamDaily) || [];
      case 'affiliate': return (data && data.affiliateDaily) || [];
      case 'partners': return (data && data.affiliatePartners) || [];
      case 'contents': return (data && data.affiliateContent) || [];
      case 'campaignMetrics': return (data && data.affiliateCampaignMetrics) || [];
      case 'openPerf': return (data && data.affiliateOpenCampaignPerformance) || [];
      case 'targetedPerf': return (data && data.affiliateTargetedCampaignPerformance) || [];
      case 'campaignProducts': return (data && data.affiliateOpenCampaignProducts) || [];
      case 'validationBills': return (data && data.affiliateValidationBills) || [];
      case 'targetedCampaigns': return (data && data.affiliateTargetedCampaigns) || [];
      case 'targetedCampaignItems': return (data && data.affiliateTargetedCampaignItems) || [];
      case 'targetedCampaignAffiliates': return (data && data.affiliateTargetedCampaignAffiliates) || [];
      case 'shopSettings': return (data && data.affiliateShopSettings) || [];
      case 'notAddedProducts': return (data && data.affiliateOpenCampaignNotAddedProducts) || [];
      case 'targetedAddable': return (data && data.affiliateTargetedCampaignAddableProducts) || [];
      case 'profiles': return (data && data.affiliateAffiliateProfiles) || [];
      case 'optimizationSuggestions': return (data && data.affiliateOptimizationSuggestions) || [];
      case 'suggestedRates': return (data && data.affiliateProductSuggestedRates) || [];
      default: return [];
    }
  }

  function textIncludes(query, values) {
    if (!query) return true;
    const needle = String(query).trim().toLowerCase();
    if (!needle) return true;
    return values.some(value => String(value == null ? '' : value).toLowerCase().includes(needle));
  }

  function filterRows(name, rows) {
    if (name === 'videos') {
      const query = filters.videoQuery;
      const status = filters.videoStatus;
      const converted = filters.videoConverted;
      return rows.filter(row => {
        if (status && String(row.status == null ? '' : row.status) !== status) return false;
        if (converted === 'yes' && !(Number(row.orders) > 0)) return false;
        if (converted === 'no' && Number(row.orders) > 0) return false;
        return textIncludes(query, [row.title, row.videoId, row.status, row.eventDate, shopTitle(row.shopId)]);
      });
    }
    if (name === 'daily') {
      return rows.filter(row => textIncludes(filters.videoQuery, [shopTitle(row.shopId), row.eventDate]));
    }
    if (name === 'sessions') {
      const date = filters.liveDate;
      return rows.filter(row => {
        if (date && String(row.eventDate || '') !== date) return false;
        return textIncludes(filters.liveQuery, [row.title, row.sessionId, row.eventDate, shopTitle(row.shopId)]);
      });
    }
    if (name === 'live') {
      const date = filters.liveDate;
      return rows.filter(row => {
        if (date && String(row.eventDate || '') !== date) return false;
        return textIncludes(filters.liveQuery, [shopTitle(row.shopId), row.eventDate, sourceLabel(row.dataSource)]);
      });
    }
    if (name === 'affiliate') {
      const source = filters.affiliateSource;
      return rows.filter(row => {
        if (source && String(row.dataSource || '') !== source) return false;
        return textIncludes(filters.affiliateQuery, [shopTitle(row.shopId), row.eventDate, sourceLabel(row.dataSource)]);
      });
    }
    if (name === 'partners') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        row.affiliateName, row.affiliateUsername, row.affiliateId, row.eventDate, shopTitle(row.shopId),
      ]));
    }
    if (name === 'contents') {
      const channel = filters.affiliateChannel;
      return rows.filter(row => {
        if (channel && String(row.channel || '') !== channel) return false;
        return textIncludes(filters.affiliateQuery, [
          row.title, row.contentId, row.affiliateName, row.affiliateUsername, row.eventDate, shopTitle(row.shopId),
        ]);
      });
    }
    if (name === 'campaignMetrics') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), row.eventDate, campaignTypeLabel(row.campaignType), row.campaignType,
      ]));
    }
    if (name === 'openPerf') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), row.eventDate, row.itemId, row.itemName,
      ]));
    }
    if (name === 'targetedPerf') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), row.eventDate, row.campaignId, row.campaignName,
      ]));
    }
    if (name === 'campaignProducts') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), row.itemId, row.itemName, row.campaignId, row.campaignStatus,
      ]));
    }
    if (name === 'validationBills') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), row.validationId, validationMonthLabel(row.validationMonth),
        row.campaignSource, row.billStatus, billReportLabel(row),
      ]));
    }
    if (name === 'targetedCampaigns') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), row.campaignId, row.campaignName, row.campaignStatus,
        row.campaignSource, row.lastEditor, row.sellerMessage, row.settingsStatus,
      ]));
    }
    if (name === 'targetedCampaignItems') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), row.campaignId, row.campaignName, row.campaignStatus,
        row.itemId, row.itemName,
      ]));
    }
    if (name === 'targetedCampaignAffiliates') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), row.campaignId, row.campaignName, row.affiliateId,
        row.affiliateName, row.userName,
      ]));
    }
    if (name === 'shopSettings') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), row.autoAddIsOpen ? '开启' : '关闭',
        row.autoAddCommissionRate, row.suggestedMinRate, row.suggestedMaxRate, row.managedAffiliateCount,
      ]));
    }
    if (name === 'notAddedProducts' || name === 'targetedAddable') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), row.itemId, row.itemName,
      ]));
    }
    if (name === 'profiles') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), row.affiliateId, row.affiliateName, row.userName,
        profileSourceLabel(row), profileSocialText(row, true), profileCategoriesText(row),
      ]));
    }
    if (name === 'optimizationSuggestions') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), optimizationFilterLabel(row.filterKey), row.itemId, row.itemName,
        row.rcmdReason && row.rcmdReason.length ? row.rcmdReason.map(optimizationReasonLabel).join(' / ') : '',
        row.campaignId, row.campaignStatus,
      ]));
    }
    if (name === 'suggestedRates') {
      return rows.filter(row => textIncludes(filters.affiliateQuery, [
        shopTitle(row.shopId), row.itemId, row.itemName,
      ]));
    }
    return rows;
  }

  function anyFilterActive(tab) {
    if (tab === 'video') return Boolean(filters.videoQuery || filters.videoStatus || filters.videoConverted);
    if (tab === 'live') return Boolean(filters.liveQuery || filters.liveDate);
    return Boolean(filters.affiliateQuery || filters.affiliateChannel || filters.affiliateSource);
  }

  // ── 顶部数字卡 ───────────────────────────────────────────────

  function weightedCompletionRate(rows) {
    let weighted = 0;
    let views = 0;
    let simple = 0;
    let count = 0;
    for (const row of rows || []) {
      if (isMissing(row.completionRate)) continue;
      const rate = Number(row.completionRate);
      if (!Number.isFinite(rate)) continue;
      simple += rate;
      count += 1;
      const viewCount = Number(row.views);
      if (Number.isFinite(viewCount) && viewCount > 0) {
        weighted += rate * viewCount;
        views += viewCount;
      }
    }
    if (!count) return null;
    return views > 0 ? weighted / views : simple / count;
  }

  function uniqueCount(rows, key) {
    const seen = new Set();
    for (const row of rows || []) {
      const value = row[key];
      if (isMissing(value)) continue;
      seen.add(String(value));
    }
    return seen.size || rows.length;
  }

  /**
   * 内容播放（按内容去重的快照口径）。
   *
   * ★ AMS 内容表现里的 views 是同一条内容截至统计日的累计播放快照 ——
   *   同一条内容在多天各有一行、数值跨天几乎不变，拿每天的 content_views
   *   相加会把同一条内容重复计好几次。
   *   优先用接口给的快照合计（库里每条内容取最新一天再合计）；
   *   没有这个字段时退回页面上的内容明细，按店铺 + 内容 ID 去重取最新一天。
   */
  function affiliateContentViews(data) {
    const snapshot = data && data.affiliateContentSnapshot;
    if (snapshot && snapshot.views !== undefined) {
      return isMissing(snapshot.views) ? null : Number(snapshot.views);
    }
    const latest = new Map();
    for (const row of (data && data.affiliateContent) || []) {
      if (isMissing(row.views)) continue;
      const key = `${row.shopId || ''}|${row.contentId || ''}`;
      const prev = latest.get(key);
      if (!prev || String(row.eventDate || '') > String(prev.eventDate || '')) latest.set(key, row);
    }
    if (!latest.size) return null;
    let total = 0;
    for (const row of latest.values()) total += Number(row.views) || 0;
    return total;
  }

  function summaryCards(data, tab) {
    const shops = data.shops || [];
    const missingFx = (data.fx && data.fx.missingCurrencies) || [];
    const fxHint = missingFx.length ? `未配汇率：${missingFx.join('、')}，未计入` : '按当前汇率折算';

    if (tab === 'live') {
      const sessions = filterRows('sessions', rawRows('sessions', data));
      const shopLive = filterRows('live', rawRows('live', data));
      const peak = sessions.reduce((max, row) => {
        if (isMissing(row.peakViewers)) return max;
        const value = Number(row.peakViewers);
        if (!Number.isFinite(value)) return max;
        return max === null || value > max ? value : max;
      }, null);
      const totalDuration = sumOf(sessions, 'watchDurationSeconds');
      const liveDays = new Set(shopLive.map(row => row.eventDate).filter(Boolean)).size;
      return [
        { label: '直播场次', value: formatNumber(sessions.length), hint: '按场次计' },
        { label: '直播天数', value: formatNumber(liveDays || (shopLive.length ? shopLive.length : null)), hint: '日报覆盖的不同日期数' },
        { label: '观看', value: formatNumber(sumOf(sessions, 'views')), hint: '直播场次合计' },
        { label: '访客', value: formatNumber(sumOf(sessions, 'viewers')), hint: '直播场次合计' },
        { label: '单场峰值最高', value: formatNumber(peak), hint: '峰值在线最高的一场' },
        { label: '观看时长', value: totalDuration === null ? '—' : formatDuration(totalDuration), hint: '各场时长合计' },
        { label: '点击', value: formatNumber(sumOf(sessions, 'clicks')), hint: '直播场次合计' },
        { label: '订单', value: formatNumber(sumOf(sessions, 'orders')), hint: '直播场次带来' },
        { label: '销量', value: formatNumber(sumOf(sessions, 'unitsSold')), hint: '直播场次带来' },
        { label: '销售额（折人民币）', value: cnyCell(sumCny(sessions, 'salesCny')), hint: fxHint },
      ];
    }

    if (tab === 'affiliate') {
      const rows = filterRows('affiliate', rawRows('affiliate', data));
      const gmvCny = sumCny(rows, 'gmvCny');
      const commissionCny = sumCny(rows, 'commissionCny');
      const roi = gmvCny !== null && commissionCny !== null && commissionCny > 0
        ? (gmvCny / commissionCny).toLocaleString('zh-CN', { maximumFractionDigits: 1 })
        : null;
      const updateDates = ((data && data.affiliateUpdateTimes) || []).map(row => row.lastReportDate).filter(Boolean).sort();
      const latestReportDate = updateDates.length ? updateDates[updateDates.length - 1] : null;
      return [
        { label: '联盟 GMV（折人民币）', value: cnyCell(gmvCny), hint: fxHint },
        { label: '订单', value: formatNumber(sumOf(rows, 'orders')), hint: '联盟带来' },
        { label: '销量', value: formatNumber(sumOf(rows, 'units')), hint: '联盟带来' },
        { label: '预估佣金（折人民币）', value: cnyCell(commissionCny), hint: '估算佣金，不是结算佣金' },
        { label: 'ROI', value: roi === null ? '—' : `${roi}×`, hint: 'GMV ÷ 预估佣金（可换算部分）' },
        { label: '买家', value: formatNumber(sumOf(rows, 'buyers')), hint: '来自 AMS 同步的行' },
        { label: '新买家', value: formatNumber(sumOf(rows, 'newBuyers')), hint: '来自 AMS 同步的行' },
        { label: '商品点击', value: formatNumber(sumOf(rows, 'productClicks')), hint: '联盟推广带来的点击' },
        { label: '内容播放', value: formatNumber(affiliateContentViews(data)), hint: '每条内容取最新快照合计，不按天累加' },
        { label: '内容订单', value: formatNumber(sumOf(rows, 'contentOrders')), hint: '内容带来的订单' },
        { label: '平台数据截止', value: latestReportDate || '—', hint: 'AMS get_performance_data_update_time（约 T+2 出数）' },
        { label: '开放推广商品', value: formatNumber((data && data.affiliateOpenCampaignProducts || []).length), hint: '已加入开放推广活动的商品' },
        { label: '结算账单', value: formatNumber((data && data.affiliateValidationBills || []).length), hint: 'AMS 月度结算账单' },
        { label: '定向活动', value: formatNumber((data && data.affiliateTargetedCampaigns || []).length), hint: '定向推广活动配置' },
        { label: '推荐达人', value: formatNumber(((data && data.affiliateAffiliateProfiles) || []).filter(row => row.isRecommended).length), hint: '平台推荐达人档案' },
        { label: '未加入开放商品', value: formatNumber((data && data.affiliateOpenCampaignNotAddedProducts || []).length), hint: '尚未加入开放推广的商品' },
      ];
    }

    const videos = filterRows('videos', rawRows('videos', data));
    const videoDaily = filterRows('daily', rawRows('daily', data));
    const interactions = sumOfKeys(videos, ['likes', 'shares', 'comments']);
    return [
      { label: '店铺', value: formatNumber(shops.length), hint: `视频已连 ${shops.filter(shop => shop.videoConnected).length}` },
      { label: '视频数', value: formatNumber(uniqueCount(videos, 'videoId')), hint: '按视频 ID 去重' },
      { label: '观看', value: formatNumber(sumOf(videos, 'views')), hint: '视频合计' },
      { label: '平均完播率', value: formatPercent(weightedCompletionRate(videos)), hint: '按观看量加权' },
      { label: '平均观看', value: formatDuration(weightedMean(videos, 'watchDurationSeconds', 'views')), hint: '每个视频的平均观看时长' },
      { label: '互动', value: formatNumber(interactions), hint: '点赞、分享与评论' },
      { label: '新增粉丝', value: formatNumber(sumOf(videoDaily, 'newFollowers')), hint: '视频按天合计' },
      { label: '订单', value: formatNumber(sumOf(videos, 'orders')), hint: '视频带来' },
      { label: '销量', value: formatNumber(sumOf(videos, 'unitsSold')), hint: '视频合计' },
      { label: '销售额（折人民币）', value: cnyCell(sumCny(videos, 'salesCny')), hint: fxHint },
    ];
  }

  function weightedMean(rows, key, weightKey) {
    let weighted = 0;
    let weights = 0;
    let simple = 0;
    let count = 0;
    for (const row of rows || []) {
      if (isMissing(row[key])) continue;
      const value = Number(row[key]);
      if (!Number.isFinite(value)) continue;
      simple += value;
      count += 1;
      const weight = Number(row[weightKey]);
      if (Number.isFinite(weight) && weight > 0) {
        weighted += value * weight;
        weights += weight;
      }
    }
    if (!count) return null;
    return weights > 0 ? weighted / weights : simple / count;
  }

  function renderSummary(data) {
    const host = document.querySelector('#contentSummary');
    if (!host) return;
    const cards = summaryCards(data || {}, activeTab);
    host.innerHTML = cards.map(card => `
      <div class="kpi-card content-kpi">
        <span class="kpi-label">${escapeHtml(card.label)}</span>
        <strong class="kpi-value">${escapeHtml(card.value)}</strong>
        <span class="kpi-hint">${escapeHtml(card.hint)}</span>
      </div>`).join('');
    host.classList.remove('hidden');
  }

  function renderNotice(data) {
    const host = document.querySelector('#contentNotice');
    if (!host) return;
    const shops = data.shops || [];
    const names = list => list.map(shop => shop.displayName || shop.shopId).join('、');
    // ★ Video / Livestream access_token 过期的可见告警：不因同步器静默跳过而让读者把旧日期当成最新数据。
    const lines = Array.isArray(data.tokenWarnings) ? data.tokenWarnings.slice() : [];
    if (activeTab === 'affiliate') {
      const withoutAffiliate = shops.filter(shop => shop.affiliateConnected === false);
      if (withoutAffiliate.length) {
        lines.push(`${names(withoutAffiliate)} 尚未授权 Affiliate Marketing 应用（联盟营销）：在「平台接入」页授权该应用后，AMS 的数据会按天同步过来。`);
      }
      const updateTimes = (data.affiliateUpdateTimes || []).filter(row => row.lastReportDate);
      if (updateTimes.length) {
        const dates = updateTimes.map(row => row.lastReportDate).sort();
        const latest = dates[dates.length - 1];
        const detail = updateTimes.length > 1
          ? updateTimes.map(row => `${shopTitle(row.shopId)} ${row.lastReportDate}`).join('、')
          : null;
        lines.push(`AMS 官方平台最新可出数日期：${latest}（店铺约 T+2 更新，晚于该日期的联盟活动 / 商品 / 结算数据尚未出数${detail ? `；各店：${detail}` : ''}）。`);
      }
    } else if (activeTab === 'live') {
      const withoutLive = shops.filter(shop => !shop.livestreamConnected);
      if (withoutLive.length) {
        lines.push(`${names(withoutLive)} 尚未连接 Livestream。在「平台接入」页的「按店铺授权」那一块里，点「连接直播」即可授权。`);
      }
    } else {
      const withoutVideo = shops.filter(shop => !shop.videoConnected);
      if (withoutVideo.length) {
        lines.push(`${names(withoutVideo)} 尚未连接 Video。在「平台接入」页的「按店铺授权」那一块里，点「连接视频」即可授权。`);
      }
    }
    const missingFx = (data.fx && data.fx.missingCurrencies) || [];
    if (missingFx.length) {
      lines.push(`系统设置里还没有 ${missingFx.join('、')} 的汇率：这些币种的折人民币显示为「未配置汇率」，原币金额照常显示。`);
    }
    const totals = data.totals || null;
    if (totals) {
      const truncated = [];
      const labels = {
        videos: '视频表现', videoDaily: '视频按天', sessions: '直播场次',
        shopLivestreamDaily: '店铺直播日报', affiliateDaily: '联盟营销日报',
        affiliatePartners: '达人明细', affiliateContent: '内容明细',
        affiliateCampaignMetrics: '活动关键指标', affiliateOpenCampaignPerformance: '开放推广商品表现',
        affiliateTargetedCampaignPerformance: '定向活动表现', affiliateOpenCampaignProducts: '已加入开放推广商品',
        affiliateValidationBills: '结算账单',
        affiliateTargetedCampaigns: '定向活动列表', affiliateTargetedCampaignItems: '定向活动商品设置',
        affiliateTargetedCampaignAffiliates: '定向活动达人', affiliateShopSettings: '开放推广店铺设置',
        affiliateOpenCampaignNotAddedProducts: '未加入开放推广商品',
        affiliateTargetedCampaignAddableProducts: '可加入定向活动商品',
        affiliateAffiliateProfiles: '达人档案', affiliateOptimizationSuggestions: '商品优化建议',
        affiliateProductSuggestedRates: '商品建议佣金率',
      };
      const counts = {
        videos: (data.videos || []).length,
        videoDaily: (data.videoDaily || []).length,
        sessions: (data.sessions || []).length,
        shopLivestreamDaily: (data.shopLivestreamDaily || []).length,
        affiliateDaily: (data.affiliateDaily || []).length,
        affiliatePartners: (data.affiliatePartners || []).length,
        affiliateContent: (data.affiliateContent || []).length,
        affiliateCampaignMetrics: (data.affiliateCampaignMetrics || []).length,
        affiliateOpenCampaignPerformance: (data.affiliateOpenCampaignPerformance || []).length,
        affiliateTargetedCampaignPerformance: (data.affiliateTargetedCampaignPerformance || []).length,
        affiliateOpenCampaignProducts: (data.affiliateOpenCampaignProducts || []).length,
        affiliateValidationBills: (data.affiliateValidationBills || []).length,
        affiliateTargetedCampaigns: (data.affiliateTargetedCampaigns || []).length,
        affiliateTargetedCampaignItems: (data.affiliateTargetedCampaignItems || []).length,
        affiliateTargetedCampaignAffiliates: (data.affiliateTargetedCampaignAffiliates || []).length,
        affiliateShopSettings: (data.affiliateShopSettings || []).length,
        affiliateOpenCampaignNotAddedProducts: (data.affiliateOpenCampaignNotAddedProducts || []).length,
        affiliateTargetedCampaignAddableProducts: (data.affiliateTargetedCampaignAddableProducts || []).length,
        affiliateAffiliateProfiles: (data.affiliateAffiliateProfiles || []).length,
        affiliateOptimizationSuggestions: (data.affiliateOptimizationSuggestions || []).length,
        affiliateProductSuggestedRates: (data.affiliateProductSuggestedRates || []).length,
      };
      for (const key of Object.keys(labels)) {
        const total = Number(totals[key]);
        if (Number.isFinite(total) && total > counts[key]) {
          truncated.push(`${labels[key]} 库中共 ${formatNumber(total)} 条，本次载入最近 ${formatNumber(counts[key])} 条`);
        }
      }
      if (truncated.length) {
        lines.push(`数据量超过单次载入上限，已截断：${truncated.join('；')}。请缩小日期范围后查看全部。`);
      }
    }
    let extraHtml = '';
    const range = data.dateRange || null;
    if (range && range.startDate && range.endDate && !anyFilterActive(activeTab)) {
      const tabCounts = {
        video: (data.videos || []).length + (data.videoDaily || []).length,
        live: (data.sessions || []).length + (data.shopLivestreamDaily || []).length,
        affiliate: (data.affiliateDaily || []).length + (data.affiliatePartners || []).length + (data.affiliateContent || []).length,
      };
      const cov = data.coverage && data.coverage[activeTab];
      if (tabCounts[activeTab] === 0 && cov && cov.rows > 0 && cov.minDate && cov.maxDate) {
        lines.push(`当前日期范围（${range.startDate} ~ ${range.endDate}）内没有${TAB_LABELS[activeTab]}数据 —— 数据没有丢，只是落在别的日期：库中共 ${formatNumber(cov.rows)} 条，覆盖 ${cov.minDate} ~ ${cov.maxDate}。`);
        extraHtml = `<p><button type="button" class="ghost content-coverage-more" data-content-coverage-action="view-all">查看有数据的日期（${escapeHtml(cov.minDate)} ~ ${escapeHtml(cov.maxDate)}）</button></p>`;
      }
    }
    if (!lines.length) {
      host.classList.add('hidden');
      host.innerHTML = '';
      return;
    }
    host.innerHTML = lines.map(line => `<p>${escapeHtml(line)}</p>`).join('') + extraHtml;
    host.classList.remove('hidden');
  }

  function bindCoverageAction() {
    if (coverageActionBound) return;
    coverageActionBound = true;
    if (typeof document.addEventListener !== 'function') return;
    document.addEventListener('click', event => {
      const target = event && event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-content-coverage-action]')
        : null;
      if (!target) return;
      const cov = current && current.coverage && current.coverage[activeTab];
      if (!cov || !cov.minDate || !cov.maxDate) return;
      const start = document.querySelector('#startDate');
      const end = document.querySelector('#endDate');
      if (start) start.value = cov.minDate;
      if (end) end.value = cov.maxDate;
      if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('shopee-date-range-sync'));
        window.dispatchEvent(new CustomEvent('shopee-date-range-changed'));
      }
    });
  }

  // ── 达人历史合作记录弹窗 ──────────────────────────────────────
  //
  // ★ 达人明细的「日期范围内逐天」和「历史合作」是两回事：
  //   弹窗里的数据来自 /shop-content/affiliate-partner-history，
  //   不跟着页面日期筛选走，显示的是一次合作以来的全部内容与每日明细。
  // ★ 内容明细里的达人账号可以直接点开同一个弹窗，两张表就串起来了。

  function closePartnerHistory() {
    const modal = document.querySelector('#affiliatePartnerHistoryModal');
    if (modal) modal.classList.add('hidden');
  }

  function historyAttribute(target, name) {
    if (!target) return '';
    if (typeof target.getAttribute === 'function') {
      const value = target.getAttribute(name);
      if (value != null) return String(value);
    }
    if (target.dataset && target.dataset[name] !== undefined) return String(target.dataset[name]);
    return '';
  }

  function partnerHistoryUrl({ shopId, affiliateUsername, affiliateId, affiliateName }) {
    const parts = [`shop_id=${encodeURIComponent(shopId)}`];
    if (affiliateUsername) parts.push(`affiliate_username=${encodeURIComponent(affiliateUsername)}`);
    if (affiliateId) parts.push(`affiliate_id=${encodeURIComponent(affiliateId)}`);
    if (affiliateName) parts.push(`affiliate_name=${encodeURIComponent(affiliateName)}`);
    return `/api/shopee-analytics/shop-content/affiliate-partner-history?${parts.join('&')}`;
  }

  function openPartnerHistory(target) {
    const modal = document.querySelector('#affiliatePartnerHistoryModal');
    if (!modal) return;
    const shopId = historyAttribute(target, 'data-shop-id');
    const affiliateId = historyAttribute(target, 'data-affiliate-id');
    const affiliateUsername = historyAttribute(target, 'data-affiliate-username');
    const affiliateName = historyAttribute(target, 'data-affiliate-name');
    if (!shopId || (!affiliateId && !affiliateUsername && !affiliateName)) return;
    const titleNode = document.querySelector('#affiliatePartnerHistoryTitle');
    const subNode = document.querySelector('#affiliatePartnerHistorySub');
    const body = document.querySelector('#affiliatePartnerHistoryBody');
    const displayName = affiliateName || affiliateUsername || affiliateId;
    if (titleNode) titleNode.textContent = '达人历史合作记录';
    if (subNode) subNode.textContent = `正在读取 ${displayName} 的全部合作记录…`;
    if (body) body.innerHTML = '<p class="empty">加载中…</p>';
    modal.classList.remove('hidden');
    const seq = ++historyRequestSeq;
    if (typeof window.fetch !== 'function') {
      if (body) body.innerHTML = '<p class="empty">当前环境不支持读取历史合作记录。</p>';
      return;
    }
    const url = partnerHistoryUrl({ shopId, affiliateUsername, affiliateId, affiliateName });
    window.fetch(url, { headers: { accept: 'application/json' }, credentials: 'same-origin' })
      .then(response => {
        if (!response || !response.ok) throw new Error(`HTTP ${response ? response.status : '??'}`);
        return response.json();
      })
      .then(data => {
        if (seq !== historyRequestSeq) return;
        renderPartnerHistory(data || {});
      })
      .catch(error => {
        if (seq !== historyRequestSeq) return;
        if (body) body.innerHTML = `<p class="empty">读取失败：${escapeHtml(error && error.message ? error.message : error)}</p>`;
      });
  }

  function renderPartnerHistory(data) {
    const shop = data.shop || {};
    const partner = data.partner || {};
    const summary = data.summary || {};
    const contents = data.contents || [];
    const conversions = data.conversions || [];
    const orders = Array.isArray(data.orders) ? data.orders : [];
    const daily = data.daily || [];
    const currency = data.currency || shop.currency || '';
    const titleNode = document.querySelector('#affiliatePartnerHistoryTitle');
    const subNode = document.querySelector('#affiliatePartnerHistorySub');
    const body = document.querySelector('#affiliatePartnerHistoryBody');
    if (titleNode) titleNode.textContent = '达人历史合作记录';
    const name = partner.affiliateName || partner.affiliateUsername || partner.affiliateId || '达人';
    const identityParts = [];
    if (partner.affiliateUsername) identityParts.push(`@${escapeHtml(String(partner.affiliateUsername))}`);
    if (partner.affiliateId) identityParts.push(`ID ${escapeHtml(String(partner.affiliateId))}`);
    if (shop.displayName) identityParts.push(escapeHtml(shop.displayName));
    if (subNode) {
      subNode.innerHTML = `<span class="affiliate-history-identity">${avatarHtml(partner, 'affiliate-avatar--lg')}<span class="affiliate-history-identity-text"><strong>${escapeHtml(name)}</strong>${identityParts.length ? `<small>${identityParts.join(' · ')}</small>` : ''}</span></span>`;
    }
    if (!body) return;
    const rangeText = summary.firstDate && summary.lastDate ? `${summary.firstDate} ~ ${summary.lastDate}` : '—';
    const sumDaily = key => {
      let total = null;
      for (const row of daily) {
        if (isMissing(row[key])) continue;
        total = (total === null ? 0 : total) + Number(row[key]);
      }
      return total;
    };
    const totalBuyers = sumDaily('buyers');
    const totalNewBuyers = sumDaily('newBuyers');
    const totalClicks = !isMissing(summary.clicks) ? summary.clicks : sumDaily('clicks');
    const ratio = (numerator, denominator) => {
      if (isMissing(numerator) || isMissing(denominator)) return null;
      const top = Number(numerator);
      const bottom = Number(denominator);
      return Number.isFinite(top) && Number.isFinite(bottom) && bottom > 0 ? top / bottom : null;
    };
    // 主指标（一眼要看的 4 个）与次级指标分开，避免 17 张卡平铺没重点。
    const heroKpis = [
      ['合作销售额', formatMoney(summary.sales, currency)],
      ['预估佣金', formatMoney(summary.commission, currency)],
      ['ROI', formatRoi(summary.roi)],
      ['订单', formatNumber(summary.orders)],
    ];
    const detailKpis = [
      ['销量', formatNumber(summary.itemsSold)],
      ['合作内容', formatNumber(summary.contentCount)],
      ['成交订单（转化报告）', formatNumber(summary.conversionOrderCount)],
      ['活跃天数', formatNumber(summary.activeDays)],
      ['合作区间', rangeText],
      ['买家（日累计）', formatNumber(totalBuyers)],
      ['新买家（日累计）', formatNumber(totalNewBuyers)],
      ['点击', formatNumber(totalClicks)],
      ['客单价', formatMoney(ratio(summary.sales, summary.orders), currency)],
      ['件单价', formatMoney(ratio(summary.sales, summary.itemsSold), currency)],
      ['点击转化率', formatPercent(ratio(summary.orders, totalClicks))],
      ['日均销售额', formatMoney(ratio(summary.sales, summary.activeDays), currency)],
      ['佣金率', formatPercent(ratio(summary.commission, summary.sales))],
    ];
    // 内容明细来自平台「内容表现」接口：只有成交经由平台收录的视频/直播内容归因时才会有内容行。
    // 达人通过站外渠道、推广直链或未挂载内容的推广成交时，平台不会下发内容明细——并非同步遗漏。
    const emptyContentHtml = `<div class="affiliate-history-empty-content">
      <div class="affiliate-history-empty-title">暂无关联内容</div>
      <p>该达人本周期有 ${escapeHtml(formatNumber(summary.orders))} 笔合作成交，但 Shopee 未下发对应的视频或直播内容明细。</p>
      <p class="affiliate-history-empty-note">原因：Shopee 的「内容表现」数据只记录经由平台收录的视频/直播内容产生归因的成交。若成交来自站外渠道（如 Facebook）、达人推广直链或未挂载内容的推广，就不会生成内容行。这属于平台数据口径，并非同步遗漏；成交金额与订单仍可在上方指标及「成交来源」中查看。</p>
    </div>`;
    // 合作内容按列表（表格行）呈现：封面 + 标题固定在首列，渠道 / 区间 / 天数与表现指标逐列对齐，条数多时也便于纵向扫读。
    const contentRows = contents.map(item => {
      const title = item.title || `内容 ${item.contentId || ''}`.trim();
      const range = item.firstDate && item.lastDate ? `${item.firstDate} ~ ${item.lastDate}` : '—';
      const metaParts = [];
      if (item.contentId) metaParts.push(`ID ${escapeHtml(String(item.contentId))}`);
      if (item.postTime) metaParts.push(`发布 ${escapeHtml(formatDateTime(item.postTime))}`);
      return `<tr class="affiliate-history-content-row">
        <td class="affiliate-history-content-cell"><div class="affiliate-history-content-main">${coverHtml(item)}<div class="affiliate-history-content-text"><strong title="${escapeHtml(title)}">${escapeHtml(title)}</strong>${metaParts.length ? `<small class="content-sub">${metaParts.join(' · ')}</small>` : ''}</div></div></td>
        <td>${escapeHtml(coverChannelLabel(item.channel))}</td>
        <td>${escapeHtml(range)}</td>
        <td class="num">${escapeHtml(formatNumber(item.days))}</td>
        <td class="num">${escapeHtml(formatNumber(item.views))}</td>
        <td class="num">${escapeHtml(formatNumber(item.likes))}</td>
        <td class="num">${escapeHtml(formatNumber(item.comments))}</td>
        <td class="num">${escapeHtml(formatNumber(item.itemsSold))}</td>
        <td class="num">${escapeHtml(formatNumber(item.orders))}</td>
        <td class="num">${escapeHtml(formatMoney(item.sales, currency))}</td>
      </tr>`;
    }).join('');
    const conversionRows = conversions.map(row => {
      const range = row.firstDate && row.lastDate ? `${row.firstDate} ~ ${row.lastDate}` : '—';
      return `<tr><td>${escapeHtml(channelLabel(row.channel))}</td><td class="num">${escapeHtml(formatNumber(row.orders))}</td><td class="num">${escapeHtml(formatMoney(row.commission, currency))}</td><td>${escapeHtml(range)}</td></tr>`;
    }).join('');
    const orderRows = orders.map(row => {
      const items = Array.isArray(row.items) ? row.items : [];
      // 商品列：每件商品带主图缩略图 + 名称 ×数量（多商品竖向排列，长名省略悬停看全称）。
      const itemHtml = items.length
        ? items.map(item => {
          const itemName = item.itemName || item.itemId || '商品';
          const itemLabel = `${itemName}${item.qty == null ? '' : ` ×${item.qty}`}`;
          return `<span class="product-cell conversion-order-item"><span class="product-thumb-wrap" title="${escapeHtml(itemName)}">${productThumb(item)}</span><small title="${escapeHtml(itemName)}">${escapeHtml(itemLabel)}</small></span>`;
        }).join('')
        : '<small>—</small>';
      return `<tr>
        <td>${escapeHtml(row.eventDate || '—')}</td>
        <td><span class="conversion-order-sn" title="${escapeHtml(row.orderSn || '')}">${escapeHtml(row.orderSn || '—')}</span></td>
        <td>${escapeHtml(channelLabel(row.channel))}</td>
        <td>${escapeHtml(row.orderStatus || '—')}</td>
        <td class="num">${escapeHtml(formatMoney(row.purchaseValue, currency))}</td>
        <td class="num">${escapeHtml(formatMoney(row.brandCommission, currency))}</td>
        <td class="num">${escapeHtml(formatNumber(row.units))}</td>
        <td><div class="conversion-order-items">${itemHtml}</div></td>
      </tr>`;
    }).join('');
    const dailyRows = daily.map(row => `<tr>
      <td>${escapeHtml(row.eventDate || '—')}</td>
      <td class="num">${escapeHtml(formatMoney(row.sales, currency))}</td>
      <td class="num">${escapeHtml(formatNumber(row.orders))}</td>
      <td class="num">${escapeHtml(formatNumber(row.itemsSold))}</td>
      <td class="num">${escapeHtml(formatNumber(row.clicks))}</td>
      <td class="num">${escapeHtml(formatMoney(row.commission, currency))}</td>
      <td class="num">${escapeHtml(formatRoi(row.roi))}</td>
      <td class="num">${escapeHtml(formatNumber(row.buyers))}</td>
      <td class="num">${escapeHtml(formatNumber(row.newBuyers))}</td>
    </tr>`).join('');
    const dailyTotal = key => {
      const total = sumDaily(key);
      return total === null ? '—' : formatNumber(total);
    };
    const dailyTotalMoney = key => {
      const total = sumDaily(key);
      return total === null ? '—' : formatMoney(total, currency);
    };
    body.innerHTML = `
      <div class="affiliate-history-hero-kpis">${heroKpis.map(([label, value]) => `<div class="affiliate-history-hero-kpi"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('')}</div>
      <div class="affiliate-history-kpis">${detailKpis.map(([label, value]) => `<div class="affiliate-history-kpi"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('')}</div>
      <details class="affiliate-history-method">
        <summary>数据口径说明</summary>
        <p>买家与新买家按每日记录相加，同一买家跨天可能重复；客单价、件单价、点击转化率、日均销售额和佣金率均由上方汇总数据计算。成交来源来自 AMS 订单级转化报告；Facebook 等站外渠道没有 Shopee 内容编号，不能关联到视频或直播。</p>
      </details>
      <section class="affiliate-history-section">
        <h3>成交来源</h3>
        <div class="table-wrap"><table class="content-table">
          <thead><tr><th scope="col" data-no-sort>来源</th><th scope="col" class="num" data-no-sort>订单</th><th scope="col" class="num" data-no-sort>佣金</th><th scope="col" data-no-sort>日期范围</th></tr></thead>
          <tbody>${conversionRows || '<tr><td class="empty" colspan="4">暂无转化明细，请先执行历史回填。</td></tr>'}</tbody>
        </table></div>
      </section>
      <section class="affiliate-history-section">
        <h3>成交订单明细（最近 ${escapeHtml(formatNumber(orders.length))} 笔）</h3>
        <div class="table-wrap"><table class="content-table">
          <thead><tr><th scope="col" data-no-sort>日期</th><th scope="col" data-no-sort>订单号</th><th scope="col" data-no-sort>渠道</th><th scope="col" data-no-sort>订单状态</th><th scope="col" class="num" data-no-sort>成交金额</th><th scope="col" class="num" data-no-sort>品牌佣金</th><th scope="col" class="num" data-no-sort>件数</th><th scope="col" data-no-sort>商品</th></tr></thead>
          <tbody>${orderRows || '<tr><td class="empty" colspan="8">转化报告里暂无该达人的订单明细。</td></tr>'}</tbody>
        </table></div>
      </section>
      <section class="affiliate-history-section">
        <h3>合作内容（${escapeHtml(formatNumber(contents.length))} 条）</h3>
        ${contents.length ? `<div class="table-wrap affiliate-history-content-wrap"><table class="content-table affiliate-history-content-table">
          <thead><tr><th scope="col" data-no-sort>内容</th><th scope="col" data-no-sort>渠道</th><th scope="col" data-no-sort>日期范围</th><th scope="col" class="num" data-no-sort>天数</th><th scope="col" class="num" data-no-sort>播放</th><th scope="col" class="num" data-no-sort>点赞</th><th scope="col" class="num" data-no-sort>评论</th><th scope="col" class="num" data-no-sort>销量</th><th scope="col" class="num" data-no-sort>订单</th><th scope="col" class="num" data-no-sort>销售额</th></tr></thead>
          <tbody>${contentRows}</tbody>
        </table></div>` : emptyContentHtml}
      </section>
      <section class="affiliate-history-section">
        <h3>每日明细（${escapeHtml(formatNumber(daily.length))} 天）</h3>
        <div class="table-wrap"><table class="content-table">
          <thead><tr><th scope="col" data-no-sort>日期</th><th scope="col" class="num" data-no-sort>销售额</th><th scope="col" class="num" data-no-sort>订单</th><th scope="col" class="num" data-no-sort>销量</th><th scope="col" class="num" data-no-sort>点击</th><th scope="col" class="num" data-no-sort>预估佣金</th><th scope="col" class="num" data-no-sort>ROI</th><th scope="col" class="num" data-no-sort>买家</th><th scope="col" class="num" data-no-sort>新买家</th></tr></thead>
          <tbody>${dailyRows || '<tr><td class="empty" colspan="9">暂无逐天记录。</td></tr>'}</tbody>
          ${daily.length ? `<tfoot><tr class="affiliate-history-total"><td>合计</td><td class="num">${dailyTotalMoney('sales')}</td><td class="num">${dailyTotal('orders')}</td><td class="num">${dailyTotal('itemsSold')}</td><td class="num">${dailyTotal('clicks')}</td><td class="num">${dailyTotalMoney('commission')}</td><td class="num">—</td><td class="num">${dailyTotal('buyers')}</td><td class="num">${dailyTotal('newBuyers')}</td></tr></tfoot>` : ''}
        </table></div>
      </section>`;
  }

  function bindHistory() {
    if (historyBound) return;
    historyBound = true;
    if (typeof document.addEventListener !== 'function') return;
    document.addEventListener('click', event => {
      const target = event && event.target && typeof event.target.closest === 'function' ? event.target : null;
      if (!target) return;
      const trigger = target.closest('[data-affiliate-history]');
      if (trigger) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        openPartnerHistory(trigger);
        return;
      }
      if (target.closest('[data-affiliate-history-close]')) {
        closePartnerHistory();
        return;
      }
      const modal = document.querySelector('#affiliatePartnerHistoryModal');
      if (modal && target === modal) closePartnerHistory();
    });
    document.addEventListener('keydown', event => {
      if (event && event.key === 'Escape') closePartnerHistory();
    });
  }

  // ── 通用表格：列定义 / 表头 / 排序 / 筛选 / 分页 ─────────────

  const GROUP_CLASS = { watch: 'group-watch', engage: 'group-engage', convert: 'group-convert', money: 'group-money' };

  function renderHead(head, columns, tableName) {
    const state = tableName ? sortState[tableName] : null;
    head.innerHTML = `<tr>${columns.map(col => {
      const classes = [col.num ? 'num' : '', col.group ? GROUP_CLASS[col.group] : ''].filter(Boolean).join(' ');
      const title = col.title ? ` title="${escapeHtml(col.title)}"` : '';
      const active = Boolean(state && state.key === col.key);
      const sortable = Boolean(tableName) && col.sortable !== false;
      const label = sortable
        ? `<button type="button" class="content-sort" data-content-sort="${escapeHtml(tableName)}" data-sort-key="${escapeHtml(col.key)}">${escapeHtml(col.label)}<span class="content-sort-arrow" aria-hidden="true">${active ? (state.dir === 'asc' ? '▲' : '▼') : '↕'}</span></button>`
        : escapeHtml(col.label);
      const ariaSort = active ? ` aria-sort="${state.dir === 'asc' ? 'ascending' : 'descending'}"` : '';
      return `<th scope="col"${classes ? ` class="${classes}"` : ''}${title}${ariaSort}>${label}</th>`;
    }).join('')}</tr>`;
  }

  function pageSlice(state, total) {
    const pages = Math.max(1, Math.ceil(total / state.size));
    if (state.page > pages) state.page = pages;
    if (state.page < 1) state.page = 1;
    const start = (state.page - 1) * state.size;
    return { page: state.page, pages, start, end: start + state.size };
  }

  function renderPager(prefix, info) {
    const prev = document.querySelector(`#${prefix}Prev`);
    const next = document.querySelector(`#${prefix}Next`);
    if (prev) prev.disabled = info.page <= 1;
    if (next) next.disabled = info.page >= info.pages;
  }

  function renderMeta(selector, rows, extra, pageInfo, details) {
    const host = document.querySelector(selector);
    if (!host) return;
    if (!rows.length) {
      host.textContent = '';
      return;
    }
    const latest = rows.reduce((max, row) => (row.eventDate && (!max || String(row.eventDate) > max) ? String(row.eventDate) : max), '');
    const pageText = pageInfo ? ` · 第 ${pageInfo.page} / ${pageInfo.pages} 页` : '';
    let more = extra || '';
    if (details) {
      if (details.filtered != null && details.all != null && details.filtered !== details.all) {
        more = `${more ? `${more} · ` : ''}筛选后 ${formatNumber(details.filtered)} / 全部 ${formatNumber(details.all)} 条`;
      }
      if (details.totalInDb != null && details.totalInDb > details.loaded) {
        more = `${more ? `${more} · ` : ''}库中共 ${formatNumber(details.totalInDb)} 条，仅载入最近 ${formatNumber(details.loaded)} 条`;
      }
    }
    host.textContent = `共 ${rows.length} 条${latest ? ` · 数据截至 ${latest}` : ''}${more ? ` · ${more}` : ''}${pageText}`;
  }

  function compareMissingLast(a, b, dir) {
    const missingA = a === null || a === undefined || a === '' || (typeof a === 'number' && !Number.isFinite(a));
    const missingB = b === null || b === undefined || b === '' || (typeof b === 'number' && !Number.isFinite(b));
    if (missingA && missingB) return 0;
    if (missingA) return 1;
    if (missingB) return -1;
    const numericA = typeof a === 'number' || (typeof a === 'string' && a.trim() !== '' && Number.isFinite(Number(a)));
    const numericB = typeof b === 'number' || (typeof b === 'string' && b.trim() !== '' && Number.isFinite(Number(b)));
    let result;
    if (numericA && numericB) result = Number(a) - Number(b);
    else result = String(a).localeCompare(String(b), 'zh-CN');
    return dir === 'asc' ? result : -result;
  }

  function sortColumn(columns, key) {
    return columns.find(column => column.key === key) || null;
  }

  function sortRows(columns, rows, state) {
    if (!state || !state.key) return rows;
    const column = sortColumn(columns, state.key);
    if (!column) return rows;
    const valueOf = row => (typeof column.sortValue === 'function' ? column.sortValue(row) : row[column.key]);
    return rows
      .map((row, index) => ({ row, index }))
      .sort((a, b) => {
        const result = compareMissingLast(valueOf(a.row), valueOf(b.row), state.dir || 'desc');
        return result !== 0 ? result : a.index - b.index;
      })
      .map(entry => entry.row);
  }

  function toggleSort(tableName, key) {
    const state = sortState[tableName];
    if (!state || state.key !== key) sortState[tableName] = { key, dir: 'desc' };
    else if (state.dir === 'desc') sortState[tableName] = { key, dir: 'asc' };
    else sortState[tableName] = null;
    pager[tableName].page = 1;
    paintTable(tableName);
  }

  function bindSortDelegation() {
    if (sortDelegationBound) return;
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    sortDelegationBound = true;
    document.addEventListener('click', event => {
      const target = event && event.target;
      if (!target || typeof target.closest !== 'function') return;
      const button = target.closest('[data-content-sort]');
      if (!button) return;
      const tableName = button.getAttribute('data-content-sort');
      const key = button.getAttribute('data-sort-key');
      if (tableName && key && sortState[tableName] !== undefined) {
        event.preventDefault();
        toggleSort(tableName, key);
      }
    });
  }

  function activeGroupTables() {
    if (activeTab === 'video') return ['videos', 'daily'];
    if (activeTab === 'live') return ['sessions', 'live'];
    return AFFILIATE_TABLES;
  }

  function resetPages(names) {
    for (const name of names) if (pager[name]) pager[name].page = 1;
  }

  function repaintGroup(tab) {
    if (!current) return;
    const names = tab === 'video' ? ['videos', 'daily']
      : tab === 'live' ? ['sessions', 'live'] : AFFILIATE_TABLES;
    for (const name of names) paintTable(name);
    renderSummary(current);
    renderNotice(current);
  }

  function bindFilters() {
    if (filtersBound) return;
    filtersBound = true;
    const bindValue = (selector, events, apply) => {
      const node = document.querySelector(selector);
      if (!node || typeof node.addEventListener !== 'function') return;
      for (const eventName of events) {
        node.addEventListener(eventName, () => {
          apply(node.value == null ? '' : String(node.value));
          if (current) {
            resetPages(activeGroupTables());
            repaintGroup(activeTab);
          }
        });
      }
    };
    bindValue('#contentVideoSearch', ['input'], value => { filters.videoQuery = value; });
    bindValue('#contentVideoStatus', ['change'], value => { filters.videoStatus = value; });
    bindValue('#contentVideoConverted', ['change'], value => { filters.videoConverted = value; });
    bindValue('#contentLiveSearch', ['input'], value => { filters.liveQuery = value; });
    bindValue('#contentLiveDate', ['change'], value => { filters.liveDate = value; });
    bindValue('#contentAffiliateSearch', ['input'], value => { filters.affiliateQuery = value; });
    bindValue('#contentAffiliateChannel', ['change'], value => { filters.affiliateChannel = value; });
    bindValue('#contentAffiliateSource', ['change'], value => { filters.affiliateSource = value; });
  }

  function populateStatusOptions(data) {
    const select = document.querySelector('#contentVideoStatus');
    if (!select) return;
    const statuses = Array.from(new Set((data.videos || [])
      .map(row => row.status)
      .filter(value => !isMissing(value))
      .map(value => String(value))))
      .sort((a, b) => a.localeCompare(b, 'zh-CN'));
    const signature = statuses.join('|');
    if (signature === statusOptionsSignature) return;
    statusOptionsSignature = signature;
    if (filters.videoStatus && !statuses.includes(filters.videoStatus)) filters.videoStatus = '';
    select.innerHTML = '<option value="">全部状态</option>' + statuses.map(status =>
      `<option value="${escapeHtml(status)}">${escapeHtml(status)}</option>`).join('');
    if ('value' in select) select.value = filters.videoStatus;
  }

  // ── 列定义（页面表格与 CSV 共用） ────────────────────────────

  /** 视频按天的小时趋势（4 小时一桶）：画一条迷你柱状图，悬停看每个时段数值。 */
  function trendCell(series, valueKeys, label) {
    if (!Array.isArray(series) || !series.length) return '—';
    const rows = series.filter(row => row && typeof row === 'object');
    if (!rows.length) return '—';
    const primary = valueKeys[0];
    const values = rows.map(row => Number(row[primary]) || 0);
    const max = Math.max(1, ...values);
    const width = 14;
    const height = 24;
    const gap = 2;
    const totalWidth = rows.length * (width + gap) - gap;
    const bars = rows.map((row, index) => {
      const value = values[index];
      const barHeight = Math.max(value > 0 ? 2 : 0, Math.round((value / max) * (height - 2)));
      const x = index * (width + gap);
      const y = height - barHeight;
      const time = String(row.dateTime || '').slice(11, 16) || `#${index + 1}`;
      return `<rect x="${x}" y="${y}" width="${width}" height="${barHeight}" rx="1.5" fill="${value > 0 ? 'currentColor' : 'transparent'}" opacity="${value > 0 ? '0.85' : '0'}"></rect><text x="${x + width / 2}" y="${height + 8}" text-anchor="middle" font-size="7" fill="currentColor" opacity="0.7">${escapeHtml(time)}</text>`;
    }).join('');
    const tip = rows.map(row => {
      const time = String(row.dateTime || '').slice(11, 16) || '—';
      const parts = valueKeys.map(key => `${formatNumber(row[key])}`).join(' / ');
      return `${time} ${parts}`;
    }).join(' · ');
    const title = `${label || '趋势'}：${tip}`;
    return `<span class="content-trend" title="${escapeHtml(title)}"><svg viewBox="0 0 ${totalWidth} ${height + 11}" width="${totalWidth}" height="${height + 11}" role="img" aria-label="${escapeHtml(title)}">${bars}</svg></span>`;
  }

  function trendCsv(series, valueKeys) {
    if (!Array.isArray(series) || !series.length) return '';
    return series.map(row => {
      const time = String(row && row.dateTime || '').slice(11, 16);
      return `${time}:${valueKeys.map(key => (row && row[key] == null ? '' : row[key])).join('/')}`;
    }).join('|');
  }

  const COUNTRY_COLUMN = {
    key: 'country', label: '国家', csvLabel: '国家',
    sortValue: row => countryOf(row), cell: row => escapeHtml(countryOf(row) || '—'), exportValue: row => countryOf(row),
  };

  const videoColumns = [
    COUNTRY_COLUMN,
    { key: 'cover', label: '封面', sortable: false, cellClass: 'content-thumb-cell', cell: row => thumbCell(row), exportValue: row => row.coverImageUrl, csvLabel: '封面' },
    {
      key: 'title', label: '视频', csvLabel: '视频', sortValue: row => row.title || row.videoId || '',
      cell: row => {
        const sub = videoSubline(row);
        const fallbackTitle = row.videoId ? `视频 ${row.videoId}` : '视频';
        const title = escapeHtml(row.title || fallbackTitle);
        const link = safeHttpUrl(row.videoUrl);
        const titleCell = !link
          ? `<strong title="${title}">${title}</strong>`
          : `<strong title="${title}"><a class="content-video-link" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${title}</a></strong>`;
        return `${titleCell}${sub ? `<small class="content-sub">${sub}</small>` : ''}`;
      },
      exportValue: row => row.title,
    },
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => { const title = escapeHtml(shopTitle(row.shopId)); return `<span title="${title}">${title}</span>`; }, exportValue: row => shopTitle(row.shopId) },
    { key: 'videoId', label: '视频 ID', visible: false, csvLabel: '视频 ID', exportValue: row => row.videoId },
    { key: 'videoUrl', label: '视频链接', visible: false, csvLabel: '视频链接', exportValue: row => row.videoUrl },
    { key: 'status', label: '状态', visible: false, csvLabel: '状态', exportValue: row => row.status },
    { key: 'publishedAt', label: '发布时间', visible: false, csvLabel: '发布时间', exportValue: row => row.publishedAt },
    { key: 'eventDate', label: '数据日期', sortValue: row => row.eventDate || '', cell: row => escapeHtml(row.eventDate || '—'), exportValue: row => row.eventDate },
    { key: 'durationSeconds', label: '时长', num: true, csvLabel: '时长秒', sortValue: row => row.durationSeconds, cell: row => escapeHtml(formatDuration(row.durationSeconds)), exportValue: row => row.durationSeconds },
    { key: 'views', label: '观看', num: true, group: 'watch', sortValue: row => row.views, cell: row => escapeHtml(formatNumber(row.views)), exportValue: row => row.views },
    { key: 'completionRate', label: '完播率', num: true, sortValue: row => row.completionRate, cell: row => escapeHtml(formatPercent(row.completionRate)), exportValue: row => row.completionRate },
    { key: 'watchDurationSeconds', label: '平均观看', num: true, csvLabel: '平均观看秒', sortValue: row => row.watchDurationSeconds, cell: row => escapeHtml(formatDuration(row.watchDurationSeconds)), exportValue: row => row.watchDurationSeconds },
    { key: 'likes', label: '点赞', num: true, group: 'engage', sortValue: row => row.likes, cell: row => escapeHtml(formatNumber(row.likes)), exportValue: row => row.likes },
    { key: 'shares', label: '分享', num: true, sortValue: row => row.shares, cell: row => escapeHtml(formatNumber(row.shares)), exportValue: row => row.shares },
    { key: 'comments', label: '评论', num: true, sortValue: row => row.comments, cell: row => escapeHtml(formatNumber(row.comments)), exportValue: row => row.comments },
    { key: 'unitsSold', label: '销量', num: true, group: 'convert', sortValue: row => row.unitsSold, cell: row => escapeHtml(formatNumber(row.unitsSold)), exportValue: row => row.unitsSold },
    { key: 'orders', label: '订单', num: true, sortValue: row => row.orders, cell: row => escapeHtml(formatNumber(row.orders)), exportValue: row => row.orders },
    { key: 'sales', label: '销售额', num: true, group: 'money', sortValue: row => row.sales, cell: row => moneyCell(row.sales, rowCurrency(row), row.salesCny), exportValue: row => row.sales },
    { key: 'confirmedOrders', label: '确认订单', num: true, csvLabel: '确认订单', sortValue: row => row.confirmedOrders, cell: row => escapeHtml(formatNumber(row.confirmedOrders)), exportValue: row => row.confirmedOrders },
    { key: 'confirmedUnits', label: '确认销量', num: true, csvLabel: '确认销量', sortValue: row => row.confirmedUnits, cell: row => escapeHtml(formatNumber(row.confirmedUnits)), exportValue: row => row.confirmedUnits },
    { key: 'confirmedSales', label: '确认销售额', num: true, group: 'money', csvLabel: '确认销售额', sortValue: row => row.confirmedSales, cell: row => moneyCell(row.confirmedSales, rowCurrency(row), row.confirmedSalesCny), exportValue: row => row.confirmedSales },
    { key: 'postType', label: '类型', num: true, title: '平台字段 post_type', sortValue: row => row.postType, cell: row => escapeHtml(row.postType === null || row.postType === undefined ? '—' : String(row.postType)), exportValue: row => row.postType },
    { key: 'videoUploadId', label: '上传 ID', visible: false, csvLabel: '上传 ID', exportValue: row => row.videoUploadId },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
    { key: 'salesCny', label: '折人民币', visible: false, csvLabel: '折人民币', exportValue: row => row.salesCny },
  ];

  const dailyColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'eventDate', label: '日期', csvLabel: '日期', sortValue: row => row.eventDate || '', cell: row => escapeHtml(row.eventDate || '—'), exportValue: row => row.eventDate },
    // 流量与互动
    { key: 'views', label: '观看', num: true, group: 'watch', sortValue: row => row.views, cell: row => escapeHtml(formatNumber(row.views)), exportValue: row => row.views },
    { key: 'effectiveViews', label: '有效观看', num: true, sortValue: row => row.effectiveViews, cell: row => escapeHtml(formatNumber(row.effectiveViews)), exportValue: row => row.effectiveViews },
    { key: 'viewers', label: '访客', num: true, sortValue: row => row.viewers, cell: row => escapeHtml(formatNumber(row.viewers)), exportValue: row => row.viewers },
    { key: 'watchDurationSeconds', label: '平均观看', num: true, csvLabel: '平均观看秒', title: '平台 avg_view_duration', sortValue: row => row.watchDurationSeconds, cell: row => escapeHtml(formatDuration(row.watchDurationSeconds)), exportValue: row => row.watchDurationSeconds },
    { key: 'likes', label: '点赞', num: true, group: 'engage', sortValue: row => row.likes, cell: row => escapeHtml(formatNumber(row.likes)), exportValue: row => row.likes },
    { key: 'shares', label: '分享', num: true, sortValue: row => row.shares, cell: row => escapeHtml(formatNumber(row.shares)), exportValue: row => row.shares },
    { key: 'comments', label: '评论', num: true, sortValue: row => row.comments, cell: row => escapeHtml(formatNumber(row.comments)), exportValue: row => row.comments },
    { key: 'newFollowers', label: '新增粉丝', num: true, sortValue: row => row.newFollowers, cell: row => escapeHtml(formatNumber(row.newFollowers)), exportValue: row => row.newFollowers },
    // 转化：下单口径 / 确认口径
    { key: 'buyers', label: '下单买家', num: true, group: 'convert', csvLabel: '下单买家', sortValue: row => row.buyers, cell: row => escapeHtml(formatNumber(row.buyers)), exportValue: row => row.buyers },
    { key: 'confirmedBuyers', label: '确认买家', num: true, sortValue: row => row.confirmedBuyers, cell: row => escapeHtml(formatNumber(row.confirmedBuyers)), exportValue: row => row.confirmedBuyers },
    { key: 'addToCart', label: '加购', num: true, sortValue: row => row.addToCart, cell: row => escapeHtml(formatNumber(row.addToCart)), exportValue: row => row.addToCart },
    { key: 'orders', label: '下单订单', num: true, csvLabel: '下单订单', sortValue: row => row.orders, cell: row => escapeHtml(formatNumber(row.orders)), exportValue: row => row.orders },
    { key: 'unitsSold', label: '下单销量', num: true, csvLabel: '下单销量', sortValue: row => row.unitsSold, cell: row => escapeHtml(formatNumber(row.unitsSold)), exportValue: row => row.unitsSold },
    { key: 'sales', label: '下单销售额', num: true, group: 'money', csvLabel: '下单销售额', sortValue: row => row.sales, cell: row => moneyCell(row.sales, rowCurrency(row), row.salesCny), exportValue: row => row.sales },
    { key: 'confirmedOrders', label: '确认订单', num: true, sortValue: row => row.confirmedOrders, cell: row => escapeHtml(formatNumber(row.confirmedOrders)), exportValue: row => row.confirmedOrders },
    { key: 'confirmedUnits', label: '确认销量', num: true, csvLabel: '确认销量', sortValue: row => row.confirmedUnits, cell: row => escapeHtml(formatNumber(row.confirmedUnits)), exportValue: row => row.confirmedUnits },
    { key: 'confirmedSales', label: '确认销售额', num: true, group: 'money', sortValue: row => row.confirmedSales, cell: row => moneyCell(row.confirmedSales, rowCurrency(row), row.confirmedSalesCny), exportValue: row => row.confirmedSales },
    // 效率
    { key: 'ctr', label: '点击率', num: true, csvLabel: '点击率', title: '平台 ctr', sortValue: row => row.ctr, cell: row => escapeHtml(formatPercent(row.ctr)), exportValue: row => row.ctr },
    { key: 'placedCoRate', label: '下单转化率', num: true, csvLabel: '下单转化率', title: '平台 placed_co_rate', sortValue: row => row.placedCoRate, cell: row => escapeHtml(formatPercent(row.placedCoRate)), exportValue: row => row.placedCoRate },
    { key: 'confirmedCoRate', label: '确认转化率', num: true, csvLabel: '确认转化率', title: '平台 confirmed_co_rate', sortValue: row => row.confirmedCoRate, cell: row => escapeHtml(formatPercent(row.confirmedCoRate)), exportValue: row => row.confirmedCoRate },
    { key: 'placedAbs', label: '下单 ABS', num: true, csvLabel: '下单 ABS', sortValue: row => row.placedAbs, cell: row => escapeHtml(formatNumber(row.placedAbs)), exportValue: row => row.placedAbs },
    { key: 'confirmedAbs', label: '确认 ABS', num: true, csvLabel: '确认 ABS', sortValue: row => row.confirmedAbs, cell: row => escapeHtml(formatNumber(row.confirmedAbs)), exportValue: row => row.confirmedAbs },
    { key: 'placedGpm', label: '下单 GPM', num: true, csvLabel: '下单 GPM', sortValue: row => row.placedGpm, cell: row => escapeHtml(formatNumber(row.placedGpm)), exportValue: row => row.placedGpm },
    { key: 'confirmedGpm', label: '确认 GPM', num: true, csvLabel: '确认 GPM', sortValue: row => row.confirmedGpm, cell: row => escapeHtml(formatNumber(row.confirmedGpm)), exportValue: row => row.confirmedGpm },
    // 转化单 vs 发现场单拆分
    { key: 'placedConversionOrders', label: '转化单', num: true, csvLabel: '转化单', sortValue: row => row.placedConversionOrders, cell: row => escapeHtml(formatNumber(row.placedConversionOrders)), exportValue: row => row.placedConversionOrders },
    { key: 'placedConversionSales', label: '转化单销售额', num: true, csvLabel: '转化单销售额', sortValue: row => row.placedConversionSales, cell: row => moneyCell(row.placedConversionSales, rowCurrency(row), row.placedConversionSalesCny), exportValue: row => row.placedConversionSales },
    { key: 'confirmedConversionOrders', label: '确认转化单', num: true, csvLabel: '确认转化单', sortValue: row => row.confirmedConversionOrders, cell: row => escapeHtml(formatNumber(row.confirmedConversionOrders)), exportValue: row => row.confirmedConversionOrders },
    { key: 'confirmedConversionSales', label: '确认转化单销售额', num: true, csvLabel: '确认转化单销售额', sortValue: row => row.confirmedConversionSales, cell: row => moneyCell(row.confirmedConversionSales, rowCurrency(row), row.confirmedConversionSalesCny), exportValue: row => row.confirmedConversionSales },
    { key: 'placedDiscoveryOrders', label: '发现场单', num: true, csvLabel: '发现场单', sortValue: row => row.placedDiscoveryOrders, cell: row => escapeHtml(formatNumber(row.placedDiscoveryOrders)), exportValue: row => row.placedDiscoveryOrders },
    { key: 'placedDiscoverySales', label: '发现场销售额', num: true, csvLabel: '发现场销售额', sortValue: row => row.placedDiscoverySales, cell: row => moneyCell(row.placedDiscoverySales, rowCurrency(row), row.placedDiscoverySalesCny), exportValue: row => row.placedDiscoverySales },
    { key: 'confirmedDiscoveryOrders', label: '确认发现场单', num: true, csvLabel: '确认发现场单', sortValue: row => row.confirmedDiscoveryOrders, cell: row => escapeHtml(formatNumber(row.confirmedDiscoveryOrders)), exportValue: row => row.confirmedDiscoveryOrders },
    { key: 'confirmedDiscoverySales', label: '确认发现场销售额', num: true, csvLabel: '确认发现场销售额', sortValue: row => row.confirmedDiscoverySales, cell: row => moneyCell(row.confirmedDiscoverySales, rowCurrency(row), row.confirmedDiscoverySalesCny), exportValue: row => row.confirmedDiscoverySales },
    // 带货视频
    { key: 'placedRevenueGeneratingVideos', label: '带货视频', num: true, csvLabel: '带货视频', title: '平台 placed_revenue_generating_videos', sortValue: row => row.placedRevenueGeneratingVideos, cell: row => escapeHtml(formatNumber(row.placedRevenueGeneratingVideos)), exportValue: row => row.placedRevenueGeneratingVideos },
    { key: 'confirmedRevenueGeneratingVideos', label: '确认带货视频', num: true, csvLabel: '确认带货视频', sortValue: row => row.confirmedRevenueGeneratingVideos, cell: row => escapeHtml(formatNumber(row.confirmedRevenueGeneratingVideos)), exportValue: row => row.confirmedRevenueGeneratingVideos },
    { key: 'videoWithProducts', label: '挂车视频', num: true, csvLabel: '挂车视频', title: '平台 video_with_products', sortValue: row => row.videoWithProducts, cell: row => escapeHtml(formatNumber(row.videoWithProducts)), exportValue: row => row.videoWithProducts },
    // 小时趋势（4 小时一桶）：柱状图 + 悬停明细
    { key: 'orderTrends', label: '订单趋势', sortable: false, title: '平台 order_trends：4 小时一桶的下单 / 确认 / 发现场订单', cell: row => trendCell(row.orderTrends, ['placedOrders', 'confirmedOrders', 'placedDiscoveryOrders', 'confirmedDiscoveryOrders'], '订单趋势'), exportValue: row => trendCsv(row.orderTrends, ['placedOrders', 'confirmedOrders', 'placedDiscoveryOrders', 'confirmedDiscoveryOrders']), csvLabel: '订单趋势（时段:下单/确认/发现场下单/确认发现场）' },
    { key: 'salesTrends', label: '销售趋势', sortable: false, title: '平台 sales_trends：4 小时一桶的下单 / 确认 / 发现场销售额', cell: row => trendCell(row.salesTrends, ['placedSales', 'confirmedSales', 'placedDiscoverySales', 'confirmedDiscoverySales'], '销售趋势'), exportValue: row => trendCsv(row.salesTrends, ['placedSales', 'confirmedSales', 'placedDiscoverySales', 'confirmedDiscoverySales']), csvLabel: '销售趋势（时段:下单/确认/发现场下单/确认发现场）' },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
    { key: 'salesCny', label: '折人民币', visible: false, csvLabel: '折人民币', exportValue: row => row.salesCny },
  ];

  const sessionColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    {
      key: 'title', label: '直播', csvLabel: '直播', sortValue: row => row.title || row.sessionId || '',
      cell: row => {
        const sub = sessionSubline(row);
        const fallbackTitle = row.sessionId !== null && row.sessionId !== undefined && row.sessionId !== ''
          ? `场次 ${row.sessionId}` : '直播场次';
        return `<strong>${escapeHtml(row.title || fallbackTitle)}</strong>${sub ? `<small class="content-sub">${sub}</small>` : ''}`;
      },
      exportValue: row => row.title,
    },
    { key: 'sessionId', label: '场次 ID', visible: false, csvLabel: '场次 ID', exportValue: row => row.sessionId },
    { key: 'eventDate', label: '数据日期', csvLabel: '数据日期', sortValue: row => row.eventDate || '', cell: row => escapeHtml(row.eventDate || '—'), exportValue: row => row.eventDate },
    { key: 'startedAt', label: '开播', visible: false, csvLabel: '开播', exportValue: row => row.startedAt },
    { key: 'endedAt', label: '下播', visible: false, csvLabel: '下播', exportValue: row => row.endedAt },
    { key: 'views', label: '观看', num: true, group: 'watch', sortValue: row => row.views, cell: row => escapeHtml(formatNumber(row.views)), exportValue: row => row.views },
    { key: 'viewers', label: '访客', num: true, sortValue: row => row.viewers, cell: row => escapeHtml(formatNumber(row.viewers)), exportValue: row => row.viewers },
    { key: 'peakViewers', label: '峰值在线', num: true, sortValue: row => row.peakViewers, cell: row => escapeHtml(formatNumber(row.peakViewers)), exportValue: row => row.peakViewers },
    { key: 'watchDurationSeconds', label: '时长', num: true, csvLabel: '时长秒', sortValue: row => row.watchDurationSeconds, cell: row => escapeHtml(formatDuration(row.watchDurationSeconds)), exportValue: row => row.watchDurationSeconds },
    { key: 'clicks', label: '点击', num: true, group: 'convert', sortValue: row => row.clicks, cell: row => escapeHtml(formatNumber(row.clicks)), exportValue: row => row.clicks },
    { key: 'addToCart', label: '加购', num: true, sortValue: row => row.addToCart, cell: row => escapeHtml(formatNumber(row.addToCart)), exportValue: row => row.addToCart },
    { key: 'orders', label: '订单', num: true, sortValue: row => row.orders, cell: row => escapeHtml(formatNumber(row.orders)), exportValue: row => row.orders },
    { key: 'unitsSold', label: '销量', num: true, sortValue: row => row.unitsSold, cell: row => escapeHtml(formatNumber(row.unitsSold)), exportValue: row => row.unitsSold },
    { key: 'buyers', label: '买家', num: true, sortValue: row => row.buyers, cell: row => escapeHtml(formatNumber(row.buyers)), exportValue: row => row.buyers },
    { key: 'sales', label: '销售额', num: true, group: 'money', sortValue: row => row.sales, cell: row => moneyCell(row.sales, rowCurrency(row), row.salesCny), exportValue: row => row.sales },
    { key: 'comments', label: '评论', num: true, group: 'engage', sortValue: row => row.comments, cell: row => escapeHtml(formatNumber(row.comments)), exportValue: row => row.comments },
    { key: 'shares', label: '分享', num: true, sortValue: row => row.shares, cell: row => escapeHtml(formatNumber(row.shares)), exportValue: row => row.shares },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
    { key: 'salesCny', label: '折人民币', visible: false, csvLabel: '折人民币', exportValue: row => row.salesCny },
  ];

  const liveColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'eventDate', label: '日期', csvLabel: '日期', sortValue: row => row.eventDate || '', cell: row => escapeHtml(row.eventDate || '—'), exportValue: row => row.eventDate },
    { key: 'dataSource', label: '来源', csvLabel: '来源', sortValue: row => sourceLabel(row.dataSource), cell: row => `<span class="content-src">${escapeHtml(sourceLabel(row.dataSource))}</span>`, exportValue: row => sourceLabel(row.dataSource) },
    { key: 'liveSessions', label: '直播场次', num: true, sortValue: row => row.liveSessions, cell: row => escapeHtml(formatNumber(row.liveSessions)), exportValue: row => row.liveSessions },
    { key: 'liveHours', label: '直播时长', num: true, csvLabel: '直播时长小时', sortValue: row => row.liveHours, cell: row => escapeHtml(formatHours(row.liveHours)), exportValue: row => row.liveHours },
    { key: 'liveViews', label: '观看', num: true, group: 'watch', sortValue: row => row.liveViews, cell: row => escapeHtml(formatNumber(row.liveViews)), exportValue: row => row.liveViews },
    { key: 'liveViewers', label: '访客', num: true, sortValue: row => row.liveViewers, cell: row => escapeHtml(formatNumber(row.liveViewers)), exportValue: row => row.liveViewers },
    { key: 'confirmedOrders', label: '确认订单', num: true, group: 'convert', sortValue: row => row.confirmedOrders, cell: row => escapeHtml(formatNumber(row.confirmedOrders)), exportValue: row => row.confirmedOrders },
    { key: 'confirmedSales', label: '确认销售额', num: true, group: 'money', sortValue: row => row.confirmedSales, cell: row => moneyCell(row.confirmedSales, rowCurrency(row), row.confirmedSalesCny), exportValue: row => row.confirmedSales },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
    { key: 'confirmedSalesCny', label: '折人民币', visible: false, csvLabel: '折人民币', exportValue: row => row.confirmedSalesCny },
  ];

  const affiliateColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'eventDate', label: '日期', csvLabel: '日期', sortValue: row => row.eventDate || '', cell: row => escapeHtml(row.eventDate || '—'), exportValue: row => row.eventDate },
    { key: 'dataSource', label: '来源', csvLabel: '来源', sortValue: row => sourceLabel(row.dataSource), cell: row => `<span class="content-src">${escapeHtml(sourceLabel(row.dataSource))}</span>`, exportValue: row => sourceLabel(row.dataSource) },
    { key: 'gmv', label: '联盟 GMV', num: true, group: 'watch', csvLabel: '联盟 GMV', sortValue: row => row.gmv, cell: row => moneyCell(row.gmv, rowCurrency(row), row.gmvCny), exportValue: row => row.gmv },
    { key: 'gmvCny', label: '联盟 GMV 折人民币', visible: false, csvLabel: '联盟 GMV 折人民币', exportValue: row => row.gmvCny },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
    { key: 'orders', label: '订单', num: true, sortValue: row => row.orders, cell: row => escapeHtml(formatNumber(row.orders)), exportValue: row => row.orders },
    { key: 'units', label: '销量', num: true, sortValue: row => row.units, cell: row => escapeHtml(formatNumber(row.units)), exportValue: row => row.units },
    { key: 'commission', label: '预估佣金', num: true, csvLabel: '预估佣金', sortValue: row => row.commission, cell: row => moneyCell(row.commission, rowCurrency(row), row.commissionCny), exportValue: row => row.commission },
    { key: 'commissionCny', label: '预估佣金折人民币', visible: false, csvLabel: '预估佣金折人民币', exportValue: row => row.commissionCny },
    { key: 'roi', label: 'ROI', num: true, csvLabel: 'ROI', sortValue: row => row.roi, cell: row => escapeHtml(formatRoi(row.roi)), exportValue: row => row.roi },
    { key: 'buyers', label: '买家', num: true, sortValue: row => row.buyers, cell: row => escapeHtml(formatNumber(row.buyers)), exportValue: row => row.buyers },
    { key: 'newBuyers', label: '新买家', num: true, sortValue: row => row.newBuyers, cell: row => escapeHtml(formatNumber(row.newBuyers)), exportValue: row => row.newBuyers },
    { key: 'productClicks', label: '商品点击', num: true, group: 'convert', sortValue: row => row.productClicks, cell: row => escapeHtml(formatNumber(row.productClicks)), exportValue: row => row.productClicks },
    { key: 'ctr', label: '点击率', num: true, csvLabel: '点击率', title: '平台 ctr（优先接口返回；旧导出报表没有该字段为 —）', sortValue: row => row.ctr, cell: row => escapeHtml(formatPercent(row.ctr)), exportValue: row => row.ctr },
    { key: 'contentCount', label: '内容数', num: true, sortValue: row => row.contentCount, cell: row => escapeHtml(formatNumber(row.contentCount)), exportValue: row => row.contentCount },
    { key: 'contentViews', label: '内容播放', num: true, title: '当天有表现的内容各自的累计播放相加（同一条内容跨天会重复，不能按天累加）', sortValue: row => row.contentViews, cell: row => escapeHtml(formatNumber(row.contentViews)), exportValue: row => row.contentViews },
    { key: 'contentViewers', label: '内容观众', num: true, sortValue: row => row.contentViewers, cell: row => escapeHtml(formatNumber(row.contentViewers)), exportValue: row => row.contentViewers },
    { key: 'contentLikes', label: '内容点赞', num: true, sortValue: row => row.contentLikes, cell: row => escapeHtml(formatNumber(row.contentLikes)), exportValue: row => row.contentLikes },
    { key: 'contentComments', label: '内容评论', num: true, sortValue: row => row.contentComments, cell: row => escapeHtml(formatNumber(row.contentComments)), exportValue: row => row.contentComments },
    { key: 'contentOrders', label: '内容订单', num: true, group: 'engage', sortValue: row => row.contentOrders, cell: row => escapeHtml(formatNumber(row.contentOrders)), exportValue: row => row.contentOrders },
    { key: 'contentItemsSold', label: '内容销量', num: true, sortValue: row => row.contentItemsSold, cell: row => escapeHtml(formatNumber(row.contentItemsSold)), exportValue: row => row.contentItemsSold },
    { key: 'affiliateCount', label: '达人人数', num: true, group: 'money', sortValue: row => row.affiliateCount, cell: row => escapeHtml(formatNumber(row.affiliateCount)), exportValue: row => row.affiliateCount },
    { key: 'affiliateSales', label: '达人销售额', num: true, csvLabel: '达人销售额', sortValue: row => row.affiliateSales, cell: row => moneyCell(row.affiliateSales, rowCurrency(row), row.affiliateSalesCny), exportValue: row => row.affiliateSales },
    { key: 'affiliateSalesCny', label: '达人销售额折人民币', visible: false, csvLabel: '达人销售额折人民币', exportValue: row => row.affiliateSalesCny },
    { key: 'affiliateOrders', label: '达人订单', num: true, sortValue: row => row.affiliateOrders, cell: row => escapeHtml(formatNumber(row.affiliateOrders)), exportValue: row => row.affiliateOrders },
    { key: 'affiliateClicks', label: '达人点击', num: true, sortValue: row => row.affiliateClicks, cell: row => escapeHtml(formatNumber(row.affiliateClicks)), exportValue: row => row.affiliateClicks },
    { key: 'affiliateCommission', label: '达人佣金', num: true, csvLabel: '达人佣金', sortValue: row => row.affiliateCommission, cell: row => moneyCell(row.affiliateCommission, rowCurrency(row), row.affiliateCommissionCny), exportValue: row => row.affiliateCommission },
    { key: 'affiliateCommissionCny', label: '达人佣金折人民币', visible: false, csvLabel: '达人佣金折人民币', exportValue: row => row.affiliateCommissionCny },
  ];

  const partnerColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'eventDate', label: '日期', csvLabel: '日期', sortValue: row => row.eventDate || '', cell: row => escapeHtml(row.eventDate || '—'), exportValue: row => row.eventDate },
    {
      key: 'affiliateName', label: '达人', csvLabel: '达人', sortValue: row => row.affiliateName || row.affiliateUsername || row.affiliateId || '',
      cell: row => {
        const name = row.affiliateName || row.affiliateUsername || row.affiliateId || '达人';
        const subParts = [];
        if (row.affiliateUsername) subParts.push(`@${escapeHtml(String(row.affiliateUsername))}`);
        if (row.affiliateId) subParts.push(`ID ${escapeHtml(String(row.affiliateId))}`);
        return `<button type="button" class="affiliate-partner-button" ${historyAttrs(row)} title="点击查看该达人的历史合作记录">${avatarHtml(row)}<span class="affiliate-partner-main"><strong>${escapeHtml(name)}</strong>${subParts.length ? `<small class="content-sub">${subParts.join(' · ')}</small>` : ''}<span class="affiliate-history-hint">历史合作 ›</span></span></button>`;
      },
      exportValue: row => row.affiliateName,
    },
    { key: 'affiliateUsername', label: '账号', visible: false, csvLabel: '账号', exportValue: row => row.affiliateUsername },
    { key: 'affiliateId', label: '达人 ID', visible: false, csvLabel: '达人 ID', exportValue: row => row.affiliateId },
    { key: 'sales', label: '销售额', num: true, group: 'watch', csvLabel: '销售额', sortValue: row => row.sales, cell: row => moneyCell(row.sales, rowCurrency(row), row.salesCny), exportValue: row => row.sales },
    { key: 'salesCny', label: '销售额折人民币', visible: false, csvLabel: '销售额折人民币', exportValue: row => row.salesCny },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
    { key: 'orders', label: '订单', num: true, sortValue: row => row.orders, cell: row => escapeHtml(formatNumber(row.orders)), exportValue: row => row.orders },
    { key: 'itemsSold', label: '销量', num: true, sortValue: row => row.itemsSold, cell: row => escapeHtml(formatNumber(row.itemsSold)), exportValue: row => row.itemsSold },
    { key: 'clicks', label: '点击', num: true, sortValue: row => row.clicks, cell: row => escapeHtml(formatNumber(row.clicks)), exportValue: row => row.clicks },
    { key: 'commission', label: '预估佣金', num: true, group: 'money', csvLabel: '预估佣金', sortValue: row => row.commission, cell: row => moneyCell(row.commission, rowCurrency(row), row.commissionCny), exportValue: row => row.commission },
    { key: 'commissionCny', label: '预估佣金折人民币', visible: false, csvLabel: '预估佣金折人民币', exportValue: row => row.commissionCny },
    { key: 'roi', label: 'ROI', num: true, sortValue: row => row.roi, cell: row => escapeHtml(formatRoi(row.roi)), exportValue: row => row.roi },
    { key: 'buyers', label: '买家', num: true, group: 'convert', sortValue: row => row.buyers, cell: row => escapeHtml(formatNumber(row.buyers)), exportValue: row => row.buyers },
    { key: 'newBuyers', label: '新买家', num: true, sortValue: row => row.newBuyers, cell: row => escapeHtml(formatNumber(row.newBuyers)), exportValue: row => row.newBuyers },
  ];

  const contentColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'eventDate', label: '日期', csvLabel: '日期', sortValue: row => row.eventDate || '', cell: row => escapeHtml(row.eventDate || '—'), exportValue: row => row.eventDate },
    { key: 'channel', label: '渠道', csvLabel: '渠道', sortValue: row => channelLabel(row.channel), cell: row => `<span class="content-src">${escapeHtml(channelLabel(row.channel))}</span>`, exportValue: row => channelLabel(row.channel) },
    {
      key: 'title', label: '内容', csvLabel: '标题', sortValue: row => row.title || row.contentId || '',
      cell: row => {
        const title = row.title || `内容 ${row.contentId || ''}`.trim();
        const subParts = [];
        if (row.contentId) subParts.push(`ID ${escapeHtml(String(row.contentId))}`);
        const partnerLabel = row.affiliateName || row.affiliateUsername;
        if (partnerLabel) {
          const partnerText = `达人 ${escapeHtml(String(partnerLabel))}`;
          if (row.affiliateUsername || row.affiliateId) {
            subParts.push(`<button type="button" class="affiliate-inline-link" ${historyAttrs(row)} title="查看该达人的历史合作记录">${partnerText}</button>`);
          } else {
            subParts.push(partnerText);
          }
        }
        if (!isMissing(row.products)) subParts.push(`商品 ${escapeHtml(formatNumber(row.products))}`);
        return `<span class="affiliate-content-cell">${coverHtml(row)}<span class="affiliate-content-main"><strong title="${escapeHtml(title)}">${escapeHtml(title)}</strong>${subParts.length ? `<small class="content-sub">${subParts.join(' · ')}</small>` : ''}</span></span>`;
      },
      exportValue: row => row.title,
    },
    { key: 'contentId', label: '内容 ID', visible: false, csvLabel: '内容 ID', exportValue: row => row.contentId },
    { key: 'affiliateName', label: '达人', visible: false, csvLabel: '达人', exportValue: row => row.affiliateName || row.affiliateUsername },
    { key: 'products', label: '商品数', visible: false, csvLabel: '商品数', exportValue: row => row.products },
    { key: 'postTime', label: '发布', num: true, csvLabel: '发布', sortValue: row => row.postTime || '', cell: row => escapeHtml(row.postTime ? formatDateTime(row.postTime) : '—'), exportValue: row => row.postTime },
    { key: 'views', label: '播放', num: true, group: 'watch', csvLabel: '播放', title: 'AMS views：该内容截至统计日的累计播放次数（不是曝光数，也不是当天新增）', sortValue: row => row.views, cell: row => escapeHtml(formatNumber(row.views)), exportValue: row => row.views },
    { key: 'likes', label: '点赞', num: true, sortValue: row => row.likes, cell: row => escapeHtml(formatNumber(row.likes)), exportValue: row => row.likes },
    { key: 'comments', label: '评论', num: true, sortValue: row => row.comments, cell: row => escapeHtml(formatNumber(row.comments)), exportValue: row => row.comments },
    { key: 'orders', label: '订单', num: true, group: 'convert', sortValue: row => row.orders, cell: row => escapeHtml(formatNumber(row.orders)), exportValue: row => row.orders },
    { key: 'itemsSold', label: '销量', num: true, sortValue: row => row.itemsSold, cell: row => escapeHtml(formatNumber(row.itemsSold)), exportValue: row => row.itemsSold },
    { key: 'sales', label: '销售额', num: true, group: 'money', sortValue: row => row.sales, cell: row => moneyCell(row.sales, rowCurrency(row), row.salesCny), exportValue: row => row.sales },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
    { key: 'salesCny', label: '折人民币', visible: false, csvLabel: '折人民币', exportValue: row => row.salesCny },
  ];

  // ── 联盟营销 · AMS 扩展数据（活动指标 / 开放推广商品 / 定向活动 / 已加入商品 / 结算账单） ──

  const campaignMetricsColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'eventDate', label: '日期', csvLabel: '日期', sortValue: row => row.eventDate || '', cell: row => escapeHtml(row.eventDate || '—'), exportValue: row => row.eventDate },
    { key: 'campaignType', label: '活动类型', csvLabel: '活动类型', sortValue: row => campaignTypeLabel(row.campaignType), cell: row => `<span class="content-src">${escapeHtml(campaignTypeLabel(row.campaignType))}</span>`, exportValue: row => campaignTypeLabel(row.campaignType) },
    { key: 'affiliates', label: '达人数', num: true, sortValue: row => row.affiliates, cell: row => escapeHtml(formatNumber(row.affiliates)), exportValue: row => row.affiliates },
    { key: 'itemsSold', label: '销量（件）', num: true, sortValue: row => row.itemsSold, cell: row => escapeHtml(formatNumber(row.itemsSold)), exportValue: row => row.itemsSold },
    { key: 'sales', label: '销售额', num: true, group: 'money', sortValue: row => row.sales, cell: row => moneyCell(row.sales, rowCurrency(row), row.salesCny), exportValue: row => row.sales },
    { key: 'salesCny', label: '销售额折人民币', visible: false, csvLabel: '销售额折人民币', exportValue: row => row.salesCny },
    { key: 'commission', label: '预估佣金', num: true, group: 'money', sortValue: row => row.commission, cell: row => moneyCell(row.commission, rowCurrency(row), row.commissionCny), exportValue: row => row.commission },
    { key: 'commissionCny', label: '预估佣金折人民币', visible: false, csvLabel: '预估佣金折人民币', exportValue: row => row.commissionCny },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
  ];

  const openPerfColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'eventDate', label: '日期', csvLabel: '日期', sortValue: row => row.eventDate || '', cell: row => escapeHtml(row.eventDate || '—'), exportValue: row => row.eventDate },
    { key: 'itemId', label: '商品 ID', csvLabel: '商品 ID', sortValue: row => row.itemId, cell: row => escapeHtml(row.itemId == null ? '—' : String(row.itemId)), exportValue: row => row.itemId },
    {
      key: 'itemName', label: '商品', csvLabel: '商品', sortValue: row => row.itemName || '',
      cell: row => itemNameCell(row),
      exportValue: row => row.itemName,
    },
    { key: 'affiliates', label: '达人数', num: true, sortValue: row => row.affiliates, cell: row => escapeHtml(formatNumber(row.affiliates)), exportValue: row => row.affiliates },
    { key: 'itemSold', label: '销量（件）', num: true, sortValue: row => row.itemSold, cell: row => escapeHtml(formatNumber(row.itemSold)), exportValue: row => row.itemSold },
    { key: 'sales', label: '销售额', num: true, group: 'money', sortValue: row => row.sales, cell: row => moneyCell(row.sales, rowCurrency(row), row.salesCny), exportValue: row => row.sales },
    { key: 'salesCny', label: '销售额折人民币', visible: false, csvLabel: '销售额折人民币', exportValue: row => row.salesCny },
    { key: 'commission', label: '预估佣金', num: true, group: 'money', sortValue: row => row.commission, cell: row => moneyCell(row.commission, rowCurrency(row), row.commissionCny), exportValue: row => row.commission },
    { key: 'commissionCny', label: '预估佣金折人民币', visible: false, csvLabel: '预估佣金折人民币', exportValue: row => row.commissionCny },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
  ];

  const targetedPerfColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'eventDate', label: '日期', csvLabel: '日期', sortValue: row => row.eventDate || '', cell: row => escapeHtml(row.eventDate || '—'), exportValue: row => row.eventDate },
    { key: 'campaignId', label: '活动 ID', csvLabel: '活动 ID', sortValue: row => row.campaignId, cell: row => escapeHtml(row.campaignId == null ? '—' : String(row.campaignId)), exportValue: row => row.campaignId },
    {
      key: 'campaignName', label: '活动名称', csvLabel: '活动名称', sortValue: row => row.campaignName || '',
      cell: row => `<span class="conversion-item-name" title="${escapeHtml(row.campaignName || '')}">${escapeHtml(row.campaignName || '—')}</span>`,
      exportValue: row => row.campaignName,
    },
    { key: 'affiliates', label: '达人数', num: true, sortValue: row => row.affiliates, cell: row => escapeHtml(formatNumber(row.affiliates)), exportValue: row => row.affiliates },
    { key: 'itemSold', label: '销量（件）', num: true, sortValue: row => row.itemSold, cell: row => escapeHtml(formatNumber(row.itemSold)), exportValue: row => row.itemSold },
    { key: 'sales', label: '销售额', num: true, group: 'money', sortValue: row => row.sales, cell: row => moneyCell(row.sales, rowCurrency(row), row.salesCny), exportValue: row => row.sales },
    { key: 'salesCny', label: '销售额折人民币', visible: false, csvLabel: '销售额折人民币', exportValue: row => row.salesCny },
    { key: 'commission', label: '预估佣金', num: true, group: 'money', sortValue: row => row.commission, cell: row => moneyCell(row.commission, rowCurrency(row), row.commissionCny), exportValue: row => row.commission },
    { key: 'commissionCny', label: '预估佣金折人民币', visible: false, csvLabel: '预估佣金折人民币', exportValue: row => row.commissionCny },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
  ];

  const campaignProductColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'itemId', label: '商品 ID', csvLabel: '商品 ID', sortValue: row => row.itemId, cell: row => escapeHtml(row.itemId == null ? '—' : String(row.itemId)), exportValue: row => row.itemId },
    {
      key: 'itemName', label: '商品', csvLabel: '商品', sortValue: row => row.itemName || '',
      cell: row => itemNameCell(row),
      exportValue: row => row.itemName,
    },
    { key: 'campaignId', label: '活动 ID', csvLabel: '活动 ID', sortValue: row => row.campaignId, cell: row => escapeHtml(row.campaignId == null ? '—' : String(row.campaignId)), exportValue: row => row.campaignId },
    { key: 'campaignStatus', label: '活动状态', csvLabel: '活动状态', sortValue: row => row.campaignStatus || '', cell: row => escapeHtml(row.campaignStatus || '—'), exportValue: row => row.campaignStatus },
    { key: 'commissionRate', label: '佣金率', num: true, sortValue: row => row.commissionRate, cell: row => escapeHtml(formatRatePercent(row.commissionRate)), exportValue: row => row.commissionRate },
    { key: 'maxCommissionRateCurrentDay', label: '当日最高佣金率', num: true, csvLabel: '当日最高佣金率', sortValue: row => row.maxCommissionRateCurrentDay, cell: row => escapeHtml(formatRatePercent(row.maxCommissionRateCurrentDay)), exportValue: row => row.maxCommissionRateCurrentDay },
    { key: 'periodStartTime', label: '活动开始', csvLabel: '活动开始', sortValue: row => row.periodStartTime || '', cell: row => escapeHtml(formatPeriodTime(row.periodStartTime)), exportValue: row => row.periodStartTime },
    { key: 'periodEndTime', label: '活动结束', csvLabel: '活动结束', sortValue: row => row.periodEndTime || '', cell: row => escapeHtml(formatPeriodTime(row.periodEndTime)), exportValue: row => row.periodEndTime },
    { key: 'pendingTerminatedTime', label: '待终止时间', csvLabel: '待终止时间', sortValue: row => row.pendingTerminatedTime || '', cell: row => escapeHtml(formatPeriodTime(row.pendingTerminatedTime)), exportValue: row => row.pendingTerminatedTime },
    {
      key: 'commissionProtectionList', label: '佣金保护名单', num: true, csvLabel: '佣金保护名单',
      sortValue: row => (Array.isArray(row.commissionProtectionList) ? row.commissionProtectionList.length : 0),
      cell: row => {
        const title = protectionTitle(row.commissionProtectionList);
        return `<span${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(protectionCount(row.commissionProtectionList))}</span>`;
      },
      exportValue: row => {
        try { return JSON.stringify(row.commissionProtectionList || []); } catch (error) { return ''; }
      },
    },
    { key: 'syncedAt', label: '同步时间', visible: false, csvLabel: '同步时间', exportValue: row => row.syncedAt },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
  ];

  const validationBillColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'validationMonth', label: '账单月', csvLabel: '账单月', sortValue: row => row.validationMonth || 0, cell: row => escapeHtml(validationMonthLabel(row.validationMonth)), exportValue: row => validationMonthLabel(row.validationMonth) },
    { key: 'validationId', label: '账单 ID', csvLabel: '账单 ID', sortValue: row => row.validationId || '', cell: row => `<span class="conversion-order-sn" title="${escapeHtml(row.validationId || '')}">${escapeHtml(row.validationId || '—')}</span>`, exportValue: row => row.validationId },
    { key: 'campaignSource', label: '账单来源', csvLabel: '账单来源', sortValue: row => row.campaignSource || '', cell: row => escapeHtml(row.campaignSource || '—'), exportValue: row => row.campaignSource },
    { key: 'paymentMethod', label: '支付方式（枚举）', csvLabel: '支付方式', sortValue: row => row.paymentMethod, cell: row => escapeHtml(isMissing(row.paymentMethod) ? '—' : String(row.paymentMethod)), exportValue: row => row.paymentMethod },
    { key: 'totalAmount', label: '账单总额', num: true, group: 'money', sortValue: row => row.totalAmount, cell: row => moneyCell(row.totalAmount, rowCurrency(row), row.totalAmountCny), exportValue: row => row.totalAmount },
    { key: 'totalAmountCny', label: '账单总额折人民币', visible: false, csvLabel: '账单总额折人民币', exportValue: row => row.totalAmountCny },
    { key: 'deductedAmount', label: '已扣金额', num: true, sortValue: row => row.deductedAmount, cell: row => moneyCell(row.deductedAmount, rowCurrency(row), row.deductedAmountCny), exportValue: row => row.deductedAmount },
    { key: 'deductedAmountCny', label: '已扣金额折人民币', visible: false, csvLabel: '已扣金额折人民币', exportValue: row => row.deductedAmountCny },
    { key: 'pendingAmount', label: '待扣金额', num: true, sortValue: row => row.pendingAmount, cell: row => moneyCell(row.pendingAmount, rowCurrency(row), row.pendingAmountCny), exportValue: row => row.pendingAmount },
    { key: 'pendingAmountCny', label: '待扣金额折人民币', visible: false, csvLabel: '待扣金额折人民币', exportValue: row => row.pendingAmountCny },
    { key: 'amsCreditDeductedAmount', label: 'AMS 信用抵扣', num: true, csvLabel: 'AMS 信用抵扣', sortValue: row => row.amsCreditDeductedAmount, cell: row => moneyCell(row.amsCreditDeductedAmount, rowCurrency(row), row.amsCreditDeductedAmountCny), exportValue: row => row.amsCreditDeductedAmount },
    { key: 'amsCreditDeductedAmountCny', label: 'AMS 信用抵扣折人民币', visible: false, csvLabel: 'AMS 信用抵扣折人民币', exportValue: row => row.amsCreditDeductedAmountCny },
    { key: 'billStatus', label: '账单状态（枚举）', csvLabel: '账单状态', sortValue: row => row.billStatus, cell: row => escapeHtml(isMissing(row.billStatus) ? '—' : String(row.billStatus)), exportValue: row => row.billStatus },
    {
      key: 'offlineBills', label: '线下账单', csvLabel: '线下账单',
      sortValue: row => (Array.isArray(row.offlineBills) ? row.offlineBills.length : 0),
      cell: row => {
        const list = Array.isArray(row.offlineBills) ? row.offlineBills : [];
        const title = list.length ? JSON.stringify(list) : '';
        return `<span${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(list.length ? `${formatNumber(list.length)} 条` : '—')}</span>`;
      },
      exportValue: row => { try { return JSON.stringify(row.offlineBills || []); } catch (error) { return ''; } },
    },
    {
      key: 'reportStatus', label: '对账明细', csvLabel: '对账明细状态',
      sortValue: row => row.reportStatus || '',
      cell: row => {
        const label = billReportLabel(row);
        const error = row.reportError ? `<small class="content-sub" title="${escapeHtml(row.reportError)}">${escapeHtml(row.reportError)}</small>` : '';
        return `<span class="content-src">${escapeHtml(label)}</span>${error}`;
      },
      exportValue: row => billReportLabel(row),
    },
    { key: 'reportRows', label: '对账行数', num: true, visible: false, csvLabel: '对账行数', exportValue: row => row.reportRows },
    { key: 'reportSyncedAt', label: '对账同步时间', visible: false, csvLabel: '对账同步时间', exportValue: row => row.reportSyncedAt },
    { key: 'reportError', label: '对账同步错误', visible: false, csvLabel: '对账同步错误', exportValue: row => row.reportError },
    { key: 'syncedAt', label: '账单同步时间', visible: false, csvLabel: '账单同步时间', exportValue: row => row.syncedAt },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
    {
      key: 'action', label: '明细', sortable: false, csvLabel: '明细',
      cell: row => `<button type="button" class="ghost affiliate-report-link" data-validation-report data-validation-id="${escapeHtml(row.validationId || '')}" data-validation-shop="${escapeHtml(row.shopId == null ? '' : String(row.shopId))}" title="查看这张账单的逐单对账明细">查看明细</button>`,
      exportValue: () => '',
    },
  ];

  // ── 联盟营销 · AMS 剩余只读接口（定向活动配置 / 店铺设置 / 商品池 / 达人 / 优化建议） ──

  const targetCampaignColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'campaignId', label: '活动 ID', csvLabel: '活动 ID', sortValue: row => row.campaignId, cell: row => escapeHtml(row.campaignId == null ? '—' : String(row.campaignId)), exportValue: row => row.campaignId },
    {
      key: 'campaignName', label: '活动名称', csvLabel: '活动名称', sortValue: row => row.campaignName || '',
      cell: row => `<span class="conversion-item-name" title="${escapeHtml(row.campaignName || '')}">${escapeHtml(row.campaignName || '—')}</span>`,
      exportValue: row => row.campaignName,
    },
    { key: 'campaignStatus', label: '活动状态', csvLabel: '活动状态', sortValue: row => row.campaignStatus || '', cell: row => `<span class="content-src">${escapeHtml(row.campaignStatus || '—')}</span>`, exportValue: row => row.campaignStatus },
    { key: 'campaignSource', label: '活动来源', csvLabel: '活动来源', sortValue: row => row.campaignSource || '', cell: row => escapeHtml(row.campaignSource || '—'), exportValue: row => row.campaignSource },
    { key: 'periodStartTime', label: '活动开始', csvLabel: '活动开始', sortValue: row => row.periodStartTime || '', cell: row => escapeHtml(formatPeriodTime(row.periodStartTime)), exportValue: row => row.periodStartTime },
    { key: 'periodEndTime', label: '活动结束', csvLabel: '活动结束', sortValue: row => row.periodEndTime || '', cell: row => escapeHtml(formatPeriodTime(row.periodEndTime)), exportValue: row => row.periodEndTime },
    { key: 'affiliateCount', label: '达人数', num: true, sortValue: row => row.affiliateCount, cell: row => escapeHtml(formatNumber(row.affiliateCount)), exportValue: row => row.affiliateCount },
    { key: 'itemCount', label: '商品数', num: true, sortValue: row => row.itemCount, cell: row => escapeHtml(formatNumber(row.itemCount)), exportValue: row => row.itemCount },
    { key: 'minRate', label: '最低佣金率', num: true, csvLabel: '最低佣金率', sortValue: row => row.minRate, cell: row => escapeHtml(formatRatePercent(row.minRate)), exportValue: row => row.minRate },
    { key: 'maxRate', label: '最高佣金率', num: true, csvLabel: '最高佣金率', sortValue: row => row.maxRate, cell: row => escapeHtml(formatRatePercent(row.maxRate)), exportValue: row => row.maxRate },
    { key: 'lastEditor', label: '最后编辑人', csvLabel: '最后编辑人', sortValue: row => row.lastEditor || '', cell: row => escapeHtml(row.lastEditor || '—'), exportValue: row => row.lastEditor },
    { key: 'lastEditTime', label: '最后编辑时间', csvLabel: '最后编辑时间', sortValue: row => row.lastEditTime || '', cell: row => escapeHtml(formatPeriodTime(row.lastEditTime)), exportValue: row => row.lastEditTime },
    { key: 'isSetBudget', label: '设置预算', csvLabel: '设置预算', sortValue: row => (row.isSetBudget == null ? '' : String(row.isSetBudget)), cell: row => boolCell(row.isSetBudget), exportValue: row => boolLabel(row.isSetBudget) },
    { key: 'budget', label: '预算', num: true, group: 'money', sortValue: row => row.budget, cell: row => moneyCell(row.budget, rowCurrency(row), row.budgetCny), exportValue: row => row.budget },
    { key: 'budgetCny', label: '预算折人民币', visible: false, csvLabel: '预算折人民币', exportValue: row => row.budgetCny },
    { key: 'budgetCost', label: '已花费', num: true, group: 'money', sortValue: row => row.budgetCost, cell: row => moneyCell(row.budgetCost, rowCurrency(row), row.budgetCostCny), exportValue: row => row.budgetCost },
    { key: 'budgetCostCny', label: '已花费折人民币', visible: false, csvLabel: '已花费折人民币', exportValue: row => row.budgetCostCny },
    {
      key: 'sellerMessage', label: '卖家留言', csvLabel: '卖家留言', sortValue: row => row.sellerMessage || '',
      cell: row => {
        const text = row.sellerMessage || '';
        const short = text.length > 60 ? `${text.slice(0, 60)}…` : text;
        return text ? `<span title="${escapeHtml(text)}">${escapeHtml(short)}</span>` : escapeHtml('—');
      },
      exportValue: row => row.sellerMessage,
    },
    { key: 'pendingTerminatedTime', label: '待终止时间', csvLabel: '待终止时间', sortValue: row => row.pendingTerminatedTime || '', cell: row => escapeHtml(formatPeriodTime(row.pendingTerminatedTime)), exportValue: row => row.pendingTerminatedTime },
    {
      key: 'settingsStatus', label: '设置同步', csvLabel: '设置同步状态',
      sortValue: row => row.settingsStatus || '',
      cell: row => {
        const label = settingsStatusLabel(row.settingsStatus);
        const error = row.settingsError ? `<small class="content-sub" title="${escapeHtml(row.settingsError)}">${escapeHtml(settingsStatusLabel(row.settingsStatus))}</small>` : '';
        return `<span class="content-src">${escapeHtml(label)}</span>${row.settingsStatus === 'failed' || row.settingsStatus === 'unsupported' ? `<small class="content-sub" title="${escapeHtml(row.settingsError || '')}">${escapeHtml((row.settingsError || '').slice(0, 80))}</small>` : error ? '' : ''}`;
      },
      exportValue: row => settingsStatusLabel(row.settingsStatus),
    },
    { key: 'settingsSyncedAt', label: '设置同步时间', csvLabel: '设置同步时间', sortValue: row => row.settingsSyncedAt || '', cell: row => escapeHtml(formatDateTime(row.settingsSyncedAt)), exportValue: row => row.settingsSyncedAt },
    { key: 'syncedAt', label: '列表同步时间', visible: false, csvLabel: '列表同步时间', exportValue: row => row.syncedAt },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
  ];

  const targetCampaignItemColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'campaignId', label: '活动 ID', csvLabel: '活动 ID', sortValue: row => row.campaignId, cell: row => escapeHtml(row.campaignId == null ? '—' : String(row.campaignId)), exportValue: row => row.campaignId },
    { key: 'campaignName', label: '活动名称', csvLabel: '活动名称', sortValue: row => row.campaignName || '', cell: row => `<span class="conversion-item-name" title="${escapeHtml(row.campaignName || '')}">${escapeHtml(row.campaignName || '—')}</span>`, exportValue: row => row.campaignName },
    { key: 'campaignStatus', label: '活动状态', csvLabel: '活动状态', sortValue: row => row.campaignStatus || '', cell: row => escapeHtml(row.campaignStatus || '—'), exportValue: row => row.campaignStatus },
    { key: 'itemId', label: '商品 ID', csvLabel: '商品 ID', sortValue: row => row.itemId, cell: row => escapeHtml(row.itemId == null ? '—' : String(row.itemId)), exportValue: row => row.itemId },
    {
      key: 'itemName', label: '商品', csvLabel: '商品', sortValue: row => row.itemName || '',
      cell: row => itemNameCell(row),
      exportValue: row => row.itemName,
    },
    { key: 'rate', label: '佣金率', num: true, csvLabel: '佣金率', sortValue: row => row.rate, cell: row => escapeHtml(formatRatePercent(row.rate)), exportValue: row => row.rate },
    { key: 'maxCommissionRateCurrentDay', label: '当日最高佣金率', num: true, csvLabel: '当日最高佣金率', sortValue: row => row.maxCommissionRateCurrentDay, cell: row => escapeHtml(formatRatePercent(row.maxCommissionRateCurrentDay)), exportValue: row => row.maxCommissionRateCurrentDay },
    {
      key: 'commissionProtectionList', label: '佣金保护名单', num: true, csvLabel: '佣金保护名单',
      sortValue: row => (Array.isArray(row.commissionProtectionList) ? row.commissionProtectionList.length : 0),
      cell: row => {
        const title = protectionTitle(row.commissionProtectionList);
        return `<span${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(protectionCount(row.commissionProtectionList))}</span>`;
      },
      exportValue: row => { try { return JSON.stringify(row.commissionProtectionList || []); } catch (error) { return ''; } },
    },
    { key: 'syncedAt', label: '同步时间', visible: false, csvLabel: '同步时间', exportValue: row => row.syncedAt },
  ];

  const targetCampaignAffiliateColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'campaignId', label: '活动 ID', csvLabel: '活动 ID', sortValue: row => row.campaignId, cell: row => escapeHtml(row.campaignId == null ? '—' : String(row.campaignId)), exportValue: row => row.campaignId },
    { key: 'campaignName', label: '活动名称', csvLabel: '活动名称', sortValue: row => row.campaignName || '', cell: row => `<span class="conversion-item-name" title="${escapeHtml(row.campaignName || '')}">${escapeHtml(row.campaignName || '—')}</span>`, exportValue: row => row.campaignName },
    { key: 'campaignStatus', label: '活动状态', csvLabel: '活动状态', sortValue: row => row.campaignStatus || '', cell: row => escapeHtml(row.campaignStatus || '—'), exportValue: row => row.campaignStatus },
    { key: 'affiliateId', label: '达人 ID', csvLabel: '达人 ID', sortValue: row => row.affiliateId, cell: row => escapeHtml(row.affiliateId == null ? '—' : String(row.affiliateId)), exportValue: row => row.affiliateId },
    {
      key: 'affiliateName', label: '达人', csvLabel: '达人', sortValue: row => row.affiliateName || row.userName || '',
      cell: row => `<span class="affiliate-content-cell">${avatarHtml(row)}<span class="affiliate-content-main"><strong>${escapeHtml(row.affiliateName || row.userName || `达人 ${row.affiliateId || ''}`)}</strong>${row.userName ? `<small class="content-sub">@${escapeHtml(row.userName)}</small>` : ''}</span></span>`,
      exportValue: row => row.affiliateName || row.userName,
    },
    { key: 'userName', label: '用户名', visible: false, csvLabel: '用户名', exportValue: row => row.userName },
    {
      key: 'socialMedias', label: '社媒', csvLabel: '社媒',
      sortValue: row => profileSocialText(row, true),
      cell: row => {
        const text = profileSocialText(row);
        const title = jsonTitle(row.socialMedias);
        return `<span${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(text)}</span>`;
      },
      exportValue: row => profileSocialText(row),
    },
    { key: 'source', label: '档案来源', csvLabel: '档案来源', sortValue: row => profileSourceLabel(row), cell: row => escapeHtml(profileSourceLabel(row)), exportValue: row => profileSourceLabel(row) },
    { key: 'syncedAt', label: '同步时间', visible: false, csvLabel: '同步时间', exportValue: row => row.syncedAt },
  ];

  const shopSettingColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'autoAddIsOpen', label: '自动新增商品', csvLabel: '自动新增商品', sortValue: row => (row.autoAddIsOpen == null ? '' : String(row.autoAddIsOpen)), cell: row => boolCell(row.autoAddIsOpen), exportValue: row => boolLabel(row.autoAddIsOpen) },
    { key: 'autoAddCommissionRate', label: '默认佣金率', num: true, csvLabel: '默认佣金率', sortValue: row => row.autoAddCommissionRate, cell: row => escapeHtml(formatRatePercent(row.autoAddCommissionRate)), exportValue: row => row.autoAddCommissionRate },
    { key: 'suggestedMinRate', label: '建议最低佣金率', num: true, csvLabel: '建议最低佣金率', sortValue: row => row.suggestedMinRate, cell: row => escapeHtml(formatRatePercent(row.suggestedMinRate)), exportValue: row => row.suggestedMinRate },
    { key: 'suggestedMaxRate', label: '建议最高佣金率', num: true, csvLabel: '建议最高佣金率', sortValue: row => row.suggestedMaxRate, cell: row => escapeHtml(formatRatePercent(row.suggestedMaxRate)), exportValue: row => row.suggestedMaxRate },
    { key: 'managedAffiliateCount', label: '已管理达人数', num: true, csvLabel: '已管理达人数', sortValue: row => row.managedAffiliateCount, cell: row => escapeHtml(formatNumber(row.managedAffiliateCount)), exportValue: row => row.managedAffiliateCount },
    { key: 'syncedAt', label: '同步时间', csvLabel: '同步时间', sortValue: row => row.syncedAt || '', cell: row => escapeHtml(formatDateTime(row.syncedAt)), exportValue: row => row.syncedAt },
  ];

  const notAddedProductColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'itemId', label: '商品 ID', csvLabel: '商品 ID', sortValue: row => row.itemId, cell: row => escapeHtml(row.itemId == null ? '—' : String(row.itemId)), exportValue: row => row.itemId },
    {
      key: 'itemName', label: '商品', csvLabel: '商品', sortValue: row => row.itemName || '',
      cell: row => itemNameCell(row),
      exportValue: row => row.itemName,
    },
    { key: 'sales', label: '销量', num: true, csvLabel: '销量', sortValue: row => row.sales, cell: row => escapeHtml(formatNumber(row.sales)), exportValue: row => row.sales },
    { key: 'displayPriceNum', label: '展示价', num: true, group: 'money', csvLabel: '展示价', sortValue: row => row.displayPriceNum, cell: row => moneyCell(row.displayPriceNum, rowCurrency(row), row.displayPriceNumCny), exportValue: row => row.displayPriceNum },
    { key: 'displayPriceNumCny', label: '展示价折人民币', visible: false, csvLabel: '展示价折人民币', exportValue: row => row.displayPriceNumCny },
    { key: 'stock', label: '库存', num: true, sortValue: row => row.stock, cell: row => escapeHtml(formatNumber(row.stock)), exportValue: row => row.stock },
    { key: 'isInBlacklist', label: '黑名单', csvLabel: '黑名单', sortValue: row => (row.isInBlacklist == null ? '' : String(row.isInBlacklist)), cell: row => boolCell(row.isInBlacklist), exportValue: row => boolLabel(row.isInBlacklist) },
    { key: 'withOpenCampaign', label: '已有开放推广活动', csvLabel: '已有开放推广活动', sortValue: row => (row.withOpenCampaign == null ? '' : String(row.withOpenCampaign)), cell: row => boolCell(row.withOpenCampaign), exportValue: row => boolLabel(row.withOpenCampaign) },
    { key: 'syncedAt', label: '同步时间', visible: false, csvLabel: '同步时间', exportValue: row => row.syncedAt },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
  ];

  const targetedAddableColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'itemId', label: '商品 ID', csvLabel: '商品 ID', sortValue: row => row.itemId, cell: row => escapeHtml(row.itemId == null ? '—' : String(row.itemId)), exportValue: row => row.itemId },
    {
      key: 'itemName', label: '商品', csvLabel: '商品', sortValue: row => row.itemName || '',
      cell: row => itemNameCell(row),
      exportValue: row => row.itemName,
    },
    { key: 'sales', label: '销量', num: true, csvLabel: '销量', sortValue: row => row.sales, cell: row => escapeHtml(formatNumber(row.sales)), exportValue: row => row.sales },
    { key: 'displayPriceNum', label: '展示价', num: true, group: 'money', csvLabel: '展示价', sortValue: row => row.displayPriceNum, cell: row => moneyCell(row.displayPriceNum, rowCurrency(row), row.displayPriceNumCny), exportValue: row => row.displayPriceNum },
    { key: 'displayPriceNumCny', label: '展示价折人民币', visible: false, csvLabel: '展示价折人民币', exportValue: row => row.displayPriceNumCny },
    { key: 'stock', label: '库存', num: true, sortValue: row => row.stock, cell: row => escapeHtml(formatNumber(row.stock)), exportValue: row => row.stock },
    { key: 'isInBlacklist', label: '黑名单', csvLabel: '黑名单', sortValue: row => (row.isInBlacklist == null ? '' : String(row.isInBlacklist)), cell: row => boolCell(row.isInBlacklist), exportValue: row => boolLabel(row.isInBlacklist) },
    { key: 'syncedAt', label: '同步时间', visible: false, csvLabel: '同步时间', exportValue: row => row.syncedAt },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
  ];

  const profileColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'affiliateId', label: '达人 ID', csvLabel: '达人 ID', sortValue: row => row.affiliateId, cell: row => escapeHtml(row.affiliateId == null ? '—' : String(row.affiliateId)), exportValue: row => row.affiliateId },
    {
      key: 'affiliateName', label: '达人', csvLabel: '达人', sortValue: row => row.affiliateName || row.userName || '',
      cell: row => `<span class="affiliate-content-cell">${avatarHtml(row)}<span class="affiliate-content-main"><strong>${escapeHtml(row.affiliateName || row.userName || `达人 ${row.affiliateId || ''}`)}</strong>${row.userName ? `<small class="content-sub">@${escapeHtml(row.userName)}</small>` : ''}</span></span>`,
      exportValue: row => row.affiliateName || row.userName,
    },
    { key: 'userName', label: '用户名', visible: false, csvLabel: '用户名', exportValue: row => row.userName },
    { key: 'source', label: '来源', csvLabel: '来源', sortValue: row => profileSourceLabel(row), cell: row => `<span class="content-src">${escapeHtml(profileSourceLabel(row))}</span>`, exportValue: row => profileSourceLabel(row) },
    {
      key: 'popularSocialMedia', label: '热门社媒', csvLabel: '热门社媒',
      sortValue: row => profilePopularSocialText(row),
      cell: row => {
        const title = jsonTitle(row.popularSocialMedia);
        return `<span${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(profilePopularSocialText(row))}</span>`;
      },
      exportValue: row => profilePopularSocialText(row),
    },
    {
      key: 'socialMedias', label: '社媒账号', csvLabel: '社媒账号',
      sortValue: row => profileSocialText(row, true),
      cell: row => {
        const text = profileSocialText(row);
        const title = jsonTitle(row.socialMedias);
        const short = text.length > 200 ? `${text.slice(0, 200)}…` : text;
        return `<span${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(short)}</span>`;
      },
      exportValue: row => profileSocialText(row),
    },
    { key: 'totalClick', label: '近30天点击', num: true, csvLabel: '近30天点击', sortValue: row => row.totalClick, cell: row => escapeHtml(formatNumber(row.totalClick)), exportValue: row => row.totalClick },
    { key: 'orderRange', label: '订单区间', csvLabel: '订单区间', sortValue: row => row.orderRangeMax, cell: row => escapeHtml(rangeLabel(row.orderRangeMin, row.orderRangeMax)), exportValue: row => rangeLabel(row.orderRangeMin, row.orderRangeMax) },
    { key: 'gmvRange', label: 'GMV 区间', csvLabel: 'GMV 区间', sortValue: row => row.gmvRangeMax, cell: row => escapeHtml(rangeLabel(row.gmvRangeMin, row.gmvRangeMax)), exportValue: row => rangeLabel(row.gmvRangeMin, row.gmvRangeMax) },
    { key: 'isOrangeTickKol', label: '橙标达人', csvLabel: '橙标达人', sortValue: row => (row.isOrangeTickKol == null ? '' : String(row.isOrangeTickKol)), cell: row => boolCell(row.isOrangeTickKol), exportValue: row => boolLabel(row.isOrangeTickKol) },
    { key: 'isGoodFulfillment', label: '履约良好', csvLabel: '履约良好', sortValue: row => (row.isGoodFulfillment == null ? '' : String(row.isGoodFulfillment)), cell: row => boolCell(row.isGoodFulfillment), exportValue: row => boolLabel(row.isGoodFulfillment) },
    {
      key: 'promoteCategoryIds', label: '擅长类目', csvLabel: '擅长类目',
      sortValue: row => profileCategoriesText(row),
      cell: row => {
        const text = profileCategoriesText(row);
        const title = jsonTitle(row.promoteCategoryIds);
        return `<span${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(text)}</span>`;
      },
      exportValue: row => profileCategoriesText(row),
    },
    {
      key: 'topPopularContents', label: '热门内容', csvLabel: '热门内容',
      sortValue: row => (Array.isArray(row.topPopularContents) ? row.topPopularContents.length : 0),
      cell: row => {
        const text = profileContentsText(row);
        const title = jsonTitle(row.topPopularContents);
        const links = profileContentLinks(row);
        const short = text.length > 180 ? `${text.slice(0, 180)}…` : text;
        return `<span${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(short)}</span>${links ? `<small class="content-sub">${links}</small>` : ''}`;
      },
      exportValue: row => profileContentsText(row),
    },
    {
      key: 'topSellingProducts', label: '热销商品 ID', csvLabel: '热销商品 ID',
      sortValue: row => profileSellingProductsText(row),
      cell: row => {
        const text = profileSellingProductsText(row);
        const title = jsonTitle(row.topSellingProducts);
        return `<span${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(text)}</span>`;
      },
      exportValue: row => profileSellingProductsText(row),
    },
    { key: 'profileSyncedAt', label: '档案同步时间', csvLabel: '档案同步时间', sortValue: row => row.profileSyncedAt || '', cell: row => escapeHtml(formatDateTime(row.profileSyncedAt)), exportValue: row => row.profileSyncedAt },
  ];

  const optimizationSuggestionColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'filterKey', label: '优化类型', csvLabel: '优化类型', sortValue: row => row.filterKey || '', cell: row => `<span class="content-src">${escapeHtml(optimizationFilterLabel(row.filterKey))}</span>`, exportValue: row => optimizationFilterLabel(row.filterKey) },
    { key: 'itemId', label: '商品 ID', csvLabel: '商品 ID', sortValue: row => row.itemId, cell: row => escapeHtml(row.itemId == null ? '—' : String(row.itemId)), exportValue: row => row.itemId },
    {
      key: 'itemName', label: '商品', csvLabel: '商品', sortValue: row => row.itemName || '',
      cell: row => itemNameCell(row),
      exportValue: row => row.itemName,
    },
    {
      key: 'rcmdReason', label: '建议原因', csvLabel: '建议原因',
      sortValue: row => optimizationReasonsText(row),
      cell: row => {
        const title = jsonTitle(row.rcmdReason);
        return `<span${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(optimizationReasonsText(row))}</span>`;
      },
      exportValue: row => optimizationReasonsText(row),
    },
    { key: 'campaignId', label: '活动 ID', csvLabel: '活动 ID', sortValue: row => row.campaignId, cell: row => escapeHtml(row.campaignId == null ? '—' : String(row.campaignId)), exportValue: row => row.campaignId },
    { key: 'commissionRate', label: '当前佣金率', num: true, csvLabel: '当前佣金率', sortValue: row => row.commissionRate, cell: row => escapeHtml(formatRatePercent(row.commissionRate)), exportValue: row => row.commissionRate },
    { key: 'periodStartTime', label: '活动开始', csvLabel: '活动开始', sortValue: row => row.periodStartTime || '', cell: row => escapeHtml(formatPeriodTime(row.periodStartTime)), exportValue: row => row.periodStartTime },
    { key: 'periodEndTime', label: '活动结束', csvLabel: '活动结束', sortValue: row => row.periodEndTime || '', cell: row => escapeHtml(formatPeriodTime(row.periodEndTime)), exportValue: row => row.periodEndTime },
    { key: 'affiliateCount', label: '达人数', num: true, csvLabel: '达人数', sortValue: row => row.affiliateCount, cell: row => escapeHtml(formatNumber(row.affiliateCount)), exportValue: row => row.affiliateCount },
    { key: 'itemSold', label: '销量', num: true, csvLabel: '销量', sortValue: row => row.itemSold, cell: row => escapeHtml(formatNumber(row.itemSold)), exportValue: row => row.itemSold },
    { key: 'campaignStatus', label: '活动状态', csvLabel: '活动状态', sortValue: row => row.campaignStatus || '', cell: row => escapeHtml(row.campaignStatus || '—'), exportValue: row => row.campaignStatus },
    { key: 'l2CategoryOrderCount', label: '二级类目30天订单', num: true, csvLabel: '二级类目30天订单', sortValue: row => row.l2CategoryOrderCount, cell: row => escapeHtml(formatNumber(row.l2CategoryOrderCount)), exportValue: row => row.l2CategoryOrderCount },
    { key: 'suggestMinRate', label: '建议最低佣金率', num: true, csvLabel: '建议最低佣金率', sortValue: row => row.suggestMinRate, cell: row => escapeHtml(formatRatePercent(row.suggestMinRate)), exportValue: row => row.suggestMinRate },
    { key: 'suggestMaxRate', label: '建议最高佣金率', num: true, csvLabel: '建议最高佣金率', sortValue: row => row.suggestMaxRate, cell: row => escapeHtml(formatRatePercent(row.suggestMaxRate)), exportValue: row => row.suggestMaxRate },
    { key: 'prefillRate', label: '预填佣金率', num: true, csvLabel: '预填佣金率', sortValue: row => row.prefillRate, cell: row => escapeHtml(formatRatePercent(row.prefillRate)), exportValue: row => row.prefillRate },
    { key: 'prefillSubsidyRate', label: '预填补贴佣金率', num: true, csvLabel: '预填补贴佣金率', sortValue: row => row.prefillSubsidyRate, cell: row => escapeHtml(formatRatePercent(row.prefillSubsidyRate)), exportValue: row => row.prefillSubsidyRate },
    { key: 'displayPriceNum', label: '展示价', num: true, group: 'money', csvLabel: '展示价', sortValue: row => row.displayPriceNum, cell: row => moneyCell(row.displayPriceNum, rowCurrency(row), row.displayPriceNumCny), exportValue: row => row.displayPriceNum },
    { key: 'displayPriceNumCny', label: '展示价折人民币', visible: false, csvLabel: '展示价折人民币', exportValue: row => row.displayPriceNumCny },
    { key: 'hasSubsidyData', label: '有补贴数据', csvLabel: '有补贴数据', sortValue: row => (row.hasSubsidyData == null ? '' : String(row.hasSubsidyData)), cell: row => boolCell(row.hasSubsidyData), exportValue: row => boolLabel(row.hasSubsidyData) },
    { key: 'syncedAt', label: '同步时间', visible: false, csvLabel: '同步时间', exportValue: row => row.syncedAt },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
  ];

  const suggestedRateColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', sortValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)), exportValue: row => shopTitle(row.shopId) },
    { key: 'itemId', label: '商品 ID', csvLabel: '商品 ID', sortValue: row => row.itemId, cell: row => escapeHtml(row.itemId == null ? '—' : String(row.itemId)), exportValue: row => row.itemId },
    {
      key: 'itemName', label: '商品', csvLabel: '商品', sortValue: row => row.itemName || '',
      cell: row => itemNameCell(row),
      exportValue: row => row.itemName,
    },
    { key: 'minRate', label: '建议最低佣金率', num: true, csvLabel: '建议最低佣金率', sortValue: row => row.minRate, cell: row => escapeHtml(formatRatePercent(row.minRate)), exportValue: row => row.minRate },
    { key: 'maxRate', label: '建议最高佣金率', num: true, csvLabel: '建议最高佣金率', sortValue: row => row.maxRate, cell: row => escapeHtml(formatRatePercent(row.maxRate)), exportValue: row => row.maxRate },
    { key: 'syncedAt', label: '同步时间', csvLabel: '同步时间', sortValue: row => row.syncedAt || '', cell: row => escapeHtml(formatDateTime(row.syncedAt)), exportValue: row => row.syncedAt },
  ];

  // ── 联盟营销 · 订单级转化明细（AMS get_conversion_report） ─────

  function conversionItemsCell(row) {
    const items = Array.isArray(row.items) ? row.items : [];
    if (!items.length) return '—';
    const orderSn = row.orderSn == null ? '' : String(row.orderSn);
    const shopId = row.shopId == null ? '' : String(row.shopId);
    return `<button type="button" class="conversion-items-trigger" data-conversion-items="${escapeHtml(orderSn)}" data-conversion-shop="${escapeHtml(shopId)}" title="点击弹窗查看该订单的商品明细">${formatNumber(items.length)} 件商品</button>`;
  }

  // ── 联盟营销 · 转化订单商品明细弹窗 ──────────────────────────────
  //
  // ★ 商品明细字段多（单价 / 成交 / 退款 / 品牌佣金 / 达人佣金 / MCN 佣金 /
  //   服务费 / 活动 / 类目），塞在表格单元格里展开会把行高撑爆、与相邻列挤在
  //   一起；改为点「N 件商品」弹出独立弹窗，按商品逐行列表格展示。
  function closeConversionItems() {
    const modal = document.querySelector('#conversionItemsModal');
    if (modal) modal.classList.add('hidden');
  }

  function conversionItemMetaText(item) {
    const meta = [];
    if (item.itemId) meta.push(`item ${item.itemId}`);
    if (item.modelId) meta.push(`model ${item.modelId}`);
    if (item.promotionId) meta.push(`promo ${item.promotionId}`);
    if (item.attrCampaignId) meta.push(`活动 ${item.attrCampaignId}`);
    const category = [item.l1CategoryId, item.l2CategoryId, item.l3CategoryId].filter(Boolean).join('/');
    if (category) meta.push(`类目 ${category}`);
    return meta.join(' · ');
  }

  function conversionItemRate(rate) {
    return rate ? `<small class="conversion-items-rate">${escapeHtml(String(rate))}</small>` : '';
  }

  function conversionItemRowHtml(item, currency) {
    const name = item.itemName || `商品 ${item.itemId || ''}`.trim();
    const meta = conversionItemMetaText(item);
    return `<tr>
      <td class="conversion-items-name"><div class="product-cell product-cell-top">${productThumb(item)}<div class="conversion-items-name-main"><strong title="${escapeHtml(name)}">${escapeHtml(name)}</strong>${meta ? `<small>${escapeHtml(meta)}</small>` : ''}</div></div></td>
      <td class="num">${escapeHtml(formatNumber(item.qty))}</td>
      <td class="num">${moneyCell(item.price, currency, item.priceCny)}</td>
      <td class="num">${moneyCell(item.purchaseValue, currency, item.purchaseValueCny)}</td>
      <td class="num">${moneyCell(item.refundAmount, currency, item.refundAmountCny)}</td>
      <td class="num">${moneyCell(item.brandCommission, currency, item.brandCommissionCny)}</td>
      <td class="num">${moneyCell(item.commissionToAffiliate, currency, item.commissionToAffiliateCny)}${conversionItemRate(item.affiliateCommissionRate)}</td>
      <td class="num">${moneyCell(item.commissionToMcn, currency, item.commissionToMcnCny)}${conversionItemRate(item.mcnCommissionRate)}</td>
      <td class="num">${moneyCell(item.serviceFee, currency, item.serviceFeeCny)}${conversionItemRate(item.serviceFeeRate)}</td>
      <td class="conversion-items-campaign">${escapeHtml(item.sellerCampaignType || '—')}</td>
    </tr>`;
  }

  function openConversionItems(trigger) {
    const modal = document.querySelector('#conversionItemsModal');
    if (!modal) return;
    const orderSn = historyAttribute(trigger, 'data-conversion-items');
    const shopId = historyAttribute(trigger, 'data-conversion-shop');
    const row = (conversionState.rows || []).find(candidate => String(candidate.orderSn == null ? '' : candidate.orderSn) === orderSn
      && String(candidate.shopId == null ? '' : candidate.shopId) === shopId);
    if (!row) return;
    const items = Array.isArray(row.items) ? row.items : [];
    const currency = rowCurrency(row);
    const title = document.querySelector('#conversionItemsModalTitle');
    const sub = document.querySelector('#conversionItemsModalSub');
    const body = document.querySelector('#conversionItemsModalBody');
    if (title) title.textContent = `商品明细（${formatNumber(items.length)} 件商品）`;
    if (sub) {
      const parts = [];
      if (row.orderSn) parts.push(`订单 ${row.orderSn}`);
      parts.push(shopTitle(row.shopId));
      if (row.eventDate) parts.push(row.eventDate);
      const affiliate = row.affiliateName || row.affiliateUsername || row.affiliateId;
      if (affiliate) parts.push(`达人 ${affiliate}`);
      sub.textContent = parts.join(' · ');
    }
    if (body) {
      if (!items.length) {
        body.innerHTML = '<p class="empty">这笔订单暂无商品明细。</p>';
      } else {
        const rowsHtml = items.map(item => conversionItemRowHtml(item, currency)).join('');
        const totalQty = items.reduce((sum, item) => sum + (Number.isFinite(Number(item.qty)) ? Number(item.qty) : 0), 0);
        body.innerHTML = `<div class="table-wrap"><table class="conversion-items-table">
          <colgroup>
            <col class="col-name">
            <col class="col-qty">
            <col class="col-money">
            <col class="col-money">
            <col class="col-money">
            <col class="col-money">
            <col class="col-money">
            <col class="col-money">
            <col class="col-money">
            <col class="col-campaign">
          </colgroup>
          <thead><tr>
            <th scope="col">商品</th>
            <th scope="col" class="num">数量</th>
            <th scope="col" class="num">单价</th>
            <th scope="col" class="num">成交金额</th>
            <th scope="col" class="num">退款</th>
            <th scope="col" class="num">品牌佣金</th>
            <th scope="col" class="num">达人佣金</th>
            <th scope="col" class="num">MCN 佣金</th>
            <th scope="col" class="num">服务费</th>
            <th scope="col">活动类型</th>
          </tr></thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot><tr>
            <td class="conversion-items-name conversion-items-total-label">合计（${formatNumber(items.length)} 件商品）</td>
            <td class="num">${escapeHtml(formatNumber(totalQty))}</td>
            <td class="num">—</td>
            <td class="num">${moneyCell(row.purchaseValue, currency, row.purchaseValueCny)}</td>
            <td class="num">${moneyCell(row.refundAmount, currency, row.refundAmountCny)}</td>
            <td class="num">${moneyCell(row.brandCommission, currency, row.brandCommissionCny)}</td>
            <td class="num">${moneyCell(row.affiliateCommission, currency, row.affiliateCommissionCny)}</td>
            <td class="num">${moneyCell(row.mcnCommission, currency, row.mcnCommissionCny)}</td>
            <td class="num">${moneyCell(row.serviceFee, currency, row.serviceFeeCny)}</td>
            <td>—</td>
          </tr></tfoot>
        </table></div>`;
      }
    }
    modal.classList.remove('hidden');
  }

  let conversionItemsBound = false;
  function bindConversionItems() {
    if (conversionItemsBound) return;
    conversionItemsBound = true;
    if (typeof document.addEventListener !== 'function') return;
    document.addEventListener('click', event => {
      const target = event && event.target && typeof event.target.closest === 'function' ? event.target : null;
      if (!target) return;
      const trigger = target.closest('[data-conversion-items]');
      if (trigger) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        openConversionItems(trigger);
        return;
      }
      if (target.closest('[data-conversion-items-close]')) {
        closeConversionItems();
        return;
      }
      const modal = document.querySelector('#conversionItemsModal');
      if (modal && target === modal) closeConversionItems();
    });
    document.addEventListener('keydown', event => {
      if (event && event.key === 'Escape') closeConversionItems();
    });
  }

  function conversionItemText(item) {
    const facts = [
      item.itemName || item.itemId || '',
      `数量${item.qty == null ? '' : `×${item.qty}`}`,
      item.price == null ? '' : `单价${item.price}`,
      item.purchaseValue == null ? '' : `成交${item.purchaseValue}`,
      item.refundAmount == null ? '' : `退款${item.refundAmount}`,
      item.brandCommission == null ? '' : `品牌佣金${item.brandCommission}`,
      item.commissionToAffiliate == null ? '' : `达人佣金${item.commissionToAffiliate}${item.affiliateCommissionRate ? `(${item.affiliateCommissionRate})` : ''}`,
      item.commissionToMcn == null ? '' : `MCN佣金${item.commissionToMcn}${item.mcnCommissionRate ? `(${item.mcnCommissionRate})` : ''}`,
      item.serviceFee == null ? '' : `服务费${item.serviceFee}${item.serviceFeeRate ? `(${item.serviceFeeRate})` : ''}`,
      item.sellerCampaignType || '',
    ].filter(Boolean);
    return facts.join(' ');
  }

  const conversionColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', exportValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)) },
    { key: 'eventDate', label: '日期', exportValue: row => row.eventDate, cell: row => escapeHtml(row.eventDate || '—') },
    {
      key: 'orderSn', label: '订单号', exportValue: row => row.orderSn,
      cell: row => `<span class="conversion-order-sn" title="${escapeHtml(row.orderSn || '')}">${escapeHtml(row.orderSn || '—')}</span>`,
    },
    {
      key: 'affiliate', label: '达人', exportValue: row => [row.affiliateName, row.affiliateUsername, row.affiliateId].filter(Boolean).join(' / '),
      cell: row => {
        const name = row.affiliateName || row.affiliateUsername || row.affiliateId || '—';
        const sub = [];
        if (row.affiliateUsername) sub.push(`@${escapeHtml(String(row.affiliateUsername))}`);
        if (row.affiliateId) sub.push(`ID ${escapeHtml(String(row.affiliateId))}`);
        return `<strong>${escapeHtml(name)}</strong>${sub.length ? `<small class="content-sub">${sub.join(' · ')}</small>` : ''}`;
      },
    },
    { key: 'channel', label: '渠道', exportValue: row => channelLabel(row.channel), cell: row => escapeHtml(channelLabel(row.channel)) },
    { key: 'orderStatus', label: '订单状态', exportValue: row => row.orderStatus, cell: row => escapeHtml(row.orderStatus || '—') },
    { key: 'verifiedStatus', label: '核验状态', exportValue: row => row.verifiedStatus, cell: row => escapeHtml(row.verifiedStatus || '—') },
    { key: 'buyerStatus', label: '买家状态', exportValue: row => row.buyerStatus, cell: row => escapeHtml(row.buyerStatus || '—') },
    { key: 'orderType', label: '订单类型', exportValue: row => row.orderType, cell: row => escapeHtml(row.orderType || '—') },
    { key: 'brandCommission', label: '品牌佣金', num: true, exportValue: row => row.brandCommission, cell: row => moneyCell(row.brandCommission, rowCurrency(row), row.brandCommissionCny) },
    { key: 'placeOrderTime', label: '下单时间', exportValue: row => row.placeOrderTime, cell: row => escapeHtml(formatDateTime(row.placeOrderTime)) },
    { key: 'orderCompletedTime', label: '完成时间', exportValue: row => row.orderCompletedTime, cell: row => escapeHtml(formatDateTime(row.orderCompletedTime)) },
    { key: 'conversionCompletedTime', label: '转化完成时间', exportValue: row => row.conversionCompletedTime, cell: row => escapeHtml(formatDateTime(row.conversionCompletedTime)) },
    { key: 'linkedMcn', label: '关联 MCN', exportValue: row => row.linkedMcn, cell: row => escapeHtml(row.linkedMcn || '—') },
    { key: 'campaignPartner', label: '活动合作方', exportValue: row => row.campaignPartner, cell: row => escapeHtml(row.campaignPartner || '—') },
    { key: 'itemCount', label: '商品数', num: true, exportValue: row => row.itemCount, cell: row => escapeHtml(formatNumber(row.itemCount)) },
    { key: 'units', label: '件数', num: true, exportValue: row => row.units, cell: row => escapeHtml(formatNumber(row.units)) },
    { key: 'purchaseValue', label: '成交金额', num: true, exportValue: row => row.purchaseValue, cell: row => moneyCell(row.purchaseValue, rowCurrency(row), row.purchaseValueCny) },
    { key: 'refundAmount', label: '退款', num: true, exportValue: row => row.refundAmount, cell: row => moneyCell(row.refundAmount, rowCurrency(row), row.refundAmountCny) },
    { key: 'affiliateCommission', label: '达人佣金', num: true, exportValue: row => row.affiliateCommission, cell: row => moneyCell(row.affiliateCommission, rowCurrency(row), row.affiliateCommissionCny) },
    { key: 'mcnCommission', label: 'MCN 佣金', num: true, exportValue: row => row.mcnCommission, cell: row => moneyCell(row.mcnCommission, rowCurrency(row), row.mcnCommissionCny) },
    { key: 'serviceFee', label: '服务费', num: true, exportValue: row => row.serviceFee, cell: row => moneyCell(row.serviceFee, rowCurrency(row), row.serviceFeeCny) },
    {
      key: 'items', label: '商品明细', sortable: false,
      exportValue: row => (Array.isArray(row.items) ? row.items : []).map(conversionItemText).join(' | '),
      cell: row => conversionItemsCell(row),
    },
  ];

  // ── 联盟营销 · 月度结算对账明细（AMS get_validation_report） ─────
  //
  // ★ 一个订单可能拆成多行商品，按订单 × 商品行展开（line_no 序号）。
  //   行数多：服务端分页 + 搜索，首屏按账单月倒序；点账单行的「查看明细」可按账单过滤。

  const validationReportColumns = [
    COUNTRY_COLUMN,
    { key: 'shopId', label: '店铺', csvLabel: '店铺', exportValue: row => shopTitle(row.shopId), cell: row => escapeHtml(shopTitle(row.shopId)) },
    { key: 'validationMonth', label: '账单月', csvLabel: '账单月', exportValue: row => validationMonthLabel(row.validationMonth), cell: row => escapeHtml(validationMonthLabel(row.validationMonth)) },
    { key: 'validationId', label: '账单 ID', csvLabel: '账单 ID', exportValue: row => row.validationId, cell: row => `<span class="conversion-order-sn" title="${escapeHtml(row.validationId || '')}">${escapeHtml(row.validationId || '—')}</span>` },
    {
      key: 'orderSn', label: '订单号', csvLabel: '订单号', exportValue: row => row.orderSn,
      cell: row => `<span class="conversion-order-sn" title="${escapeHtml(row.orderSn || '')}">${escapeHtml(row.orderSn || '—')}</span>`,
    },
    { key: 'lineNo', label: '行号', num: true, csvLabel: '行号', exportValue: row => row.lineNo, cell: row => escapeHtml(formatNumber(row.lineNo)) },
    { key: 'verifiedStatus', label: '核验状态', csvLabel: '核验状态', exportValue: row => row.verifiedStatus, cell: row => escapeHtml(row.verifiedStatus || '—') },
    { key: 'orderStatus', label: '订单状态', csvLabel: '订单状态', exportValue: row => row.orderStatus, cell: row => escapeHtml(row.orderStatus || '—') },
    { key: 'buyerStatus', label: '买家状态', csvLabel: '买家状态', exportValue: row => row.buyerStatus, cell: row => escapeHtml(row.buyerStatus || '—') },
    { key: 'orderType', label: '订单类型', csvLabel: '订单类型', exportValue: row => row.orderType, cell: row => escapeHtml(row.orderType || '—') },
    { key: 'placeOrderTime', label: '下单时间', csvLabel: '下单时间', exportValue: row => row.placeOrderTime, cell: row => escapeHtml(formatDateTime(row.placeOrderTime)) },
    { key: 'orderCompletedTime', label: '完成时间', csvLabel: '完成时间', exportValue: row => row.orderCompletedTime, cell: row => escapeHtml(formatDateTime(row.orderCompletedTime)) },
    { key: 'conversionCompletedTime', label: '转化完成时间', csvLabel: '转化完成时间', exportValue: row => row.conversionCompletedTime, cell: row => escapeHtml(formatDateTime(row.conversionCompletedTime)) },
    {
      key: 'affiliate', label: '达人', csvLabel: '达人',
      exportValue: row => [row.affiliateName, row.affiliateUsername, row.affiliateId].filter(Boolean).join(' / '),
      cell: row => {
        const name = row.affiliateName || row.affiliateUsername || row.affiliateId || '—';
        const sub = [];
        if (row.affiliateUsername) sub.push(`@${escapeHtml(String(row.affiliateUsername))}`);
        if (row.affiliateId) sub.push(`ID ${escapeHtml(String(row.affiliateId))}`);
        return `<strong>${escapeHtml(name)}</strong>${sub.length ? `<small class="content-sub">${sub.join(' · ')}</small>` : ''}`;
      },
    },
    { key: 'channel', label: '渠道', csvLabel: '渠道', exportValue: row => channelLabel(row.channel), cell: row => escapeHtml(channelLabel(row.channel)) },
    { key: 'linkedMcn', label: '关联 MCN', csvLabel: '关联 MCN', exportValue: row => row.linkedMcn, cell: row => escapeHtml(row.linkedMcn || '—') },
    { key: 'campaignPartner', label: '活动合作方', csvLabel: '活动合作方', exportValue: row => row.campaignPartner, cell: row => escapeHtml(row.campaignPartner || '—') },
    { key: 'sellerCampaignType', label: '活动类型', csvLabel: '活动类型', exportValue: row => row.sellerCampaignType, cell: row => escapeHtml(row.sellerCampaignType || '—') },
    { key: 'attrCampaignId', label: '活动 ID', csvLabel: '活动 ID', exportValue: row => row.attrCampaignId, cell: row => escapeHtml(row.attrCampaignId == null ? '—' : String(row.attrCampaignId)) },
    {
      key: 'item', label: '商品', csvLabel: '商品',
      exportValue: row => [row.itemName, row.itemId, row.modelId, row.l1CategoryId, row.l2CategoryId, row.l3CategoryId, row.promotionId].filter(v => v !== null && v !== undefined && v !== '').join(' / '),
      cell: row => {
        const name = row.itemName || (row.itemId != null ? `商品 ${row.itemId}` : '—');
        const meta = [];
        if (row.itemId != null) meta.push(`ID ${escapeHtml(String(row.itemId))}`);
        if (row.modelId != null) meta.push(`规格 ${escapeHtml(String(row.modelId))}`);
        const category = [row.l1CategoryId, row.l2CategoryId, row.l3CategoryId].filter(v => v !== null && v !== undefined).join('/');
        if (category) meta.push(`类目 ${escapeHtml(category)}`);
        if (row.promotionId) meta.push(`促销 ${escapeHtml(String(row.promotionId))}`);
        return `<span class="product-cell">${productThumb(row)}<span class="conversion-item-name" title="${escapeHtml(name)}"><strong>${escapeHtml(name)}</strong>${meta.length ? `<small class="content-sub">${meta.join(' · ')}</small>` : ''}</span></span>`;
      },
    },
    { key: 'itemId', label: '商品 ID', visible: false, csvLabel: '商品 ID', exportValue: row => row.itemId },
    { key: 'modelId', label: '规格 ID', visible: false, csvLabel: '规格 ID', exportValue: row => row.modelId },
    { key: 'l1CategoryId', label: '一级类目 ID', visible: false, csvLabel: '一级类目 ID', exportValue: row => row.l1CategoryId },
    { key: 'l2CategoryId', label: '二级类目 ID', visible: false, csvLabel: '二级类目 ID', exportValue: row => row.l2CategoryId },
    { key: 'l3CategoryId', label: '三级类目 ID', visible: false, csvLabel: '三级类目 ID', exportValue: row => row.l3CategoryId },
    { key: 'promotionId', label: '促销 ID', visible: false, csvLabel: '促销 ID', exportValue: row => row.promotionId },
    { key: 'qty', label: '数量', num: true, sortable: false, csvLabel: '数量', exportValue: row => row.qty, cell: row => escapeHtml(formatNumber(row.qty)) },
    { key: 'price', label: '单价', num: true, sortable: false, csvLabel: '单价', exportValue: row => row.price, cell: row => moneyCell(row.price, rowCurrency(row), row.priceCny) },
    { key: 'priceCny', label: '单价折人民币', visible: false, csvLabel: '单价折人民币', exportValue: row => row.priceCny },
    { key: 'purchaseValue', label: '成交额', num: true, csvLabel: '成交额', exportValue: row => row.purchaseValue, cell: row => moneyCell(row.purchaseValue, rowCurrency(row), row.purchaseValueCny) },
    { key: 'purchaseValueCny', label: '成交额折人民币', visible: false, csvLabel: '成交额折人民币', exportValue: row => row.purchaseValueCny },
    { key: 'refundAmount', label: '退款', num: true, csvLabel: '退款', exportValue: row => row.refundAmount, cell: row => moneyCell(row.refundAmount, rowCurrency(row), row.refundAmountCny) },
    { key: 'refundAmountCny', label: '退款折人民币', visible: false, csvLabel: '退款折人民币', exportValue: row => row.refundAmountCny },
    { key: 'orderBrandCommission', label: '订单品牌佣金', num: true, csvLabel: '订单品牌佣金', exportValue: row => row.orderBrandCommission, cell: row => moneyCell(row.orderBrandCommission, rowCurrency(row), row.orderBrandCommissionCny) },
    { key: 'orderBrandCommissionCny', label: '订单品牌佣金折人民币', visible: false, csvLabel: '订单品牌佣金折人民币', exportValue: row => row.orderBrandCommissionCny },
    { key: 'itemBrandCommission', label: '商品品牌佣金', num: true, csvLabel: '商品品牌佣金', exportValue: row => row.itemBrandCommission, cell: row => moneyCell(row.itemBrandCommission, rowCurrency(row), row.itemBrandCommissionCny) },
    { key: 'itemBrandCommissionCny', label: '商品品牌佣金折人民币', visible: false, csvLabel: '商品品牌佣金折人民币', exportValue: row => row.itemBrandCommissionCny },
    { key: 'commissionRateToAffiliate', label: '达人佣金率', csvLabel: '达人佣金率', exportValue: row => row.commissionRateToAffiliate, cell: row => escapeHtml(formatRatePercent(row.commissionRateToAffiliate)) },
    { key: 'commissionToAffiliate', label: '达人佣金', num: true, csvLabel: '达人佣金', exportValue: row => row.commissionToAffiliate, cell: row => moneyCell(row.commissionToAffiliate, rowCurrency(row), row.commissionToAffiliateCny) },
    { key: 'commissionToAffiliateCny', label: '达人佣金折人民币', visible: false, csvLabel: '达人佣金折人民币', exportValue: row => row.commissionToAffiliateCny },
    { key: 'commissionRateToMcn', label: 'MCN 佣金率', csvLabel: 'MCN 佣金率', exportValue: row => row.commissionRateToMcn, cell: row => escapeHtml(formatRatePercent(row.commissionRateToMcn)) },
    { key: 'commissionToMcn', label: 'MCN 佣金', num: true, csvLabel: 'MCN 佣金', exportValue: row => row.commissionToMcn, cell: row => moneyCell(row.commissionToMcn, rowCurrency(row), row.commissionToMcnCny) },
    { key: 'commissionToMcnCny', label: 'MCN 佣金折人民币', visible: false, csvLabel: 'MCN 佣金折人民币', exportValue: row => row.commissionToMcnCny },
    { key: 'sellerServiceFeeRate', label: '服务费率', csvLabel: '服务费率', exportValue: row => row.sellerServiceFeeRate, cell: row => escapeHtml(formatRatePercent(row.sellerServiceFeeRate)) },
    { key: 'sellerServiceFee', label: '服务费', num: true, csvLabel: '服务费', exportValue: row => row.sellerServiceFee, cell: row => moneyCell(row.sellerServiceFee, rowCurrency(row), row.sellerServiceFeeCny) },
    { key: 'sellerServiceFeeCny', label: '服务费折人民币', visible: false, csvLabel: '服务费折人民币', exportValue: row => row.sellerServiceFeeCny },
    { key: 'currency', label: '币种', visible: false, csvLabel: '币种', exportValue: row => rowCurrency(row) },
  ];

  const conversionState = {
    page: 1, size: 20, total: 0, rows: [], q: '', seq: 0, source: null,
  };
  const validationState = {
    page: 1, size: 50, total: 0, rows: [], q: '', validationId: null, shopId: null, seq: 0, source: null,
  };
  let conversionControlsBound = false;
  let conversionSearchTimer = null;

  function renderConversionTable() {
    const head = document.querySelector('#contentAffiliateConversionHead');
    const body = document.querySelector('#contentAffiliateConversionBody');
    const meta = document.querySelector('#contentAffiliateConversionMeta');
    if (!head || !body) return;
    const cols = conversionColumns.filter(column => column.visible !== false);
    // 转化订单表由服务端按时间倒序分页，不接全局排序（不传 tableName）。
    renderHead(head, cols, null);
    const pages = Math.max(1, Math.ceil((conversionState.total || 0) / conversionState.size));
    const prev = document.querySelector('#contentAffiliateConversionPrev');
    const next = document.querySelector('#contentAffiliateConversionNext');
    if (prev) prev.disabled = conversionState.page <= 1;
    if (next) next.disabled = conversionState.page >= pages;
    const sizeHost = document.querySelector('#contentAffiliateConversionPageSize');
    if (sizeHost) sizeHost.textContent = `每页 ${conversionState.size} 条`;
    if (meta) {
      meta.textContent = conversionState.total
        ? `共 ${formatNumber(conversionState.total)} 笔订单 · 第 ${conversionState.page} / ${pages} 页${conversionState.q ? ` · 搜索「${conversionState.q}」` : ''}`
        : '';
    }
    if (!conversionState.rows.length) {
      const message = conversionState.q
        ? '没有符合搜索条件的转化订单。'
        : '还没有联盟转化订单明细。授权 Affiliate Marketing 应用并同步转化报告后，这里会显示每一笔订单与商品明细。';
      body.innerHTML = `<tr><td class="empty" colspan="${cols.length}">${escapeHtml(message)}</td></tr>`;
      return;
    }
    body.innerHTML = conversionState.rows.map(row => `<tr>${cols.map(column => {
      const classes = [column.num ? 'num' : '', column.cellClass || ''].filter(Boolean).join(' ');
      return `<td${classes ? ` class="${classes}"` : ''}>${column.cell(row)}</td>`;
    }).join('')}</tr>`).join('');
  }

  function conversionQuery() {
    const data = current || {};
    const params = new URLSearchParams();
    const shopIds = (data.shops || []).map(shop => Number(shop.shopId)).filter(value => Number.isFinite(value));
    if (shopIds.length) params.set('shop_ids', shopIds.join(','));
    const range = data.dateRange || {};
    if (range.startDate) params.set('start_date', range.startDate);
    if (range.endDate) params.set('end_date', range.endDate);
    params.set('page', String(conversionState.page));
    params.set('page_size', String(conversionState.size));
    if (conversionState.q) params.set('q', conversionState.q);
    return `/api/shopee-analytics/shop-content/affiliate-conversions?${params.toString()}`;
  }

  function loadConversions({ page, q } = {}) {
    if (page !== undefined) conversionState.page = Math.max(1, Math.round(Number(page)) || 1);
    if (q !== undefined) conversionState.q = String(q == null ? '' : q).trim().slice(0, 120);
    const body = document.querySelector('#contentAffiliateConversionBody');
    const meta = document.querySelector('#contentAffiliateConversionMeta');
    // ★ 当前筛选下没有可见店铺时，不要发不带 shop_ids 的请求 ——
    //   否则接口会把「所有有权限的店」都当成范围，筛出来的结果反而变多。
    const shopsInView = current && Array.isArray(current.shops) ? current.shops : null;
    if (shopsInView && !shopsInView.length) {
      conversionState.rows = [];
      conversionState.total = 0;
      conversionState.seq += 1;
      renderConversionTable();
      return Promise.resolve();
    }
    if (typeof window.fetch !== 'function') {
      renderConversionTable();
      return Promise.resolve();
    }
    const seq = ++conversionState.seq;
    if (meta) meta.textContent = '加载中…';
    if (body) body.classList.add('is-loading');
    return window.fetch(conversionQuery(), { headers: { accept: 'application/json' }, credentials: 'same-origin' })
      .then(response => {
        if (!response || !response.ok) throw new Error(`HTTP ${response ? response.status : '??'}`);
        return response.json();
      })
      .then(result => {
        if (seq !== conversionState.seq) return;
        conversionState.rows = Array.isArray(result && result.rows) ? result.rows : [];
        conversionState.total = Number(result && result.total) || conversionState.rows.length;
        conversionState.page = Number(result && result.page) || conversionState.page;
        conversionState.size = Number(result && result.pageSize) || conversionState.size;
        conversionState.source = 'api';
        renderConversionTable();
      })
      .catch(error => {
        if (seq !== conversionState.seq) return;
        conversionState.rows = [];
        conversionState.total = 0;
        const cols = conversionColumns.filter(column => column.visible !== false);
        if (body) body.innerHTML = `<tr><td class="empty" colspan="${cols.length}">读取失败：${escapeHtml(error && error.message ? error.message : error)}</td></tr>`;
        if (meta) meta.textContent = '';
      })
      .finally(() => {
        if (body) body.classList.remove('is-loading');
      });
  }

  function bindConversionControls() {
    if (conversionControlsBound) return;
    conversionControlsBound = true;
    bindConversionItems();
    document.querySelector('#contentAffiliateConversionPrev')?.addEventListener('click', () => {
      if (conversionState.page > 1) loadConversions({ page: conversionState.page - 1 });
    });
    document.querySelector('#contentAffiliateConversionNext')?.addEventListener('click', () => {
      const pages = Math.max(1, Math.ceil((conversionState.total || 0) / conversionState.size));
      if (conversionState.page < pages) loadConversions({ page: conversionState.page + 1 });
    });
    const search = document.querySelector('#contentConversionSearch');
    if (search) {
      const run = () => {
        if (conversionSearchTimer) clearTimeout(conversionSearchTimer);
        conversionSearchTimer = setTimeout(() => {
          conversionSearchTimer = null;
          loadConversions({ page: 1, q: search.value || '' });
        }, 350);
      };
      search.addEventListener('input', run);
      search.addEventListener('search', run);
    }
  }

  let validationControlsBound = false;
  let validationSearchTimer = null;

  function renderValidationReportTable() {
    const head = document.querySelector('#contentAffiliateValidationHead');
    const body = document.querySelector('#contentAffiliateValidationBody');
    const meta = document.querySelector('#contentAffiliateValidationMeta');
    if (!head || !body) return;
    const cols = validationReportColumns.filter(column => column.visible !== false);
    renderHead(head, cols, null);
    const pages = Math.max(1, Math.ceil((validationState.total || 0) / validationState.size));
    const prev = document.querySelector('#contentAffiliateValidationPrev');
    const next = document.querySelector('#contentAffiliateValidationNext');
    if (prev) prev.disabled = validationState.page <= 1;
    if (next) next.disabled = validationState.page >= pages;
    const sizeHost = document.querySelector('#contentAffiliateValidationPageSize');
    if (sizeHost) sizeHost.textContent = `每页 ${validationState.size} 行`;
    const filters = [];
    if (validationState.validationId) filters.push(`账单 ${validationState.validationId}`);
    if (validationState.q) filters.push(`搜索「${validationState.q}」`);
    if (meta) {
      meta.textContent = validationState.total
        ? `共 ${formatNumber(validationState.total)} 行 · 第 ${validationState.page} / ${pages} 页${filters.length ? ` · ${filters.join(' · ')}` : ''}`
        : '';
    }
    if (!validationState.rows.length) {
      const message = validationState.q
        ? '没有符合搜索条件的对账明细。'
        : '这张账单还没有逐单对账明细。同步结算账单报告后，这里会显示每一笔订单与商品行。';
      body.innerHTML = `<tr><td class="empty" colspan="${cols.length}">${escapeHtml(message)}</td></tr>`;
      return;
    }
    body.innerHTML = validationState.rows.map(row => `<tr>${cols.map(column => {
      const classes = [column.num ? 'num' : '', column.cellClass || ''].filter(Boolean).join(' ');
      return `<td${classes ? ` class="${classes}"` : ''}>${column.cell(row)}</td>`;
    }).join('')}</tr>`).join('');
  }

  function validationQuery() {
    const data = current || {};
    const params = new URLSearchParams();
    const shopIds = (data.shops || []).map(shop => Number(shop.shopId)).filter(value => Number.isFinite(value));
    if (shopIds.length) params.set('shop_ids', shopIds.join(','));
    params.set('page', String(validationState.page));
    params.set('page_size', String(validationState.size));
    if (validationState.q) params.set('q', validationState.q);
    if (validationState.validationId) params.set('validation_id', validationState.validationId);
    if (validationState.shopId) params.set('shop_id', String(validationState.shopId));
    return `/api/shopee-analytics/shop-content/affiliate-validation-report?${params.toString()}`;
  }

  function loadValidationReport({ page, q, validationId, shopId } = {}) {
    if (page !== undefined) validationState.page = Math.max(1, Math.round(Number(page)) || 1);
    if (q !== undefined) validationState.q = String(q == null ? '' : q).trim().slice(0, 120);
    if (validationId !== undefined) validationState.validationId = validationId ? String(validationId) : null;
    if (shopId !== undefined) validationState.shopId = shopId ? String(shopId) : null;
    const body = document.querySelector('#contentAffiliateValidationBody');
    const meta = document.querySelector('#contentAffiliateValidationMeta');
    const shopsInView = current && Array.isArray(current.shops) ? current.shops : null;
    if (shopsInView && !shopsInView.length) {
      validationState.rows = [];
      validationState.total = 0;
      validationState.seq += 1;
      renderValidationReportTable();
      return Promise.resolve();
    }
    if (typeof window.fetch !== 'function') {
      renderValidationReportTable();
      return Promise.resolve();
    }
    const seq = ++validationState.seq;
    if (meta) meta.textContent = '加载中…';
    if (body) body.classList.add('is-loading');
    return window.fetch(validationQuery(), { headers: { accept: 'application/json' }, credentials: 'same-origin' })
      .then(response => {
        if (!response || !response.ok) throw new Error(`HTTP ${response ? response.status : '??'}`);
        return response.json();
      })
      .then(result => {
        if (seq !== validationState.seq) return;
        validationState.rows = Array.isArray(result && result.rows) ? result.rows : [];
        validationState.total = Number(result && result.total) || validationState.rows.length;
        validationState.page = Number(result && result.page) || validationState.page;
        validationState.size = Number(result && result.pageSize) || validationState.size;
        validationState.source = 'api';
        renderValidationReportTable();
      })
      .catch(error => {
        if (seq !== validationState.seq) return;
        validationState.rows = [];
        validationState.total = 0;
        const cols = validationReportColumns.filter(column => column.visible !== false);
        if (body) body.innerHTML = `<tr><td class="empty" colspan="${cols.length}">读取失败：${escapeHtml(error && error.message ? error.message : error)}</td></tr>`;
        if (meta) meta.textContent = '';
      })
      .finally(() => {
        if (body) body.classList.remove('is-loading');
      });
  }

  function openValidationReport(trigger) {
    const modal = document.querySelector('#validationReportModal');
    if (!modal) return;
    const validationId = historyAttribute(trigger, 'data-validation-id');
    const shopId = historyAttribute(trigger, 'data-validation-shop');
    if (!validationId) return;
    const bills = current && Array.isArray(current.affiliateValidationBills) ? current.affiliateValidationBills : [];
    const bill = bills.find(candidate => String(candidate.validationId == null ? '' : candidate.validationId) === validationId
      && (!shopId || String(candidate.shopId == null ? '' : candidate.shopId) === shopId));
    const title = document.querySelector('#validationReportModalTitle');
    const sub = document.querySelector('#validationReportModalSub');
    if (title) {
      title.textContent = bill && bill.validationMonth
        ? `结算对账明细 · ${validationMonthLabel(bill.validationMonth)}`
        : '结算对账明细';
    }
    if (sub) {
      const parts = [];
      if (bill) {
        if (bill.shopId != null) parts.push(shopTitle(bill.shopId));
        parts.push(`账单 ${bill.validationId}`);
        parts.push(`对账明细 ${billReportLabel(bill)}`);
      } else {
        parts.push(`账单 ${validationId}`);
      }
      parts.push('逐订单 × 商品行；金额为原币与折人民币');
      sub.textContent = parts.join(' · ');
    }
    validationState.page = 1;
    validationState.size = 50;
    validationState.q = '';
    validationState.validationId = validationId;
    validationState.shopId = shopId || null;
    validationState.rows = [];
    validationState.total = 0;
    validationState.seq += 1;
    const search = document.querySelector('#contentValidationSearch');
    if (search && 'value' in search) search.value = '';
    const body = document.querySelector('#contentAffiliateValidationBody');
    if (body) body.innerHTML = '<tr><td class="empty">加载中…</td></tr>';
    const meta = document.querySelector('#contentAffiliateValidationMeta');
    if (meta) meta.textContent = '加载中…';
    modal.classList.remove('hidden');
    loadValidationReport({ page: 1 });
  }

  function closeValidationReport() {
    const modal = document.querySelector('#validationReportModal');
    if (modal) modal.classList.add('hidden');
  }

  function bindValidationControls() {
    if (validationControlsBound) return;
    validationControlsBound = true;
    document.querySelector('#contentAffiliateValidationPrev')?.addEventListener('click', () => {
      if (validationState.page > 1 && validationState.validationId) loadValidationReport({ page: validationState.page - 1 });
    });
    document.querySelector('#contentAffiliateValidationNext')?.addEventListener('click', () => {
      const pages = Math.max(1, Math.ceil((validationState.total || 0) / validationState.size));
      if (validationState.page < pages && validationState.validationId) loadValidationReport({ page: validationState.page + 1 });
    });
    const search = document.querySelector('#contentValidationSearch');
    if (search) {
      const run = () => {
        if (validationSearchTimer) clearTimeout(validationSearchTimer);
        validationSearchTimer = setTimeout(() => {
          validationSearchTimer = null;
          if (validationState.validationId) loadValidationReport({ page: 1, q: search.value || '' });
        }, 350);
      };
      search.addEventListener('input', run);
      search.addEventListener('search', run);
    }
    if (typeof document.addEventListener !== 'function') return;
    document.addEventListener('click', event => {
      const target = event && event.target && typeof event.target.closest === 'function' ? event.target : null;
      if (!target) return;
      const trigger = target.closest('[data-validation-report]');
      if (trigger) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        openValidationReport(trigger);
        return;
      }
      if (target.closest('[data-validation-report-close]')) {
        closeValidationReport();
        return;
      }
      const modal = document.querySelector('#validationReportModal');
      if (modal && target === modal) closeValidationReport();
    });
    document.addEventListener('keydown', event => {
      if (event && event.key === 'Escape') closeValidationReport();
    });
  }

  const TABLES = {
    videos: {
      columns: videoColumns, head: '#contentVideoHead', body: '#contentVideoBody',
      meta: '#contentVideoMeta', pagerPrefix: 'contentVideo', totalKey: 'videos',
      empty: '还没有视频读数。授权 Video 应用并同步后，这里会显示每个视频的表现。',
    },
    daily: {
      columns: dailyColumns, head: '#contentDailyHead', body: '#contentDailyBody',
      meta: '#contentDailyMeta', pagerPrefix: 'contentDaily', totalKey: 'videoDaily',
      empty: '还没有视频按天汇总。视频应用按天同步后会显示在这里。',
    },
    sessions: {
      columns: sessionColumns, head: '#contentSessionHead', body: '#contentSessionBody',
      meta: '#contentSessionMeta', pagerPrefix: 'contentSession', totalKey: 'sessions',
      empty: '还没有直播读数。授权 Livestream 应用并同步后，这里会显示每场直播的表现。',
    },
    live: {
      columns: liveColumns, head: '#contentLiveHead', body: '#contentLiveBody',
      meta: '#contentLiveMeta', pagerPrefix: 'contentLive', totalKey: 'shopLivestreamDaily',
      metaExtra: () => 'Brand Portal 口径',
      empty: '还没有店铺直播日报。Brand Portal 同步直播表现、或从「数据状态 → 导入直播报表」导入卖家中心报表后会显示在这里。',
    },
    affiliate: {
      columns: affiliateColumns, head: '#contentAffiliateHead', body: '#contentAffiliateBody',
      meta: '#contentAffiliateMeta', pagerPrefix: 'contentAffiliate', totalKey: 'affiliateDaily',
      empty: '还没有联盟营销数据。授权 Affiliate Marketing 应用并同步（或导入卖家中心的联盟报表）后，这里会显示每天的联盟表现。',
    },
    partners: {
      columns: partnerColumns, head: '#contentAffiliatePartnerHead', body: '#contentAffiliatePartnerBody',
      meta: '#contentAffiliatePartnerMeta', pagerPrefix: 'contentAffiliatePartner', totalKey: 'affiliatePartners',
      empty: '还没有达人明细。授权 Affiliate Marketing 应用并同步后，这里会显示每个达人每天带来的销售与佣金。',
    },
    contents: {
      columns: contentColumns, head: '#contentAffiliateContentHead', body: '#contentAffiliateContentBody',
      meta: '#contentAffiliateContentMeta', pagerPrefix: 'contentAffiliateContent', totalKey: 'affiliateContent',
      metaExtra: () => '播放 / 点赞 / 评论为内容累计快照，跨天不要相加',
      empty: '还没有内容明细。授权 Affiliate Marketing 应用并同步后，这里会显示每条联盟内容（视频 / 直播）的播放与成交。',
    },
    campaignMetrics: {
      columns: campaignMetricsColumns, head: '#contentAffiliateCampaignHead', body: '#contentAffiliateCampaignBody',
      meta: '#contentAffiliateCampaignMeta', pagerPrefix: 'contentAffiliateCampaign', totalKey: 'affiliateCampaignMetrics',
      metaExtra: () => '开放推广 / 定向活动两类指标，按天一行',
      empty: '还没有活动关键指标。授权 Affiliate Marketing 应用并同步后，这里会显示开放推广与定向活动每天的达人数、销量、销售额与预估佣金。',
    },
    openPerf: {
      columns: openPerfColumns, head: '#contentAffiliateOpenPerfHead', body: '#contentAffiliateOpenPerfBody',
      meta: '#contentAffiliateOpenPerfMeta', pagerPrefix: 'contentAffiliateOpenPerf', totalKey: 'affiliateOpenCampaignPerformance',
      metaExtra: () => '已加入开放推广活动的商品逐日表现',
      empty: '还没有开放推广商品表现。授权 Affiliate Marketing 应用并同步后，这里会显示每个开放推广商品每天的达人数、销量、销售额与预估佣金。',
    },
    targetedPerf: {
      columns: targetedPerfColumns, head: '#contentAffiliateTargetedPerfHead', body: '#contentAffiliateTargetedPerfBody',
      meta: '#contentAffiliateTargetedPerfMeta', pagerPrefix: 'contentAffiliateTargetedPerf', totalKey: 'affiliateTargetedCampaignPerformance',
      metaExtra: () => '定向推广活动逐日表现',
      empty: '还没有定向活动表现。授权 Affiliate Marketing 应用并同步后，这里会显示每个定向活动每天的达人数、销量、销售额与预估佣金。',
    },
    campaignProducts: {
      columns: campaignProductColumns, head: '#contentAffiliateCampaignProductHead', body: '#contentAffiliateCampaignProductBody',
      meta: '#contentAffiliateCampaignProductMeta', pagerPrefix: 'contentAffiliateCampaignProduct', totalKey: 'affiliateOpenCampaignProducts',
      metaExtra: () => '当前已加入开放推广活动的商品（全量快照，按天更新）',
      empty: '还没有已加入开放推广的商品。授权 Affiliate Marketing 应用并同步后，这里会显示每个商品所属的活动、佣金率、活动周期与佣金保护名单。',
    },
    validationBills: {
      columns: validationBillColumns, head: '#contentAffiliateBillHead', body: '#contentAffiliateBillBody',
      meta: '#contentAffiliateBillMeta', pagerPrefix: 'contentAffiliateBill', totalKey: 'affiliateValidationBills',
      metaExtra: () => '月度结算账单（金额为原币与折人民币；支付方式 / 账单状态为平台原始枚举值）',
      empty: '还没有结算账单。授权 Affiliate Marketing 应用并同步后，这里会显示每个月的结算账单金额、扣款状态与对账明细同步情况。',
    },
    targetedCampaigns: {
      columns: targetCampaignColumns, head: '#contentAffiliateTargetedCampaignHead', body: '#contentAffiliateTargetedCampaignBody',
      meta: '#contentAffiliateTargetedCampaignMeta', pagerPrefix: 'contentAffiliateTargetedCampaign', totalKey: 'affiliateTargetedCampaigns',
      metaExtra: () => '定向推广活动列表 + 活动设置（预算 / 已花费 / 留言 / 商品数 / 达人数；设置逐活动同步）',
      empty: '还没有定向活动。授权 Affiliate Marketing 应用并同步后，这里会显示每个定向活动的状态、周期、佣金率与预算留言设置。',
    },
    targetedCampaignItems: {
      columns: targetCampaignItemColumns, head: '#contentAffiliateTargetedCampaignItemHead', body: '#contentAffiliateTargetedCampaignItemBody',
      meta: '#contentAffiliateTargetedCampaignItemMeta', pagerPrefix: 'contentAffiliateTargetedCampaignItem', totalKey: 'affiliateTargetedCampaignItems',
      metaExtra: () => '定向活动里的商品与佣金费率（get_targeted_campaign_settings 的 item_list）',
      empty: '还没有定向活动商品设置。同步定向活动设置后，这里会显示每个活动关联的商品、佣金率、当日最高佣金率与佣金保护名单。',
    },
    targetedCampaignAffiliates: {
      columns: targetCampaignAffiliateColumns, head: '#contentAffiliateTargetedAffiliateHead', body: '#contentAffiliateTargetedAffiliateBody',
      meta: '#contentAffiliateTargetedAffiliateMeta', pagerPrefix: 'contentAffiliateTargetedAffiliate', totalKey: 'affiliateTargetedCampaignAffiliates',
      metaExtra: () => '定向活动合作的达人（get_targeted_campaign_settings 的 affiliate_list，已用 query_affiliate_list 补档案）',
      empty: '还没有定向活动达人。同步定向活动设置与达人档案后，这里会显示每个活动合作的达人、社媒账号与来源。',
    },
    shopSettings: {
      columns: shopSettingColumns, head: '#contentAffiliateShopSettingHead', body: '#contentAffiliateShopSettingBody',
      meta: '#contentAffiliateShopSettingMeta', pagerPrefix: 'contentAffiliateShopSetting', totalKey: 'affiliateShopSettings',
      metaExtra: () => '自动新增商品开关 / 默认佣金率 / 店铺建议佣金率 / 已管理达人总数',
      empty: '还没有店铺开放推广设置。授权 Affiliate Marketing 应用并同步后，这里会显示自动新增商品开关、默认佣金率与建议佣金率。',
    },
    notAddedProducts: {
      columns: notAddedProductColumns, head: '#contentAffiliateNotAddedHead', body: '#contentAffiliateNotAddedBody',
      meta: '#contentAffiliateNotAddedMeta', pagerPrefix: 'contentAffiliateNotAdded', totalKey: 'affiliateOpenCampaignNotAddedProducts',
      metaExtra: () => '尚未加入开放推广的商品（get_open_campaign_not_added_product 快照，按销量排序）',
      empty: '还没有未加入开放推广的商品。授权 Affiliate Marketing 应用并同步后，这里会显示尚未加入开放推广的商品、销量、展示价与库存。',
    },
    targetedAddable: {
      columns: targetedAddableColumns, head: '#contentAffiliateTargetedAddableHead', body: '#contentAffiliateTargetedAddableBody',
      meta: '#contentAffiliateTargetedAddableMeta', pagerPrefix: 'contentAffiliateTargetedAddable', totalKey: 'affiliateTargetedCampaignAddableProducts',
      metaExtra: () => '可加入定向活动的商品（get_targeted_campaign_addable_product_list 快照，按销量排序）',
      empty: '还没有可加入定向活动的商品。授权 Affiliate Marketing 应用并同步后，这里会显示可加入定向活动的商品、销量、展示价与库存。',
    },
    profiles: {
      columns: profileColumns, head: '#contentAffiliateProfileHead', body: '#contentAffiliateProfileBody',
      meta: '#contentAffiliateProfileMeta', pagerPrefix: 'contentAffiliateProfile', totalKey: 'affiliateAffiliateProfiles',
      metaExtra: () => '推荐达人 / 已管理达人 / 定向活动关联达人档案（get_recommended_affiliate_list、get_managed_affiliate_list、query_affiliate_list）',
      empty: '还没有达人档案。授权 Affiliate Marketing 应用并同步后，这里会显示推荐达人、已管理达人与定向活动关联达人的社媒、粉丝、区间与热门内容。',
    },
    optimizationSuggestions: {
      columns: optimizationSuggestionColumns, head: '#contentAffiliateOptimizationHead', body: '#contentAffiliateOptimizationBody',
      meta: '#contentAffiliateOptimizationMeta', pagerPrefix: 'contentAffiliateOptimization', totalKey: 'affiliateOptimizationSuggestions',
      metaExtra: () => '商品优化建议（get_optimization_suggestion_product：新增高潜力商品 / 优化提高佣金率 / 延长推广期）',
      empty: '还没有商品优化建议。授权 Affiliate Marketing 应用并同步后，这里会显示平台建议优化商品的原因、建议佣金率与活动状态。',
    },
    suggestedRates: {
      columns: suggestedRateColumns, head: '#contentAffiliateSuggestedRateHead', body: '#contentAffiliateSuggestedRateBody',
      meta: '#contentAffiliateSuggestedRateMeta', pagerPrefix: 'contentAffiliateSuggestedRate', totalKey: 'affiliateProductSuggestedRates',
      metaExtra: () => '商品级建议佣金率（batch_get_products_suggested_rate）',
      empty: '还没有商品建议佣金率。授权 Affiliate Marketing 应用并同步后，这里会显示每个商品的最低 / 最高建议佣金率。',
    },
  };

  function videoSubline(row) {
    const parts = [];
    if (row.status !== null && row.status !== undefined && row.status !== '') {
      parts.push(`状态 ${escapeHtml(String(row.status))}`);
    }
    if (row.publishedAt) parts.push(`发布 ${escapeHtml(formatDateTime(row.publishedAt))}`);
    if (row.videoId) {
      const id = String(row.videoId);
      const short = id.length > 22 ? `${id.slice(0, 22)}…` : id;
      parts.push(`<span title="${escapeHtml(id)}">ID ${escapeHtml(short)}</span>`);
    }
    return parts.join(' · ');
  }

  function sessionSubline(row) {
    const parts = [];
    if (row.sessionId !== null && row.sessionId !== undefined && row.sessionId !== '') {
      parts.push(`场次 ${escapeHtml(String(row.sessionId))}`);
    }
    if (row.startedAt) parts.push(`开播 ${escapeHtml(formatDateTime(row.startedAt))}`);
    if (row.endedAt) parts.push(`下播 ${escapeHtml(formatDateTime(row.endedAt))}`);
    return parts.join(' · ');
  }

  function renderTable(name, data) {
    const def = TABLES[name];
    if (!def) return;
    const head = document.querySelector(def.head);
    const body = document.querySelector(def.body);
    if (!head || !body) return;
    const allRows = rawRows(name, data);
    const filtered = filterRows(name, allRows);
    const rows = sortRows(def.columns, filtered, sortState[name]);
    const info = pageSlice(pager[name], rows.length);
    renderHead(head, def.columns.filter(column => column.visible !== false), name);
    renderPager(def.pagerPrefix, info);
    const totals = data && data.totals ? data.totals : null;
    const totalInDb = totals && totals[def.totalKey] != null ? Number(totals[def.totalKey]) : null;
    renderMeta(def.meta, rows, def.metaExtra ? def.metaExtra(data) : '', info, {
      filtered: filtered.length, all: allRows.length, totalInDb, loaded: allRows.length,
    });
    if (!rows.length) {
      const message = filtered.length !== allRows.length
        ? '没有符合筛选条件的记录。'
        : def.empty;
      body.innerHTML = `<tr><td class="empty" colspan="${def.columns.length}">${escapeHtml(message)}</td></tr>`;
      return;
    }
    const pageRows = rows.slice(info.start, info.end);
    const visibleColumns = def.columns.filter(column => column.visible !== false);
    body.innerHTML = pageRows.map(row => `<tr>${visibleColumns.map(column => {
      const classes = [column.num ? 'num' : '', column.cellClass || ''].filter(Boolean).join(' ');
      return `<td${classes ? ` class="${classes}"` : ''}>${column.cell(row, data)}</td>`;
    }).join('')}</tr>`).join('');
    if (name === 'videos') upgradeVideoCovers(body);
  }

  function renderVideoTable(data) {
    renderTable('videos', data);
  }

  function renderDailyTable(data) {
    renderTable('daily', data);
  }

  function renderSessionTable(data) {
    renderTable('sessions', data);
  }

  function renderShopLiveTable(data) {
    renderTable('live', data);
  }

  function renderAffiliateTable(data) {
    renderTable('affiliate', data);
  }

  function renderAffiliatePartnerTable(data) {
    renderTable('partners', data);
  }

  function renderAffiliateContentTable(data) {
    renderTable('contents', data);
  }

  function renderAffiliateCampaignMetricsTable(data) {
    renderTable('campaignMetrics', data);
  }

  function renderAffiliateOpenPerfTable(data) {
    renderTable('openPerf', data);
  }

  function renderAffiliateTargetedPerfTable(data) {
    renderTable('targetedPerf', data);
  }

  function renderAffiliateCampaignProductsTable(data) {
    renderTable('campaignProducts', data);
  }

  function renderAffiliateValidationBillsTable(data) {
    renderTable('validationBills', data);
  }

  function renderAffiliateTargetedCampaignsTable(data) {
    renderTable('targetedCampaigns', data);
  }

  function renderAffiliateTargetedCampaignItemsTable(data) {
    renderTable('targetedCampaignItems', data);
  }

  function renderAffiliateTargetedCampaignAffiliatesTable(data) {
    renderTable('targetedCampaignAffiliates', data);
  }

  function renderAffiliateShopSettingsTable(data) {
    renderTable('shopSettings', data);
  }

  function renderAffiliateNotAddedProductsTable(data) {
    renderTable('notAddedProducts', data);
  }

  function renderAffiliateTargetedAddableTable(data) {
    renderTable('targetedAddable', data);
  }

  function renderAffiliateProfilesTable(data) {
    renderTable('profiles', data);
  }

  function renderAffiliateOptimizationTable(data) {
    renderTable('optimizationSuggestions', data);
  }

  function renderAffiliateSuggestedRatesTable(data) {
    renderTable('suggestedRates', data);
  }

  // ── 金额口径 / 页签 / 分页 / 筛选绑定 ────────────────────────

  function bindFx() {
    const fx = window.FxUi;
    if (!fx || typeof fx.mountSwitcher !== 'function') return;
    fx.mountSwitcher('#contentFxSwitch', '#contentFxHint');
    if (fxBound) return;
    fxBound = true;
    window.addEventListener('fx:modechange', () => {
      if (current) render(current);
    });
  }

  function affiliateSubtabButtons() {
    if (typeof document.querySelectorAll !== 'function') return [];
    return Array.from(document.querySelectorAll('#view-content .affiliate-subtab[data-affiliate-tab]'));
  }

  function affiliateSubtabPanels() {
    if (typeof document.querySelectorAll !== 'function') return [];
    return Array.from(document.querySelectorAll('#view-content .affiliate-subpanel[data-affiliate-panel]'));
  }

  function applyAffiliateSubtab() {
    for (const panel of affiliateSubtabPanels()) {
      const key = panel.dataset ? panel.dataset.affiliatePanel : null;
      panel.classList.toggle('hidden', key !== activeAffiliateSubtab);
    }
    for (const button of affiliateSubtabButtons()) {
      const active = Boolean(button.dataset) && button.dataset.affiliateTab === activeAffiliateSubtab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      button.setAttribute('tabindex', active ? '0' : '-1');
    }
  }

  function switchAffiliateSubtab(subtab) {
    if (!AFFILIATE_SUBTABS.includes(subtab)) return activeAffiliateSubtab;
    activeAffiliateSubtab = subtab;
    rememberAffiliateSubtab(subtab);
    applyAffiliateSubtab();
    // 让页面按需补拉该子页签的数据（已加载过则跳过），避免一次拉整包近 10MB。
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function'
      && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('shopcontent:subtabchange', { detail: { subtab } }));
    }
    return activeAffiliateSubtab;
  }

  function bindAffiliateSubtabs() {
    if (affiliateSubtabsBound) return;
    const buttons = affiliateSubtabButtons();
    if (!buttons.length) return;
    affiliateSubtabsBound = true;
    for (const button of buttons) {
      button.addEventListener('click', () => {
        const subtab = button.dataset ? button.dataset.affiliateTab : null;
        if (subtab) switchAffiliateSubtab(subtab);
      });
      button.addEventListener('keydown', event => {
        const key = event && event.key;
        if (!key) return;
        const currentIndex = AFFILIATE_SUBTABS.indexOf(activeAffiliateSubtab);
        let nextIndex = null;
        if (key === 'ArrowRight') nextIndex = (currentIndex + 1) % AFFILIATE_SUBTABS.length;
        else if (key === 'ArrowLeft') nextIndex = (currentIndex - 1 + AFFILIATE_SUBTABS.length) % AFFILIATE_SUBTABS.length;
        else if (key === 'Home') nextIndex = 0;
        else if (key === 'End') nextIndex = AFFILIATE_SUBTABS.length - 1;
        if (nextIndex === null) return;
        if (typeof event.preventDefault === 'function') event.preventDefault();
        const nextSubtab = AFFILIATE_SUBTABS[nextIndex];
        switchAffiliateSubtab(nextSubtab);
        const nextButton = buttons.find(node => node.dataset && node.dataset.affiliateTab === nextSubtab);
        if (nextButton && typeof nextButton.focus === 'function') nextButton.focus();
      });
    }
  }

  function tabButtons() {
    if (typeof document.querySelectorAll !== 'function') return [];
    // ★ 只在「视频与直播」页内找页签 ——
    //   产品管理页也用 .content-tab / .content-tab-panel 这套样式类，
    //   全局选择会把两个页的页签面板串在一起：切一次视频页签，
    //   产品管理的三个面板会被一起加上 hidden，点过去一片空白。
    return Array.from(document.querySelectorAll('#view-content .content-tab[data-content-tab]'));
  }

  function tabPanels() {
    if (typeof document.querySelectorAll !== 'function') return [];
    return Array.from(document.querySelectorAll('#view-content .content-tab-panel[data-content-panel]'));
  }

  function tabIdFor(tab) {
    return tab === 'video' ? 'contentTabVideo' : tab === 'live' ? 'contentTabLive' : 'contentTabAffiliate';
  }

  function bindTabs() {
    if (tabsBound) return;
    const buttons = tabButtons();
    if (!buttons.length) return;
    tabsBound = true;
    for (const button of buttons) {
      button.addEventListener('click', () => {
        const tab = button.dataset ? button.dataset.contentTab : null;
        if (tab) switchTab(tab);
      });
      button.addEventListener('keydown', event => {
        const key = event && event.key;
        if (!key) return;
        const currentIndex = TABS.indexOf(activeTab);
        let nextIndex = null;
        if (key === 'ArrowRight') nextIndex = (currentIndex + 1) % TABS.length;
        else if (key === 'ArrowLeft') nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
        else if (key === 'Home') nextIndex = 0;
        else if (key === 'End') nextIndex = TABS.length - 1;
        if (nextIndex === null) return;
        if (typeof event.preventDefault === 'function') event.preventDefault();
        const nextTab = TABS[nextIndex];
        switchTab(nextTab);
        const nextButton = buttons.find(node => node.dataset && node.dataset.contentTab === nextTab);
        if (nextButton && typeof nextButton.focus === 'function') nextButton.focus();
      });
    }
  }

  function applyTab() {
    for (const panel of tabPanels()) {
      const tab = panel.dataset ? panel.dataset.contentPanel : null;
      panel.classList.toggle('hidden', tab !== activeTab);
    }
    applyAffiliateSubtab();
    for (const button of tabButtons()) {
      const active = Boolean(button.dataset) && button.dataset.contentTab === activeTab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      button.setAttribute('tabindex', active ? '0' : '-1');
    }
    if (current) {
      renderSummary(current);
      renderNotice(current);
    }
  }

  function switchTab(tab) {
    if (!TABS.includes(tab)) return activeTab;
    activeTab = tab;
    rememberTab(tab);
    bindTabs();
    applyTab();
    return activeTab;
  }

  function paintTable(name) {
    if (!current) return;
    renderTable(name, current);
  }

  function setPage(name, page) {
    const state = pager[name];
    if (!state) return;
    const next = Math.round(Number(page));
    if (!Number.isFinite(next) || next === state.page) return;
    state.page = next;
    paintTable(name);
  }

  function setPageSize(name, next) {
    const api = window.PageSize;
    if (api && typeof api.isAllowed === 'function' && !api.isAllowed(next)) return;
    const size = Number(next);
    if (!Number.isFinite(size) || size <= 0) return;
    const state = pager[name];
    if (!state || state.size === size) return;
    state.size = size;
    state.page = 1;
    paintTable(name);
  }

  function mountPageSizes() {
    const api = window.PageSize;
    if (!api || typeof api.mount !== 'function') return;
    api.mount('#contentVideoPageSize', pager.videos.size, size => setPageSize('videos', size));
    api.mount('#contentDailyPageSize', pager.daily.size, size => setPageSize('daily', size));
    api.mount('#contentSessionPageSize', pager.sessions.size, size => setPageSize('sessions', size));
    api.mount('#contentLivePageSize', pager.live.size, size => setPageSize('live', size));
    api.mount('#contentAffiliatePageSize', pager.affiliate.size, size => setPageSize('affiliate', size));
    api.mount('#contentAffiliatePartnerPageSize', pager.partners.size, size => setPageSize('partners', size));
    api.mount('#contentAffiliateContentPageSize', pager.contents.size, size => setPageSize('contents', size));
    api.mount('#contentAffiliateCampaignPageSize', pager.campaignMetrics.size, size => setPageSize('campaignMetrics', size));
    api.mount('#contentAffiliateOpenPerfPageSize', pager.openPerf.size, size => setPageSize('openPerf', size));
    api.mount('#contentAffiliateTargetedPerfPageSize', pager.targetedPerf.size, size => setPageSize('targetedPerf', size));
    api.mount('#contentAffiliateCampaignProductPageSize', pager.campaignProducts.size, size => setPageSize('campaignProducts', size));
    api.mount('#contentAffiliateBillPageSize', pager.validationBills.size, size => setPageSize('validationBills', size));
    api.mount('#contentAffiliateTargetedCampaignPageSize', pager.targetedCampaigns.size, size => setPageSize('targetedCampaigns', size));
    api.mount('#contentAffiliateTargetedCampaignItemPageSize', pager.targetedCampaignItems.size, size => setPageSize('targetedCampaignItems', size));
    api.mount('#contentAffiliateTargetedAffiliatePageSize', pager.targetedCampaignAffiliates.size, size => setPageSize('targetedCampaignAffiliates', size));
    api.mount('#contentAffiliateShopSettingPageSize', pager.shopSettings.size, size => setPageSize('shopSettings', size));
    api.mount('#contentAffiliateNotAddedPageSize', pager.notAddedProducts.size, size => setPageSize('notAddedProducts', size));
    api.mount('#contentAffiliateTargetedAddablePageSize', pager.targetedAddable.size, size => setPageSize('targetedAddable', size));
    api.mount('#contentAffiliateProfilePageSize', pager.profiles.size, size => setPageSize('profiles', size));
    api.mount('#contentAffiliateOptimizationPageSize', pager.optimizationSuggestions.size, size => setPageSize('optimizationSuggestions', size));
    api.mount('#contentAffiliateSuggestedRatePageSize', pager.suggestedRates.size, size => setPageSize('suggestedRates', size));
  }

  function bindPagers() {
    if (pagersBound) return;
    pagersBound = true;
    document.querySelector('#contentVideoPrev')?.addEventListener('click', () => setPage('videos', pager.videos.page - 1));
    document.querySelector('#contentVideoNext')?.addEventListener('click', () => setPage('videos', pager.videos.page + 1));
    document.querySelector('#contentDailyPrev')?.addEventListener('click', () => setPage('daily', pager.daily.page - 1));
    document.querySelector('#contentDailyNext')?.addEventListener('click', () => setPage('daily', pager.daily.page + 1));
    document.querySelector('#contentSessionPrev')?.addEventListener('click', () => setPage('sessions', pager.sessions.page - 1));
    document.querySelector('#contentSessionNext')?.addEventListener('click', () => setPage('sessions', pager.sessions.page + 1));
    document.querySelector('#contentLivePrev')?.addEventListener('click', () => setPage('live', pager.live.page - 1));
    document.querySelector('#contentLiveNext')?.addEventListener('click', () => setPage('live', pager.live.page + 1));
    document.querySelector('#contentAffiliatePrev')?.addEventListener('click', () => setPage('affiliate', pager.affiliate.page - 1));
    document.querySelector('#contentAffiliateNext')?.addEventListener('click', () => setPage('affiliate', pager.affiliate.page + 1));
    document.querySelector('#contentAffiliatePartnerPrev')?.addEventListener('click', () => setPage('partners', pager.partners.page - 1));
    document.querySelector('#contentAffiliatePartnerNext')?.addEventListener('click', () => setPage('partners', pager.partners.page + 1));
    document.querySelector('#contentAffiliateContentPrev')?.addEventListener('click', () => setPage('contents', pager.contents.page - 1));
    document.querySelector('#contentAffiliateContentNext')?.addEventListener('click', () => setPage('contents', pager.contents.page + 1));
    document.querySelector('#contentAffiliateCampaignPrev')?.addEventListener('click', () => setPage('campaignMetrics', pager.campaignMetrics.page - 1));
    document.querySelector('#contentAffiliateCampaignNext')?.addEventListener('click', () => setPage('campaignMetrics', pager.campaignMetrics.page + 1));
    document.querySelector('#contentAffiliateOpenPerfPrev')?.addEventListener('click', () => setPage('openPerf', pager.openPerf.page - 1));
    document.querySelector('#contentAffiliateOpenPerfNext')?.addEventListener('click', () => setPage('openPerf', pager.openPerf.page + 1));
    document.querySelector('#contentAffiliateTargetedPerfPrev')?.addEventListener('click', () => setPage('targetedPerf', pager.targetedPerf.page - 1));
    document.querySelector('#contentAffiliateTargetedPerfNext')?.addEventListener('click', () => setPage('targetedPerf', pager.targetedPerf.page + 1));
    document.querySelector('#contentAffiliateCampaignProductPrev')?.addEventListener('click', () => setPage('campaignProducts', pager.campaignProducts.page - 1));
    document.querySelector('#contentAffiliateCampaignProductNext')?.addEventListener('click', () => setPage('campaignProducts', pager.campaignProducts.page + 1));
    document.querySelector('#contentAffiliateBillPrev')?.addEventListener('click', () => setPage('validationBills', pager.validationBills.page - 1));
    document.querySelector('#contentAffiliateBillNext')?.addEventListener('click', () => setPage('validationBills', pager.validationBills.page + 1));
    document.querySelector('#contentAffiliateTargetedCampaignPrev')?.addEventListener('click', () => setPage('targetedCampaigns', pager.targetedCampaigns.page - 1));
    document.querySelector('#contentAffiliateTargetedCampaignNext')?.addEventListener('click', () => setPage('targetedCampaigns', pager.targetedCampaigns.page + 1));
    document.querySelector('#contentAffiliateTargetedCampaignItemPrev')?.addEventListener('click', () => setPage('targetedCampaignItems', pager.targetedCampaignItems.page - 1));
    document.querySelector('#contentAffiliateTargetedCampaignItemNext')?.addEventListener('click', () => setPage('targetedCampaignItems', pager.targetedCampaignItems.page + 1));
    document.querySelector('#contentAffiliateTargetedAffiliatePrev')?.addEventListener('click', () => setPage('targetedCampaignAffiliates', pager.targetedCampaignAffiliates.page - 1));
    document.querySelector('#contentAffiliateTargetedAffiliateNext')?.addEventListener('click', () => setPage('targetedCampaignAffiliates', pager.targetedCampaignAffiliates.page + 1));
    document.querySelector('#contentAffiliateShopSettingPrev')?.addEventListener('click', () => setPage('shopSettings', pager.shopSettings.page - 1));
    document.querySelector('#contentAffiliateShopSettingNext')?.addEventListener('click', () => setPage('shopSettings', pager.shopSettings.page + 1));
    document.querySelector('#contentAffiliateNotAddedPrev')?.addEventListener('click', () => setPage('notAddedProducts', pager.notAddedProducts.page - 1));
    document.querySelector('#contentAffiliateNotAddedNext')?.addEventListener('click', () => setPage('notAddedProducts', pager.notAddedProducts.page + 1));
    document.querySelector('#contentAffiliateTargetedAddablePrev')?.addEventListener('click', () => setPage('targetedAddable', pager.targetedAddable.page - 1));
    document.querySelector('#contentAffiliateTargetedAddableNext')?.addEventListener('click', () => setPage('targetedAddable', pager.targetedAddable.page + 1));
    document.querySelector('#contentAffiliateProfilePrev')?.addEventListener('click', () => setPage('profiles', pager.profiles.page - 1));
    document.querySelector('#contentAffiliateProfileNext')?.addEventListener('click', () => setPage('profiles', pager.profiles.page + 1));
    document.querySelector('#contentAffiliateOptimizationPrev')?.addEventListener('click', () => setPage('optimizationSuggestions', pager.optimizationSuggestions.page - 1));
    document.querySelector('#contentAffiliateOptimizationNext')?.addEventListener('click', () => setPage('optimizationSuggestions', pager.optimizationSuggestions.page + 1));
    document.querySelector('#contentAffiliateSuggestedRatePrev')?.addEventListener('click', () => setPage('suggestedRates', pager.suggestedRates.page - 1));
    document.querySelector('#contentAffiliateSuggestedRateNext')?.addEventListener('click', () => setPage('suggestedRates', pager.suggestedRates.page + 1));
    mountPageSizes();
  }
  let pagersBound = false;

  function render(data) {
    current = data || {};
    bindFx();
    bindTabs();
    bindAffiliateSubtabs();
    bindFilters();
    bindSortDelegation();
    bindPagers();
    bindConversionControls();
    bindValidationControls();
    populateStatusOptions(current);
    renderVideoTable(current);
    renderDailyTable(current);
    renderSessionTable(current);
    renderShopLiveTable(current);
    renderAffiliateTable(current);
    renderAffiliatePartnerTable(current);
    renderAffiliateContentTable(current);
    renderAffiliateCampaignMetricsTable(current);
    renderAffiliateOpenPerfTable(current);
    renderAffiliateTargetedPerfTable(current);
    renderAffiliateCampaignProductsTable(current);
    renderAffiliateValidationBillsTable(current);
    renderAffiliateTargetedCampaignsTable(current);
    renderAffiliateTargetedCampaignItemsTable(current);
    renderAffiliateTargetedCampaignAffiliatesTable(current);
    renderAffiliateShopSettingsTable(current);
    renderAffiliateNotAddedProductsTable(current);
    renderAffiliateTargetedAddableTable(current);
    renderAffiliateProfilesTable(current);
    renderAffiliateOptimizationTable(current);
    renderAffiliateSuggestedRatesTable(current);
    // ★ 转化订单明细：第一页随 /shop-content 带回；翻页 / 搜索走独立接口。
    //   同一份数据对象重绘（切换金额口径）时不重置页码与搜索词。
    if (current !== lastRenderData) {
      lastRenderData = current;
      const rows = Array.isArray(current.affiliateConversions) ? current.affiliateConversions : [];
      const totalRaw = current.totals && current.totals.affiliateConversions != null
        ? Number(current.totals.affiliateConversions) : rows.length;
      conversionState.rows = rows;
      conversionState.page = 1;
      conversionState.size = 20;
      conversionState.q = '';
      conversionState.total = Number.isFinite(totalRaw) ? totalRaw : rows.length;
      conversionState.seq += 1;
      const search = document.querySelector('#contentConversionSearch');
      if (search && 'value' in search) search.value = '';
    }
    renderConversionTable();
    // ★ 对账明细在弹窗内按账单加载：数据刷新时若弹窗正开着，按当前筛选重拉当前页。
    if (validationState.validationId) {
      const modal = document.querySelector('#validationReportModal');
      const open = Boolean(modal && modal.classList && typeof modal.classList.contains === 'function'
        && !modal.classList.contains('hidden'));
      if (open) loadValidationReport({ page: validationState.page });
    }
    applyTab();
  }
  let lastRenderData = null;

  // ── CSV 导出（当前页签，复用表格列定义） ─────────────────────

  function csvRow(cells) {
    return cells.map(cell => `"${String(cell == null ? '' : cell).replaceAll('"', '""')}"`).join(',');
  }

  function csvValueFor(column, row) {
    if (typeof column.exportValue === 'function') return column.exportValue(row);
    if (typeof column.cell === 'function') return column.cell(row);
    return row[column.key];
  }

  function pushCsvTable(lines, name, data) {
    const def = TABLES[name];
    const rows = sortRows(def.columns, filterRows(name, rawRows(name, data)), sortState[name]);
    lines.push(csvRow(def.columns.map(column => column.csvLabel || column.label)));
    for (const row of rows) {
      lines.push(csvRow(def.columns.map(column => csvValueFor(column, row))));
    }
  }

  function exportCsv() {
    // 导出当前页签；金额列同时带原币与折人民币（列定义与页面共用）。
    const data = current || {};
    const lines = [];
    lines.push(csvRow(['视频与直播', TAB_LABELS[activeTab] || activeTab]));
    if (activeTab === 'video') {
      lines.push('视频表现');
      pushCsvTable(lines, 'videos', data);
      lines.push('');
      lines.push('视频按天');
      pushCsvTable(lines, 'daily', data);
    } else if (activeTab === 'live') {
      lines.push('直播场次');
      pushCsvTable(lines, 'sessions', data);
      lines.push('');
      lines.push('店铺直播日报');
      pushCsvTable(lines, 'live', data);
    } else {
      lines.push('联盟营销日报');
      pushCsvTable(lines, 'affiliate', data);
      lines.push('');
      lines.push('联盟营销达人明细');
      pushCsvTable(lines, 'partners', data);
      lines.push('');
      lines.push('联盟营销内容明细');
      pushCsvTable(lines, 'contents', data);
      lines.push('');
      lines.push(`联盟营销转化订单明细（共 ${conversionState.total} 笔，导出当前页 ${conversionState.rows.length} 笔）`);
      lines.push(csvRow(conversionColumns.map(column => column.csvLabel || column.label)));
      for (const row of conversionState.rows) {
        lines.push(csvRow(conversionColumns.map(column => (
          typeof column.exportValue === 'function' ? column.exportValue(row) : row[column.key]
        ))));
      }
      lines.push('');
      lines.push('活动关键指标');
      pushCsvTable(lines, 'campaignMetrics', data);
      lines.push('');
      lines.push('开放推广商品表现');
      pushCsvTable(lines, 'openPerf', data);
      lines.push('');
      lines.push('定向活动表现');
      pushCsvTable(lines, 'targetedPerf', data);
      lines.push('');
      lines.push('已加入开放推广商品');
      pushCsvTable(lines, 'campaignProducts', data);
      lines.push('');
      lines.push('结算账单');
      pushCsvTable(lines, 'validationBills', data);
      lines.push('');
      lines.push('定向活动列表');
      pushCsvTable(lines, 'targetedCampaigns', data);
      lines.push('');
      lines.push('定向活动商品设置');
      pushCsvTable(lines, 'targetedCampaignItems', data);
      lines.push('');
      lines.push('定向活动合作达人');
      pushCsvTable(lines, 'targetedCampaignAffiliates', data);
      lines.push('');
      lines.push('开放推广店铺设置');
      pushCsvTable(lines, 'shopSettings', data);
      lines.push('');
      lines.push('未加入开放推广商品');
      pushCsvTable(lines, 'notAddedProducts', data);
      lines.push('');
      lines.push('可加入定向活动商品');
      pushCsvTable(lines, 'targetedAddable', data);
      lines.push('');
      lines.push('达人档案（推荐 / 已管理 / 定向活动关联）');
      pushCsvTable(lines, 'profiles', data);
      lines.push('');
      lines.push('商品优化建议');
      pushCsvTable(lines, 'optimizationSuggestions', data);
      lines.push('');
      lines.push('商品建议佣金率');
      pushCsvTable(lines, 'suggestedRates', data);
      lines.push('');
      lines.push(`结算对账明细（弹窗当前页，共 ${validationState.total} 行，导出 ${validationState.rows.length} 行${validationState.validationId ? `，账单 ${validationState.validationId}` : ''}）`);
      lines.push(csvRow(validationReportColumns.map(column => column.csvLabel || column.label)));
      for (const row of validationState.rows) {
        lines.push(csvRow(validationReportColumns.map(column => (
          typeof column.exportValue === 'function' ? column.exportValue(row) : row[column.key]
        ))));
      }
    }
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `视频与直播-${TAB_LABELS[activeTab] || activeTab}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    if (typeof setTimeout === 'function') {
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } else {
      URL.revokeObjectURL(link.href);
    }
  }

  window.ShopeeShopContent = { render, exportCsv, switchTab, openPartnerHistory, closePartnerHistory };
  window.ShopeeShopContent.currentTab = () => activeTab;
  window.ShopeeShopContent.currentAffiliateSubtab = () => activeAffiliateSubtab;
  window.ShopeeShopContent.loadConversions = loadConversions;
  window.ShopeeShopContent.loadValidationReport = loadValidationReport;
  window.ShopeeShopContent.openValidationReport = openValidationReport;
  window.ShopeeShopContent.closeValidationReport = closeValidationReport;
  window.ShopeeShopContent.openConversionItems = openConversionItems;
  window.ShopeeShopContent.closeConversionItems = closeConversionItems;
  bindCoverageAction();
  bindHistory();
  bindConversionControls();
  bindValidationControls();
  bindAffiliateSubtabs();
  applyAffiliateSubtab();
  bindPagers();
  // ★ 页签点击在脚本加载时就绑好，不能等 render() ——
  //   render() 要等 /shop-content 返回，接口慢或失败时页签一直点不动，
  //   用户看到的就是「点导航栏没反应」。绑好后即使数据还没回来也能先切面板。
  bindTabs();
})();
