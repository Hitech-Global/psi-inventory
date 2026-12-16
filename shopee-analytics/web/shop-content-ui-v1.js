'use strict';

/**
 * 视频与直播页：短视频 / 直播 / 联盟营销 三个页签。
 *
 * ★ 每个页签的数据粒度不同，各摆各的表，不混着加 ——
 *   短视频：视频表现（一个视频 × 一天一条，视频应用）、视频按天（一家店一天一条）；
 *   直播：直播场次（一场一条，Livestream 应用）、店铺直播日报（一家店一天一条，Brand Portal）；
 *   联盟营销：联盟营销日报（一家店一天一条，Admin 的 Affiliate Marketing 应用 · AMS 模块）。
 * ★ 平台没报的数显示为「—」而不是 0 —— 0 会说「没人看」，破折号只说「没报」。
 * ★ 金额带币种，折人民币跟着系统设置的汇率走（没配汇率的显示未配置，不拿别的币种顶）。
 */

(function () {
  let current = null;
  let fxBound = false;
  let tabsBound = false;
  let activeTab = 'video';
  const TABS = ['video', 'live', 'affiliate'];
  // ★ 短视频的两张表（视频表现 / 视频按天）数据一次取全，在前端翻页。
  //   每页条数走全系统统一的 10 / 20 / 50（PageSize），默认 20。
  const PAGER_DEFAULT_SIZE = 20;
  const pager = {
    videos: { page: 1, size: PAGER_DEFAULT_SIZE },
    daily: { page: 1, size: PAGER_DEFAULT_SIZE },
  };
  let pagersBound = false;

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

  /**
   * 一个时长（秒），写成小时与分钟。
   */
  function formatDuration(value) {
    if (isMissing(value)) return '—';
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds <= 0) return '—';
    // ★ 短视频的时长 / 平均观看常常不到一分钟（16 秒、4.5 秒）——
    //   以前一律写成「0 分」，等于把数抹掉了。一分钟以下按秒写。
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
    return channel || '—';
  }

  /** 视频封面缩略图。没有封面时留一个同尺寸的占位块，表格不跳动。 */
  function thumbCell(row) {
    const url = row.coverImageUrl;
    if (isMissing(url)) return '<td class="content-thumb-cell"><span class="content-thumb content-thumb--empty"></span></td>';
    return `<td class="content-thumb-cell"><img class="content-thumb" src="${escapeHtml(url)}" alt="" loading="lazy" referrerpolicy="no-referrer"></td>`;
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
   * 汇率在接口里算好（salesCny 等），这里只决定怎么显示。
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

  /** 按页签给顶部数字卡：每张卡只说自己那一页的数，不把三块混在一起。 */
  function summaryCards(data, tab) {
    const shops = data.shops || [];
    const missingFx = (data.fx && data.fx.missingCurrencies) || [];
    const fxHint = missingFx.length ? `未配汇率：${missingFx.join('、')}，未计入` : '按当前汇率折算';

    if (tab === 'live') {
      const sessions = data.sessions || [];
      const shopLive = data.shopLivestreamDaily || [];
      const peak = sessions.reduce((max, row) => {
        if (isMissing(row.peakViewers)) return max;
        const value = Number(row.peakViewers);
        if (!Number.isFinite(value)) return max;
        return max === null || value > max ? value : max;
      }, null);
      const totalDuration = sumOf(sessions, 'watchDurationSeconds');
      return [
        { label: '直播场次', value: formatNumber(sessions.length), hint: '按场次计' },
        { label: '直播天数', value: formatNumber(shopLive.length), hint: 'Brand Portal 日报条数' },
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
      const rows = data.affiliateDaily || [];
      const gmvCny = sumCny(rows, 'gmvCny');
      const commissionCny = sumCny(rows, 'commissionCny');
      const roi = gmvCny !== null && commissionCny !== null && commissionCny > 0
        ? (gmvCny / commissionCny).toLocaleString('zh-CN', { maximumFractionDigits: 1 })
        : null;
      return [
        { label: '联盟 GMV（折人民币）', value: cnyCell(gmvCny), hint: fxHint },
        { label: '订单', value: formatNumber(sumOf(rows, 'orders')), hint: '联盟带来' },
        { label: '销量', value: formatNumber(sumOf(rows, 'units')), hint: '联盟带来' },
        { label: '预估佣金（折人民币）', value: cnyCell(commissionCny), hint: '估算佣金，不是结算佣金' },
        { label: 'ROI', value: roi === null ? '—' : `${roi}×`, hint: 'GMV ÷ 预估佣金（可换算部分）' },
        { label: '买家', value: formatNumber(sumOf(rows, 'buyers')), hint: '来自 AMS 同步的行' },
        { label: '新买家', value: formatNumber(sumOf(rows, 'newBuyers')), hint: '来自 AMS 同步的行' },
        { label: '商品点击', value: formatNumber(sumOf(rows, 'productClicks')), hint: '联盟推广带来的点击' },
        { label: '内容播放', value: formatNumber(sumOf(rows, 'contentViews')), hint: '内容（视频 / 直播）' },
        { label: '内容订单', value: formatNumber(sumOf(rows, 'contentOrders')), hint: '内容带来的订单' },
      ];
    }

    const videos = data.videos || [];
    const videoDaily = data.videoDaily || [];
    const interactions = sumOfKeys(videos, ['likes', 'shares', 'comments']);
    // ★ 视频列表接口不返回「有效观看 / 访客 / 买家 / 加购」（那是按天汇总才有的）——
    //   数字卡以前摆着这几项，永远是破折号；换成接口真给了的：完播率、平均观看。
    const mean = (rows, key) => {
      const values = [];
      for (const row of rows) {
        if (isMissing(row[key])) continue;
        const value = Number(row[key]);
        if (Number.isFinite(value)) values.push(value);
      }
      return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
    };
    return [
      { label: '店铺', value: formatNumber(shops.length), hint: `视频已连 ${shops.filter(shop => shop.videoConnected).length}` },
      { label: '视频数', value: formatNumber(videos.length), hint: '按视频 × 日期计' },
      { label: '观看', value: formatNumber(sumOf(videos, 'views')), hint: '视频合计' },
      { label: '平均完播率', value: formatPercent(mean(videos, 'completionRate')), hint: '各视频完播率的平均' },
      { label: '平均观看', value: formatDuration(mean(videos, 'watchDurationSeconds')), hint: '每个视频的平均观看时长' },
      { label: '互动', value: formatNumber(interactions), hint: '点赞、分享与评论' },
      { label: '新增粉丝', value: formatNumber(sumOf(videoDaily, 'newFollowers')), hint: '视频按天合计' },
      { label: '订单', value: formatNumber(sumOf(videos, 'orders')), hint: '视频带来' },
      { label: '销量', value: formatNumber(sumOf(videos, 'unitsSold')), hint: '视频合计' },
      { label: '销售额（折人民币）', value: cnyCell(sumCny(videos, 'salesCny')), hint: fxHint },
    ];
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

  /**
   * 当前页签里没有授权的店铺，和没配汇率的币种。
   */
  function renderNotice(data) {
    const host = document.querySelector('#contentNotice');
    if (!host) return;
    const shops = data.shops || [];
    const names = list => list.map(shop => shop.displayName || shop.shopId).join('、');
    const lines = [];
    if (activeTab === 'affiliate') {
      const withoutAffiliate = shops.filter(shop => shop.affiliateConnected === false);
      if (withoutAffiliate.length) {
        lines.push(`${names(withoutAffiliate)} 尚未授权 Affiliate Marketing 应用（联盟营销）：在「平台接入」页授权该应用后，AMS 的数据会按天同步过来。`);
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

  /**
   * 一张表的当前页：页号越界就夹回范围内，给出这一页要切的行与页码。
   * 数据刷新后条数可能变少（比如筛掉了几家店），夹一下避免停在空页。
   */
  function pageSlice(state, total) {
    const pages = Math.max(1, Math.ceil(total / state.size));
    if (state.page > pages) state.page = pages;
    if (state.page < 1) state.page = 1;
    const start = (state.page - 1) * state.size;
    return { page: state.page, pages, start, end: start + state.size };
  }

  /** 翻页按钮的可用状态：首页禁用「上一页」，末页禁用「下一页」。 */
  function renderPager(prefix, info) {
    const prev = document.querySelector(`#${prefix}Prev`);
    const next = document.querySelector(`#${prefix}Next`);
    if (prev) prev.disabled = info.page <= 1;
    if (next) next.disabled = info.page >= info.pages;
  }

  function renderMeta(selector, rows, extra, pageInfo) {
    const host = document.querySelector(selector);
    if (!host) return;
    if (!rows.length) {
      host.textContent = '';
      return;
    }
    const latest = rows.reduce((max, row) => (row.eventDate && (!max || String(row.eventDate) > max) ? String(row.eventDate) : max), '');
    const pageText = pageInfo ? ` · 第 ${pageInfo.page} / ${pageInfo.pages} 页` : '';
    host.textContent = `共 ${rows.length} 条${latest ? ` · 数据截至 ${latest}` : ''}${extra ? ` · ${extra}` : ''}${pageText}`;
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
    // ★ 视频列表接口（get_video_performance_list）真实给的字段才摆出来：
    //   封面、标题、日期、时长、观看、完播率、平均观看、点赞 / 分享 / 评论、销量、订单、销售额。
    //   以前摆的「有效观看 / 访客 / 买家 / 加购」这个接口不返回 ——
    //   四列永远是「—」，现在拿掉，免得读者以为没数据。
    const columns = [
      { label: '封面' }, { label: '视频' }, { label: '数据日期' },
      { label: '时长', num: true },
      { label: '观看', num: true, group: 'watch' },
      { label: '完播率', num: true },
      { label: '平均观看', num: true },
      { label: '点赞', num: true, group: 'engage' },
      { label: '分享', num: true },
      { label: '评论', num: true },
      { label: '销量', num: true, group: 'convert' },
      { label: '订单', num: true },
      { label: '销售额', num: true, group: 'money' },
    ];
    renderHead(head, columns);
    const allRows = data.videos || [];
    const info = pageSlice(pager.videos, allRows.length);
    renderPager('contentVideo', info);
    renderMeta('#contentVideoMeta', allRows, '', info);
    if (!allRows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">还没有视频读数。授权 Video 应用并同步后，这里会显示每个视频的表现。</td></tr>`;
      return;
    }
    const rows = allRows.slice(info.start, info.end);
    body.innerHTML = rows.map(row => {
      const sub = videoSubline(row);
      const fallbackTitle = row.videoId ? `视频 ${row.videoId}` : '视频';
      const title = escapeHtml(row.title || fallbackTitle);
      // 有原视频链接就把标题做成外链（平台给的 video_url，新窗口打开）。
      const titleCell = isMissing(row.videoUrl)
        ? `<strong>${title}</strong>`
        : `<strong><a class="content-video-link" href="${escapeHtml(row.videoUrl)}" target="_blank" rel="noopener noreferrer">${title}</a></strong>`;
      return `
      <tr>
        ${thumbCell(row)}
        <td class="content-title-cell">
          ${titleCell}
          ${sub ? `<small class="content-sub">${sub}</small>` : ''}
        </td>
        <td>${escapeHtml(row.eventDate || '—')}</td>
        <td class="num">${escapeHtml(formatDuration(row.durationSeconds))}</td>
        <td class="num">${escapeHtml(formatNumber(row.views))}</td>
        <td class="num">${escapeHtml(formatPercent(row.completionRate))}</td>
        <td class="num">${escapeHtml(formatDuration(row.watchDurationSeconds))}</td>
        <td class="num">${escapeHtml(formatNumber(row.likes))}</td>
        <td class="num">${escapeHtml(formatNumber(row.shares))}</td>
        <td class="num">${escapeHtml(formatNumber(row.comments))}</td>
        <td class="num">${escapeHtml(formatNumber(row.unitsSold))}</td>
        <td class="num">${escapeHtml(formatNumber(row.orders))}</td>
        <td class="num">${moneyCell(row.sales, rowCurrency(row), row.salesCny)}</td>
      </tr>`;
    }).join('');
  }

  function renderDailyTable(data) {
    const head = document.querySelector('#contentDailyHead');
    const body = document.querySelector('#contentDailyBody');
    if (!head || !body) return;
    // ★ 「视频数」这一列去掉了：平台这个接口不返回当天有几个视频（以前恒为「—」）。
    const columns = [
      { label: '店铺' }, { label: '日期' },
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
    const allRows = data.videoDaily || [];
    const info = pageSlice(pager.daily, allRows.length);
    renderPager('contentDaily', info);
    renderMeta('#contentDailyMeta', allRows, '', info);
    if (!allRows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">还没有视频按天汇总。视频应用按天同步后会显示在这里。</td></tr>`;
      return;
    }
    const rows = allRows.slice(info.start, info.end);
    body.innerHTML = rows.map(row => `
      <tr>
        <td>${escapeHtml(shopTitle(row.shopId))}</td>
        <td>${escapeHtml(row.eventDate || '—')}</td>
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
      { label: '店铺' }, { label: '日期' }, { label: '来源' },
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
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">还没有店铺直播日报。Brand Portal 同步直播表现、或从「数据状态 → 导入直播报表」导入卖家中心报表后会显示在这里。</td></tr>`;
      return;
    }
    body.innerHTML = rows.map(row => `
      <tr>
        <td>${escapeHtml(shopTitle(row.shopId))}</td>
        <td>${escapeHtml(row.eventDate || '—')}</td>
        <td><span class="content-src">${escapeHtml(sourceLabel(row.dataSource))}</span></td>
        <td class="num">${escapeHtml(formatNumber(row.liveSessions))}</td>
        <td class="num">${escapeHtml(formatHours(row.liveHours))}</td>
        <td class="num">${escapeHtml(formatNumber(row.liveViews))}</td>
        <td class="num">${escapeHtml(formatNumber(row.liveViewers))}</td>
        <td class="num">${escapeHtml(formatNumber(row.confirmedOrders))}</td>
        <td class="num">${moneyCell(row.confirmedSales, rowCurrency(row), row.confirmedSalesCny)}</td>
      </tr>`).join('');
  }

  function renderAffiliateTable(data) {
    const head = document.querySelector('#contentAffiliateHead');
    const body = document.querySelector('#contentAffiliateBody');
    if (!head || !body) return;
    const columns = [
      { label: '店铺' }, { label: '日期' }, { label: '来源' },
      { label: '联盟 GMV', num: true, group: 'watch' },
      { label: '订单', num: true },
      { label: '销量', num: true },
      { label: '预估佣金', num: true },
      { label: 'ROI', num: true, group: 'money' },
      { label: '买家', num: true },
      { label: '新买家', num: true },
      { label: '商品点击', num: true, group: 'convert' },
      { label: '内容数', num: true },
      { label: '内容播放', num: true },
      { label: '内容观众', num: true },
      { label: '内容点赞', num: true },
      { label: '内容评论', num: true },
      { label: '内容订单', num: true, group: 'engage' },
      { label: '内容销量', num: true },
      { label: '达人人数', num: true, group: 'money' },
      { label: '达人销售额', num: true },
      { label: '达人订单', num: true },
      { label: '达人点击', num: true },
      { label: '达人佣金', num: true },
    ];
    renderHead(head, columns);
    const rows = data.affiliateDaily || [];
    renderMeta('#contentAffiliateMeta', rows);
    if (!rows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">还没有联盟营销数据。授权 Affiliate Marketing 应用并同步（或导入卖家中心的联盟报表）后，这里会显示每天的联盟表现。</td></tr>`;
      return;
    }
    body.innerHTML = rows.map(row => `
      <tr>
        <td>${escapeHtml(shopTitle(row.shopId))}</td>
        <td>${escapeHtml(row.eventDate || '—')}</td>
        <td><span class="content-src">${escapeHtml(sourceLabel(row.dataSource))}</span></td>
        <td class="num">${moneyCell(row.gmv, rowCurrency(row), row.gmvCny)}</td>
        <td class="num">${escapeHtml(formatNumber(row.orders))}</td>
        <td class="num">${escapeHtml(formatNumber(row.units))}</td>
        <td class="num">${moneyCell(row.commission, rowCurrency(row), row.commissionCny)}</td>
        <td class="num">${escapeHtml(formatRoi(row.roi))}</td>
        <td class="num">${escapeHtml(formatNumber(row.buyers))}</td>
        <td class="num">${escapeHtml(formatNumber(row.newBuyers))}</td>
        <td class="num">${escapeHtml(formatNumber(row.productClicks))}</td>
        <td class="num">${escapeHtml(formatNumber(row.contentCount))}</td>
        <td class="num">${escapeHtml(formatNumber(row.contentViews))}</td>
        <td class="num">${escapeHtml(formatNumber(row.contentViewers))}</td>
        <td class="num">${escapeHtml(formatNumber(row.contentLikes))}</td>
        <td class="num">${escapeHtml(formatNumber(row.contentComments))}</td>
        <td class="num">${escapeHtml(formatNumber(row.contentOrders))}</td>
        <td class="num">${escapeHtml(formatNumber(row.contentItemsSold))}</td>
        <td class="num">${escapeHtml(formatNumber(row.affiliateCount))}</td>
        <td class="num">${moneyCell(row.affiliateSales, rowCurrency(row), row.affiliateSalesCny)}</td>
        <td class="num">${escapeHtml(formatNumber(row.affiliateOrders))}</td>
        <td class="num">${escapeHtml(formatNumber(row.affiliateClicks))}</td>
        <td class="num">${moneyCell(row.affiliateCommission, rowCurrency(row), row.affiliateCommissionCny)}</td>
      </tr>`).join('');
  }

  /**
   * 联盟营销 · 达人明细（一个达人一天一行）。
   */
  function renderAffiliatePartnerTable(data) {
    const head = document.querySelector('#contentAffiliatePartnerHead');
    const body = document.querySelector('#contentAffiliatePartnerBody');
    if (!head || !body) return;
    const columns = [
      { label: '店铺' }, { label: '日期' }, { label: '达人' },
      { label: '销售额', num: true, group: 'watch' },
      { label: '订单', num: true },
      { label: '销量', num: true },
      { label: '点击', num: true },
      { label: '预估佣金', num: true, group: 'money' },
      { label: 'ROI', num: true },
      { label: '买家', num: true, group: 'convert' },
      { label: '新买家', num: true },
    ];
    renderHead(head, columns);
    const rows = data.affiliatePartners || [];
    renderMeta('#contentAffiliatePartnerMeta', rows);
    if (!rows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">还没有达人明细。授权 Affiliate Marketing 应用并同步后，这里会显示每个达人每天带来的销售与佣金。</td></tr>`;
      return;
    }
    body.innerHTML = rows.map(row => {
      const name = row.affiliateName || row.affiliateUsername || row.affiliateId || '达人';
      const subParts = [];
      if (row.affiliateUsername) subParts.push(`@${escapeHtml(String(row.affiliateUsername))}`);
      if (row.affiliateId) subParts.push(`ID ${escapeHtml(String(row.affiliateId))}`);
      return `
      <tr>
        <td>${escapeHtml(shopTitle(row.shopId))}</td>
        <td>${escapeHtml(row.eventDate || '—')}</td>
        <td class="content-title-cell">
          <strong>${escapeHtml(name)}</strong>
          ${subParts.length ? `<small class="content-sub">${subParts.join(' · ')}</small>` : ''}
        </td>
        <td class="num">${moneyCell(row.sales, rowCurrency(row), row.salesCny)}</td>
        <td class="num">${escapeHtml(formatNumber(row.orders))}</td>
        <td class="num">${escapeHtml(formatNumber(row.itemsSold))}</td>
        <td class="num">${escapeHtml(formatNumber(row.clicks))}</td>
        <td class="num">${moneyCell(row.commission, rowCurrency(row), row.commissionCny)}</td>
        <td class="num">${escapeHtml(formatRoi(row.roi))}</td>
        <td class="num">${escapeHtml(formatNumber(row.buyers))}</td>
        <td class="num">${escapeHtml(formatNumber(row.newBuyers))}</td>
      </tr>`;
    }).join('');
  }

  /**
   * 联盟营销 · 内容明细（一条内容一天一行）。
   */
  function renderAffiliateContentTable(data) {
    const head = document.querySelector('#contentAffiliateContentHead');
    const body = document.querySelector('#contentAffiliateContentBody');
    if (!head || !body) return;
    const columns = [
      { label: '店铺' }, { label: '日期' }, { label: '渠道' }, { label: '内容' },
      { label: '发布', num: true },
      { label: '视频', num: true, group: 'watch' },
      { label: '点赞', num: true },
      { label: '评论', num: true },
      { label: '订单', num: true, group: 'convert' },
      { label: '销量', num: true },
      { label: '销售额', num: true, group: 'money' },
    ];
    renderHead(head, columns);
    const rows = data.affiliateContent || [];
    renderMeta('#contentAffiliateContentMeta', rows);
    if (!rows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">还没有内容明细。授权 Affiliate Marketing 应用并同步后，这里会显示每条联盟内容（视频 / 直播）每天的播放与成交。</td></tr>`;
      return;
    }
    body.innerHTML = rows.map(row => {
      const title = row.title || `内容 ${row.contentId || ''}`.trim();
      const subParts = [];
      if (row.contentId) subParts.push(`ID ${escapeHtml(String(row.contentId))}`);
      if (row.affiliateName || row.affiliateUsername) {
        subParts.push(`达人 ${escapeHtml(String(row.affiliateName || row.affiliateUsername))}`);
      }
      if (!isMissing(row.products)) subParts.push(`商品 ${escapeHtml(formatNumber(row.products))}`);
      return `
      <tr>
        <td>${escapeHtml(shopTitle(row.shopId))}</td>
        <td>${escapeHtml(row.eventDate || '—')}</td>
        <td><span class="content-src">${escapeHtml(channelLabel(row.channel))}</span></td>
        <td class="content-title-cell">
          <strong>${escapeHtml(title)}</strong>
          ${subParts.length ? `<small class="content-sub">${subParts.join(' · ')}</small>` : ''}
        </td>
        <td class="num">${escapeHtml(row.postTime ? formatDateTime(row.postTime) : '—')}</td>
        <td class="num">${escapeHtml(formatNumber(row.views))}</td>
        <td class="num">${escapeHtml(formatNumber(row.likes))}</td>
        <td class="num">${escapeHtml(formatNumber(row.comments))}</td>
        <td class="num">${escapeHtml(formatNumber(row.orders))}</td>
        <td class="num">${escapeHtml(formatNumber(row.itemsSold))}</td>
        <td class="num">${moneyCell(row.sales, rowCurrency(row), row.salesCny)}</td>
      </tr>`;
    }).join('');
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

  function tabButtons() {
    if (typeof document.querySelectorAll !== 'function') return [];
    return Array.from(document.querySelectorAll('.content-tab[data-content-tab]'));
  }

  function tabPanels() {
    if (typeof document.querySelectorAll !== 'function') return [];
    return Array.from(document.querySelectorAll('.content-tab-panel[data-content-panel]'));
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
    }
  }

  /** 按当前页签显示对应面板，并重画这一页签的数字卡与提示。 */
  function applyTab() {
    for (const panel of tabPanels()) {
      const tab = panel.dataset ? panel.dataset.contentPanel : null;
      panel.classList.toggle('hidden', tab !== activeTab);
    }
    for (const button of tabButtons()) {
      const active = Boolean(button.dataset) && button.dataset.contentTab === activeTab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    if (current) {
      renderSummary(current);
      renderNotice(current);
    }
  }

  function switchTab(tab) {
    if (!TABS.includes(tab)) return activeTab;
    activeTab = tab;
    bindTabs();
    applyTab();
    return activeTab;
  }

  /** 只重画某一张表（翻页 / 改每页条数时不用把整个页签重刷一遍）。 */
  function paintTable(name) {
    if (!current) return;
    if (name === 'videos') renderVideoTable(current);
    else renderDailyTable(current);
  }

  function setPage(name, page) {
    const state = pager[name];
    if (!state) return;
    const next = Math.round(Number(page));
    if (!Number.isFinite(next) || next === state.page) return;
    state.page = next;
    paintTable(name);
  }

  /** 切换每页条数：回到第 1 页，否则会停在新条数下不存在的页号。 */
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
  }

  function bindPagers() {
    if (pagersBound) return;
    pagersBound = true;
    document.querySelector('#contentVideoPrev')?.addEventListener('click', () => setPage('videos', pager.videos.page - 1));
    document.querySelector('#contentVideoNext')?.addEventListener('click', () => setPage('videos', pager.videos.page + 1));
    document.querySelector('#contentDailyPrev')?.addEventListener('click', () => setPage('daily', pager.daily.page - 1));
    document.querySelector('#contentDailyNext')?.addEventListener('click', () => setPage('daily', pager.daily.page + 1));
    mountPageSizes();
  }

  function render(data) {
    current = data || {};
    bindFx();
    bindTabs();
    bindPagers();
    renderVideoTable(current);
    renderDailyTable(current);
    renderSessionTable(current);
    renderShopLiveTable(current);
    renderAffiliateTable(current);
    renderAffiliatePartnerTable(current);
    renderAffiliateContentTable(current);
    applyTab();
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
    lines.push(csvRow(['店铺', '视频 ID', '视频', '封面', '视频链接', '状态', '发布时间', '数据日期',
      '时长秒', '观看', '完播率', '平均观看秒', '点赞', '分享', '评论',
      '销量', '订单', '销售额', '确认订单', '确认销量', '确认销售额', '币种', '折人民币']));
    for (const row of data.videos || []) {
      lines.push(csvRow([
        shopTitle(row.shopId), row.videoId, row.title, row.coverImageUrl, row.videoUrl,
        row.status, row.publishedAt, row.eventDate,
        row.durationSeconds, row.views, row.completionRate, row.watchDurationSeconds,
        row.likes, row.shares, row.comments,
        row.unitsSold, row.orders, row.sales,
        row.confirmedOrders, row.confirmedUnits, row.confirmedSales,
        rowCurrency(row), row.salesCny,
      ]));
    }
    lines.push('');
    lines.push('视频按天');
    lines.push(csvRow(['店铺', '日期', '观看', '有效观看', '访客', '观看时长秒',
      '点赞', '分享', '评论', '新增粉丝', '买家', '加购', '订单', '销量', '销售额', '币种', '折人民币']));
    for (const row of data.videoDaily || []) {
      lines.push(csvRow([
        shopTitle(row.shopId), row.eventDate, row.views, row.effectiveViews,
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
    lines.push(csvRow(['店铺', '日期', '来源', '直播场次', '直播时长小时', '观看', '访客',
      '确认订单', '确认销售额', '币种', '折人民币']));
    for (const row of data.shopLivestreamDaily || []) {
      lines.push(csvRow([
        shopTitle(row.shopId), row.eventDate, sourceLabel(row.dataSource),
        row.liveSessions, row.liveHours,
        row.liveViews, row.liveViewers, row.confirmedOrders, row.confirmedSales,
        rowCurrency(row), row.confirmedSalesCny,
      ]));
    }
    lines.push('');
    lines.push('联盟营销日报');
    lines.push(csvRow(['店铺', '日期', '来源', '联盟 GMV', '币种', '折人民币',
      '订单', '销量', '预估佣金', '折人民币', 'ROI', '买家', '新买家', '商品点击',
      '内容数', '内容播放', '内容观众', '内容点赞', '内容评论', '内容订单', '内容销量',
      '达人人数', '达人销售额', '折人民币', '达人订单', '达人点击', '达人佣金', '折人民币']));
    for (const row of data.affiliateDaily || []) {
      lines.push(csvRow([
        shopTitle(row.shopId), row.eventDate, sourceLabel(row.dataSource),
        row.gmv, rowCurrency(row), row.gmvCny,
        row.orders, row.units, row.commission, row.commissionCny, row.roi,
        row.buyers, row.newBuyers, row.productClicks,
        row.contentCount, row.contentViews, row.contentViewers, row.contentLikes,
        row.contentComments, row.contentOrders, row.contentItemsSold,
        row.affiliateCount, row.affiliateSales, row.affiliateSalesCny,
        row.affiliateOrders, row.affiliateClicks, row.affiliateCommission, row.affiliateCommissionCny,
      ]));
    }
    lines.push('');
    lines.push('联盟营销达人明细');
    lines.push(csvRow(['店铺', '日期', '达人', '账号', '达人 ID', '销售额', '币种', '折人民币',
      '订单', '销量', '点击', '预估佣金', '折人民币', 'ROI', '买家', '新买家']));
    for (const row of data.affiliatePartners || []) {
      lines.push(csvRow([
        shopTitle(row.shopId), row.eventDate, row.affiliateName, row.affiliateUsername, row.affiliateId,
        row.sales, rowCurrency(row), row.salesCny,
        row.orders, row.itemsSold, row.clicks, row.commission, row.commissionCny,
        row.roi, row.buyers, row.newBuyers,
      ]));
    }
    lines.push('');
    lines.push('联盟营销内容明细');
    lines.push(csvRow(['店铺', '日期', '渠道', '内容 ID', '标题', '达人', '商品数', '发布',
      '播放', '点赞', '评论', '订单', '销量', '销售额', '币种', '折人民币']));
    for (const row of data.affiliateContent || []) {
      lines.push(csvRow([
        shopTitle(row.shopId), row.eventDate, channelLabel(row.channel), row.contentId, row.title,
        row.affiliateName || row.affiliateUsername, row.products, row.postTime,
        row.views, row.likes, row.comments, row.orders, row.itemsSold,
        row.sales, rowCurrency(row), row.salesCny,
      ]));
    }
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `视频与直播-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  window.ShopeeShopContent = { render, exportCsv, switchTab };
  // 脚本是 defer 的，执行到这里 DOM 已就绪：先把两张表的每页条数选择器挂上。
  bindPagers();
})();
