/**
 * Traffic funnel page.
 *
 * The table is laid out the way the team's spreadsheet is: metric names down
 * the left, days across the top, and the change against the previous day
 * sitting above the two headline numbers. Reading a day therefore means
 * reading down a column, the same as reading the sheet.
 *
 * A cell with no source behind it shows a dash rather than a zero. A zero
 * would say the shop had no visitors; a dash says the traffic figures have
 * not been filled in yet. Which sources are missing is stated above the
 * table so the blanks are explained rather than puzzling.
 */
(function () {
  'use strict';

  const DASH = '—';
  const numberFormat = new Intl.NumberFormat('en-US');
  const percentFormat = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  /**
   * 日文界面的漏斗指标标签。
   *
   * 后端指标定义（src/shop-funnel.js）里流量、直播、售后、广告、联盟这几组的
   * label 写的是英文（Visitor / Product Views / Ads Expense…），中文界面本来就这样显示，
   * 其他语言的主词典也无从翻译；日文界面下这些行会整列都是英文。
   * 这里按行 key 给出日文标签，只在 ja 下生效，其余语言保持原样。
   */
  const JA_LABELS = {
    change: '前期比の変化',
    orderDelta: '注文の前期比',
    gmvDelta: 'GMV の前期比',
    traffic: 'トラフィックファネル',
    visitor: '訪問者数',
    productViews: '商品閲覧数',
    productClicks: '商品クリック',
    ctr: 'CTR',
    order: '注文数',
    conversionRate: 'コンバージョン率',
    gmv: 'GMV',
    voucher: 'クーポン・転換率',
    unitsSold: '販売個数',
    itemConversionRate: '商品転換率',
    voucherSales: 'クーポン売上',
    voucherBuyers: 'クーポン利用購入者数',
    voucherUsageRate: 'クーポン利用率',
    voucherCir: 'クーポン割引率',
    voucherCost: 'クーポンコスト',
    buyers: '購入者数',
    orders: '注文数',
    livestream: 'ライブ配信パフォーマンス',
    liveSessions: 'ライブ配信セッション',
    liveHours: 'ライブ配信時間',
    liveViewers: 'ライブ視聴者数',
    liveViews: 'ライブ閲覧数',
    liveConfirmedOrders: 'ライブ注文数',
    liveConfirmedSales: 'ライブ GMV',
    shopHealth: '店舗ヘルス',
    shopRating: '店舗評価',
    returnRefundRate: '返品返金率',
    cancellationRate: 'キャンセル率',
    lateShipmentRate: '遅延発送率',
    csatRate: 'カスタマーサービス満足率',
    afterSales: 'アフターサービス',
    refundOrder: '返金注文数',
    refundGmv: '返金 GMV',
    cancelledOrder: 'キャンセル注文数',
    cancelledSales: 'キャンセル金額',
    advertising: '広告',
    adsExpense: '広告費用',
    adsImpressions: '広告閲覧数',
    adsClicks: '広告クリック数',
    adsCtr: '広告 CTR',
    adsCpc: '広告 CPC',
    adsOrders: '広告注文数',
    adsGmv: '広告 GMV',
    adsRoas: '広告 ROI',
    adsOrderShare: '広告注文 / 総注文',
    affiliate: 'アフィリエイトマーケティング',
    affiliateGmv: 'AMS GMV',
    affiliateOrders: 'AMS 注文数',
    affiliateCommission: 'AMS コミッション',
    affiliateRoas: 'AMS ROI',
    affiliateFreeSamples: 'AMS 無料サンプル',
    affiliateContentViews: 'AMS コンテンツ閲覧数',
    affiliateContentViewers: 'AMS コンテンツ閲覧者数',
    affiliateProductClicks: 'AMS 商品クリック数',
  };

  function currentLocale() {
    try {
      return localStorage.getItem('shopee-analytics-locale') || document.documentElement.lang || 'zh';
    } catch (error) {
      return 'zh';
    }
  }

  function localizedLabel(key, fallback, english) {
    if (currentLocale() === 'ja' && JA_LABELS[key]) return JA_LABELS[key];
    if (currentLocale() === 'en' && english) return english;
    return fallback;
  }

  let current = null;
  let currentProducts = null;
  // Which column the products are ordered by, and which way. The first
  // order puts the products that earn the most at the top — that is the
  // question the page is really asking.
  let productSort = { key: 'sales', dir: 'desc' };

  function isMissing(value) {
    return value === null || value === undefined || !Number.isFinite(Number(value));
  }

  function formatCount(value) {
    if (isMissing(value)) return DASH;
    return numberFormat.format(Math.round(Number(value)));
  }

  function formatMoney(value, currency) {
    if (isMissing(value)) return DASH;
    if (window.ShopeeCurrency) {
      const formatted = window.ShopeeCurrency.format(Number(value), { currency });
      if (formatted) return formatted;
    }
    return currency ? `${currency} ${numberFormat.format(Number(value))}` : numberFormat.format(Number(value));
  }

  function formatPercent(value) {
    if (isMissing(value)) return DASH;
    return `${percentFormat.format(Number(value) * 100)}%`;
  }

  /** Change against the previous day, signed so a fall reads as a fall. */
  function formatChange(value) {
    if (isMissing(value)) return DASH;
    const number = Number(value);
    const sign = number > 0 ? '+' : '';
    return `${sign}${percentFormat.format(number * 100)}%`;
  }

  function formatCell(row, value, currency) {
    if (row.kind === 'change') return formatChange(value);
    if (row.format === 'percent') return formatPercent(value);
    if (row.format === 'money') return formatMoney(value, currency);
    return formatCount(value);
  }

  function formatDateLabel(isoDate) {
    const [year, month, day] = String(isoDate).split('-');
    if (!year || !month || !day) return isoDate;
    return `${month}/${day}`;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function renderHead(dates) {
    const cells = dates
      .map(date => `<th class="funnel-date-head">${escapeHtml(formatDateLabel(date))}</th>`)
      .join('');
    return `<tr><th class="funnel-metric-head">指标 / Metric</th>${cells}</tr>`;
  }

  /**
   * 一组数是同步来的还是导进来的。
   *
   * ★ 「来自后台的 Marketing 应用」只说了是哪个报表，
   *   没说这个报表是应用同步来的，还是从卖家中心导出后导入的 ——
   *   而两者的覆盖面差得很远：
   *   同步的每天都有，导入的只到导入那天为止。
   *   拿导入的数字跟同步的数字比大小，
   *   比的是两个长度不一样的窗口。
   */
  function fetchTag(fetchKind) {
    if (!fetchKind) return '';
    const label = fetchKind === 'api' ? 'API 同步'
      : fetchKind === 'import' ? '导出导入'
      : fetchKind === 'mixed' ? '部分导出'
      : '';
    if (!label) return '';
    const hint = fetchKind === 'api' ? '由应用同步取得，会自己更新'
      : fetchKind === 'import' ? '由卖家中心导出后导入，只到导入那天为止'
      : '一部分来自导出，一部分来自同步';
    return `<span class="metric-source ${escapeHtml(fetchKind)}" title="${escapeHtml(hint)}">${escapeHtml(label)}</span>`;
  }

  function renderRow(row, dates, currency, dayFlags, statusText) {
    const cells = row.values
      .map((value, index) => {
        if (!isMissing(value)) {
          return `<td>${escapeHtml(formatCell(row, value, currency))}</td>`;
        }
        // ★ 空格子要说出为什么空 —— 「—」会被读成 0。
        //   店铺健康的历史缺口、访客/直播的未授权，各有各的短标签和说明。
        //   没有明确归因的（广告、订单、售后）仍保持原来的「—」。
        const flags = dayFlags && dates[index] ? dayFlags[dates[index]] : null;
        const status = flags && row.flagKey ? flags[row.flagKey] : null;
        const spec = status && status !== 'ok' && status !== 'not_expected'
          ? (statusText && statusText[status]) : null;
        if (spec) {
          return `<td class="funnel-empty funnel-gap funnel-gap-${escapeHtml(status)}" `
            + `title="${escapeHtml(spec.hint)}">`
            + `<span class="funnel-gap-label">${escapeHtml(spec.label)}</span></td>`;
        }
        return `<td class="funnel-empty">${escapeHtml(formatCell(row, value, currency))}</td>`;
      })
      .join('');
    const rowClass = row.kind === 'change' ? 'funnel-change-row' : 'funnel-metric-row';
    const tag = fetchTag(row.fetch);
    const note = row.currencyNote
      ? `<span class="funnel-source-tag" title="${escapeHtml(row.currencyNote)}">${escapeHtml(row.currencyNote)}</span>`
      : '';
    const rowLabel = localizedLabel(row.key, row.label, row.labelEn);
    const label = tag
      ? `${escapeHtml(rowLabel)}<span class="funnel-source-tag">${tag}</span>${note}`
      : `${escapeHtml(rowLabel)}${note}`;
    return `<tr class="${rowClass}" data-metric="${escapeHtml(row.key)}"><th scope="row">${label}</th>${cells}</tr>`;
  }

  function renderGroupRow(group, rows) {
    const members = rows.filter(row => row.group === group.key);
    const label = localizedLabel(group.key, group.label || group.key, group.labelEn);
    return `<tr class="funnel-group-row"><th colspan="${members.length + 1}">${escapeHtml(label)}</th></tr>`;
  }

  function render(data) {
    current = data;
    const host = document.querySelector('#funnelBody');
    const head = document.querySelector('#funnelHead');
    if (!host || !head) return;

    const dates = data.dates || [];
    const rows = data.rows || [];
    const currency = data.currency || data.shop?.currency || null;

    head.innerHTML = renderHead(dates);

    // ★ 「今天/昨天」是按哪个时区算的、那个时区从哪来，写在标题里 ——
    //   按 country_code 推断出来的不能让读者以为是档案里填好的。
    //   放在提前 return 之前，空区间也要看得到。
    const subtitle = document.querySelector('#funnelSubtitle');
    if (subtitle) {
      const name = data.shop?.displayName
        || (data.shopCount > 1 ? `全部店铺汇总（${data.shopCount} 家）` : `店铺 ${data.shop?.shopId ?? ''}`);
      let tzNote = '';
      if (data.timezone) {
        const sourceText = data.timezoneSource === 'country_code'
          ? '由 country_code 推断'
          : data.timezoneSource === 'profile' ? '档案已配置' : '时区未知，按 UTC 兜底';
        tzNote = ` · ${data.timezone} 计日（${sourceText}）`;
      }
      subtitle.textContent = `${name} · ${data.startDate} 至 ${data.endDate} · ${dates.length} 天${tzNote}`;
    }

    if (!rows.length || !dates.length) {
      host.innerHTML = `<tr><td colspan="${dates.length + 1}" class="empty">这个区间没有可显示的数据。</td></tr>`;
      return;
    }

    const groups = [];
    for (const row of rows) {
      if (!groups.find(group => group.key === row.group)) {
        groups.push({ key: row.group, label: rows.find(item => item.group === row.group)?.groupLabel || row.group });
      }
    }

    const parts = [];
    for (const group of groups) {
      const groupRows = rows.filter(row => row.group === group.key);
      if (group.kind !== 'change') parts.push(renderGroupRow(group, rows));
      for (const row of groupRows) {
        parts.push(renderRow(row, dates, currency, data.dayFlags, data.gapStatusText));
      }
    }
    host.innerHTML = parts.join('');

    renderMissingSources(data.missingSources || [], data.healthGaps || null);
    renderSourceNote(data.biImport || null, data.shops || []);
  }

  /**
   * 数据是导进来的，要说清楚覆盖到哪天。
   *
   * ★ 读者拿它跟昨天比，比的是两个不同长度的窗口 ——
   *   而差出来的那个差额，会被读成增长。
   */
  function renderSourceNote(biImport, shops) {
    const host = document.querySelector('#funnelSourceNote');
    if (!host) return;
    if (!biImport || (!biImport.imported && !biImport.mixed)) {
      host.classList.add('hidden');
      host.innerHTML = '';
      return;
    }
    const names = (biImport.shops || []).map(shop => shop.displayName || shop.shopId).join('、');
    const which = biImport.imported ? '这些数是导进来的' : '其中一部分是导进来的';
    const who = names ? `（${escapeHtml(names)}）` : '';
    host.innerHTML = `<strong>${which}${who}</strong> —— 导进来的数只到导入那天为止，之后没有新的。`
      + `拿它跟同步来的数字比大小，比的是两个长度不一样的窗口，差出来的会被读成增长。`;
    host.className = 'store-data-note';
    host.classList.remove('hidden');
  }

  /**
   * What the products drew.
   *
   * These figures are the seller's own: the visits, the pages, what went
   * into the basket and what was saved for later. The open platform gives
   * none of them.
   *
   * They are the figures for the whole period rather than for each day,
   * so the table says so — they are not a day's figures and must not be
   * read against the days above them.
   */
  // ★ 列分两级：核心列默认显示（default: true），其余折叠进「更多列」开关。
  //   首屏只留能直接回答「这个商品卖得怎么样」的列，
  //   率值（跳出率 / 加购率）单独归入更多列，避免 12 列横向挤爆、商品名被截断。
  const PRODUCT_COLUMNS = [
    { key: 'productVisitors', label: '访客', kind: 'count', default: true },
    { key: 'productPageViews', label: '浏览量', kind: 'count', default: true },
    { key: 'bounceRate', label: '跳出率', kind: 'percent' },
    { key: 'searchClicks', label: '搜索点击', kind: 'count' },
    { key: 'likes', label: '收藏', kind: 'count' },
    { key: 'addToCartVisitors', label: '加购访客', kind: 'count' },
    { key: 'addToCartUnits', label: '加购件数', kind: 'count' },
    { key: 'addToCartRate', label: '加购率', kind: 'percent' },
    { key: 'buyers', label: '买家数', kind: 'count' },
    { key: 'orders', label: '订单数', kind: 'count' },
    { key: 'unitsSold', label: '销量', kind: 'count', default: true },
    { key: 'sales', label: '销售额', kind: 'money', default: true },
  ];

  // 哪些列当前展开（「更多列」开关控制）。默认只有 default: true 的列。
  let productColumnsExpanded = false;

  function visibleProductColumns() {
    return PRODUCT_COLUMNS.filter(column => productColumnsExpanded || column.default);
  }

  // ★ 大数缩写：1000 以上用 k / M 缩写，既省横向宽度又更易扫读。
  function formatCountCompact(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return DASH;
    if (Math.abs(number) >= 1000000) {
      const v = number / 1000000;
      return `${v >= 100 ? Math.round(v) : v.toFixed(1)}M`;
    }
    if (Math.abs(number) >= 1000) {
      const v = number / 1000;
      return `${v >= 100 ? Math.round(v) : v.toFixed(1)}k`;
    }
    return numberFormat.format(Math.round(number));
  }

  function formatProductValue(value, kind, currency) {
    if (value === null || value === undefined || value === '') return DASH;
    if (kind === 'percent') return `${(Number(value) * 100).toFixed(1)}%`;
    if (kind === 'money') return formatMoneyCompact(value, currency);
    return formatCountCompact(value);
  }

  // ★ 金额缩写（1.2k / 3.4M），保留货币符号。
  const CURRENCY_SYMBOLS = { IDR: 'Rp', MYR: 'RM', THB: '฿', SGD: 'S$', PHP: '₱', VND: '₫', TWD: 'NT$' };
  function formatMoneyCompact(value, currency) {
    const number = Number(value);
    if (!Number.isFinite(number)) return DASH;
    const resolved = (window.ShopeeCurrency?.resolveCurrency?.({ currency }) || currency || '').toUpperCase();
    const symbol = CURRENCY_SYMBOLS[resolved] || (resolved ? `${resolved} ` : '');
    const abs = Math.abs(number);
    let body;
    if (abs >= 1000000) {
      const v = number / 1000000;
      body = `${v >= 100 ? Math.round(v) : v.toFixed(1)}M`;
    } else if (abs >= 1000) {
      const v = number / 1000;
      body = `${v >= 100 ? Math.round(v) : v.toFixed(1)}k`;
    } else {
      body = numberFormat.format(Math.round(number));
    }
    return `${symbol}${body}`;
  }

  function renderProductHead() {
    const cells = visibleProductColumns()
      .map(column => {
        const active = productSort.key === column.key;
        const arrow = active ? (productSort.dir === 'desc' ? ' ↓' : ' ↑') : '';
        return `<th scope="col" class="funnel-sortable${active ? ' active' : ''}"
          data-sort-key="${escapeHtml(column.key)}" title="点击按${escapeHtml(column.label)}排序">`
          + `${escapeHtml(column.label)}${arrow}</th>`;
      })
      .join('');
    return `<tr><th scope="col">商品</th><th scope="col">父 SKU</th>`
      + `<th scope="col" class="funnel-chain-head" title="访客 → 加购 → 成交的转化链">转化</th>${cells}</tr>`;
  }

  /**
   * Put the products in order.
   *
   * A figure the shop did not report is not a zero, so it goes to the
   * end whichever way the order runs — a product with no visits yet is
   * not the same as one with none.
   */
  function sortProducts(rows) {
    const { key, dir } = productSort;
    if (!key) return rows;
    const sign = dir === 'desc' ? -1 : 1;
    return [...rows].sort((a, b) => {
      const left = a[key];
      const right = b[key];
      const leftMissing = left === null || left === undefined || left === '';
      const rightMissing = right === null || right === undefined || right === '';
      if (leftMissing && rightMissing) return 0;
      if (leftMissing) return 1;
      if (rightMissing) return -1;
      if (typeof left === 'number' && typeof right === 'number') return (left - right) * sign;
      return String(left).localeCompare(String(right)) * sign;
    });
  }

  function toggleProductSort(key) {
    if (productSort.key === key) {
      productSort = { key, dir: productSort.dir === 'desc' ? 'asc' : 'desc' };
    } else {
      productSort = { key, dir: 'desc' };
    }
    const head = document.querySelector('#funnelProductsHead');
    const body = document.querySelector('#funnelProductsBody');
    if (head) head.innerHTML = renderProductHead();
    if (body && currentProducts) {
      body.innerHTML = sortProducts(currentProducts.rows || [])
        .map(row => renderProductRow(row, (currentProducts.currency) || null))
        .join('');
    }
  }

  function renderProductRow(row, currency) {
    const cells = visibleProductColumns()
      .map(column => {
        const value = row[column.key];
        const shown = formatProductValue(value, column.kind, currency);
        const empty = value === null || value === undefined || value === '';
        return `<td class="${empty ? 'funnel-empty' : ''}">${escapeHtml(shown)}</td>`;
      })
      .join('');
    const name = row.itemName ? escapeHtml(String(row.itemName).slice(0, 70)) : '—';
    const thumb = typeof window.productThumbHtml === 'function' ? window.productThumbHtml(row) : '';
    // ★ 转化链：访客 → 加购 → 成交，一段迷你漏斗，一眼看出卡在哪一环。
    //   加购率（加购访客/访客）决定链条颜色热度：越高越「暖」，代表转化越顺。
    const chain = renderConversionChain(row);
    return `<tr class="funnel-product-row">
      <th scope="row">
        <span class="product-cell">${thumb}<span class="product-cell-text">
          <span class="funnel-product-name" title="${escapeHtml(String(row.itemName || ''))}">${name}</span>
          <span class="funnel-product-id">${escapeHtml(String(row.itemId))}</span>
        </span></span>
      </th>
      <td>${row.parentSku && row.parentSku !== '-' ? escapeHtml(String(row.parentSku)) : '<span class="funnel-empty">—</span>'}</td>
      ${chain}
      ${cells}
    </tr>`;
  }

  // 一段三段的转化链：访客 → 加购 → 成交。
  // 每一段显示数值；加购率作为整段的颜色热度。
  function renderConversionChain(row) {
    const visitors = row.productVisitors;
    const addToCart = row.addToCartVisitors;
    const sold = row.unitsSold;
    const hasVisitors = visitors !== null && visitors !== undefined && visitors !== '';
    const addRate = hasVisitors && Number(visitors) > 0
      ? Number(row.addToCartVisitors || 0) / Number(visitors) : null;
    // 热度档位：加购率 ≥ 10% 热、≥ 4% 温、其余冷；无访客则中性。
    const heat = addRate === null ? 'neutral'
      : addRate >= 0.10 ? 'hot'
      : addRate >= 0.04 ? 'warm' : 'cold';
    const seg = (value, label) => {
      const empty = value === null || value === undefined || value === '';
      const text = empty ? DASH : formatCountCompact(value);
      return `<span class="chain-seg"><span class="chain-val">${text}</span><span class="chain-label">${label}</span></span>`;
    };
    return `<td class="funnel-chain funnel-chain-${heat}" title="${hasVisitors && addRate !== null ? `加购率 ${(addRate * 100).toFixed(1)}%` : '无访客数据'}">`
      + `<span class="chain-track">${seg(visitors, '访客')}<span class="chain-arrow">→</span>`
      + `${seg(addToCart, '加购')}<span class="chain-arrow">→</span>${seg(sold, '成交')}</span></td>`;
  }

  function renderProductSummary(totals, currency) {
    const host = document.querySelector('#funnelProductsSummary');
    if (!host || !totals) return;
    const cards = [
      { label: '商品访客', value: formatProductValue(totals.productVisitors, 'count', currency) },
      { label: '商品浏览量', value: formatProductValue(totals.productPageViews, 'count', currency) },
      { label: '跳出率', value: formatProductValue(totals.bounceRate, 'percent', currency) },
      { label: '收藏', value: formatProductValue(totals.likes, 'count', currency) },
      { label: '加购访客', value: formatProductValue(totals.addToCartVisitors, 'count', currency) },
      { label: '加购件数', value: formatProductValue(totals.addToCartUnits, 'count', currency) },
      { label: '加购率', value: formatProductValue(totals.addToCartRate, 'percent', currency) },
    ];
    host.innerHTML = cards
      .map(card => `<div class="kpi-card"><span class="kpi-label">${escapeHtml(card.label)}</span>`
        + `<strong class="kpi-value">${escapeHtml(String(card.value))}</strong></div>`)
      .join('');
    host.classList.remove('hidden');
  }

  function renderProducts(payload) {
    const panel = document.querySelector('#funnelProductsPanel');
    const head = document.querySelector('#funnelProductsHead');
    const body = document.querySelector('#funnelProductsBody');
    if (!panel || !head || !body) return;
    currentProducts = payload || null;
    const rows = (payload && payload.rows) || [];
    const totals = payload && payload.totals;
    const currency = (payload && payload.currency) || null;
    const byParent = Boolean(payload && payload.byParent);

    if (!rows.length) {
      // ★ 无数据时不再整个隐藏面板留下大片空白，而是保留标题、给出明确的空状态，
      //   让「每日流量漏斗」页面下方不显得没做完、半截是空的。
      panel.classList.remove('hidden');
      const summary = document.querySelector('#funnelProductsSummary');
      const dropoffs = document.querySelector('#funnelDropoffs');
      const tableWrap = panel.querySelector('.funnel-products-table-wrap');
      if (summary) summary.classList.add('hidden');
      if (dropoffs) dropoffs.classList.add('hidden');
      if (tableWrap) tableWrap.classList.add('hidden');
      body.innerHTML = '';
      let empty = panel.querySelector('.funnel-products-empty');
      if (!empty) {
        empty = document.createElement('div');
        empty.className = 'funnel-products-empty';
        panel.appendChild(empty);
      }
      empty.textContent = '当前区间没有商品级流量数据。访客、浏览、收藏与加购这些数需要从卖家中心导出报表导入后才有。';
      return;
    }

    panel.classList.remove('hidden');
    const prevEmpty = panel.querySelector('.funnel-products-empty');
    if (prevEmpty) prevEmpty.remove();
    const tableWrap = panel.querySelector('.funnel-products-table-wrap');
    if (tableWrap) tableWrap.classList.remove('hidden');
    head.innerHTML = renderProductHead();
    body.innerHTML = sortProducts(rows).map(row => renderProductRow(row, currency)).join('');
    renderProductSummary(totals, currency);
    renderDropoffs(payload.dropoffs || [], payload.rules || null);

    const toggle = document.querySelector('#funnelProductsGroupToggle');
    if (toggle) {
      toggle.textContent = byParent ? '按商品看' : '按父 SKU 聚合';
      toggle.dataset.mode = byParent ? 'item' : 'parent';
    }

    // ★ 「更多列」开关：文案与展开态跟着 productColumnsExpanded 走，
    //   重绘表格后按钮状态不能漂。
    const colsToggle = document.querySelector('#funnelProductsColsToggle');
    if (colsToggle) {
      colsToggle.textContent = productColumnsExpanded ? '收起列' : '更多列';
      colsToggle.setAttribute('aria-expanded', String(productColumnsExpanded));
    }

    const subtitle = document.querySelector('#funnelProductsSubtitle');
    if (subtitle) {
      const period = totals && totals.eventDate ? String(totals.eventDate).slice(0, 10) : '';
      // ★ 导出来的数只到导入那天为止 ——
      //   不说清楚，读者会以为这是实时的。
      const source = payload.source || null;
      const until = source && source.lastDataDate ? source.lastDataDate : null;
      const tag = fetchTag(source ? source.fetch : null);
      subtitle.innerHTML = `访客、浏览、收藏与加购 —— 这些数只有卖家中心的导出里有。`
        + (period ? ` 统计区间自 ${escapeHtml(period)} 起，为整段期间合计，不是逐日数据。` : ' 为整段期间合计，不是逐日数据。')
        + (until ? ` 数据到 <strong>${escapeHtml(until)}</strong> 为止，之后没有新的。` : '')
        + (tag ? `<span class="funnel-source-inline">${tag}</span>` : '');
    }
  }

  /**
   * The products where the basket did not turn into a sale.
   *
   * A customer who put something in the basket and did not buy it was
   * close to buying, and something stood in the way. What it was cannot
   * be said from the figures — the price, the shipping, the wait or the
   * stock would each show the same way. What the figures do say is how
   * many were let down, and that is the order of the list.
   */
  function renderDropoffs(dropoffs, rules) {
    const host = document.querySelector('#funnelDropoffs');
    if (!host) return;
    if (!dropoffs.length) {
      host.classList.add('hidden');
      host.innerHTML = '';
      return;
    }
    host.classList.remove('hidden');
    const minVisitors = rules && rules.minAddToCartVisitors ? rules.minAddToCartVisitors : 100;
    const maxRate = rules && rules.maxBuyerRate ? rules.maxBuyerRate : 0.4;
    const items = dropoffs.map(row => `
      <li>
        ${typeof window.productThumbHtml === 'function' ? window.productThumbHtml(row) : ''}
        <span class="funnel-dropoff-name">${escapeHtml(String(row.itemName || `商品 ${row.itemId}`).slice(0, 60))}</span>
        <span class="funnel-dropoff-id">${escapeHtml(String(row.itemId))}</span>
        <span class="funnel-dropoff-facts">
          加购 <strong>${escapeHtml(String(row.addToCartVisitors))}</strong> 人
          · 成交 <strong>${escapeHtml(String(row.buyers))}</strong> 人
          · 流失 <strong class="funnel-dropoff-lost">${escapeHtml(String(row.lostVisitors))}</strong> 人
          · 买家率 ${escapeHtml((row.buyerRate * 100).toFixed(1))}%
        </span>
        <span class="funnel-dropoff-action">查价格与运费</span>
      </li>`).join('');
    host.innerHTML = `
      <h3>加购了却没买（${dropoffs.length}）</h3>
      <p>加购访客 ≥ ${escapeHtml(String(minVisitors))} 且买家占比 &lt; ${escapeHtml((maxRate * 100).toFixed(0))}% 判为未转化，按流失人数排序。</p>
      <ul>${items}</ul>`;
  }

  function exportProductsCsv() {
    if (!currentProducts || !currentProducts.rows.length) {
      flashExportFeedback('没有可导出的商品数据');
      return;
    }
    const rows = sortProducts(currentProducts.rows);
    const head = ['商品', '商品ID', '父SKU', ...visibleProductColumns().map(column => column.label)];
    const lines = [head.join(',')];
    for (const row of rows) {
      const cells = [
        String(row.itemName || ''), String(row.itemId), String(row.parentSku || ''),
        ...visibleProductColumns().map(column => {
          const value = row[column.key];
          if (value === null || value === undefined || value === '') return '';
          return column.kind === 'percent' ? (Number(value) * 100).toFixed(2) + '%' : String(value);
        }),
      ];
      lines.push(cells.map(cell => `"${String(cell).replaceAll('"', '""')}"`).join(','));
    }
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `商品表现-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
    flashExportFeedback(`已导出 ${rows.length} 条商品`);
  }

  // ★ 导出结果给个即时反馈 —— 点下去没反应会让人以为没导出成。
  function flashExportFeedback(message) {
    const btn = document.querySelector('#funnelProductsExportBtn');
    if (!btn) return;
    const original = btn.textContent;
    btn.textContent = message;
    btn.classList.add('funnel-export-feedback');
    window.clearTimeout(flashExportFeedback._timer);
    flashExportFeedback._timer = window.setTimeout(() => {
      btn.textContent = original;
      btn.classList.remove('funnel-export-feedback');
    }, 2000);
  }

  function renderMissingSources(missing, healthGaps) {
    const host = document.querySelector('#funnelMissing');
    if (!host) return;

    // ★ 有几天店铺健康没有日读数（不可回溯的空洞）。这是「永久丢数据」，
    //   不是「等一等就有」，所以要单独一句说清楚 —— 但只留一句摘要。
    const gapDates = (healthGaps && Number(healthGaps.gapCount) > 0
      ? (healthGaps.unrecoverableDates || []) : []);

    if (!missing.length && !gapDates.length) {
      host.classList.add('hidden');
      host.innerHTML = '';
      return;
    }

    // ★ 默认只显示一行摘要，详情折叠在「展开」后面 ——
    //   长长的来源解释会占掉首屏一大块，把表格挤到下面去。
    //   读者想知道哪个格子为什么空，点一下再看。
    const summaryBits = [];
    if (missing.length) {
      summaryBits.push(`以下数据源尚未就绪：<strong>${missing.length}</strong> 个（相关接口均已接入，按原因区分）`);
    }
    if (gapDates.length) summaryBits.push(`<strong>${gapDates.length}</strong> 天店铺健康无读数`);

    // 折叠区：每个来源一行（原因徽章 + 来源名 + 指标），action 长文案作为详情。
    const detailItems = missing
      .map(entry => {
        const metrics = escapeHtml(entry.metrics.join('、'));
        const action = entry.action ? escapeHtml(entry.action) : '';
        const actionHtml = action
          ? `<div class="funnel-source-action">${action}</div>` : '';
        const kind = String(entry.kind || 'not_ready');
        const kindLabel = entry.kindLabel
          ? `<span class="funnel-source-kind kind-${escapeHtml(kind)}">${escapeHtml(entry.kindLabel)}</span>`
          : '';
        return `<li>${kindLabel}<strong>${escapeHtml(entry.source)}</strong>：${metrics}${actionHtml}</li>`;
      })
      .join('');

    const gapDetail = gapDates.length
      ? `<div class="funnel-gap-notice">`
        + `<strong>店铺健康有 ${gapDates.length} 天没有日读数：`
        + `${escapeHtml(gapDates.slice(0, 8).join('、'))}${gapDates.length > 8 ? ` 等 ${gapDates.length} 天` : ''}。</strong>`
        + `<span>ERP 店铺表现端点只返回「当期 / 上期」两个滚动读数，不保存历史，`
        + `漏抓一天就永久丢一天。这些格子标为「未同步」，不是 0。</span>`
        + `<span>数据状态页会在漏抓的次日告警，避免再出现新的空洞。</span>`
        + `</div>`
      : '';

    const detailBody = (detailItems || gapDetail)
      ? `<div class="funnel-missing-detail">${detailItems ? `<ul>${detailItems}</ul>` : ''}${gapDetail}</div>`
      : '';

    host.innerHTML = `<span class="funnel-missing-summary">${summaryBits.join('，')}。`
      + `${detailBody ? '<button type="button" class="funnel-missing-toggle" aria-expanded="false">展开</button>' : ''}`
      + `</span>${detailBody}`;
    host.classList.remove('hidden');
    host.dataset.funnelMissing = '1';
  }

  /** Export the table the way it is shown, so it can be dropped into a sheet. */
  function exportCsv() {
    if (!current) return;
    const currency = current.currency || current.shop?.currency || '';
    const header = ['Metric', ...(current.dates || []).map(formatDateLabel)].join(',');
    const lines = [header];
    for (const row of current.rows || []) {
      const cells = row.values.map(value => {
        const text = formatCell(row, value, currency);
        return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
      });
      lines.push([row.label, ...cells].join(','));
    }
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `shopee-funnel-${current.shop?.shopId ?? 'shop'}-${current.startDate}-${current.endDate}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
  }

  async function load() {
    const shop = window.ShopeeFunnelState?.selectedShop?.();
    if (!shop) return;
    const filters = window.ShopeeFunnelState?.currentFilters?.() || {};
    const params = new URLSearchParams({
      shop_id: String(shop.shopId),
      start_date: filters.startDate,
      end_date: filters.endDate,
    });
    const data = await window.ShopeeFunnelState?.json?.(`/api/shopee-analytics/funnel?${params}`);
    render(data);
  }

  document.addEventListener('click', event => {
    const head = event.target.closest('#funnelProductsHead [data-sort-key]');
    if (head) toggleProductSort(head.dataset.sortKey);

    // ★ 「更多列」开关：折叠/展开跳出率、搜索点击、收藏、加购访客、加购件数、加购率。
    const colsToggle = event.target.closest('#funnelProductsColsToggle');
    if (colsToggle) {
      productColumnsExpanded = !productColumnsExpanded;
      const tHead = document.querySelector('#funnelProductsHead');
      const tBody = document.querySelector('#funnelProductsBody');
      if (tHead) tHead.innerHTML = renderProductHead();
      if (tBody && currentProducts) {
        tBody.innerHTML = sortProducts(currentProducts.rows || [])
          .map(row => renderProductRow(row, currentProducts.currency || null))
          .join('');
      }
      colsToggle.textContent = productColumnsExpanded ? '收起列' : '更多列';
      colsToggle.setAttribute('aria-expanded', String(productColumnsExpanded));
    }

    const toggle = event.target.closest('.funnel-missing-toggle');
    if (toggle) {
      const host = toggle.closest('#funnelMissing');
      const detail = host && host.querySelector('.funnel-missing-detail');
      const expanded = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!expanded));
      toggle.textContent = expanded ? '展开' : '收起';
      if (detail) detail.classList.toggle('funnel-missing-open', !expanded);
    }
  });

  window.ShopeeFunnel = {
    render, load, exportCsv, renderProducts, exportProductsCsv,
    formatCount, formatMoney, formatPercent, formatChange,
  };
})();
