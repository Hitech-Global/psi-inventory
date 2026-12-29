'use strict';

/**
 * TikTok 内容营销页：短视频 / 直播 / 联盟营销 三个页签。
 *
 * 布局与交互对齐 Shopee 内容营销页（web/shop-content-ui-v1.js）：
 *   顶部页签 + 导出/刷新 → KPI 卡片 → 金额口径条 → 筛选条 → panel + content-table + 分页。
 * 数据由 app.js 分片请求 /api/shopee-analytics/tiktok-content?section=... 后交给 render()。
 *
 * ★ 每张表标明数据来源（Accounts API / Marketing API / Shop Open API），口径不同不混加。
 * ★ 平台没报的数显示「—」而不是 0。
 * ★ 金额带币种，折人民币由后端按系统汇率算好（*Cny），前端只用 FxUi.money 展示。
 */

(function () {
  const TABS = ['video', 'live', 'affiliate'];
  const TAB_LABELS = { video: '短视频', live: '直播', affiliate: '联盟营销' };
  const AFFILIATE_SUBTABS = ['overview', 'partners', 'contents', 'conversions'];
  const PAGE_SIZE_DEFAULT = 20;
  const PREFIX = 'tiktokContent';
  let current = null;
  let bound = false;
  let fxBound = false;

  const pager = {
    videos: { page: 1, size: PAGE_SIZE_DEFAULT },
    daily: { page: 1, size: PAGE_SIZE_DEFAULT },
    sessions: { page: 1, size: PAGE_SIZE_DEFAULT },
    live: { page: 1, size: PAGE_SIZE_DEFAULT },
    affiliate: { page: 1, size: PAGE_SIZE_DEFAULT },
    partners: { page: 1, size: PAGE_SIZE_DEFAULT },
    contents: { page: 1, size: PAGE_SIZE_DEFAULT },
    conversions: { page: 1, size: PAGE_SIZE_DEFAULT },
  };
  const sortState = {
    videos: null, daily: null, sessions: null, live: null,
    affiliate: null, partners: null, contents: null, conversions: null,
  };
  // 短视频行内展开（对齐店铺活动「商品折扣」：点行或行尾「展开」，在原位铺开全部字段 + 按天趋势）。
  const expandedVideoKeys = new Set();
  // 视频封面：Marketing API 不返回封面，先读后端缓存；仍缺时探测浏览器能否连 TikTok，能连就用官方播放器 iframe 当缩略图。
  let tiktokReachable = null; // null 未探测 / true 可连 / false 不可连
  let tiktokReachProbe = null;
  const coverRequested = new Set();
  const filters = {
    videoQuery: '', videoSource: '',
    liveQuery: '', liveDate: '',
    affiliateQuery: '', affiliateSource: '',
  };

  function readSaved(key, allowed, fallback) {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return fallback;
      const saved = window.localStorage.getItem(key);
      return allowed.includes(saved) ? saved : fallback;
    } catch (error) { return fallback; }
  }
  function remember(key, value) {
    try { if (window.localStorage) window.localStorage.setItem(key, value); } catch (error) { /* 忽略 */ }
  }
  let activeTab = readSaved('tiktok-content-tab', TABS, 'video');
  let activeAffiliateSubtab = readSaved('tiktok-affiliate-subtab', AFFILIATE_SUBTABS, 'overview');

  function esc(value) {
    return String(value == null ? '' : value)
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }
  function isMissing(value) {
    return value === null || value === undefined || value === '';
  }
  function num(value, digits = 2) {
    if (isMissing(value)) return '—';
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return n.toLocaleString('zh-CN', { maximumFractionDigits: digits });
  }
  function pct(value) {
    if (isMissing(value)) return '—';
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return `${(n * 100).toFixed(2)}%`;
  }
  /** 平台比率字段兼容两种口径：0~1 的小数按比例放大，已是百分数（如 12.3）则原样加 %。 */
  function ratio(value) {
    if (isMissing(value)) return '—';
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    const shown = n > 0 && n <= 1 ? n * 100 : n;
    return `${shown.toFixed(2)}%`;
  }
  function linkHtml(url, label = '打开') {
    const href = String(url || '');
    if (!/^https?:\/\//i.test(href)) return '—';
    return `<a class="content-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
  }
  /** 金额：走全局 FxUi.money（原币 / 人民币 / 双显示）；FxUi 未加载时退化为原币数字。 */
  function moneyHtml(row, field) {
    if (!row) return '—';
    const amount = row[field];
    const currency = row.currency || '';
    const cny = row[`${field}Cny`];
    if (window.FxUi && typeof window.FxUi.money === 'function') {
      return window.FxUi.money(amount, currency, cny);
    }
    return isMissing(amount) ? '—' : `${num(amount)} <small>${esc(currency)}</small>`;
  }
  function sumField(rows, field) {
    let total = null;
    for (const row of rows || []) {
      const value = row && row[field];
      if (!isMissing(value) && Number.isFinite(Number(value))) total = (total || 0) + Number(value);
    }
    return total;
  }
  function uniqueCount(rows, field) {
    const set = new Set();
    for (const row of rows || []) if (row && row[field]) set.add(String(row[field]));
    return set.size;
  }
  function sourceOptions(rows) {
    const set = new Set();
    for (const row of rows || []) if (row && row.source) set.add(String(row.source));
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }
  /** 取第一个有值的字段（不同来源字段名不同，如 profileViews / profileVisits）。 */
  function firstValue(row, fields) {
    for (const field of fields) {
      if (row && !isMissing(row[field])) return row[field];
    }
    return null;
  }
  function textOr(value) {
    return isMissing(value) ? '—' : esc(String(value));
  }

  // ── 短视频行内展开：主表看关键指标，点行 / 「展开」在原位铺开全部已返回字段 + 按天趋势 ──

  function videoDetailKey(row) {
    return [row.source || '', row.advertiserId || '', row.openId || '', row.eventDate || '',
      row.videoId || '', row.adId || ''].join('|');
  }
  function findVideoDetailRow(key) {
    const rows = (current && current.videos) || [];
    return rows.find(row => row && videoDetailKey(row) === key) || null;
  }
  function isVideoExpanded(key) {
    return expandedVideoKeys.has(key);
  }
  function setVideoRowExpanded(key, expanded) {
    if (!key) return;
    if (expanded) expandedVideoKeys.add(key);
    else expandedVideoKeys.delete(key);
  }
  function toggleVideoRow(key) {
    if (!key) return false;
    if (expandedVideoKeys.has(key)) expandedVideoKeys.delete(key);
    else expandedVideoKeys.add(key);
    paintTable('videos');
    return expandedVideoKeys.has(key);
  }
  function videoCoverUrl(row) {
    const url = String((row && row.coverUrl) || '');
    return /^https?:\/\//i.test(url) ? url : '';
  }
  function isTikTokVideoId(value) {
    return /^\d{8,24}$/.test(String(value == null ? '' : value).trim());
  }
  /** 列表缩略图：有封面用 <img>；没封面但浏览器能连 TikTok 时用官方播放器 iframe 显示首帧；否则显示渐变播放占位。 */
  function videoThumbBoxHtml(row) {
    const coverUrl = videoCoverUrl(row);
    const videoId = String((row && row.videoId) || '');
    if (coverUrl) {
      return `<span class="content-video-thumb-wrap" title="视频封面"><img class="content-video-thumb-img" src="${esc(coverUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" /></span>`;
    }
    if (isTikTokVideoId(videoId) && tiktokReachable === true) {
      return `<span class="content-video-thumb-wrap is-player" title="TikTok 视频预览"><iframe class="content-video-thumb-frame" src="https://www.tiktok.com/player/v1/${esc(videoId)}?autoplay=0&music_info=0&description=0" loading="lazy" tabindex="-1" aria-hidden="true" scrolling="no"></iframe></span>`;
    }
    return '<span class="content-video-thumb-wrap is-empty" title="暂无封面：TikTok Marketing API 不返回封面，服务器连通 TikTok 后可解析；点开可看视频链接"></span>';
  }
  /** 展开区大图：同上，有封面用图，否则能连 TikTok 时用播放器 iframe。 */
  function videoHeroCoverHtml(row) {
    const coverUrl = videoCoverUrl(row);
    const videoId = String((row && row.videoId) || '');
    if (coverUrl) {
      return `<span class="content-video-expand-cover-wrap" title="视频封面"><img class="content-video-expand-cover-img" src="${esc(coverUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" /></span>`;
    }
    if (isTikTokVideoId(videoId) && tiktokReachable === true) {
      return `<span class="content-video-expand-cover-wrap is-player" title="TikTok 视频预览"><iframe class="content-video-expand-cover-frame" src="https://www.tiktok.com/player/v1/${esc(videoId)}?autoplay=0&music_info=0&description=0" loading="lazy" tabindex="-1" aria-hidden="true" scrolling="no"></iframe></span>`;
    }
    return '';
  }
  /** 探测浏览器能否访问 TikTok（no-cors 请求只判断网络可达，不读响应）；能连则重绘让播放器 iframe 作为封面出现。 */
  function probeTikTokReachability() {
    if (tiktokReachable !== null || tiktokReachProbe) return;
    if (typeof fetch !== 'function') { tiktokReachable = false; return; }
    try {
      tiktokReachProbe = fetch('https://www.tiktok.com/favicon.ico', { mode: 'no-cors', cache: 'no-store' })
        .then(() => { tiktokReachable = true; })
        .catch(() => { tiktokReachable = false; })
        .then(() => {
          tiktokReachProbe = null;
          if (current && activeTab === 'video') paintTable('videos');
        });
    } catch (error) {
      tiktokReachable = false;
    }
  }
  /** 把缺封面的视频 ID 交给后端解析（读公开页 → 落 tiktok_video_covers），拿到后写回当前数据并重绘。 */
  function resolveMissingCovers(options = {}) {
    const force = Boolean(options && options.force);
    const rows = (current && current.videos) || [];
    const ids = [...new Set(rows
      .filter(row => !videoCoverUrl(row) && isTikTokVideoId(row.videoId))
      .map(row => String(row.videoId)))];
    if (!ids.length) return;
    probeTikTokReachability();
    if (typeof fetch !== 'function') return;
    const key = `${force ? 'force|' : ''}${ids.slice().sort().join(',')}`;
    if (coverRequested.has(key)) return;
    coverRequested.add(key);
    fetch('/api/shopee-analytics/tiktok-content/covers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ ids: ids.slice(0, 24), force }),
    }).then(response => (response && response.ok ? response.json() : null))
      .then(payload => {
        const covers = (payload && payload.covers) || {};
        let changed = false;
        for (const row of (current && current.videos) || []) {
          const url = covers[String(row.videoId || '')];
          if (url && !videoCoverUrl(row)) { row.coverUrl = url; changed = true; }
        }
        if (changed) paintTable('videos');
      })
      .catch(() => {});
  }
  function sourceKind(row) {
    const source = String((row && row.source) || '');
    if (source.includes('Accounts')) return 'accounts';
    if (source.includes('Marketing')) return 'marketing';
    return 'other';
  }
  function sourceShortLabel(row) {
    const kind = sourceKind(row);
    if (kind === 'accounts') return '账号视频';
    if (kind === 'marketing') return '广告视频';
    return row.source || '—';
  }
  /** 受众国家/城市/曝光来源：兼容数组对象、对象映射或 JSON 字符串，统一成 {label, value}。 */
  function breakdownEntries(value) {
    let list = value;
    if (typeof list === 'string') {
      try { list = JSON.parse(list); } catch (error) { return []; }
    }
    if (Array.isArray(list)) {
      return list.map(item => {
        if (item == null) return null;
        if (typeof item !== 'object') return { label: String(item), value: '' };
        const keys = Object.keys(item);
        const labelKey = keys.find(key => /country|city|region|source|name|type/i.test(key)) || keys[0];
        const valueKey = keys.find(key => key !== labelKey && /value|percent|ratio|count|rate|share|number/i.test(key))
          || keys.find(key => key !== labelKey);
        const label = item[labelKey];
        const val = valueKey ? item[valueKey] : '';
        return {
          label: label == null ? '—' : String(label),
          value: val == null || typeof val === 'object' ? '' : String(val),
        };
      }).filter(Boolean);
    }
    if (list && typeof list === 'object') {
      return Object.entries(list).map(([key, val]) => ({
        label: key,
        value: val == null || typeof val === 'object' ? '' : String(val),
      }));
    }
    return [];
  }
  function breakdownHtml(value) {
    const entries = breakdownEntries(value);
    if (!entries.length) return '<span class="tiktok-video-missing">—</span>';
    return `<div class="tiktok-video-chips">${entries.map(entry => (
      `<span class="tiktok-video-chip">${esc(entry.label)}${entry.value ? ` <b>${esc(entry.value)}</b>` : ''}</span>`
    )).join('')}</div>`;
  }
  function detailPair(label, html) {
    return `<div class="tiktok-video-kv"><span>${esc(label)}</span><strong>${html}</strong></div>`;
  }
  /** 同一条视频在当前已加载数据里的全部日期行（广告行按 adId+广告账户，账号行按 videoId+来源）。 */
  function videoTrendRows(row) {
    const rows = (current && current.videos) || [];
    const matches = item => {
      if (!item || !item.eventDate) return false;
      if (row.adId) {
        return String(item.adId || '') === String(row.adId)
          && String(item.advertiserId || '') === String(row.advertiserId || '');
      }
      return String(item.videoId || '') === String(row.videoId || '')
        && String(item.source || '') === String(row.source || '');
    };
    return rows.filter(matches).slice().sort((a, b) => String(a.eventDate).localeCompare(String(b.eventDate)));
  }
  function videoTrendHtml(row) {
    const rows = videoTrendRows(row);
    if (!rows.length) return '<p class="tiktok-video-missing">当前筛选范围内没有该视频的按天数据。</p>';
    if (rows.length === 1) {
      return `<p class="tiktok-video-missing">当前筛选范围内该视频只有 1 天数据（${esc(rows[0].eventDate || '—')}）；放宽顶部日期范围后可看按天走势。</p>`;
    }
    const body = rows.map(item => `<tr>
      <td>${esc(item.eventDate || '—')}</td>
      <td class="num">${num(item.views)}</td>
      <td class="num">${num(item.watched2s)}</td>
      <td class="num">${num(item.watched6s)}</td>
      <td class="num">${num(item.averageTimeWatched, 1)}</td>
      <td class="num">${ratio(item.fullWatchedRate)}</td>
      <td class="num">${num(item.likes)}</td>
      <td class="num">${num(item.comments)}</td>
      <td class="num">${num(item.shares)}</td>
      <td class="num">${num(item.favorites)}</td>
      <td class="num">${num(item.impressions)}</td>
      <td class="num">${num(item.clicks)}</td>
      <td class="num">${ratio(item.ctr)}</td>
      <td class="num">${isMissing(item.spend) ? '—' : moneyHtml(item, 'spend')}</td>
    </tr>`).join('');
    return `<div class="content-video-trend-scroll"><table class="content-video-trend-table">
      <thead><tr><th>日期</th><th class="num">播放 / 观看</th><th class="num">2s 播放</th><th class="num">6s 播放</th>
        <th class="num">平均观看(秒)</th><th class="num">完播率</th><th class="num">点赞</th><th class="num">评论</th>
        <th class="num">分享</th><th class="num">收藏</th><th class="num">曝光</th><th class="num">点击</th>
        <th class="num">CTR</th><th class="num">广告花费</th></tr></thead>
      <tbody>${body}</tbody></table></div>`;
  }
  function chipHtml(label, value) {
    if (isMissing(value)) return '';
    const textValue = String(value).trim();
    if (!textValue || textValue === '—') return '';
    return `<span class="content-video-chip"><em>${esc(label)}</em>${esc(textValue)}</span>`;
  }
  /** 行内展开正文：全部已返回字段 + 受众画像 + 当前筛选范围内的按天趋势（缺字段显示「—」不估算）。 */
  function videoExpandHtml(row) {
    const coverUrl = videoCoverUrl(row);
    const cover = videoHeroCoverHtml(row);
    const links = [
      ['原视频', row.shareUrl],
      ['嵌入链接', row.embedUrl],
      ['广告播放地址', row.playableUrl],
      ['落地页', row.landingPageUrl],
    ].filter(([, url]) => /^https?:\/\//i.test(String(url || '')))
      .map(([label, url]) => `<a class="content-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`)
      .join('');
    const flag = value => (isMissing(value) ? '' : (value ? '是' : '否'));
    const chips = [
      chipHtml('数据来源', row.source),
      chipHtml('视频 ID', row.videoId),
      chipHtml('广告 ID', row.adId),
      chipHtml('作品 / 商品项 ID', row.itemId),
      chipHtml('账号 / 广告账户', row.accountName || row.advertiserId),
      chipHtml('时长', isMissing(row.durationSeconds) ? '' : `${num(row.durationSeconds, 1)} 秒`),
      chipHtml('媒体类型', row.mediaType),
      chipHtml('是否广告', flag(row.isAd)),
      chipHtml('AI 生成', flag(row.isAiGenerated)),
      chipHtml('广告状态', row.adStatus),
      chipHtml('广告活动', row.campaignName),
      chipHtml('广告组', row.adgroupName),
      chipHtml('广告格式', row.adFormat),
      chipHtml('广告创建时间', row.adCreateTime),
    ].filter(Boolean).join('');

    const performance = [
      detailPair('播放 / 观看', num(row.views)),
      detailPair('曝光', num(row.impressions)),
      detailPair('2s 播放', num(row.watched2s)),
      detailPair('6s 播放', num(row.watched6s)),
      detailPair('平均观看（秒）', num(row.averageTimeWatched, 1)),
      detailPair('完播率', ratio(row.fullWatchedRate)),
      detailPair('触达人数', num(row.reach)),
      detailPair('点赞', num(row.likes)),
      detailPair('评论', num(row.comments)),
      detailPair('分享', num(row.shares)),
      detailPair('收藏', num(row.favorites)),
      detailPair('带来新粉', num(row.newFollowers)),
      detailPair('主页访问', num(firstValue(row, ['profileViews', 'profileVisits']))),
      detailPair('直播观看', num(row.liveViews)),
      detailPair('总播放时长（秒）', num(row.totalTimeWatched, 1)),
      detailPair('广告花费', isMissing(row.spend) ? '—' : moneyHtml(row, 'spend')),
    ].join('');

    const delivery = [
      detailPair('广告活动', textOr(row.campaignName)),
      detailPair('广告组', textOr(row.adgroupName)),
      detailPair('广告状态', textOr(row.adStatus)),
      detailPair('广告格式', textOr(row.adFormat)),
      detailPair('广告创建时间', textOr(row.adCreateTime)),
      detailPair('新增关注', num(row.follows)),
      detailPair('点击', num(row.clicks)),
      detailPair('CTR', ratio(row.ctr)),
    ].join('');

    const heroText = row.adText
      ? `<div class="content-video-expand-caption"><span>广告文案</span><p>${esc(String(row.adText))}</p></div>` : '';
    const hero = (cover || links || heroText)
      ? `<div class="content-video-expand-hero">${cover}<div class="content-video-expand-hero-text"><div class="content-video-expand-links">${links || '<span class="tiktok-video-missing">该来源未返回可跳转链接</span>'}</div>${heroText}</div></div>`
      : '';

    const audience = [
      ['受众国家', row.audienceCountries],
      ['受众城市', row.audienceCities],
      ['曝光来源', row.impressionSources],
    ].filter(([, value]) => breakdownEntries(value).length);
    const audienceHtml = audience.length
      ? `<section class="content-video-expand-section"><h4>受众画像</h4>${audience.map(([label, value]) => (
        `<div class="tiktok-video-audience"><span class="tiktok-video-audience-label">${esc(label)}</span>${breakdownHtml(value)}</div>`
      )).join('')}</section>`
      : '';

    const colspan = TABLE_DEFS.videos.columns.length;
    return `<tr class="content-video-expand-row"><td colspan="${colspan}"><div class="content-video-expand">
      <div class="content-video-expand-head"><div class="content-video-expand-chips">${chips}</div></div>
      ${hero}
      <div class="content-video-expand-grid">
        <section class="content-video-expand-section"><h4>播放与互动</h4><div class="tiktok-video-kv-grid">${performance}</div></section>
        <section class="content-video-expand-section"><h4>广告投放</h4><div class="tiktok-video-kv-grid">${delivery}</div></section>
      </div>
      ${audienceHtml}
      <section class="content-video-expand-section"><h4>按天趋势（当前筛选范围内）</h4>${videoTrendHtml(row)}</section>
      <p class="content-video-expand-note">「—」表示该数据来源未返回此字段：Marketing API 不提供时长、平均观看时长、完播率、收藏、受众画像；Accounts API 的触达、平均观看、完播率、收藏、受众画像需 video.insights scope。以上全部为已落库的官方 API 返回值，未做估算。</p>
    </div></td></tr>`;
  }

  // ── 表格配置（列定义驱动：页面渲染 / 排序 / 筛选 / 导出共用） ──────────

  /** CSV 导出用：短视频表导出全部可获取字段（主表只放关键列，避免把 20+ 列挤在一屏）。 */
  const VIDEO_EXPORT_COLUMNS = [
    { key: 'title', label: '视频' },
    { key: 'eventDate', label: '日期' },
    { key: 'source', label: '来源' },
    { key: 'videoId', label: '视频 ID' },
    { key: 'adId', label: '广告 ID' },
    { key: 'itemId', label: '作品 / 商品项 ID' },
    { key: 'account', label: '账号 / 广告账户', exportValue: row => row.accountName || row.advertiserId || '' },
    { key: 'durationSeconds', label: '时长(秒)' },
    { key: 'views', label: '播放 / 观看' },
    { key: 'watched2s', label: '2s 播放' },
    { key: 'watched6s', label: '6s 播放' },
    { key: 'averageTimeWatched', label: '平均观看(秒)' },
    { key: 'fullWatchedRate', label: '完播率' },
    { key: 'likes', label: '点赞' },
    { key: 'comments', label: '评论' },
    { key: 'shares', label: '分享' },
    { key: 'favorites', label: '收藏' },
    { key: 'newFollowers', label: '带来新粉' },
    { key: 'profileViews', label: '主页访问', exportValue: row => firstValue(row, ['profileViews', 'profileVisits']) },
    { key: 'reach', label: '触达人数' },
    { key: 'impressions', label: '曝光' },
    { key: 'clicks', label: '点击' },
    { key: 'ctr', label: 'CTR' },
    { key: 'liveViews', label: '直播观看' },
    { key: 'spend', label: '广告花费' },
    { key: 'shareUrl', label: '原视频' },
    { key: 'campaignName', label: '广告活动' },
    { key: 'adgroupName', label: '广告组' },
    { key: 'adStatus', label: '广告状态' },
    { key: 'adText', label: '广告文案' },
  ];

  function stackCell(main, subs) {
    const list = (Array.isArray(subs) ? subs : (subs ? [subs] : [])).filter(Boolean);
    return `<span class="content-video-stack"><strong>${main}</strong>${list.map(text => `<small>${text}</small>`).join('')}</span>`;
  }

  const TABLE_DEFS = {
    videos: {
      bodyId: 'tiktokContentVideoBody', headId: 'tiktokContentVideoHead', metaId: 'tiktokContentVideoMeta',
      pagerId: 'tiktokContentVideo', rowsOf: data => data.videos || [],
      emptyText: '暂无视频明细：Accounts API 需先在「平台接入」授权自有账号并点「实时拉取账号视频」；Marketing API 需广告账户有投放中的视频广告（数据来自广告级整合报表）。',
      matches: row => {
        const q = filters.videoQuery.trim().toLowerCase();
        if (filters.videoSource && String(row.source || '') !== filters.videoSource) return false;
        if (!q) return true;
        return [row.title, row.videoId, row.adId, row.adText, row.source, row.advertiserId, row.accountName, row.openId]
          .some(v => String(v || '').toLowerCase().includes(q));
      },
      exportColumns: VIDEO_EXPORT_COLUMNS,
      columns: [
        {
          key: 'title', label: '视频', width: 230,
          render: row => {
            const title = row.title || row.videoId || '—';
            const cover = videoThumbBoxHtml(row);
            const sub = [
              row.videoId ? `ID ${row.videoId}` : '',
              row.adId && row.adId !== row.videoId ? `广告 ${row.adId}` : '',
            ].filter(Boolean).join(' · ');
            return `<div class="content-video-cell">${cover}<div class="content-title-cell"><strong title="${esc(title)}">${esc(title)}</strong>${sub ? `<span class="content-sub" title="${esc(sub)}">${esc(sub)}</span>` : ''}</div></div>`;
          },
          sortValue: row => row.title || row.videoId || '',
        },
        { key: 'eventDate', label: '日期', width: 80, render: row => esc(row.eventDate || '—') },
        {
          key: 'account', label: '账号 / 广告账户', width: 116,
          render: row => {
            const name = row.accountName || row.advertiserId || '';
            return name ? `<span title="${esc(name)}">${esc(name)}</span>` : '—';
          },
          sortValue: row => row.accountName || row.advertiserId || '',
        },
        {
          key: 'source', label: '来源', width: 92,
          render: row => `<span class="content-video-src is-${sourceKind(row)}" title="${esc(row.source || '')}">${esc(sourceShortLabel(row))}</span>`,
          sortValue: row => sourceShortLabel(row),
        },
        {
          key: 'durationSeconds', label: '时长', width: 54, num: true,
          render: row => (isMissing(row.durationSeconds) ? '—' : `${num(row.durationSeconds, 1)}s`),
        },
        {
          key: 'views', label: '播放 / 观看', width: 96, num: true, group: 'watch',
          render: row => {
            const subs = [];
            if (!isMissing(row.watched2s)) subs.push(`2s ${num(row.watched2s)}`);
            if (!isMissing(row.watched6s)) subs.push(`6s ${num(row.watched6s)}`);
            return stackCell(num(row.views), subs.map(esc));
          },
        },
        {
          key: 'fullWatchedRate', label: '完播率', width: 82, num: true, group: 'watch',
          render: row => {
            const subs = isMissing(row.averageTimeWatched) ? [] : [esc(`均看 ${num(row.averageTimeWatched, 1)}s`)];
            return stackCell(ratio(row.fullWatchedRate), subs);
          },
        },
        { key: 'likes', label: '点赞', width: 60, num: true, group: 'engage', render: row => num(row.likes) },
        { key: 'comments', label: '评论', width: 60, num: true, group: 'engage', render: row => num(row.comments) },
        { key: 'shares', label: '分享', width: 60, num: true, group: 'engage', render: row => num(row.shares) },
        {
          key: 'impressions', label: '曝光', width: 88, num: true, group: 'watch',
          render: row => {
            const subs = [];
            if (!isMissing(row.clicks)) subs.push(`点击 ${num(row.clicks)}`);
            if (!isMissing(row.ctr)) subs.push(`CTR ${ratio(row.ctr)}`);
            return stackCell(num(row.impressions), subs.map(esc));
          },
        },
        {
          key: 'spend', label: '广告花费', width: 96, num: true, group: 'money',
          render: row => (isMissing(row.spend) ? '—' : moneyHtml(row, 'spend')),
        },
        {
          key: 'detail', label: '详情', width: 64, num: true, sortable: false, exportable: false,
          render: row => {
            const key = videoDetailKey(row);
            const open = expandedVideoKeys.has(key);
            return `<button type="button" class="content-video-toggle${open ? ' is-open' : ''}" data-tiktok-video-toggle="${esc(key)}" aria-expanded="${open ? 'true' : 'false'}">${open ? '收起' : '展开'}<span class="content-video-chevron" aria-hidden="true">▾</span></button>`;
          },
        },
      ],
    },
    daily: {
      bodyId: 'tiktokContentDailyBody', headId: 'tiktokContentDailyHead', metaId: 'tiktokContentDailyMeta',
      pagerId: 'tiktokContentDaily', rowsOf: data => data.videoDaily || [],
      matches: row => {
        const q = filters.videoQuery.trim().toLowerCase();
        if (!q) return true;
        return [row.shopName, row.shopId].some(v => String(v || '').toLowerCase().includes(q));
      },
      columns: [
        { key: 'eventDate', label: '日期', render: row => esc(row.eventDate || '—') },
        { key: 'shopName', label: '店铺', render: row => esc(row.shopName || row.shopId || '—'), sortValue: row => row.shopName || row.shopId || '' },
        { key: 'videoGmv', label: '视频 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'videoGmv') },
        { key: 'videoAttributedGmv', label: '视频归因 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'videoAttributedGmv') },
        { key: 'videoIndirectGmv', label: '视频间接 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'videoIndirectGmv') },
        { key: 'creatorVideoGmv', label: '达人视频 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'creatorVideoGmv') },
        { key: 'creatorVideoAttributedGmv', label: '达人视频归因 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'creatorVideoAttributedGmv') },
        { key: 'creatorVideoIndirectGmv', label: '达人视频间接 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'creatorVideoIndirectGmv') },
        { key: 'sellerVideoGmv', label: '店铺视频 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'sellerVideoGmv') },
        { key: 'sellerVideoAttributedGmv', label: '店铺视频归因 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'sellerVideoAttributedGmv') },
        { key: 'productImpressions', label: '商品曝光', num: true, group: 'watch', render: row => num(row.productImpressions) },
        { key: 'uniqueProductImpressions', label: '独立商品曝光', num: true, group: 'watch', render: row => num(row.uniqueProductImpressions) },
        { key: 'productClicks', label: '商品点击', num: true, group: 'watch', render: row => num(row.productClicks) },
        { key: 'uniqueClicks', label: '独立点击', num: true, group: 'watch', render: row => num(row.uniqueClicks) },
        { key: 'avgVisitors', label: '平均访客', num: true, group: 'watch', render: row => num(row.avgVisitors, 1) },
        { key: 'avgPageViews', label: '平均页面浏览', num: true, group: 'watch', render: row => num(row.avgPageViews, 1) },
        { key: 'ordersCount', label: '订单数（全店）', num: true, group: 'convert', render: row => num(row.ordersCount) },
      ],
    },
    sessions: {
      bodyId: 'tiktokContentSessionBody', headId: 'tiktokContentSessionHead', metaId: 'tiktokContentSessionMeta',
      pagerId: 'tiktokContentSession', rowsOf: data => data.sessions || [],
      matches: row => {
        const q = filters.liveQuery.trim().toLowerCase();
        if (filters.liveDate && String(row.eventDate || '') !== filters.liveDate) return false;
        if (!q) return true;
        return [row.shopName, row.shopId, row.sessionType].some(v => String(v || '').toLowerCase().includes(q));
      },
      columns: [
        { key: 'eventDate', label: '日期', render: row => esc(row.eventDate || '—') },
        { key: 'shopName', label: '店铺', render: row => esc(row.shopName || row.shopId || '—'), sortValue: row => row.shopName || row.shopId || '' },
        { key: 'sessionType', label: '直播类型', render: row => esc(row.sessionType || '—') },
        { key: 'liveGmv', label: '直播 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'liveGmv') },
        { key: 'liveAttributedGmv', label: '归因 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'liveAttributedGmv') },
        { key: 'liveIndirectGmv', label: '间接 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'liveIndirectGmv') },
      ],
    },
    live: {
      bodyId: 'tiktokContentLiveBody', headId: 'tiktokContentLiveHead', metaId: 'tiktokContentLiveMeta',
      pagerId: 'tiktokContentLive', rowsOf: data => data.shopLivestreamDaily || [],
      matches: row => {
        const q = filters.liveQuery.trim().toLowerCase();
        if (filters.liveDate && String(row.eventDate || '') !== filters.liveDate) return false;
        if (!q) return true;
        return [row.shopName, row.shopId].some(v => String(v || '').toLowerCase().includes(q));
      },
      columns: [
        { key: 'eventDate', label: '日期', render: row => esc(row.eventDate || '—') },
        { key: 'shopName', label: '店铺', render: row => esc(row.shopName || row.shopId || '—'), sortValue: row => row.shopName || row.shopId || '' },
        { key: 'liveGmv', label: '直播 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'liveGmv') },
        { key: 'liveAttributedGmv', label: '归因 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'liveAttributedGmv') },
        { key: 'sellerLiveGmv', label: '店铺自播 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'sellerLiveGmv') },
        { key: 'creatorLiveGmv', label: '达人直播 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'creatorLiveGmv') },
        { key: 'productClicks', label: '商品点击', num: true, group: 'watch', render: row => num(row.productClicks) },
        { key: 'ordersCount', label: '订单数', num: true, group: 'convert', render: row => num(row.ordersCount) },
      ],
    },
    affiliate: {
      bodyId: 'tiktokContentAffiliateBody', headId: 'tiktokContentAffiliateHead', metaId: 'tiktokContentAffiliateMeta',
      pagerId: 'tiktokContentAffiliate', rowsOf: data => data.affiliateDaily || [],
      matches: row => {
        const q = filters.affiliateQuery.trim().toLowerCase();
        if (!q) return true;
        return [row.shopName, row.shopId].some(v => String(v || '').toLowerCase().includes(q));
      },
      columns: [
        { key: 'eventDate', label: '日期', render: row => esc(row.eventDate || '—') },
        { key: 'shopName', label: '店铺', render: row => esc(row.shopName || row.shopId || '—'), sortValue: row => row.shopName || row.shopId || '' },
        { key: 'creatorGmv', label: '达人 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'creatorGmv') },
        { key: 'creatorLiveGmv', label: '达人直播 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'creatorLiveGmv') },
        { key: 'creatorVideoGmv', label: '达人视频 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'creatorVideoGmv') },
        { key: 'affiliateProductCardGmv', label: '联盟商品卡 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'affiliateProductCardGmv') },
        { key: 'ordersCount', label: '订单数', num: true, group: 'convert', render: row => num(row.ordersCount) },
      ],
    },
    partners: {
      bodyId: 'tiktokContentPartnerBody', headId: 'tiktokContentPartnerHead', metaId: 'tiktokContentPartnerMeta',
      pagerId: 'tiktokContentPartner', rowsOf: data => data.affiliatePartners || [],
      emptyText: '暂无达人明细：需 TikTok 应用具备 Read Seller Affiliate Collaboration 权限（缺权限时平台返回 105005），并在「平台接入」完成授权/达人同步后显示。',
      matches: row => {
        const q = filters.affiliateQuery.trim().toLowerCase();
        if (!q) return true;
        return [row.nickname, row.username, row.creatorUserId, row.shopId].some(v => String(v || '').toLowerCase().includes(q));
      },
      columns: [
        { key: 'eventDate', label: '日期', render: row => esc(row.eventDate || '—') },
        {
          key: 'nickname', label: '达人',
          render: row => {
            const name = row.nickname || row.username || row.creatorUserId || '—';
            const sub = [row.username ? `@${row.username}` : '', row.creatorUserId ? `ID ${row.creatorUserId}` : ''].filter(Boolean).join(' · ');
            return `<div class="content-title-cell"><strong>${esc(name)}</strong><span class="content-sub">${esc(sub || '—')}</span></div>`;
          },
          sortValue: row => row.nickname || row.username || row.creatorUserId || '',
        },
        { key: 'shopId', label: '店铺', num: true, render: row => esc(row.shopId || '—') },
        { key: 'followerCount', label: '粉丝数', num: true, group: 'watch', render: row => num(row.followerCount, 0) },
        { key: 'unitsSold', label: '销量', num: true, group: 'convert', render: row => num(row.unitsSold) },
        { key: 'gmv', label: 'GMV', num: true, group: 'money', render: row => moneyHtml(row, 'gmv') },
        { key: 'videoGmv', label: '视频 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'videoGmv') },
        { key: 'liveGmv', label: '直播 GMV', num: true, group: 'money', render: row => moneyHtml(row, 'liveGmv') },
        { key: 'gpm', label: 'GPM', num: true, group: 'money', render: row => moneyHtml(row, 'gpm') },
      ],
    },
    contents: {
      bodyId: 'tiktokContentContentsBody', headId: 'tiktokContentContentsHead', metaId: 'tiktokContentContentsMeta',
      pagerId: 'tiktokContentContents', rowsOf: data => data.affiliateContents || [],
      matches: row => {
        const q = filters.affiliateQuery.trim().toLowerCase();
        if (filters.affiliateSource && String(row.source || '') !== filters.affiliateSource) return false;
        if (!q) return true;
        return [row.title, row.videoId, row.contentTitle, row.contentType, row.source].some(v => String(v || '').toLowerCase().includes(q));
      },
      columns: [
        { key: 'source', label: '来源', group: 'watch', render: row => `<span class="content-src">${esc(row.source || '—')}</span>` },
        { key: 'eventDate', label: '日期', num: true, render: row => esc(row.eventDate || '—') },
        {
          key: 'title', label: '内容',
          render: row => {
            const title = row.title || row.contentTitle || row.videoId || row.contentId || '—';
            const sub = [row.videoId ? `ID ${row.videoId}` : '', row.contentType || ''].filter(Boolean).join(' · ');
            return `<div class="content-title-cell"><strong>${esc(title)}</strong><span class="content-sub">${esc(sub || '—')}</span></div>`;
          },
          sortValue: row => row.title || row.contentTitle || row.videoId || row.contentId || '',
        },
        { key: 'views', label: '播放 / 观看', num: true, group: 'watch', render: row => num(row.views) },
        { key: 'likes', label: '点赞', num: true, group: 'engage', render: row => num(row.likes) },
        { key: 'comments', label: '评论', num: true, group: 'engage', render: row => num(row.comments) },
        { key: 'shares', label: '分享', num: true, group: 'engage', render: row => num(row.shares) },
        { key: 'gmv', label: 'GMV', num: true, group: 'money', render: row => moneyHtml(row, 'gmv') },
      ],
    },
    conversions: {
      bodyId: 'tiktokContentConversionBody', headId: 'tiktokContentConversionHead', metaId: 'tiktokContentConversionMeta',
      pagerId: 'tiktokContentConversion', rowsOf: data => data.affiliateConversions || [],
      emptyText: '暂无达人订单明细：需 TikTok 应用具备 Read Seller Affiliate Collaboration 权限（缺权限时平台返回 105005），补授权并同步后显示逐笔转化订单。',
      matches: row => {
        const q = filters.affiliateQuery.trim().toLowerCase();
        if (filters.affiliateSource && String(row.source || '') !== filters.affiliateSource) return false;
        if (!q) return true;
        return [row.orderId, row.productId, row.creatorUsername, row.creatorUserId, row.contentType, row.source]
          .some(v => String(v || '').toLowerCase().includes(q));
      },
      columns: [
        { key: 'eventDate', label: '日期', render: row => esc(row.eventDate || '—') },
        { key: 'orderId', label: '订单号', render: row => `<span class="conversion-order-sn">${esc(row.orderId || '—')}</span>`, sortValue: row => row.orderId || '' },
        { key: 'productId', label: '商品 ID', num: true, render: row => esc(row.productId || '—') },
        { key: 'contentType', label: '内容类型', num: true, render: row => esc(row.contentType || '—') },
        {
          key: 'creator', label: '达人',
          render: row => {
            const name = row.creatorUsername || row.creatorUserId || '—';
            const sub = row.creatorUserId ? `ID ${row.creatorUserId}` : '';
            return `<div class="content-title-cell"><strong>${esc(name)}</strong><span class="content-sub">${esc(sub || '—')}</span></div>`;
          },
          sortValue: row => row.creatorUsername || row.creatorUserId || '',
        },
        { key: 'gmv', label: 'GMV', num: true, group: 'money', render: row => moneyHtml(row, 'gmv') },
        { key: 'commission', label: '预估佣金', num: true, group: 'money', render: row => moneyHtml(row, 'commission') },
        { key: 'orderStatus', label: '状态', num: true, render: row => esc(row.orderStatus || row.settlementStatus || '—') },
      ],
    },
  };

  // ── 渲染工具 ─────────────────────────────────────────────────────

  function queryInView(selector) {
    const root = typeof document !== 'undefined' ? document.querySelector('#view-tiktok-content') : null;
    return root ? root.querySelector(selector) : (typeof document !== 'undefined' ? document.querySelector(selector) : null);
  }

  function compareValues(a, b, dir) {
    const missingA = isMissing(a) || (typeof a === 'number' && !Number.isFinite(a));
    const missingB = isMissing(b) || (typeof b === 'number' && !Number.isFinite(b));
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

  function tableRows(name) {
    const def = TABLE_DEFS[name];
    const data = current || {};
    const all = def.rowsOf(data).filter(def.matches);
    const state = sortState[name];
    let rows = all;
    if (state && state.key) {
      const column = def.columns.find(col => col.key === state.key);
      if (column) {
        const valueOf = row => (typeof column.sortValue === 'function' ? column.sortValue(row) : row[column.key]);
        rows = all.slice().sort((a, b) => compareValues(valueOf(a), valueOf(b), state.dir));
      }
    }
    const pageState = pager[name];
    const pages = Math.max(1, Math.ceil(rows.length / pageState.size));
    if (pageState.page > pages) pageState.page = pages;
    const start = (pageState.page - 1) * pageState.size;
    return {
      allRows: def.rowsOf(data),
      rows,
      pageRows: rows.slice(start, start + pageState.size),
      page: pageState.page,
      pages,
    };
  }

  function renderHead(name) {
    const def = TABLE_DEFS[name];
    const head = queryInView(`#${def.headId}`);
    if (!head) return;
    const state = sortState[name];
    head.innerHTML = `<tr>${def.columns.map(col => {
      const classes = [col.num ? 'num' : '', col.group ? `group-${col.group}` : ''].filter(Boolean).join(' ');
      const attrs = `${classes ? ` class="${classes}"` : ''}${col.width ? ` style="width:${col.width}px"` : ''}`;
      if (col.sortable === false) {
        return `<th scope="col"${attrs}>${esc(col.label)}</th>`;
      }
      const active = Boolean(state && state.key === col.key);
      const arrow = active ? (state.dir === 'asc' ? '▲' : '▼') : '↕';
      return `<th scope="col"${attrs}><button type="button" class="content-sort" data-tk-content-sort="${esc(name)}" data-sort-key="${esc(col.key)}">${esc(col.label)}<span class="content-sort-arrow" aria-hidden="true">${arrow}</span></button></th>`;
    }).join('')}</tr>`;
  }

  function paintTable(name) {
    const def = TABLE_DEFS[name];
    const body = queryInView(`#${def.bodyId}`);
    if (!body) return;
    renderHead(name);
    const result = tableRows(name);
    if (!result.rows.length) {
      const emptyText = result.allRows.length
        ? '当前筛选条件下没有数据。'
        : (def.emptyText || '暂无数据：当前日期区间 / 店铺范围没有 TikTok 内容营销数据，可调整顶部筛选或点「刷新」。');
      body.innerHTML = `<tr><td class="empty" colspan="${def.columns.length}">${esc(emptyText)}</td></tr>`;
    } else {
      body.innerHTML = result.pageRows.map(row => {
        const cells = def.columns.map(col => {
          const classes = [col.num ? 'num' : '', col.group ? `group-${col.group}` : ''].filter(Boolean).join(' ');
          const content = typeof col.render === 'function' ? col.render(row) : esc(row[col.key] == null ? '—' : row[col.key]);
          return `<td${classes ? ` class="${classes}"` : ''}>${content}</td>`;
        }).join('');
        if (name !== 'videos') return `<tr>${cells}</tr>`;
        const key = videoDetailKey(row);
        const open = expandedVideoKeys.has(key);
        const main = `<tr class="content-video-row${open ? ' is-open' : ''}" data-tiktok-video-row="${esc(key)}">${cells}</tr>`;
        return open ? main + videoExpandHtml(row) : main;
      }).join('');
    }
    const meta = queryInView(`#${def.metaId}`);
    if (meta) {
      const latest = result.rows.reduce((max, row) => (row.eventDate && (!max || String(row.eventDate) > max) ? String(row.eventDate) : max), '');
      meta.textContent = result.rows.length
        ? `共 ${num(result.rows.length, 0)} 条${latest ? ` · 数据截至 ${latest}` : ''} · 第 ${result.page} / ${result.pages} 页`
        : '';
    }
    const prev = queryInView(`#${def.pagerId}Prev`);
    const next = queryInView(`#${def.pagerId}Next`);
    if (prev) prev.disabled = result.page <= 1;
    if (next) next.disabled = result.page >= result.pages;
    const sizeHost = queryInView(`#${def.pagerId}PageSize`);
    if (sizeHost && window.PageSize && typeof window.PageSize.mount === 'function') {
      window.PageSize.mount(`#${def.pagerId}PageSize`, pager[name].size, nextSize => {
        pager[name].size = nextSize;
        pager[name].page = 1;
        paintTable(name);
      });
    }
  }

  // ── KPI 卡片 ─────────────────────────────────────────────────────

  function summaryCards(data) {
    const summary = (data && data.summary) || {};
    // 跨币种时后端已按各自汇率折算成人民币合计（summary.currency = CNY），这里如实标注口径。
    const fxHint = summary.mixedCurrency
      ? `多币种（${(summary.currencies || []).join(' / ')}）分别折人民币后合计`
      : '折人民币按系统当前汇率';
    const shops = (data && data.shops) || [];
    if (activeTab === 'live') {
      const live = data.shopLivestreamDaily || [];
      return [
        { label: '店铺', value: num(shops.length, 0), hint: '当前可见 TikTok 店铺' },
        { label: '直播 GMV（折人民币）', value: moneyHtml(summary, 'liveGmv'), hint: fxHint },
        { label: '直播归因 GMV', value: moneyHtml(summary, 'liveAttributedGmv'), hint: '平台归因' },
        { label: '店铺自播 GMV', value: moneyHtml(summary, 'sellerLiveGmv'), hint: '店铺自播' },
        { label: '达人直播 GMV', value: moneyHtml(summary, 'creatorLiveGmv'), hint: '达人直播' },
        { label: '有数据天数', value: num(new Set(live.map(row => row.eventDate).filter(Boolean)).size, 0), hint: '按天去重' },
        { label: '订单数', value: num(summary.ordersCount), hint: '全店订单（含非直播）' },
        { label: '商品点击', value: num(summary.productClicks), hint: '店铺表现接口' },
      ];
    }
    if (activeTab === 'affiliate') {
      const daily = data.affiliateDaily || [];
      const partners = data.affiliatePartners || [];
      const conversions = data.affiliateConversions || [];
      return [
        { label: '达人 GMV（折人民币）', value: moneyHtml(summary, 'creatorGmv'), hint: '达人直播 + 视频成交' },
        { label: '达人归因 GMV', value: moneyHtml(summary, 'creatorAttributedGmv'), hint: '平台归因' },
        { label: '达人直播 GMV', value: moneyHtml(summary, 'creatorLiveGmv'), hint: '来自店铺表现' },
        { label: '达人视频 GMV', value: moneyHtml(summary, 'creatorVideoGmv'), hint: '来自店铺表现' },
        { label: '联盟商品卡 GMV', value: moneyHtml(summary, 'affiliateProductCardGmv'), hint: '联盟商品卡成交' },
        { label: '达人明细', value: num(partners.length, 0), hint: '达人 × 天' },
        { label: '达人订单', value: num(conversions.length, 0), hint: '逐笔转化订单' },
        { label: '日报行数', value: num(daily.length, 0), hint: '店铺 × 天' },
      ];
    }
    const videos = data.videos || [];
    const daily = data.videoDaily || [];
    const interactions = (sumField(videos, 'likes') || 0) + (sumField(videos, 'comments') || 0) + (sumField(videos, 'shares') || 0);
    return [
      { label: '店铺', value: num(shops.length, 0), hint: '当前可见 TikTok 店铺' },
      { label: '视频数', value: num(uniqueCount(videos, 'videoId'), 0), hint: '按视频 ID 去重' },
      { label: '播放 / 观看', value: num(sumField(videos, 'views')), hint: '视频合计' },
      { label: '互动', value: num(videos.length ? interactions : null), hint: '点赞 + 评论 + 分享' },
      { label: '视频 GMV（折人民币）', value: moneyHtml(summary, 'videoGmv'), hint: fxHint },
      { label: '视频归因 GMV', value: moneyHtml(summary, 'videoAttributedGmv'), hint: '平台归因' },
      { label: '视频间接 GMV', value: moneyHtml(summary, 'videoIndirectGmv'), hint: '平台间接归因' },
      { label: '达人视频 GMV', value: moneyHtml(summary, 'creatorVideoGmv'), hint: '达人视频成交' },
      { label: '视频天数', value: num(new Set(daily.map(row => row.eventDate).filter(Boolean)).size, 0), hint: '按天去重' },
    ];
  }

  function renderSummary(data) {
    const host = queryInView('#tiktokContentSummary');
    if (!host) return;
    host.innerHTML = summaryCards(data).map(card => `
      <div class="kpi-card content-kpi">
        <span class="kpi-label">${esc(card.label)}</span>
        <strong class="kpi-value">${card.value}</strong>
        <span class="kpi-hint">${esc(card.hint)}</span>
      </div>`).join('');
    host.classList.remove('hidden');
  }

  function renderNotice(data) {
    const host = queryInView('#tiktokContentNotice');
    if (!host) return;
    const lines = Array.isArray(data.notices) ? data.notices.slice() : [];
    const summary = (data && data.summary) || {};
    if (summary.mixedCurrency) {
      lines.push(`当前筛选跨多个币种（${(summary.currencies || []).join('、')}）：KPI 已按各店铺原币分别折算人民币后合计，原币金额请看各明细表的「原币」显示。`);
    }
    const missingFx = (data.fx && data.fx.missingCurrencies) || [];
    if (missingFx.length) {
      lines.push(`系统设置里还没有 ${missingFx.join('、')} 的汇率：这些币种的折人民币显示为「未配置汇率」，原币金额照常显示。`);
    }
    if (data.startDate || data.endDate) {
      lines.push(`当前日期范围：${data.startDate || '最早'} ~ ${data.endDate || '最新'}；按店铺表现与同步落库的官方 API 数据统计。`);
    }
    if (!lines.length) {
      host.classList.add('hidden');
      host.innerHTML = '';
      return;
    }
    host.classList.remove('hidden');
    host.innerHTML = lines.map(line => `<div>${esc(line)}</div>`).join('');
  }

  // ── 页签 / 子页签 / 筛选 / 排序 / 分页绑定 ─────────────────────────

  function applyTab() {
    const root = document.querySelector('#view-tiktok-content');
    if (!root) return;
    root.querySelectorAll('[data-tiktok-content-tab]').forEach(button => {
      const active = button.dataset.tiktokContentTab === activeTab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      button.setAttribute('tabindex', active ? '0' : '-1');
    });
    root.querySelectorAll('[data-tiktok-content-panel]').forEach(panel => {
      panel.classList.toggle('hidden', panel.dataset.tiktokContentPanel !== activeTab);
    });
  }

  function applyAffiliateSubtab() {
    const root = document.querySelector('#view-tiktok-content');
    if (!root) return;
    root.querySelectorAll('[data-tiktok-affiliate-tab]').forEach(button => {
      const active = button.dataset.tiktokAffiliateTab === activeAffiliateSubtab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      button.setAttribute('tabindex', active ? '0' : '-1');
    });
    root.querySelectorAll('[data-tiktok-affiliate-panel]').forEach(panel => {
      panel.classList.toggle('hidden', panel.dataset.tiktokAffiliatePanel !== activeAffiliateSubtab);
    });
  }

  function currentSection() {
    return activeTab === 'affiliate' ? `affiliate:${activeAffiliateSubtab}` : activeTab;
  }

  function dispatchSectionChange() {
    window.dispatchEvent(new CustomEvent('tiktokcontent:sectionchange', { detail: { section: currentSection() } }));
  }

  function switchTab(tab) {
    if (!TABS.includes(tab)) return activeTab;
    activeTab = tab;
    remember('tiktok-content-tab', tab);
    applyTab();
    if (current) {
      renderSummary(current);
      renderNotice(current);
    }
    dispatchSectionChange();
    return activeTab;
  }

  function switchAffiliateSubtab(subtab) {
    if (!AFFILIATE_SUBTABS.includes(subtab)) return activeAffiliateSubtab;
    activeAffiliateSubtab = subtab;
    remember('tiktok-affiliate-subtab', subtab);
    applyAffiliateSubtab();
    if (current) renderSummary(current);
    dispatchSectionChange();
    return activeAffiliateSubtab;
  }

  function populateSelect(selector, options, selected) {
    const select = queryInView(selector);
    if (!select) return;
    const signature = options.join('|');
    if (select.dataset.signature === signature) return;
    select.dataset.signature = signature;
    select.innerHTML = ['<option value="">全部来源</option>']
      .concat(options.map(opt => `<option value="${esc(opt)}">${esc(opt)}</option>`)).join('');
    select.value = options.includes(selected) ? selected : '';
  }

  function bindAll() {
    if (bound) return;
    const root = document.querySelector('#view-tiktok-content');
    if (!root) return;
    bound = true;
    root.addEventListener('click', event => {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      const coverButton = target.closest('[data-tiktok-cover-refresh]');
      if (coverButton) { resolveMissingCovers({ force: true }); return; }
      const toggleButton = target.closest('[data-tiktok-video-toggle]');
      if (toggleButton) { toggleVideoRow(toggleButton.dataset.tiktokVideoToggle); return; }
      const videoRow = target.closest('tr[data-tiktok-video-row]');
      if (videoRow && !target.closest('a')) { toggleVideoRow(videoRow.dataset.tiktokVideoRow); return; }
      const tabButton = target.closest('[data-tiktok-content-tab]');
      if (tabButton) { switchTab(tabButton.dataset.tiktokContentTab); return; }
      const subButton = target.closest('[data-tiktok-affiliate-tab]');
      if (subButton) { switchAffiliateSubtab(subButton.dataset.tiktokAffiliateTab); return; }
      const sortButton = target.closest('[data-tk-content-sort]');
      if (sortButton) {
        const name = sortButton.dataset.tkContentSort;
        const key = sortButton.dataset.sortKey;
        const state = sortState[name];
        if (!state || state.key !== key) sortState[name] = { key, dir: 'desc' };
        else if (state.dir === 'desc') sortState[name] = { key, dir: 'asc' };
        else sortState[name] = null;
        pager[name].page = 1;
        paintTable(name);
      }
    });
    root.addEventListener('input', event => {
      const target = event.target;
      if (!target || !target.id) return;
      if (target.id === 'tiktokContentVideoSearch') { filters.videoQuery = target.value || ''; pager.videos.page = 1; pager.daily.page = 1; paintTable('videos'); paintTable('daily'); }
      else if (target.id === 'tiktokContentLiveSearch') { filters.liveQuery = target.value || ''; pager.sessions.page = 1; pager.live.page = 1; paintTable('sessions'); paintTable('live'); }
      else if (target.id === 'tiktokContentAffiliateSearch') { filters.affiliateQuery = target.value || ''; ['affiliate', 'partners', 'contents', 'conversions'].forEach(name => { pager[name].page = 1; paintTable(name); }); }
      else if (target.id === 'tiktokContentLiveDate') { filters.liveDate = target.value || ''; pager.sessions.page = 1; pager.live.page = 1; paintTable('sessions'); paintTable('live'); }
    });
    root.addEventListener('change', event => {
      const target = event.target;
      if (!target || !target.id) return;
      if (target.id === 'tiktokContentVideoSource') { filters.videoSource = target.value || ''; pager.videos.page = 1; paintTable('videos'); }
      else if (target.id === 'tiktokContentAffiliateSource') { filters.affiliateSource = target.value || ''; ['contents', 'conversions'].forEach(name => { pager[name].page = 1; paintTable(name); }); }
    });
    const pagers = [
      ['videos', 'tiktokContentVideo'], ['daily', 'tiktokContentDaily'],
      ['sessions', 'tiktokContentSession'], ['live', 'tiktokContentLive'],
      ['affiliate', 'tiktokContentAffiliate'], ['partners', 'tiktokContentPartner'],
      ['contents', 'tiktokContentContents'], ['conversions', 'tiktokContentConversion'],
    ];
    for (const [name, prefix] of pagers) {
      queryInView(`#${prefix}Prev`)?.addEventListener('click', () => {
        pager[name].page = Math.max(1, pager[name].page - 1);
        paintTable(name);
      });
      queryInView(`#${prefix}Next`)?.addEventListener('click', () => {
        pager[name].page += 1;
        paintTable(name);
      });
    }
  }

  function bindFx() {
    if (fxBound) return;
    const fx = window.FxUi;
    if (!fx || typeof fx.mountSwitcher !== 'function') return;
    fxBound = true;
    fx.mountSwitcher('#tiktokContentFxSwitch', '#tiktokContentFxHint');
    window.addEventListener('fx:modechange', () => {
      if (!current) return;
      renderSummary(current);
      ['videos', 'daily', 'sessions', 'live', 'affiliate', 'partners', 'contents', 'conversions']
        .forEach(name => paintTable(name));
    });
  }

  // ── 入口渲染 / CSV 导出 ──────────────────────────────────────────

  function render(data) {
    current = data || {};
    // 新数据回来后清掉已不存在视频的展开态，避免残留 key。
    const validVideoKeys = new Set((current.videos || []).map(videoDetailKey));
    for (const key of [...expandedVideoKeys]) {
      if (!validVideoKeys.has(key)) expandedVideoKeys.delete(key);
    }
    bindAll();
    bindFx();
    const root = document.querySelector('#view-tiktok-content');
    if (!root) return;
    applyTab();
    applyAffiliateSubtab();
    populateSelect('#tiktokContentVideoSource', sourceOptions(current.videos || []), filters.videoSource);
    populateSelect('#tiktokContentAffiliateSource', sourceOptions(current.affiliateContents || []), filters.affiliateSource);
    renderSummary(current);
    renderNotice(current);
    paintTable('videos');
    paintTable('daily');
    paintTable('sessions');
    paintTable('live');
    paintTable('affiliate');
    paintTable('partners');
    paintTable('contents');
    paintTable('conversions');
    resolveMissingCovers();
  }

  function csvCell(value) {
    const textValue = String(value == null ? '' : value).replace(/\r?\n/g, ' ').replace(/"/g, '""');
    return `"${textValue}"`;
  }

  /** 导出当前页签（含子页签）可见表格：第一列标明表格名，带表头。 */
  function exportCsv() {
    if (!current) return;
    const names = activeTab === 'video' ? ['videos', 'daily']
      : activeTab === 'live' ? ['sessions', 'live']
        : activeAffiliateSubtab === 'overview' ? ['affiliate']
          : activeAffiliateSubtab === 'partners' ? ['partners']
            : activeAffiliateSubtab === 'contents' ? ['contents'] : ['conversions'];
    const lines = [];
    for (const name of names) {
      const def = TABLE_DEFS[name];
      const exportCols = def.exportColumns || def.columns.filter(col => col.exportable !== false);
      const { rows } = tableRows(name);
      if (!rows.length) continue;
      if (lines.length) lines.push('');
      lines.push([csvCell('表格'), ...exportCols.map(col => csvCell(col.label))].join(','));
      for (const row of rows) {
        const cells = exportCols.map(col => {
          const raw = typeof col.exportValue === 'function'
            ? col.exportValue(row)
            : (row[col.key] !== undefined ? row[col.key] : (typeof col.sortValue === 'function' ? col.sortValue(row) : ''));
          return csvCell(raw);
        });
        lines.push([csvCell(TAB_LABELS[activeTab] || name), ...cells].join(','));
      }
    }
    if (!lines.length) return;
    const blob = new Blob([`\ufeff${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tiktok-content-${currentSection().replace(':', '-')}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  window.TikTokContentUI = {
    render,
    exportCsv,
    switchTab,
    switchAffiliateSubtab,
    toggleVideoRow,
    setVideoRowExpanded,
    isVideoExpanded,
    videoExpandHtml,
    videoDetailKey,
    videoTrendRows,
    videoThumbBoxHtml,
    resolveMissingCovers,
    currentTab: () => activeTab,
    currentAffiliateSubtab: () => activeAffiliateSubtab,
    currentSection,
    hasData: () => Boolean(current),
  };
})();
