'use strict';

/**
 * 视频与直播页：把视频应用（Video）与直播应用（Livestream / Brand Portal）
 * 同步下来的字段都摆出来。
 *
 * ★ 这份数据分四个粒度，各摆一张表，不混着加 ——
 *   1. 视频表现：一个视频 × 一天一条（视频应用）；
 *   2. 视频按天：一家店一天一条，视频的合计（视频应用）；
 *   3. 直播场次：一场直播一条（Livestream 应用）；
 *   4. 店铺直播日报：一家店一天一条的直播汇总（Brand Portal）。
 * ★ 平台没报的数显示为「—」而不是 0 —— 0 会说「没人看」，破折号只说「没报」。
 * ★ 金额带币种，折人民币跟着系统设置的汇率走（没配汇率的显示未配置，不拿别的币种顶）。
 */

(function () {
  let current = null;
  let fxBound = false;

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function shopOf(shopId) {
    const shops = (current && current.shops) || [];
    return shops.find(shop => Number(shop.shopId) === Number(shopId)) || null;
  }

  /**
   * The name a shop is known by on the page.
   */
  function shopTitle(shopId) {
    const shop = shopOf(shopId);
    return shop ? (shop.displayName || shop.shopId) : shopId;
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

  /**
   * 一个时长（秒），写成小时与分钟。
   */
  function formatDuration(value) {
    if (isMissing(value)) return '—';
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds <= 0) return '—';
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (!hours) return `${minutes} 分`;
    return `${hours} 小时 ${minutes} 分`;
  }

  function formatHours(value) {
    if (isMissing(value)) return '—';
    const hours = Number(value);
    if (!Number.isFinite(hours)) return '—';
    return `${hours.toLocaleString('zh-CN', { maximumFractionDigits: 1 })} 小时`;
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

  /**
   * 金额单元格 —— 沿用订单页的「原币 / 人民币 / 双显示」口径。
   * 汇率在接口里算好（salesCny），这里只决定怎么显示。
   */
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

  /** 多列合计：按行取若干数字字段相加。 */
  function sumOfKeys(rows, keys) {
    let total = null;
    for (const key of keys) {
      total = sumPair(total, sumOf(rows, key));
    }
    return total;
  }

  /** 折人民币的合计：只加换算得出来的行，一行都换不出来就返回 null。 */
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

  function renderSummary(data) {
    const host = document.querySelector('#contentSummary');
    if (!host) return;
    const shops = data.shops || [];
    const videos = data.videos || [];
    const videoDaily = data.videoDaily || [];
    const sessions = data.sessions || [];
    const videoShops = shops.filter(shop => shop.videoConnected).length;
    const liveShops = shops.filter(shop => shop.livestreamConnected).length;

    const totalViews = sumPair(sumOf(videos, 'views'), sumOf(sessions, 'views'));
    const totalOrders = sumPair(sumOf(videos, 'orders'), sumOf(sessions, 'orders'));
    const interactions = sumPair(
      sumOfKeys(videos, ['likes', 'shares', 'comments']),
      sumOfKeys(sessions, ['comments', 'shares']),
    );
    const totalUnits = sumPair(sumOf(videoDaily, 'unitsSold'), sumOf(sessions, 'unitsSold'));
    const newFollowers = sumOf(videoDaily, 'newFollowers');
    const totalSalesCny = sumPair(sumCny(videos, 'salesCny'), sumCny(sessions, 'salesCny'));
    const missingFx = (data.fx && data.fx.missingCurrencies) || [];

    const cards = [
      { label: '店铺', value: formatNumber(shops.length), hint: `视频已连 ${videoShops} · 直播已连 ${liveShops}` },
      { label: '视频数', value: formatNumber(videos.length), hint: '按视频 × 日期计' },
      { label: '直播场次', value: formatNumber(sessions.length), hint: '按场次计' },
      { label: '总观看', value: formatNumber(totalViews), hint: '视频与直播场次合计' },
      { label: '有效观看', value: formatNumber(sumOf(videos, 'effectiveViews')), hint: '视频有效观看' },
      { label: '互动', value: formatNumber(interactions), hint: '点赞、评论与分享' },
      { label: '新增粉丝', value: formatNumber(newFollowers), hint: '视频带来' },
      { label: '订单', value: formatNumber(totalOrders), hint: '视频与直播场次带来' },
      { label: '销量', value: formatNumber(totalUnits), hint: '视频按天与直播场次' },
      {
        label: '销售额（折人民币）',
        value: totalSalesCny === null ? '—' : `¥${totalSalesCny.toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`,
        hint: missingFx.length ? `未配汇率：${missingFx.join('、')}，未计入` : '视频与直播场次，按当前汇率折算',
      },
    ];
    host.innerHTML = cards.map(card => `
      <div class="kpi-card content-kpi">
        <span class="kpi-label">${escapeHtml(card.label)}</span>
        <strong class="kpi-value">${escapeHtml(card.value)}</strong>
        <span class="kpi-hint">${escapeHtml(card.hint)}</span>
      </div>`).join('');
    host.classList.remove('hidden');
  }

  /**
   * 没有读数的店铺，和没配汇率的币种。
   */
  function renderNotice(data) {
    const host = document.querySelector('#contentNotice');
    if (!host) return;
    const shops = data.shops || [];
    const withoutVideo = shops.filter(shop => !shop.videoConnected);
    const withoutLive = shops.filter(shop => !shop.livestreamConnected);
    const parts = [];
    if (withoutVideo.length) {
      parts.push(`${withoutVideo.map(shop => shop.displayName || shop.shopId).join('、')} 尚未连接 Video`);
    }
    if (withoutLive.length) {
      parts.push(`${withoutLive.map(shop => shop.displayName || shop.shopId).join('、')} 尚未连接 Livestream`);
    }
    const missingFx = (data.fx && data.fx.missingCurrencies) || [];
    const lines = [];
    if (parts.length) {
      lines.push(`${parts.join('；')}。在「平台接入」页的「按店铺授权」那一块里，点「连接视频」或「连接直播」即可授权。`);
    }
    if (missingFx.length) {
      lines.push(`系统设置里还没有 ${missingFx.join('、')} 的汇率：这些币种的折人民币显示为「未配置汇率」，原币金额照常显示。`);
    }
    if (!lines.length) {
      host.classList.add('hidden');
      host.innerHTML = '';
      return;
    }
    host.innerHTML = lines.map(line => `<p>${escapeHtml(line)}</p>`).join('');
    host.classList.remove('hidden');
  }

  const GROUP_CLASS = { watch: 'group-watch', engage: 'group-engage', convert: 'group-convert', money: 'group-money' };

  function renderHead(head, columns) {
    head.innerHTML = `<tr>${columns.map(col => {
      const classes = [col.num ? 'num' : '', col.group ? GROUP_CLASS[col.group] : ''].filter(Boolean).join(' ');
      const title = col.title ? ` title="${escapeHtml(col.title)}"` : '';
      return `<th scope="col"${classes ? ` class="${classes}"` : ''}${title}>${escapeHtml(col.label)}</th>`;
    }).join('')}</tr>`;
  }

  function renderMeta(selector, rows, extra) {
    const host = document.querySelector(selector);
    if (!host) return;
    if (!rows.length) {
      host.textContent = '';
      return;
    }
    const latest = rows.reduce((max, row) => (row.eventDate && (!max || String(row.eventDate) > max) ? String(row.eventDate) : max), '');
    host.textContent = `共 ${rows.length} 条${latest ? ` · 数据截至 ${latest}` : ''}${extra ? ` · ${extra}` : ''}`;
  }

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

  function renderVideoTable(data) {
    const head = document.querySelector('#contentVideoHead');
    const body = document.querySelector('#contentVideoBody');
    if (!head || !body) return;
    const columns = [
      { label: '店铺' }, { label: '视频' }, { label: '数据日期' },
      { label: '观看', num: true, group: 'watch' },
      { label: '有效观看', num: true },
      { label: '访客', num: true },
      { label: '平均观看', num: true },
      { label: '点赞', num: true, group: 'engage' },
      { label: '分享', num: true },
      { label: '评论', num: true },
      { label: '买家', num: true, group: 'convert' },
      { label: '加购', num: true },
      { label: '订单', num: true },
      { label: '销售额', num: true, group: 'money' },
    ];
    renderHead(head, columns);
    const rows = data.videos || [];
    renderMeta('#contentVideoMeta', rows);
    if (!rows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">还没有视频读数。授权 Video 应用并同步后，这里会显示每个视频的表现。</td></tr>`;
      return;
    }
    body.innerHTML = rows.map(row => {
      const sub = videoSubline(row);
      const fallbackTitle = row.videoId ? `视频 ${row.videoId}` : '视频';
      return `
      <tr>
        <td>${escapeHtml(shopTitle(row.shopId))}</td>
        <td class="content-title-cell">
          <strong>${escapeHtml(row.title || fallbackTitle)}</strong>
          ${sub ? `<small class="content-sub">${sub}</small>` : ''}
        </td>
        <td>${escapeHtml(row.eventDate || '—')}</td>
        <td class="num">${escapeHtml(formatNumber(row.views))}</td>
        <td class="num">${escapeHtml(formatNumber(row.effectiveViews))}</td>
        <td class="num">${escapeHtml(formatNumber(row.viewers))}</td>
        <td class="num">${escapeHtml(formatDuration(row.watchDurationSeconds))}</td>
        <td class="num">${escapeHtml(formatNumber(row.likes))}</td>
        <td class="num">${escapeHtml(formatNumber(row.shares))}</td>
        <td class="num">${escapeHtml(formatNumber(row.comments))}</td>
        <td class="num">${escapeHtml(formatNumber(row.buyers))}</td>
        <td class="num">${escapeHtml(formatNumber(row.addToCart))}</td>
        <td class="num">${escapeHtml(formatNumber(row.orders))}</td>
        <td class="num">${moneyCell(row.sales, rowCurrency(row), row.salesCny)}</td>
      </tr>`;
    }).join('');
  }

  function renderDailyTable(data) {
    const head = document.querySelector('#contentDailyHead');
    const body = document.querySelector('#contentDailyBody');
    if (!head || !body) return;
    const columns = [
      { label: '店铺' }, { label: '日期' },
      { label: '视频数', num: true },
      { label: '观看', num: true, group: 'watch' },
      { label: '有效观看', num: true },
      { label: '访客', num: true },
      { label: '观看时长', num: true },
      { label: '点赞', num: true, group: 'engage' },
      { label: '分享', num: true },
      { label: '评论', num: true },
      { label: '新增粉丝', num: true },
      { label: '买家', num: true, group: 'convert' },
      { label: '加购', num: true },
      { label: '订单', num: true },
      { label: '销量', num: true },
      { label: '销售额', num: true, group: 'money' },
    ];
    renderHead(head, columns);
    const rows = data.videoDaily || [];
    renderMeta('#contentDailyMeta', rows);
    if (!rows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">还没有视频按天汇总。视频应用按天同步后会显示在这里。</td></tr>`;
      return;
    }
    body.innerHTML = rows.map(row => `
      <tr>
        <td>${escapeHtml(shopTitle(row.shopId))}</td>
        <td>${escapeHtml(row.eventDate || '—')}</td>
        <td class="num">${escapeHtml(formatNumber(row.videos))}</td>
        <td class="num">${escapeHtml(formatNumber(row.views))}</td>
        <td class="num">${escapeHtml(formatNumber(row.effectiveViews))}</td>
        <td class="num">${escapeHtml(formatNumber(row.viewers))}</td>
        <td class="num">${escapeHtml(formatDuration(row.watchDurationSeconds))}</td>
        <td class="num">${escapeHtml(formatNumber(row.likes))}</td>
        <td class="num">${escapeHtml(formatNumber(row.shares))}</td>
        <td class="num">${escapeHtml(formatNumber(row.comments))}</td>
        <td class="num">${escapeHtml(formatNumber(row.newFollowers))}</td>
        <td class="num">${escapeHtml(formatNumber(row.buyers))}</td>
        <td class="num">${escapeHtml(formatNumber(row.addToCart))}</td>
        <td class="num">${escapeHtml(formatNumber(row.orders))}</td>
        <td class="num">${escapeHtml(formatNumber(row.unitsSold))}</td>
        <td class="num">${moneyCell(row.sales, rowCurrency(row), row.salesCny)}</td>
      </tr>`).join('');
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

  function renderSessionTable(data) {
    const head = document.querySelector('#contentSessionHead');
    const body = document.querySelector('#contentSessionBody');
    if (!head || !body) return;
    const columns = [
      { label: '店铺' }, { label: '直播' }, { label: '数据日期' },
      { label: '观看', num: true, group: 'watch' },
      { label: '访客', num: true },
      { label: '峰值在线', num: true },
      { label: '时长', num: true },
      { label: '点击', num: true, group: 'convert' },
      { label: '加购', num: true },
      { label: '订单', num: true },
      { label: '销量', num: true },
      { label: '买家', num: true },
      { label: '销售额', num: true, group: 'money' },
      { label: '评论', num: true, group: 'engage' },
      { label: '分享', num: true },
    ];
    renderHead(head, columns);
    const rows = data.sessions || [];
    renderMeta('#contentSessionMeta', rows);
    if (!rows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">还没有直播读数。授权 Livestream 应用并同步后，这里会显示每场直播的表现。</td></tr>`;
      return;
    }
    body.innerHTML = rows.map(row => {
      const sub = sessionSubline(row);
      const fallbackTitle = row.sessionId !== null && row.sessionId !== undefined && row.sessionId !== ''
        ? `场次 ${row.sessionId}` : '直播场次';
      return `
      <tr>
        <td>${escapeHtml(shopTitle(row.shopId))}</td>
        <td class="content-title-cell">
          <strong>${escapeHtml(row.title || fallbackTitle)}</strong>
          ${sub ? `<small class="content-sub">${sub}</small>` : ''}
        </td>
        <td>${escapeHtml(row.eventDate || '—')}</td>
        <td class="num">${escapeHtml(formatNumber(row.views))}</td>
        <td class="num">${escapeHtml(formatNumber(row.viewers))}</td>
        <td class="num">${escapeHtml(formatNumber(row.peakViewers))}</td>
        <td class="num">${escapeHtml(formatDuration(row.watchDurationSeconds))}</td>
        <td class="num">${escapeHtml(formatNumber(row.clicks))}</td>
        <td class="num">${escapeHtml(formatNumber(row.addToCart))}</td>
        <td class="num">${escapeHtml(formatNumber(row.orders))}</td>
        <td class="num">${escapeHtml(formatNumber(row.unitsSold))}</td>
        <td class="num">${escapeHtml(formatNumber(row.buyers))}</td>
        <td class="num">${moneyCell(row.sales, rowCurrency(row), row.salesCny)}</td>
        <td class="num">${escapeHtml(formatNumber(row.comments))}</td>
        <td class="num">${escapeHtml(formatNumber(row.shares))}</td>
      </tr>`;
    }).join('');
  }

  function renderShopLiveTable(data) {
    const head = document.querySelector('#contentLiveHead');
    const body = document.querySelector('#contentLiveBody');
    if (!head || !body) return;
    const columns = [
      { label: '店铺' }, { label: '日期' },
      { label: '直播场次', num: true },
      { label: '直播时长', num: true },
      { label: '观看', num: true, group: 'watch' },
      { label: '访客', num: true },
      { label: '确认订单', num: true, group: 'convert' },
      { label: '确认销售额', num: true, group: 'money' },
    ];
    renderHead(head, columns);
    const rows = data.shopLivestreamDaily || [];
    renderMeta('#contentLiveMeta', rows, 'Brand Portal 口径');
    if (!rows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">还没有店铺直播日报。Brand Portal 同步直播表现后会显示在这里。</td></tr>`;
      return;
    }
    body.innerHTML = rows.map(row => `
      <tr>
        <td>${escapeHtml(shopTitle(row.shopId))}</td>
        <td>${escapeHtml(row.eventDate || '—')}</td>
        <td class="num">${escapeHtml(formatNumber(row.liveSessions))}</td>
        <td class="num">${escapeHtml(formatHours(row.liveHours))}</td>
        <td class="num">${escapeHtml(formatNumber(row.liveViews))}</td>
        <td class="num">${escapeHtml(formatNumber(row.liveViewers))}</td>
        <td class="num">${escapeHtml(formatNumber(row.confirmedOrders))}</td>
        <td class="num">${moneyCell(row.confirmedSales, rowCurrency(row), row.confirmedSalesCny)}</td>
      </tr>`).join('');
  }

  /**
   * 金额口径切换器与「金额显示方式改了」的重绘。
   * 汇率脚本晚于本脚本加载，所以每次渲染时都看一眼它到了没有。
   */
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

  function render(data) {
    current = data || {};
    bindFx();
    renderSummary(current);
    renderNotice(current);
    renderVideoTable(current);
    renderDailyTable(current);
    renderSessionTable(current);
    renderShopLiveTable(current);
  }

  function csvRow(cells) {
    return cells.map(cell => `"${String(cell == null ? '' : cell).replaceAll('"', '""')}"`).join(',');
  }

  /**
   * The figures, as a file the reader can open elsewhere.
   */
  function exportCsv() {
    const data = current || {};
    const lines = [];
    lines.push('视频表现');
    lines.push(csvRow(['店铺', '视频 ID', '视频', '状态', '发布时间', '数据日期',
      '观看', '有效观看', '访客', '平均观看秒', '点赞', '分享', '评论',
      '买家', '加购', '订单', '销售额', '币种', '折人民币']));
    for (const row of data.videos || []) {
      lines.push(csvRow([
        shopTitle(row.shopId), row.videoId, row.title, row.status, row.publishedAt, row.eventDate,
        row.views, row.effectiveViews, row.viewers, row.watchDurationSeconds,
        row.likes, row.shares, row.comments, row.buyers, row.addToCart,
        row.orders, row.sales, rowCurrency(row), row.salesCny,
      ]));
    }
    lines.push('');
    lines.push('视频按天');
    lines.push(csvRow(['店铺', '日期', '视频数', '观看', '有效观看', '访客', '观看时长秒',
      '点赞', '分享', '评论', '新增粉丝', '买家', '加购', '订单', '销量', '销售额', '币种', '折人民币']));
    for (const row of data.videoDaily || []) {
      lines.push(csvRow([
        shopTitle(row.shopId), row.eventDate, row.videos, row.views, row.effectiveViews,
        row.viewers, row.watchDurationSeconds, row.likes, row.shares, row.comments,
        row.newFollowers, row.buyers, row.addToCart, row.orders, row.unitsSold,
        row.sales, rowCurrency(row), row.salesCny,
      ]));
    }
    lines.push('');
    lines.push('直播场次');
    lines.push(csvRow(['店铺', '场次 ID', '直播', '数据日期', '开播', '下播',
      '观看', '访客', '峰值在线', '时长秒', '点击', '加购', '订单', '销量',
      '买家', '销售额', '币种', '折人民币', '评论', '分享']));
    for (const row of data.sessions || []) {
      lines.push(csvRow([
        shopTitle(row.shopId), row.sessionId, row.title, row.eventDate,
        row.startedAt, row.endedAt, row.views, row.viewers, row.peakViewers,
        row.watchDurationSeconds, row.clicks, row.addToCart, row.orders, row.unitsSold,
        row.buyers, row.sales, rowCurrency(row), row.salesCny, row.comments, row.shares,
      ]));
    }
    lines.push('');
    lines.push('店铺直播日报');
    lines.push(csvRow(['店铺', '日期', '直播场次', '直播时长小时', '观看', '访客',
      '确认订单', '确认销售额', '币种', '折人民币']));
    for (const row of data.shopLivestreamDaily || []) {
      lines.push(csvRow([
        shopTitle(row.shopId), row.eventDate, row.liveSessions, row.liveHours,
        row.liveViews, row.liveViewers, row.confirmedOrders, row.confirmedSales,
        rowCurrency(row), row.confirmedSalesCny,
      ]));
    }
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `视频与直播-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  window.ShopeeShopContent = { render, exportCsv };
})();
