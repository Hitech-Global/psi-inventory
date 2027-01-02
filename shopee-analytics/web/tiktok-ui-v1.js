'use strict';

/**
 * TikTok Shop 页签。
 *
 * 这个页签要回答的是「TikTok 店现在怎么样」，但它有两件 Shopee 页签没有的难处：
 *
 * 一、口径不能混
 *   TikTok 的三个 GMV 口径（订单实付 / 货款小计 / 结算收入）互不推导。
 *   所以表格按**口径分行**：每行是一个口径下的数，
 *   绝不把三个口径加总成一个"总 GMV" —— 那样得到的数字没有任何业务含义。
 *   每个口径旁边都写着它的名字，读者一眼能看出自己在看哪一列。
 *
 * 二、没有数据和数是零不是一回事
 *   某天没订单，可能是那天真没生意，也可能是那天没同步过来。
 *   后者说明数据是缺的，不能当 0 参与计算。所以缺失一律显示"—"而不是 0
 *   （流量漏斗页的缺失格子按 Shopee 口径标成「未同步」标签，见 renderFunnel）。
 *
 * 广告数据不在这里：Marketing API 的鉴权方式与 Shop Open API 不兼容，
 * 尚未接通。页面会把这件事说清楚，而不是给一个空的广告表格让人猜。
 */

(function () {
  let current = null;

  /** 缺失值显示成破折号，而不是 0 —— 0 是「确实是零」，破折号是「没有」。 */
  const MISSING = '—';

  /**
   * 口径的展示顺序。
   *
   * 订单口径排第一：它是唯一不依赖报表接口、只要有订单就能算出来的口径，
   * 也就最容易拿到。平台归因与纯付费口径依赖广告报表，结算口径依赖账单。
   */
  const BASIS_ORDER = ['order_level', 'platform_attributed', 'paid_only', 'derived_incremental', 'derived_net', 'unknown'];

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  /**
   * 判断一个值是否缺失。
   *
   * null / undefined / 空串都是缺失；0 不是 ——
   * 0 是一个真实的数（这天真的没订单），显示成"—"会把它伪装成缺数据。
   */
  function isMissing(value) {
    return value === null || value === undefined || value === '';
  }

  /** 数字展示：缺失显示破折号，其余保留两位小数（去掉多余的尾零）。 */
  function formatNumber(value) {
    if (isMissing(value)) return MISSING;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return MISSING;
    return parsed.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  }

  /** 金额展示：带上币种。缺失时只显示破折号，不带币种 —— 避免误导。 */
  function formatMoney(value, currency) {
    if (isMissing(value)) return MISSING;
    const code = currency && currency !== 'UNKNOWN' ? ` ${currency}` : '';
    return `${formatNumber(value)}${code}`;
  }

  /** 金额口径：原币 / 人民币 / 双显示。换算值由后端给，这里只显示。 */
  function fxMoneyHtml(value, currency, cnyValue, digits = 2) {
    const fx = window.FxUi;
    const code = currency && currency !== 'UNKNOWN' ? currency : '';
    if (!fx || fx.mode() === 'original' || !code) return escapeHtml(formatMoney(value, code));
    return fx.money(value, code, cnyValue, { digits });
  }

  /** KPI 卡片统一渲染：money 用 valueHtml / hintHtml 传已转义好的 HTML，文本传 value / hint。 */
  function kpiCardsHtml(cards) {
    return cards.map(card => {
      const value = card.valueHtml !== undefined ? card.valueHtml : escapeHtml(card.value);
      const hint = card.hintHtml !== undefined ? card.hintHtml : escapeHtml(card.hint);
      return `<div class="kpi-card">
        <span class="kpi-label">${escapeHtml(card.label)}</span>
        <strong class="kpi-value">${value}</strong>
        <span class="kpi-hint">${hint}</span>
      </div>`;
    }).join('');
  }

  /** 指标小项（label + 加粗值，可带 data-tip 悬停说明与色调）。对齐 Shopee 商品明细的 pm-metric。 */
  function metric(label, value, tip, tone = '') {
    return `<span class="pm-metric${tone ? ` pm-tone-${tone}` : ''}"${tip ? ` data-tip="${escapeHtml(tip)}"` : ''}><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></span>`;
  }

  /** 彩色胶囊标签。 */
  function badge(text, tone = 'neutral') {
    return `<span class="pm-badge pm-badge--${tone}">${escapeHtml(text)}</span>`;
  }

  /** 日期（YYYY-MM-DD）。 */
  function day(value) {
    if (isMissing(value)) return MISSING;
    return String(value).slice(0, 10);
  }

  /** 百分比展示：值是小数（0.05 = 5%）。缺失时显示破折号。 */
  function formatPercent(value) {
    if (isMissing(value)) return MISSING;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return MISSING;
    return `${(parsed * 100).toFixed(2)}%`;
  }

  /**
   * 把日期渲染成 Excel 能识别的日期，避免导出后变成一串数字。
   */
  function formatDate(value) {
    if (isMissing(value)) return '';
    return String(value).slice(0, 10);
  }

  /**
   * 顶部概览卡片。
   *
   * ★ 这里刻意**不显示**一个"总 GMV"卡片。三个口径不能相加，
   *   所以只显示订单口径的实付额，并标明它是订单口径。
   */
  function renderSummary(data) {
    const host = document.querySelector('#tiktokSummary');
    if (!host) return;
    const byBasis = data.byBasis || {};
    const orderBasis = byBasis.order_level || {};
    const coverage = data.coverage || {};
    const days = Number(orderBasis.dayCount || 0);

    const cards = [
      {
        label: '订单实付',
        valueHtml: fxMoneyHtml(orderBasis.gmvOrderTotal, orderBasis.currency, orderBasis.gmvOrderTotalCny),
        hint: '订单口径',
      },
      { label: '订单数', value: formatNumber(orderBasis.orders), hint: `${days} 天有数据` },
      { label: '已同步天数', value: formatNumber(coverage.coveredDayCount), hint: `区间 ${formatDate(data.startDate)} 起` },
      { label: '订单总数', value: formatNumber(coverage.orderCount), hint: `商品 ${formatNumber(coverage.productCount)}` },
    ];

    host.innerHTML = kpiCardsHtml(cards);
    host.classList.remove('hidden');
  }

  /**
   * 口径说明条。
   *
   * 页面必须说清楚「下面这些数字分别是什么口径」——
   * 否则同一天里两行不同口径的数会被当成同一个指标的两条记录。
   */
  function renderNotice(data) {
    const host = document.querySelector('#tiktokNotice');
    if (!host) return;
    const byBasis = data.byBasis || {};
    const present = BASIS_ORDER.filter(basis => byBasis[basis]);
    const coverage = data.coverage || {};

    if (!present.length) {
      host.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>这个区间还没有 TikTok 数据。</strong>'
        + `<span>区间 ${escapeHtml(formatDate(data.startDate))} 至 ${escapeHtml(formatDate(data.endDate))} 内没有任何口径的记录。`
        + '请先在「平台接入」里完成 TikTok 店铺授权，再触发一次数据同步。</span></div>';
      host.classList.remove('hidden');
      return;
    }

    const parts = present.map(basis => {
      const row = byBasis[basis];
      return `${escapeHtml(row.attributionLabel)}（${escapeHtml(row.sourceLabel)}）`;
    });

    const missingNote = coverage.orderCount
      ? ''
      : '<div class="tiktok-notice warn"><strong>还没有同步到订单。</strong>'
        + '<span>店铺已授权，但这个区间内没有订单数据。可能是尚未触发同步，也可能是确实没有订单 —— 两种情况在页面上分得清。</span></div>';

    host.innerHTML = missingNote
      + '<div class="tiktok-notice"><strong>下面每个口径各占一行，它们不能相加。</strong>'
      + `<span>${parts.join('、')}。三个 GMV 口径互不推导，把它们加总会得到一个没有业务含义的数字。</span></div>`;
    host.classList.remove('hidden');
  }

  /**
   * 日粒度表格：按日期 + 口径分行。
   */
  function renderDailyTable(data) {
    const head = document.querySelector('#tiktokDailyHead');
    const body = document.querySelector('#tiktokDailyBody');
    if (!head || !body) return;
    const rows = data.daily || [];

    head.innerHTML = `<tr>
      <th scope="col">日期</th>
      <th scope="col">口径</th>
      <th scope="col">来源</th>
      <th scope="col">币种</th>
      <th scope="col">订单数</th>
      <th scope="col">销量</th>
      <th scope="col">订单实付</th>
      <th scope="col">货款小计</th>
      <th scope="col">结算收入</th>
      <th scope="col">退款</th>
      <th scope="col">取消</th>
    </tr>`;

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="11" class="empty">这个区间还没有数据。</td></tr>';
      return;
    }

    body.innerHTML = rows.map(row => `<tr>
      <td>${escapeHtml(formatDate(row.eventDate))}</td>
      <td><span class="tiktok-basis">${escapeHtml(row.attributionLabel || row.attributionBasis || '')}</span></td>
      <td>${escapeHtml(row.sourceLabel || row.source || '')}</td>
      <td>${escapeHtml(row.currency || '')}</td>
      <td>${escapeHtml(formatNumber(row.orders))}</td>
      <td>${escapeHtml(formatNumber(row.units))}</td>
      <td>${fxMoneyHtml(row.gmvOrderTotal, row.currency, row.gmvOrderTotalCny)}</td>
      <td>${fxMoneyHtml(row.gmvSubtotal, row.currency, row.gmvSubtotalCny)}</td>
      <td>${fxMoneyHtml(row.gmvSettled, row.currency, row.gmvSettledCny)}</td>
      <td>${fxMoneyHtml(row.refunds, row.currency, row.refundsCny)}</td>
      <td>${escapeHtml(formatNumber(row.cancellations))}</td>
    </tr>`).join('');
  }

  /**
   * 商品表格。
   *
   * 商品级没有结算口径 —— 结算只到订单/账单层。所以这里不显示结算列，
   * 而不是显示一列破折号让人以为"这个商品没结算收入"。
   */
  function renderProductTable(data) {
    const head = document.querySelector('#tiktokProductHead');
    const body = document.querySelector('#tiktokProductBody');
    if (!head || !body) return;
    const rows = data.products || [];

    head.innerHTML = `<tr>
      <th scope="col">商品</th>
      <th scope="col">商品 ID</th>
      <th scope="col">订单数</th>
      <th scope="col">销量</th>
      <th scope="col">商品金额</th>
      <th scope="col">折扣</th>
    </tr>`;

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="6" class="empty">这个区间还没有商品数据。</td></tr>';
      return;
    }

    body.innerHTML = rows.map(row => `<tr>
      <td><span class="product-cell">${typeof window.productThumbHtml === 'function' ? window.productThumbHtml(row) : ''}<span class="product-cell-text">${escapeHtml(row.productName || '')}</span></span></td>
      <td>${escapeHtml(row.productId || '')}</td>
      <td>${escapeHtml(formatNumber(row.orderCount))}</td>
      <td>${escapeHtml(formatNumber(row.units))}</td>
      <td>${fxMoneyHtml(row.grossAmount, row.currency, row.grossAmountCny)}</td>
      <td>${fxMoneyHtml(row.discounts, row.currency, row.discountsCny)}</td>
    </tr>`).join('');
  }

  /**
   * 最近订单表格。
   */
  function renderOrderTable(data) {
    const head = document.querySelector('#tiktokOrderHead');
    const body = document.querySelector('#tiktokOrderBody');
    if (!head || !body) return;
    const rows = data.orders || [];

    head.innerHTML = `<tr>
      <th scope="col">订单号</th>
      <th scope="col">日期</th>
      <th scope="col">状态</th>
      <th scope="col">口径</th>
      <th scope="col">币种</th>
      <th scope="col">销量</th>
      <th scope="col">订单实付</th>
      <th scope="col">货款小计</th>
    </tr>`;

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="8" class="empty">这个区间还没有订单。</td></tr>';
      return;
    }

    body.innerHTML = rows.map(row => `<tr>
      <td>${escapeHtml(row.orderId || '')}</td>
      <td>${escapeHtml(formatDate(row.orderDate))}</td>
      <td>${escapeHtml(row.orderStatus || '')}</td>
      <td><span class="tiktok-basis">${escapeHtml(row.attributionLabel || '')}</span></td>
      <td>${escapeHtml(row.currency || '')}</td>
      <td>${escapeHtml(formatNumber(row.units))}</td>
      <td>${fxMoneyHtml(row.gmvOrderTotal, row.currency, row.gmvOrderTotalCny)}</td>
      <td>${fxMoneyHtml(row.gmvSubtotal, row.currency, row.gmvSubtotalCny)}</td>
    </tr>`).join('');
  }

  /**
   * 渲染整个页签。
   *
   * @param {object} data 后端返回的 { byBasis, daily, coverage, startDate, endDate }
   */
  function render(data) {
    if (!data) return;
    current = data;
    renderSummary(data);
    renderNotice(data);
    renderDailyTable(data);
    // products / orders 传进来时可能是数组，也可能是 { products: [...] }。
    // 两种都接受 —— 调用方（app.js）传的是数组，而后端接口返回的是带外层的对象。
    renderProductTable({ products: Array.isArray(data.products) ? data.products : (data.products?.products || []) });
    renderOrderTable({ orders: Array.isArray(data.orders) ? data.orders : (data.orders?.orders || []) });
  }

  /**
   * 导出日粒度 CSV。
   *
   * ★ 导出里也带着口径列 —— 把 CSV 拿到 Excel 里做透视时，
   *   不同口径的数仍然分得开。
   */
  function exportCsv() {
    if (!current) return;
    const head = ['日期', '口径', '来源', '币种', '订单数', '销量', '订单实付', '货款小计', '结算收入', '退款', '取消'];
    const lines = [head.join(',')];
    for (const row of current.daily || []) {
      const cells = [
        formatDate(row.eventDate),
        row.attributionLabel || row.attributionBasis || '',
        row.sourceLabel || row.source || '',
        row.currency || '',
        isMissing(row.orders) ? '' : String(row.orders),
        isMissing(row.units) ? '' : String(row.units),
        isMissing(row.gmvOrderTotal) ? '' : String(row.gmvOrderTotal),
        isMissing(row.gmvSubtotal) ? '' : String(row.gmvSubtotal),
        isMissing(row.gmvSettled) ? '' : String(row.gmvSettled),
        isMissing(row.refunds) ? '' : String(row.refunds),
        isMissing(row.cancellations) ? '' : String(row.cancellations),
      ];
      lines.push(cells.map(cell => `"${String(cell).replaceAll('"', '""')}"`).join(','));
    }
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tiktok-daily-${formatDate(current.startDate)}-${formatDate(current.endDate)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  /**
   * 渲染诊断结论。
   *
   * ★ 这个页签最容易骗人的地方是「把推测说成事实」。
   * 所以每条结论都带上 kind 标签：data-fact 是数据事实，ai-suggestion 是 AI 推测建议。
   * 两者在视觉上必须能一眼分开 —— 事实用中性色，推测用带标记的样式。
   *
   * @param {object} diagnosis 后端 /tiktok/shops/:shopId/diagnosis 的返回
   */
  /**
   * 渲染诊断结论。
   *
   * ★ 这个页签最要紧的是不能把 AI 推测说得像数据事实。
   * 所以每条结论都带上 kind 标签：data-fact 是数据事实，ai-suggestion 是 AI 推测建议。
   * 两者在视觉上必须能一眼分开 —— 事实用中性色，推测用带标记的样式。
   *
   * @param {object} diagnosis 后端 /tiktok/shops/:shopId/diagnosis 的返回
   * @param {object} [options] 目标容器的 id 前缀，默认用经营数据页的那一套
   */
  function renderDiagnosis(diagnosis, options = {}) {
    const prefix = options.prefix || {
      notice: 'tiktokDiagnosisNotice',
      signals: 'tiktokSignals',
      unavailable: 'tiktokUnavailable',
    };
    const notice = document.querySelector(`#${prefix.notice}`);
    const signalsHost = document.querySelector(`#${prefix.signals}`);
    const unavailableHost = document.querySelector(`#${prefix.unavailable}`);
    if (!signalsHost) return;

    const signals = (diagnosis && diagnosis.signals) || [];
    const unavailable = (diagnosis && diagnosis.unavailable) || [];

    // 能力边界：拿不到的结论要说清楚。这是平台数据的客观边界，不是系统故障。
    if (unavailableHost) {
      if (unavailable.length) {
        unavailableHost.innerHTML = '<div class="tiktok-unavailable-box">'
          + '<strong>这几项在 TikTok 侧拿不到</strong>'
          + '<ul>' + unavailable.map(item => `
            <li>
              <span class="tiktok-unavailable-title">${escapeHtml(item.title)}</span>
              <span class="tiktok-unavailable-reason">${escapeHtml(item.reason || '')}</span>
              ${item.impact ? `<span class="tiktok-unavailable-impact">${escapeHtml(item.impact)}</span>` : ''}
            </li>`).join('')
          + '</ul></div>';
        unavailableHost.classList.remove('hidden');
      } else {
        unavailableHost.innerHTML = '';
        unavailableHost.classList.add('hidden');
      }
    }

    if (notice) {
      if (!signals.length) {
        notice.innerHTML = '<div class="tiktok-notice warn">'
          + '<strong>暂时没有可诊断的结论。</strong>'
          + '<span>这个区间内没有可用于诊断的数据。先完成授权并同步数据，再运行诊断。</span></div>';
        notice.classList.remove('hidden');
      } else {
        notice.innerHTML = '';
        notice.classList.add('hidden');
      }
    }

    if (!signals.length) {
      signalsHost.innerHTML = '';
      signalsHost.classList.add('hidden');
      return;
    }

    signalsHost.innerHTML = signals.map(item => {
      const isFact = item.kind === 'data-fact';
      return `<article class="tiktok-signal ${isFact ? 'fact' : 'suggestion'} ${escapeHtml(item.severity || 'info')}">
        <header class="tiktok-signal-head">
          <span class="tiktok-signal-kind">${isFact ? '数据事实' : 'AI 推测建议'}</span>
          <h3>${escapeHtml(item.title || '')}</h3>
        </header>
        <p class="tiktok-signal-detail">${escapeHtml(item.detail || '')}</p>
        ${item.action ? `<p class="tiktok-signal-action"><span>落地动作</span>${escapeHtml(item.action)}</p>` : ''}
      </article>`;
    }).join('');
    signalsHost.classList.remove('hidden');
  }

  /**
   * 渲染广告数据。
   *
   * ★ 这个区块最要紧的是**不把两种口径混在一起**：
   *   - 平台归因（GMV Max）：cost 与 gross_revenue 同源，相除就是平台 ROI，
   *     但 gross_revenue 含自然流量；
   *   - 纯付费（整合报表）：spend/impressions/clicks 是真正的付费侧数据。
   *
   * 表格按口径分行呈现，每行标出口径名与来源。
   * 概览卡片也分开 —— 平台归因的花费占比与纯付费的花费是同一个数，
   * 但它们与各自口径的 GMV 相除才是有意义的比值。
   *
   * @param {object} payload { rows: Array<object> }
   */
  function renderAds(payload) {
    const head = document.querySelector('#tiktokAdsHead');
    const body = document.querySelector('#tiktokAdsBody');
    const summary = document.querySelector('#tiktokAdsSummary');
    const notice = document.querySelector('#tiktokAdsNotice');
    if (!head || !body) return;

    const rows = (payload && payload.rows) || [];
    const platformAttributed = rows.filter(row => row.attributionBasis === 'platform_attributed');
    const paidOnly = rows.filter(row => row.attributionBasis === 'paid_only');

    if (notice) {
      if (!rows.length) {
        notice.innerHTML = '<div class="tiktok-notice warn">'
          + '<strong>还没有广告数据。</strong>'
          + '<span>需要先授权 TikTok 广告账户，再同步一次广告数据。'
          + '注意广告线用的是 Marketing API，与店铺授权是两套独立的凭据。</span></div>';
        notice.classList.remove('hidden');
      } else {
        notice.innerHTML = '';
        notice.classList.add('hidden');
      }
    }

    // 概览：两个口径各自给卡片，绝不合并。
    if (summary) {
      const attrCurrency = firstCurrency(platformAttributed);
      const paidCurrency = firstCurrency(paidOnly);
      const attrTotal = sumField(platformAttributed, 'gmvOrderTotal');
      const paidTotal = sumField(paidOnly, 'spend');
      const cards = [
        {
          label: '平台归因 GMV',
          valueHtml: fxMoneyHtml(attrTotal, attrCurrency, sumField(platformAttributed, 'gmvOrderTotalCny')),
          hint: 'GMV Max · 含自然流量',
        },
        {
          label: '纯付费花费',
          valueHtml: fxMoneyHtml(paidTotal, paidCurrency, sumField(paidOnly, 'spendCny')),
          hint: '整合报表 · 真实广告花费',
        },
        {
          label: '平台归因 ROI',
          value: formatRatio(attrTotal, paidTotal),
          hint: '归因 GMV ÷ 纯付费花费',
        },
        {
          label: '纯付费曝光',
          value: formatNumber(sumField(paidOnly, 'impressions')),
          hint: '整合报表 · 点击 ' + formatNumber(sumField(paidOnly, 'clicks')),
        },
      ];
      summary.innerHTML = kpiCardsHtml(cards);
      summary.classList.remove('hidden');
    }

    head.innerHTML = `<tr>
      <th scope="col">日期</th>
      <th scope="col">口径</th>
      <th scope="col">来源</th>
      <th scope="col">币种</th>
      <th scope="col">花费</th>
      <th scope="col">曝光</th>
      <th scope="col">点击</th>
      <th scope="col">归因 GMV</th>
      <th scope="col">订单</th>
    </tr>`;

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="9" class="empty">还没有广告数据。</td></tr>';
      return;
    }

    body.innerHTML = rows.map(row => `<tr>
      <td>${escapeHtml(formatDate(row.eventDate))}</td>
      <td><span class="tiktok-basis ${row.attributionBasis === 'paid_only' ? 'paid' : 'attributed'}">${escapeHtml(row.attributionLabel || row.attributionBasis || '')}</span></td>
      <td>${escapeHtml(row.sourceLabel || row.source || '')}</td>
      <td>${escapeHtml(row.currency || '')}</td>
      <td>${fxMoneyHtml(row.spend, row.currency, row.spendCny)}</td>
      <td>${escapeHtml(formatNumber(row.impressions))}</td>
      <td>${escapeHtml(formatNumber(row.clicks))}</td>
      <td>${fxMoneyHtml(row.gmvOrderTotal, row.currency, row.gmvOrderTotalCny)}</td>
      <td>${escapeHtml(formatNumber(row.orders))}</td>
    </tr>`).join('');
  }

  /** 把一组行里某个字段求和；全缺失时返回 null（不是 0）。 */
  function sumField(rows, field) {
    let total = null;
    for (const row of rows) {
      const value = row[field];
      if (value === null || value === undefined || value === '') continue;
      total = (total || 0) + Number(value);
    }
    return total;
  }

  /** 取一组行里第一个非空币种。 */
  function firstCurrency(rows) {
    for (const row of rows) {
      if (row.currency && row.currency !== 'UNKNOWN') return row.currency;
    }
    return null;
  }

  /** 比率展示。任一端缺失就是「—」，不给一个假的 0。 */
  function formatRatio(numerator, denominator) {
    if (numerator === null || denominator === null || denominator === 0) return MISSING;
    return (numerator / denominator).toFixed(2);
  }


  // ---------------------------------------------------------------------------
  // 广告全量数据（接口能拿到的全部广告字段）
  // ---------------------------------------------------------------------------

  /**
   * 整合报表（纯付费）的 21 个指标列：key 与后端 details 的驼峰字段一一对应。
   * kind: money 走汇率显示；percent 是接口原样的「百分比数值」（0.01 表示 0.01%）。
   */
  const ADS_PAID_METRICS = [
    { key: 'spend', label: '花费', kind: 'money' },
    { key: 'impressions', label: '曝光' },
    { key: 'clicks', label: '点击' },
    { key: 'ctr', label: 'CTR', kind: 'percent' },
    { key: 'cpc', label: 'CPC', kind: 'money' },
    { key: 'cpm', label: 'CPM', kind: 'money' },
    { key: 'reach', label: '触达' },
    { key: 'frequency', label: '频次' },
    { key: 'conversion', label: '转化数' },
    { key: 'costPerConversion', label: '单次转化成本', kind: 'money' },
    { key: 'conversionRate', label: '转化率', kind: 'percent' },
    { key: 'totalPurchaseValue', label: '总购买价值', kind: 'money' },
    { key: 'videoPlayActions', label: '视频播放' },
    { key: 'videoWatched2s', label: '视频≥2s' },
    { key: 'videoWatched6s', label: '视频≥6s' },
    { key: 'likes', label: '点赞' },
    { key: 'comments', label: '评论' },
    { key: 'shares', label: '分享' },
    { key: 'follows', label: '关注' },
    { key: 'profileVisits', label: '主页访问' },
    { key: 'liveViews', label: '直播观看' },
  ];

  /** GMV Max（平台归因）的指标列。 */
  const ADS_GMV_METRICS = [
    { key: 'spend', label: '花费(cost)', kind: 'money' },
    { key: 'grossRevenue', label: '归因 GMV', kind: 'money' },
    { key: 'orders', label: '订单(orders)' },
    { key: 'roas', label: 'ROAS' },
  ];

  /** 缺失值统一显示破折号；金额走汇率工具（后端给 *Cny）。 */
  function adsMoneyCell(metrics, key, currency) {
    if (!metrics) return MISSING;
    const value = metrics[key];
    if (isMissing(value)) return MISSING;
    return fxMoneyHtml(value, currency, metrics[`${key}Cny`], 2);
  }

  /**
   * 百分比数值展示（接口原样：0.01 表示 0.01%）。
   * ★ 广告 CTR 常常小于 0.01%，只保留两位会把 0.0015% 显示成 0% —— 小值多留 4 位。
   */
  function formatAdsPercentValue(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return MISSING;
    const digits = num !== 0 && Math.abs(num) < 0.01 ? 4 : 2;
    return `${num.toLocaleString('zh-CN', { maximumFractionDigits: digits })}%`;
  }

  /** 一个指标格子的 HTML：金额 / 百分比数值 / 普通数字。 */
  function adsMetricCellHtml(metrics, metric, currency) {
    if (!metrics) return `<td>${MISSING}</td>`;
    if (metric.kind === 'money') return `<td>${adsMoneyCell(metrics, metric.key, currency)}</td>`;
    const value = metrics[metric.key];
    if (isMissing(value)) return `<td>${MISSING}</td>`;
    if (metric.kind === 'percent') return `<td>${escapeHtml(formatAdsPercentValue(value))}</td>`;
    return `<td>${escapeHtml(formatNumber(value))}</td>`;
  }

  /** 一行 21 个 paid 指标格子。 */
  function adsPaidCells(metrics, currency) {
    return ADS_PAID_METRICS.map(metric => adsMetricCellHtml(metrics, metric, currency)).join('');
  }

  /** 一行 4 个 GMV Max 指标格子。 */
  function adsGmvCells(metrics, currency) {
    return ADS_GMV_METRICS.map(metric => adsMetricCellHtml(metrics, metric, currency)).join('');
  }

  /** 统一的明细表格：横向可滚动，表头不换行（列很多）。 */
  function adsTableHtml(headers, bodyRows, emptyText) {
    const head = headers.map(label => `<th scope="col">${escapeHtml(label)}</th>`).join('');
    const colSpan = Math.max(headers.length, 1);
    const body = bodyRows.length
      ? bodyRows.join('')
      : `<tr><td colspan="${colSpan}" class="empty">${escapeHtml(emptyText)}</td></tr>`;
    return '<div class="table-wrap tiktok-ads-table-wrap"><table class="tiktok-table">'
      + `<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  /** 同步时间展示（带时区换算，读不出就给原串）。 */
  function formatSyncedAt(value) {
    if (isMissing(value)) return MISSING;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return String(value);
    return parsed.toLocaleString('zh-CN', { hour12: false });
  }

  /** 广告账户信息（/advertiser/info/ 落库的字段）。 */
  function adsAccountInfoHtml(advertiser) {
    const items = [
      ['广告账户 ID', escapeHtml(advertiser.advertiserId || MISSING)],
      ['账户名称', escapeHtml(advertiser.name || MISSING)],
      ['公司', escapeHtml(advertiser.company || MISSING)],
      ['国家/地区', escapeHtml(advertiser.country || MISSING)],
      ['币种', escapeHtml(advertiser.currency || MISSING)],
      ['时区', escapeHtml(advertiser.timezone || MISSING)],
      ['账户状态', escapeHtml(advertiser.status || MISSING)],
      ['账户类型', escapeHtml(advertiser.accountType || MISSING)],
      ['账户余额', isMissing(advertiser.balance) ? MISSING : fxMoneyHtml(advertiser.balance, advertiser.currency, advertiser.balanceCny)],
      ['最近同步', escapeHtml(formatSyncedAt(advertiser.syncedAt))],
    ];
    return `<div class="tiktok-ads-kv">${items.map(([label, value]) => (
      `<div><span>${escapeHtml(label)}</span><strong>${value}</strong></div>`
    )).join('')}</div>`;
  }

  /** 纯付费区间汇总表（一行）。 */
  function adsPaidTotalsTableHtml(label, metrics, currency, emptyText) {
    const headers = ['口径', ...ADS_PAID_METRICS.map(metric => metric.label)];
    const rows = metrics
      ? [`<tr><td>${escapeHtml(label)}</td>${adsPaidCells(metrics, currency)}</tr>`]
      : [];
    return adsTableHtml(headers, rows, emptyText);
  }

  /** GMV Max 区间汇总表（一行）。 */
  function adsGmvTotalsTableHtml(label, metrics, currency, emptyText) {
    const headers = ['口径', ...ADS_GMV_METRICS.map(metric => metric.label)];
    const rows = metrics
      ? [`<tr><td>${escapeHtml(label)}</td>${adsGmvCells(metrics, currency)}</tr>`]
      : [];
    return adsTableHtml(headers, rows, emptyText);
  }

  /** 判断一组指标是不是全空（全空就不渲染这张表）。 */
  function adsHasAnyMetric(metrics, fields) {
    if (!metrics) return false;
    return fields.some(field => !isMissing(metrics[field]));
  }

  /**
   * 渲染「广告全量数据」区块。
   *
   * ★ 口径纪律：paid_only（整合报表 21 指标）与 platform_attributed（GMV Max）分表展示，
   *   不提供任何跨口径的合计；比值缺失就显示「—」，不补 0。
   *
   * @param {object} diagnosis /tiktok/shops/:shopId/ads-diagnosis 的返回
   */
  function renderAdsDetails(diagnosis) {
    const notice = document.querySelector('#tiktokAdsDetailsNotice');
    const summaryHost = document.querySelector('#tiktokAdsDetailsSummary');
    const bodyHost = document.querySelector('#tiktokAdsDetailsBody');
    const metaHost = document.querySelector('#tiktokAdsDetailsMeta');
    if (!summaryHost || !bodyHost) return;

    const details = (diagnosis && diagnosis.details) || null;
    const detailsError = diagnosis && diagnosis.detailsError;

    const showNotice = (kind, title, text) => {
      if (!notice) return;
      notice.innerHTML = `<div class="tiktok-notice ${kind}"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(text)}</span></div>`;
      notice.classList.remove('hidden');
    };
    const hideNotice = () => {
      if (!notice) return;
      notice.innerHTML = '';
      notice.classList.add('hidden');
    };

    if (detailsError) {
      summaryHost.innerHTML = '';
      bodyHost.innerHTML = '';
      if (metaHost) metaHost.textContent = '';
      showNotice('warn', '全量广告明细暂时读不到。', detailsError);
      return;
    }
    if (!details) {
      summaryHost.innerHTML = '';
      bodyHost.innerHTML = '';
      if (metaHost) metaHost.textContent = '';
      showNotice('warn', '还没有全量广告明细。', '先运行一次广告诊断；若仍为空，请到「TikTok 广告数据」页点同步广告数据。');
      return;
    }

    if (metaHost) {
      metaHost.textContent = `区间 ${formatDate(details.startDate)} ~ ${formatDate(details.endDate)}`
        + ` · 最近同步 ${formatSyncedAt(details.syncedAt)}`
        + ` · 广告账户 ${formatNumber(details.advertiserCount)} · 计划 ${formatNumber(details.campaignCount)}`;
    }

    if (!details.hasData) {
      summaryHost.innerHTML = '';
      bodyHost.innerHTML = '';
      showNotice(
        'warn',
        '这个区间还没有全量广告明细。',
        '全量明细来自已落库的 Marketing API 报表（整合报表 21 项指标 + GMV Max + 账户信息 + 计划元数据）。请到「TikTok 广告数据」页同步广告数据后，再回来运行诊断。',
      );
      return;
    }
    hideNotice();

    const currency = details.currency || '';
    const paidTotals = details.totals && details.totals.paid;
    const gmvMaxMetrics = details.totals && details.totals.gmvMax;
    const paidTotalsHasData = adsHasAnyMetric(paidTotals, ADS_PAID_METRICS.map(m => m.key));
    const gmvMaxMetricsHasData = adsHasAnyMetric(gmvMaxMetrics, ['spend', 'grossRevenue', 'orders']);

    // 顶部汇总卡片：两套口径分开标。
    const cards = [
      { label: '广告账户', value: formatNumber(details.advertiserCount), hint: '已授权并落库的广告账户' },
      { label: '广告计划', value: formatNumber(details.campaignCount), hint: '计划元数据来自 /campaign/get/' },
      {
        label: '纯付费花费',
        valueHtml: details.currencyMixed ? MISSING : fxMoneyHtml(paidTotals && paidTotals.spend, currency, paidTotals && paidTotals.spendCny),
        hint: '整合报表 · 21 项指标',
      },
      {
        label: '纯付费转化数',
        value: details.currencyMixed ? MISSING : formatNumber(paidTotals && paidTotals.conversion),
        hint: `转化率 ${isMissing(paidTotals && paidTotals.conversionRate) ? MISSING : formatAdsPercentValue(paidTotals.conversionRate)}`,
      },
      {
        label: '平台归因 GMV',
        valueHtml: details.currencyMixed ? MISSING : fxMoneyHtml(gmvMaxMetrics && gmvMaxMetrics.grossRevenue, currency, gmvMaxMetrics && gmvMaxMetrics.grossRevenueCny),
        hint: 'GMV Max · 含自然流量',
      },
      {
        label: '平台归因 ROAS',
        value: details.currencyMixed ? MISSING : formatNumber(gmvMaxMetrics && gmvMaxMetrics.roas),
        hint: '归因 GMV ÷ GMV Max 花费',
      },
    ];

    let summaryHtml = '';
    if (details.currencyMixed) {
      summaryHtml += '<div class="tiktok-notice warn"><strong>该店铺关联了不同币种的广告账户。</strong>'
        + '<span>跨账户合计没有意义，下面只按广告账户分别展示，不做跨账户汇总。</span></div>';
    } else {
      summaryHtml += `<section class="kpi-grid tiktok-ads-kpi">${kpiCardsHtml(cards)}</section>`;
      summaryHtml += '<div class="tiktok-ads-sub">区间汇总 · 纯付费口径（整合报表，全部广告账户）</div>';
      summaryHtml += adsPaidTotalsTableHtml(
        `纯付费 · ${formatDate(details.startDate)} ~ ${formatDate(details.endDate)}`,
        paidTotalsHasData ? paidTotals : null,
        currency,
        '这个区间没有纯付费（整合报表）数据。',
      );
      summaryHtml += '<div class="tiktok-ads-sub">区间汇总 · 平台归因口径（GMV Max，全部广告账户）</div>';
      summaryHtml += adsGmvTotalsTableHtml(
        `平台归因 · ${formatDate(details.startDate)} ~ ${formatDate(details.endDate)}`,
        gmvMaxMetricsHasData ? gmvMaxMetrics : null,
        currency,
        '这个区间没有 GMV Max（平台归因）数据。',
      );
    }
    summaryHost.innerHTML = summaryHtml;

    // 每个广告账户一个区块：账户信息 + 账户级汇总 + 每日明细 + 计划明细。
    const blocks = (details.advertisers || []).map((advertiser) => {
      const accCurrency = advertiser.currency || currency;
      const paidAcc = advertiser.totals && advertiser.totals.paid;
      const gmvAcc = advertiser.totals && advertiser.totals.gmvMax;
      const paidAccHasData = adsHasAnyMetric(paidAcc, ADS_PAID_METRICS.map(m => m.key));
      const gmvAccHasData = adsHasAnyMetric(gmvAcc, ['spend', 'grossRevenue', 'orders']);

      const parts = [];
      parts.push('<article class="tiktok-ads-account">');
      parts.push('<header class="tiktok-ads-account-head">'
        + `<h3>${escapeHtml(advertiser.name || `广告账户 ${advertiser.advertiserId}`)}</h3>`
        + `<span class="muted">ID ${escapeHtml(advertiser.advertiserId)} · ${escapeHtml(accCurrency || MISSING)}</span>`
        + '</header>');
      parts.push(adsAccountInfoHtml(advertiser));

      parts.push('<div class="tiktok-ads-sub">账户级区间汇总 · 纯付费（整合报表）</div>');
      parts.push(adsPaidTotalsTableHtml(
        `账户 ${advertiser.advertiserId}`,
        paidAccHasData ? paidAcc : null,
        accCurrency,
        '该账户区间内没有纯付费数据。',
      ));
      parts.push('<div class="tiktok-ads-sub">账户级区间汇总 · 平台归因（GMV Max）</div>');
      parts.push(adsGmvTotalsTableHtml(
        `账户 ${advertiser.advertiserId}`,
        gmvAccHasData ? gmvAcc : null,
        accCurrency,
        '该账户区间内没有 GMV Max 数据。',
      ));

      // 账户级每日明细
      const daily = advertiser.daily || [];
      const paidDailyRows = daily.filter(day => day.paid).map(day => (
        `<tr><td>${escapeHtml(formatDate(day.eventDate))}</td>`
        + `<td>${escapeHtml(day.currency || accCurrency || MISSING)}</td>`
        + `${adsPaidCells(day.paid, day.currency || accCurrency)}</tr>`
      ));
      const gmvDailyRows = daily.filter(day => day.gmvMax).map(day => (
        `<tr><td>${escapeHtml(formatDate(day.eventDate))}</td>`
        + `<td>${escapeHtml(day.currency || accCurrency || MISSING)}</td>`
        + `${adsGmvCells(day.gmvMax, day.currency || accCurrency)}</tr>`
      ));
      parts.push('<div class="tiktok-ads-sub">账户级每日明细 · 纯付费（整合报表 21 指标）</div>');
      parts.push(adsTableHtml(
        ['日期', '币种', ...ADS_PAID_METRICS.map(m => m.label)],
        paidDailyRows,
        '没有纯付费每日明细。',
      ));
      parts.push('<div class="tiktok-ads-sub">账户级每日明细 · 平台归因（GMV Max）</div>');
      parts.push(adsTableHtml(
        ['日期', '币种', ...ADS_GMV_METRICS.map(m => m.label)],
        gmvDailyRows,
        '没有 GMV Max 每日明细。',
      ));

      // 计划元数据 + 区间汇总
      const campaigns = advertiser.campaigns || [];
      const campaignSummaryHeaders = [
        '计划 ID', '计划名称', '计划类型', '投放目标', '运行状态', '二级状态', '预算', '预算模式',
        ...ADS_PAID_METRICS.map(m => `纯付费·${m.label}`),
        ...ADS_GMV_METRICS.map(m => `GMV Max·${m.label}`),
      ];
      const campaignRows = campaigns.map((campaign) => {
        const campaignCurrency = campaign.currency || accCurrency;
        const budgetHtml = isMissing(campaign.budget)
          ? MISSING
          : fxMoneyHtml(campaign.budget, campaignCurrency, campaign.budgetCny);
        const paidCells = adsHasAnyMetric(campaign.totals && campaign.totals.paid, ADS_PAID_METRICS.map(m => m.key))
          ? adsPaidCells(campaign.totals.paid, campaignCurrency)
          : ADS_PAID_METRICS.map(() => `<td>${MISSING}</td>`).join('');
        const gmvCells = adsHasAnyMetric(campaign.totals && campaign.totals.gmvMax, ['spend', 'grossRevenue', 'orders'])
          ? adsGmvCells(campaign.totals.gmvMax, campaignCurrency)
          : ADS_GMV_METRICS.map(() => `<td>${MISSING}</td>`).join('');
        return `<tr>`
          + `<td>${escapeHtml(campaign.campaignId)}</td>`
          + `<td class="tiktok-ads-campaign-name">${escapeHtml(campaign.campaignName || MISSING)}</td>`
          + `<td>${escapeHtml(campaign.campaignType || MISSING)}</td>`
          + `<td>${escapeHtml(campaign.objectiveType || MISSING)}</td>`
          + `<td>${escapeHtml(campaign.operationStatus || MISSING)}</td>`
          + `<td>${escapeHtml(campaign.secondaryStatus || MISSING)}</td>`
          + `<td>${budgetHtml}</td>`
          + `<td>${escapeHtml(campaign.budgetMode || MISSING)}</td>`
          + `${paidCells}${gmvCells}</tr>`;
      });
      parts.push(`<div class="tiktok-ads-sub">广告计划（${campaigns.length}）· 元数据 + 区间汇总</div>`);
      parts.push(adsTableHtml(campaignSummaryHeaders, campaignRows, '该账户没有计划数据（可能没有计划级报表或计划元数据尚未同步）。'));

      // 计划 × 日 明细：纯付费与 GMV Max 各占一行，用「口径」列区分，绝不把两行并成一个数。
      const campaignDailyHeaders = [
        '计划', '日期', '口径', '币种', ...ADS_PAID_METRICS.map(m => m.label),
        'GMV Max 花费', 'GMV Max 归因 GMV', 'GMV Max 订单', 'GMV Max ROAS',
      ];
      const campaignDailyRows = [];
      for (const campaign of campaigns) {
        const campaignName = campaign.campaignName || campaign.campaignId;
        for (const day of campaign.daily || []) {
          const dayCurrency = day.currency || campaign.currency || accCurrency;
          if (day.paid) {
            campaignDailyRows.push(
              `<tr><td class="tiktok-ads-campaign-name">${escapeHtml(campaignName)}</td>`
              + `<td>${escapeHtml(formatDate(day.eventDate))}</td>`
              + '<td><span class="tiktok-basis paid">纯付费</span></td>'
              + `<td>${escapeHtml(dayCurrency || MISSING)}</td>`
              + `${adsPaidCells(day.paid, dayCurrency)}`
              + ADS_GMV_METRICS.map(() => `<td>${MISSING}</td>`).join('')
              + '</tr>',
            );
          }
          if (day.gmvMax) {
            campaignDailyRows.push(
              `<tr><td class="tiktok-ads-campaign-name">${escapeHtml(campaignName)}</td>`
              + `<td>${escapeHtml(formatDate(day.eventDate))}</td>`
              + '<td><span class="tiktok-basis attributed">平台归因</span></td>'
              + `<td>${escapeHtml(dayCurrency || MISSING)}</td>`
              + ADS_PAID_METRICS.map(() => `<td>${MISSING}</td>`).join('')
              + `${adsGmvCells(day.gmvMax, dayCurrency)}`
              + '</tr>',
            );
          }
        }
      }
      parts.push('<div class="tiktok-ads-sub">计划每日明细（计划 × 日 × 口径）</div>');
      parts.push(adsTableHtml(campaignDailyHeaders, campaignDailyRows, '没有计划每日明细。'));

      parts.push('</article>');
      return parts.join('');
    });

    bodyHost.innerHTML = blocks.join('');
  }

  /**
   * 渲染广告诊断。
   *
   * ★ 三个比值分属不同口径，页面必须把「怎么算出来的」一起显示 ——
   *   否则读者会把「跨报表的花费占比」当成「平台 ROI」，
   *   得出投放效率很高的错误结论。
   *
   * @param {object} diagnosis /tiktok/marketing/ads-diagnosis 的返回
   */
  function renderAdsDiagnosis(diagnosis) {
    const notice = document.querySelector('#tiktokAdsDiagnosisNotice');
    const signalsHost = document.querySelector('#tiktokAdsDiagnosisSignals');
    const calibersHost = document.querySelector('#tiktokAdsCalibers');
    const summaryHost = document.querySelector('#tiktokAdsDiagnosisSummary');
    if (!signalsHost) return;

    const metrics = (diagnosis && diagnosis.metrics) || {};
    const signals = (diagnosis && diagnosis.signals) || [];
    const calibers = (diagnosis && diagnosis.caliberNotes) || [];

    // 口径说明：三个比值各是什么来路。
    if (calibersHost) {
      if (calibers.length) {
        calibersHost.innerHTML = '<div class="tiktok-caliber-box">'
          + '<strong>这三个数分别怎么算出来的</strong>'
          + '<ul>' + calibers.map(note => `
            <li>
              <span class="tiktok-caliber-title">${escapeHtml(note.title)}</span>
              <span class="tiktok-caliber-formula">${escapeHtml(note.formula)}</span>
              <span class="tiktok-caliber-source">${escapeHtml(note.source)}</span>
              <span class="tiktok-caliber-note">${escapeHtml(note.note || '')}</span>
            </li>`).join('')
          + '</ul></div>';
        calibersHost.classList.remove('hidden');
      } else {
        calibersHost.innerHTML = '';
        calibersHost.classList.add('hidden');
      }
    }

    // 概览卡片：每个数都标出口径。
    if (summaryHost) {
      const cards = [
        { label: '平台归因 ROI', value: formatRatio(metrics.platformRoas), hint: '同源 · 平台面板那个数' },
        { label: '花费占 GMV', value: formatPercent(metrics.spendToAttributedGmv), hint: '跨报表 · 投放强度' },
        { label: '结算净 ROAS', value: formatRatio(metrics.settledNetRoas), hint: '结算口径 · 最可靠' },
        {
          label: '广告花费',
          valueHtml: fxMoneyHtml(metrics.attributedSpend, metrics.currency || '', metrics.attributedSpendCny),
          hint: 'GMV Max 口径',
        },
      ];
      summaryHost.innerHTML = kpiCardsHtml(cards);
      summaryHost.classList.remove('hidden');
    }

    if (notice) {
      if (!signals.length) {
        notice.innerHTML = '<div class="tiktok-notice warn">'
          + '<strong>暂时没有可诊断的结论。</strong>'
          + '<span>这个区间内没有广告数据。先同步广告数据，再运行诊断。</span></div>';
        notice.classList.remove('hidden');
      } else {
        notice.innerHTML = '';
        notice.classList.add('hidden');
      }
    }

    signalsHost.innerHTML = signals.map(item => {
      const isFact = item.kind === 'data-fact';
      return `<article class="tiktok-signal ${isFact ? 'fact' : 'suggestion'} ${escapeHtml(item.severity || 'info')}">
        <header class="tiktok-signal-head">
          <span class="tiktok-signal-kind">${isFact ? '数据事实' : 'AI 推测建议'}</span>
          <h3>${escapeHtml(item.title || '')}</h3>
        </header>
        <p class="tiktok-signal-detail">${escapeHtml(item.detail || '')}</p>
        ${item.action ? `<p class="tiktok-signal-action"><span>落地动作</span>${escapeHtml(item.action)}</p>` : ''}
      </article>`;
    }).join('');
    signalsHost.classList.remove('hidden');

    // 全量广告数据（账户信息 + 两套口径全部指标 + 每日明细 + 计划明细）。
    renderAdsDetails(diagnosis);
  }

  /**
   * 渲染店铺健康（SPS）。
   *
   * ★ 平台没给数据的指标必须显示为「—」并标为未知 ——
   *   不能用别的指标顶替，也不能自己算一个。
   *
   * @param {object} payload { overview, metrics, signals, status }
   */
  function renderHealth(payload) {
    const notice = document.querySelector('#tiktokHealthNotice');
    const signalsHost = document.querySelector('#tiktokHealthSignals');
    const head = document.querySelector('#tiktokHealthHead');
    const body = document.querySelector('#tiktokHealthBody');
    const summaryHost = document.querySelector('#tiktokHealthSummary');
    if (!head || !body) return;

    const overview = (payload && payload.overview) || {};
    const metrics = (payload && payload.metrics) || [];
    const signals = (payload && payload.signals) || [];
    const status = (payload && payload.status) || {};
    const supported = !payload || payload.supported !== false;
    const errors = (payload && Array.isArray(payload.errors)) ? payload.errors : [];
    const performance = (payload && payload.performance) || null;

    if (summaryHost) {
      const cards = supported
        ? [
          { label: '健康总分', value: overview.spsScore ?? '—', hint: overview.spsTierText || 'SPS' },
          { label: '同层级百分位', value: overview.peerPercentile || '—', hint: '同类店铺中的位置' },
          { label: '不达标指标', value: status.breachCount ?? 0, hint: `共 ${status.total ?? metrics.length} 项` },
          { label: '待改进问题', value: (overview.topIssues || []).length, hint: '平台指出、影响评分最大' },
        ]
        : [
          { label: '健康总分', value: '—', hint: '当前区域不支持 SPS' },
          { label: '同层级百分位', value: '—', hint: '仅 US 区域店铺可用' },
          { label: '不达标指标', value: '—', hint: '平台未提供' },
          { label: '待改进问题', value: '—', hint: '平台未提供' },
        ];
      summaryHost.innerHTML = kpiCardsHtml(cards);
      summaryHost.classList.remove('hidden');
    }

    // ★ 经营表现（直播 / 视频 / 成交）来自店铺表现接口，任何区域都能取；
    //   它不是健康分，只是让「健康分拿不到」时页面还能说清这家店在卖什么。
    const performanceHost = document.querySelector('#tiktokHealthPerformance');
    if (performanceHost) {
      if (performance && Number(performance.dayCount || 0) > 0) {
        const currency = performance.currency || '';
        const cards = [
          {
            label: '店铺 GMV',
            valueHtml: fxMoneyHtml(performance.gmv, currency, performance.gmvCny),
            hint: `${formatNumber(performance.ordersCount)} 单`,
          },
          {
            label: '直播 GMV',
            valueHtml: fxMoneyHtml(performance.liveGmv, currency, performance.liveGmvCny),
            hint: '达人直播 + 店铺自播',
          },
          {
            label: '达人直播 GMV',
            valueHtml: fxMoneyHtml(performance.creatorLiveGmv, currency, performance.creatorLiveGmvCny),
            hint: '平台口径',
          },
          {
            label: '视频 GMV',
            valueHtml: fxMoneyHtml(performance.videoGmv, currency, performance.videoGmvCny),
            hint: '达人视频 + 店铺视频',
          },
        ];
        performanceHost.innerHTML = '<div class="tiktok-notice">'
          + '<strong>同一店铺的经营表现（来自店铺表现接口，不是健康分）。</strong>'
          + '<span>健康分需要 SPS 支持；下面这些数是实际成交，可用于替代参考。</span></div>'
          + `<section class="kpi-grid">${kpiCardsHtml(cards)}</section>`;
        performanceHost.classList.remove('hidden');
      } else {
        performanceHost.innerHTML = '';
        performanceHost.classList.add('hidden');
      }
    }

    head.innerHTML = `<tr>
      <th scope="col">指标</th>
      <th scope="col">当前值</th>
      <th scope="col">状态</th>
      <th scope="col">得分</th>
      <th scope="col">优秀线</th>
      <th scope="col">较差线</th>
      <th scope="col">平台说明</th>
    </tr>`;

    if (!metrics.length) {
      const emptyText = supported
        ? '还没有健康数据。点「读取健康」从 TikTok 拉取。'
        : '当前店铺所在区域不支持 TikTok 官方 SPS 健康分（仅 US 区域店铺可用），因此没有健康指标。';
      body.innerHTML = `<tr><td colspan="7" class="empty">${escapeHtml(emptyText)}</td></tr>`;
    } else {
      body.innerHTML = metrics.map(metric => `<tr>
        <td>${escapeHtml(metric.metricName || '')}</td>
        <td>${escapeHtml(metric.displayValue || '—')}</td>
        <td><span class="tiktok-health-status ${escapeHtml(metric.level || 'unknown')}">${escapeHtml(metric.statusLabel || '未知')}</span></td>
        <td>${escapeHtml(metric.score ?? '—')}</td>
        <td>${escapeHtml(metric.excellentThreshold ?? '—')}</td>
        <td>${escapeHtml(metric.poorThreshold ?? '—')}</td>
        <td>${escapeHtml(metric.topReason || '')}</td>
      </tr>`).join('');
    }

    if (notice) {
      if (!supported) {
        const detail = (errors || [])
          .map(item => (item && item.message ? String(item.message) : ''))
          .filter(Boolean)
          .filter((message, index, list) => list.indexOf(message) === index)
          .join('；');
        notice.innerHTML = '<div class="tiktok-notice warn">'
          + `<strong>${escapeHtml(payload.message || '当前区域不支持 TikTok SPS 店铺健康分。')}</strong>`
          + `<span>${escapeHtml(detail || '平台未返回更多说明。')}</span></div>`;
        notice.classList.remove('hidden');
      } else if (!signals.length && !metrics.length) {
        const detail = errors
          .map(item => (item && item.message ? String(item.message) : ''))
          .filter(Boolean)
          .join('；');
        notice.innerHTML = '<div class="tiktok-notice warn">'
          + '<strong>还没有健康数据。</strong>'
          + `<span>${escapeHtml(detail || '需要该店铺已授权，且 TikTok 平台已算出 SPS。点「读取健康」获取。')}</span></div>`;
        notice.classList.remove('hidden');
      } else {
        notice.innerHTML = '';
        notice.classList.add('hidden');
      }
    }

    if (signalsHost) {
      signalsHost.innerHTML = signals.map(item => {
        const isFact = item.kind === 'data-fact';
        return `<article class="tiktok-signal ${isFact ? 'fact' : 'suggestion'} ${escapeHtml(item.severity || 'info')}">
          <header class="tiktok-signal-head">
            <span class="tiktok-signal-kind">${isFact ? '数据事实' : 'AI 推测建议'}</span>
            <h3>${escapeHtml(item.title || '')}</h3>
          </header>
          <p class="tiktok-signal-detail">${escapeHtml(item.detail || '')}</p>
          ${item.action ? `<p class="tiktok-signal-action"><span>落地动作</span>${escapeHtml(item.action)}</p>` : ''}
        </article>`;
      }).join('');
      signalsHost.classList.remove('hidden');
    }
  }

  /**
   * 渲染达人概览。
   *
   * @param {object} payload { rows, summary }
   */
  function renderCreators(payload) {
    const head = document.querySelector('#tiktokCreatorsHead');
    const body = document.querySelector('#tiktokCreatorsBody');
    const summaryHost = document.querySelector('#tiktokCreatorsSummary');
    const notice = document.querySelector('#tiktokCreatorsNotice');
    if (!head || !body) return;

    const rows = (payload && payload.rows) || [];
    const summary = (payload && payload.summary) || {};
    const performance = (payload && payload.performance) || null;
    const hasPlatformAggregate = Boolean(performance && performance.creatorGmv !== null
      && performance.creatorGmv !== undefined && Number(performance.dayCount || 0) > 0);

    if (summaryHost) {
      const currency = (performance && performance.currency) || '';
      const summaryCurrency = summary.currency || (rows[0] && rows[0].currency) || currency;
      const cards = [
        { label: '合作达人数', value: formatNumber(summary.creatorCount ?? 0), hint: '逐个达人同步后才有' },
        {
          label: '达人带来 GMV',
          valueHtml: fxMoneyHtml(summary.gmv, summaryCurrency, summary.gmvCny),
          hint: '逐个达人合计（平台归因）',
        },
        { label: '达人带来销量', value: formatNumber(summary.unitsSold), hint: '逐个达人合计' },
        { label: '达人粉丝合计', value: formatNumber(summary.followerCount), hint: '仅供规模参考' },
      ];
      if (hasPlatformAggregate) {
        cards.push(
          {
            label: '达人成交（店铺表现口径）',
            valueHtml: fxMoneyHtml(performance.creatorGmv, currency, performance.creatorGmvCny),
            hint: '直播 + 视频，平台经营数据',
          },
          {
            label: '达人直播 GMV',
            valueHtml: fxMoneyHtml(performance.creatorLiveGmv, currency, performance.creatorLiveGmvCny),
            hint: '平台经营数据',
          },
          {
            label: '达人视频 GMV',
            valueHtml: fxMoneyHtml(performance.creatorVideoGmv, currency, performance.creatorVideoGmvCny),
            hint: '平台经营数据',
          },
        );
      }
      summaryHost.innerHTML = kpiCardsHtml(cards);
      summaryHost.classList.remove('hidden');
    }

    head.innerHTML = `<tr>
      <th scope="col">达人</th>
      <th scope="col">粉丝数</th>
      <th scope="col">GMV</th>
      <th scope="col">销量</th>
      <th scope="col">GPM</th>
      <th scope="col">视频 GMV</th>
      <th scope="col">直播 GMV</th>
      <th scope="col">合作品牌数</th>
      <th scope="col">主要类目</th>
    </tr>`;

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="9" class="empty">还没有达人数据。点「同步达人」从 TikTok 拉取。</td></tr>';
    } else {
      body.innerHTML = rows.map(row => {
        const categories = (row.categoryGmvDistribution || [])
          .slice(0, 2)
          .map(item => item.category_id)
          .filter(Boolean)
          .join('、');
        return `<tr>
          <td>${escapeHtml(row.nickname || row.username || row.creatorUserId || '')}</td>
          <td>${escapeHtml(formatNumber(row.followerCount))}</td>
          <td>${fxMoneyHtml(row.gmv, row.currency, row.gmvCny)}</td>
          <td>${escapeHtml(formatNumber(row.unitsSold))}</td>
          <td>${fxMoneyHtml(row.gpm, row.currency, row.gpmCny)}</td>
          <td>${fxMoneyHtml(row.videoGmv, row.currency, row.videoGmvCny)}</td>
          <td>${fxMoneyHtml(row.liveGmv, row.currency, row.liveGmvCny)}</td>
          <td>${escapeHtml(formatNumber(row.brandCollaborationCount))}</td>
          <td>${escapeHtml(categories || '—')}</td>
        </tr>`;
      }).join('');
    }

    if (notice) {
      if (!rows.length) {
        const aggregate = hasPlatformAggregate
          ? `<span>店铺表现接口里的达人成交（直播 ${fxMoneyHtml(performance.creatorLiveGmv, (performance && performance.currency) || '', performance.creatorLiveGmvCny)}、`
            + `视频 ${fxMoneyHtml(performance.creatorVideoGmv, (performance && performance.currency) || '', performance.creatorVideoGmvCny)}）已显示在上方；`
            + '逐个达人的名单需要 TikTok 联盟授权（Read Seller Affiliate Collaboration）。</span>'
          : '<span>达人表现来自 TikTok 的达人联盟接口（需要 Read Seller Affiliate Collaboration 授权）。'
            + '如果应用还没申请这个 scope，点「同步达人」会提示原因。</span>';
        notice.innerHTML = '<div class="tiktok-notice">'
          + '<strong>还没有逐个达人的数据。</strong>'
          + aggregate
          + '</div>';
        notice.classList.remove('hidden');
      } else {
        notice.innerHTML = '';
        notice.classList.add('hidden');
      }
    }
  }

  /**
   * 渲染直播与视频成交（店铺表现）。
   *
   * @param {object} payload { rows, summary, startDate, endDate }
   */
  function renderLive(payload) {
    const head = document.querySelector('#tiktokLiveHead');
    const body = document.querySelector('#tiktokLiveBody');
    const summaryHost = document.querySelector('#tiktokLiveSummary');
    const notice = document.querySelector('#tiktokLiveNotice');
    if (!head || !body) return;

    const rows = (payload && payload.rows) || [];
    const summary = (payload && payload.summary) || null;
    const currency = (summary && summary.currency) || (rows[0] && rows[0].currency) || '';

    if (summaryHost) {
      if (summary && Number(summary.dayCount || 0) > 0) {
        const cards = [
          {
            label: '直播 GMV',
            valueHtml: fxMoneyHtml(summary.liveGmv, currency, summary.liveGmvCny),
            hintHtml: `归因 ${fxMoneyHtml(summary.liveAttributedGmv, currency, summary.liveAttributedGmvCny)}`,
          },
          {
            label: '达人直播 GMV',
            valueHtml: fxMoneyHtml(summary.creatorLiveGmv, currency, summary.creatorLiveGmvCny),
            hint: '达人在播带来的成交',
          },
          {
            label: '店铺自播 GMV',
            valueHtml: fxMoneyHtml(summary.sellerLiveGmv, currency, summary.sellerLiveGmvCny),
            hint: '商家自己开播',
          },
          {
            label: '视频 GMV',
            valueHtml: fxMoneyHtml(summary.videoGmv, currency, summary.videoGmvCny),
            hintHtml: `归因 ${fxMoneyHtml(summary.videoAttributedGmv, currency, summary.videoAttributedGmvCny)}`,
          },
          {
            label: '达人视频 GMV',
            valueHtml: fxMoneyHtml(summary.creatorVideoGmv, currency, summary.creatorVideoGmvCny),
            hint: '达人视频带来的成交',
          },
          {
            label: '店铺 GMV',
            valueHtml: fxMoneyHtml(summary.gmv, currency, summary.gmvCny),
            hint: `${formatNumber(summary.dayCount)} 天已同步`,
          },
        ];
        summaryHost.innerHTML = kpiCardsHtml(cards);
        summaryHost.classList.remove('hidden');
      } else {
        summaryHost.innerHTML = '';
        summaryHost.classList.add('hidden');
      }
    }

    head.innerHTML = `<tr>
      <th scope="col">日期</th>
      <th scope="col">直播 GMV</th>
      <th scope="col">达人直播</th>
      <th scope="col">店铺自播</th>
      <th scope="col">视频 GMV</th>
      <th scope="col">达人视频</th>
      <th scope="col">店铺视频</th>
      <th scope="col">店铺 GMV</th>
      <th scope="col">订单数</th>
    </tr>`;

    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="9" class="empty">还没有直播与视频数据。点「同步直播数据」从 TikTok 拉取。</td></tr>';
    } else {
      body.innerHTML = rows.map(row => `<tr>
        <td>${escapeHtml(formatDate(row.eventDate))}</td>
        <td>${fxMoneyHtml(row.liveGmv, row.currency, row.liveGmvCny)}</td>
        <td>${fxMoneyHtml(row.creatorLiveGmv, row.currency, row.creatorLiveGmvCny)}</td>
        <td>${fxMoneyHtml(row.sellerLiveGmv, row.currency, row.sellerLiveGmvCny)}</td>
        <td>${fxMoneyHtml(row.videoGmv, row.currency, row.videoGmvCny)}</td>
        <td>${fxMoneyHtml(row.creatorVideoGmv, row.currency, row.creatorVideoGmvCny)}</td>
        <td>${fxMoneyHtml(row.sellerVideoGmv, row.currency, row.sellerVideoGmvCny)}</td>
        <td>${fxMoneyHtml(row.gmv, row.currency, row.gmvCny)}</td>
        <td>${escapeHtml(formatNumber(row.ordersCount))}</td>
      </tr>`).join('');
    }

    if (notice) {
      if (!rows.length) {
        notice.innerHTML = '<div class="tiktok-notice">'
          + '<strong>还没有同步过直播与视频数据。</strong>'
          + '<span>这些数来自 TikTok 的店铺表现接口，按天落库；点「同步直播数据」拉取区间数据。</span></div>';
        notice.classList.remove('hidden');
      } else {
        notice.innerHTML = '';
        notice.classList.add('hidden');
      }
    }
  }

  /**
   * 流量漏斗：指标为行、日期为列 —— 与 Shopee 流量漏斗同一套看法。
   *
   * 数据来自 /live 接口（店铺表现快照），字段与直播成交同源，只是换一种看法：
   *   商品曝光 → 商品点击 → 店铺访客 → 下单 → GMV
   * 点击率、下单转化率由相邻两级同日相除得到 —— 跨天相除没有业务含义。
   *
   * ★ 缺失与零分开：某天没同步到流量，显示「未同步」标签而不是 0；
   *   0 是平台真的返回了 0。转化率的分母缺失时也不硬算。
   */
  let currentFunnel = null;

  /**
   * 漏斗指标定义 —— 结构与 Shopee 的 METRIC_GROUPS 同构。
   * 商品曝光 → 商品点击 → 店铺访客 → 下单 → GMV，比率由相邻两级同日相除。
   */
  const TIKTOK_FUNNEL_GROUPS = [
    {
      key: 'change', label: '环比变化', kind: 'change',
      rows: [
        { key: 'orderDelta', metric: 'ordersCount', label: 'Order 环比' },
        { key: 'gmvDelta', metric: 'gmv', label: 'GMV 环比' },
      ],
    },
    {
      key: 'traffic', label: '流量漏斗', kind: 'body',
      rows: [
        { key: 'productImpressions', label: '商品曝光', format: 'number' },
        { key: 'uniqueProductImpressions', label: '独立曝光', format: 'number' },
        { key: 'productClicks', label: '商品点击', format: 'number' },
        { key: 'uniqueClicks', label: '独立点击', format: 'number' },
        { key: 'ctr', label: '点击率', format: 'percent' },
        { key: 'avgVisitors', label: '店铺访客', format: 'number' },
        { key: 'avgPageViews', label: '浏览量', format: 'number' },
        { key: 'avgConversationRate', label: '会话率', format: 'percent' },
        { key: 'ordersCount', label: '订单数', format: 'number' },
        { key: 'conversionRate', label: '下单转化率', format: 'percent' },
        { key: 'gmv', label: 'GMV', format: 'money' },
      ],
    },
    {
      key: 'sales', label: '成交与费用', kind: 'body',
      rows: [
        { key: 'itemsSold', label: '件数', format: 'number' },
        { key: 'avgOrderValue', label: '客单价', format: 'money' },
        { key: 'refunds', label: '退款', format: 'money' },
        { key: 'shippingFees', label: '运费', format: 'money' },
      ],
    },
    {
      key: 'content', label: '直播与视频成交', kind: 'body',
      rows: [
        { key: 'liveGmv', label: '直播 GMV', format: 'money' },
        { key: 'creatorLiveGmv', label: '达人直播 GMV', format: 'money' },
        { key: 'sellerLiveGmv', label: '商家直播 GMV', format: 'money' },
        { key: 'videoGmv', label: '视频 GMV', format: 'money' },
        { key: 'creatorVideoGmv', label: '达人视频 GMV', format: 'money' },
        { key: 'sellerVideoGmv', label: '商家视频 GMV', format: 'money' },
      ],
    },
    {
      key: 'breakdown', label: '流量来源与商品卡（breakdowns）', kind: 'body',
      rows: [
        { key: 'searchGmv', label: '搜索成交', format: 'money' },
        { key: 'shopTabGmv', label: '店铺页成交', format: 'money' },
        { key: 'otherTrafficGmv', label: '其他流量成交', format: 'money' },
        { key: 'sellerProductCardGmv', label: '商家商品卡成交', format: 'money' },
        { key: 'affiliateProductCardGmv', label: '达人商品卡成交', format: 'money' },
      ],
    },
  ];

  /**
   * 漏斗页顶部说明 —— 与 Shopee 漏斗同一版式：一条一条写清每个字段组
   * 从哪个接口来、哪些字段平台根本不给，读者不用猜「空着」是什么意思。
   */
  const TIKTOK_FUNNEL_SOURCE_EXPLAIN = [
    {
      title: '店铺表现数据（TikTok Shop Open API 官方接口）',
      text: 'GMV、订单数、件数、客单价、退款、运费、直播 / 视频 GMV 与达人 / 商家拆分，'
        + '由官方店铺表现接口按天同步；在「平台接入」完成 TikTok Shop 授权后自动落库，'
        + '未授权或同步失败时单元格显示「未同步」，不是 0。',
    },
    {
      title: '流量指标',
      text: '商品曝光、独立曝光、商品点击、独立点击、店铺访客、浏览量、会话率均来自同一份店铺表现接口；'
        + '独立曝光 / 独立点击是平台按去重口径给的数，不是用曝光 / 点击估算的。',
    },
    {
      title: '计算指标（点击率 / 下单转化率）',
      text: '点击率 = 商品点击 ÷ 商品曝光，下单转化率 = 订单数 ÷ 店铺访客，均为同日相邻两级相除；'
        + '分母缺失时留空，不按 0 计算。客单价、会话率由平台直接给出，不自行计算。',
    },
    {
      title: 'breakdowns（流量来源与商品卡）',
      text: '搜索成交、店铺页成交、其他流量成交，以及商家 / 达人商品卡成交，是平台按各归因口径给出的拆分；'
        + '它们彼此不包含、不能相加，也不等同于总 GMV。',
    },
    {
      title: '环比变化（A/B 标）',
      text: '与前一天同口径相除得到；区间首日或前一天没数据时没有前值，不计算。',
    },
    {
      title: '平台不提供的字段',
      text: 'TikTok 开放平台不提供商品级访客与访客来源占比，这部分不显示，也不估算。',
    },
  ];

  /** 指标名下方的来源标记 —— 与 Shopee 漏斗的 metric-source 同一套样式。 */
  function funnelFetchTag(row) {
    if (row.kind === 'change') {
      return '<span class="metric-source mixed" title="与前一天同口径相除，不是平台直接给的字段">A/B 标</span>';
    }
    return '<span class="metric-source api" title="由 TikTok 店铺表现接口同步，按天落库">API 标</span>';
  }

  function funnelRate(numerator, denominator) {
    if (isMissing(numerator) || isMissing(denominator)) return null;
    const d = Number(denominator);
    if (!Number.isFinite(d) || d === 0) return null;
    const n = Number(numerator);
    if (!Number.isFinite(n)) return null;
    return n / d;
  }

  function funnelChange(current, previous) {
    if (isMissing(current) || isMissing(previous)) return null;
    const p = Number(previous);
    const c = Number(current);
    if (!Number.isFinite(p) || !Number.isFinite(c) || p === 0) return null;
    return (c - p) / p;
  }

  /** 与 Shopee formatCell 同口径：percent 是小数，money 带币种（可按汇率切换）。 */
  function formatFunnelCell(row, value, currency, cnyValue) {
    if (row.format === 'money') return fxMoneyHtml(value, currency, cnyValue);
    if (row.format === 'percent') return escapeHtml(formatPercent(value));
    return escapeHtml(formatNumber(value));
  }

  /** 区间内的每一天（UTC 逐日枚举）；区间缺失或过长时返回空数组。 */
  function funnelRangeDates(startDate, endDate, limit = 120) {
    if (!startDate || !endDate) return [];
    const cursor = new Date(`${startDate}T00:00:00Z`);
    const end = new Date(`${endDate}T00:00:00Z`);
    if (!Number.isFinite(cursor.getTime()) || !Number.isFinite(end.getTime()) || cursor > end) return [];
    const out = [];
    while (cursor <= end && out.length <= limit) {
      out.push(cursor.toISOString().slice(0, 10));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return out.length > limit ? [] : out;
  }

  const FUNNEL_EMPTY_METRICS = Object.freeze({
    productImpressions: null,
    uniqueProductImpressions: null,
    productClicks: null,
    uniqueClicks: null,
    ctr: null,
    avgVisitors: null,
    avgPageViews: null,
    avgConversationRate: null,
    ordersCount: null,
    conversionRate: null,
    gmv: null,
    itemsSold: null,
    avgOrderValue: null,
    refunds: null,
    shippingFees: null,
    liveGmv: null,
    creatorLiveGmv: null,
    sellerLiveGmv: null,
    videoGmv: null,
    creatorVideoGmv: null,
    sellerVideoGmv: null,
    searchGmv: null,
    shopTabGmv: null,
    otherTrafficGmv: null,
    sellerProductCardGmv: null,
    affiliateProductCardGmv: null,
  });

  /** 构建与 Shopee buildFunnelRows 同构的 { dates, rows, missingDates }。 */
  function buildFunnelModel(payload) {
    // /live 的 rows 是新到旧；翻成旧到新，跟 Shopee 一致。
    const observed = ((payload && payload.rows) || []).slice().reverse().map(row => ({
      eventDate: formatDate(row.eventDate),
      metrics: {
        productImpressions: row.productImpressions,
        uniqueProductImpressions: row.uniqueProductImpressions,
        productClicks: row.productClicks,
        uniqueClicks: row.uniqueClicks,
        ctr: funnelRate(row.productClicks, row.productImpressions),
        avgVisitors: row.avgVisitors,
        avgPageViews: row.avgPageViews,
        avgConversationRate: row.avgConversationRate,
        ordersCount: row.ordersCount,
        conversionRate: funnelRate(row.ordersCount, row.avgVisitors),
        gmv: row.gmv,
        itemsSold: row.itemsSold,
        avgOrderValue: row.avgOrderValue,
        refunds: row.refunds,
        shippingFees: row.shippingFees,
        liveGmv: row.liveGmv,
        creatorLiveGmv: row.creatorLiveGmv,
        sellerLiveGmv: row.sellerLiveGmv,
        videoGmv: row.videoGmv,
        creatorVideoGmv: row.creatorVideoGmv,
        sellerVideoGmv: row.sellerVideoGmv,
        searchGmv: row.searchGmv,
        shopTabGmv: row.shopTabGmv,
        otherTrafficGmv: row.otherTrafficGmv,
        sellerProductCardGmv: row.sellerProductCardGmv,
        affiliateProductCardGmv: row.affiliateProductCardGmv,
      },
      // 后端换算好的人民币金额，与 metrics 同键；展示时按当前口径取用。
      cny: {
        gmv: row.gmvCny,
        avgOrderValue: row.avgOrderValueCny,
        refunds: row.refundsCny,
        shippingFees: row.shippingFeesCny,
        liveGmv: row.liveGmvCny,
        creatorLiveGmv: row.creatorLiveGmvCny,
        sellerLiveGmv: row.sellerLiveGmvCny,
        videoGmv: row.videoGmvCny,
        creatorVideoGmv: row.creatorVideoGmvCny,
        sellerVideoGmv: row.sellerVideoGmvCny,
        searchGmv: row.searchGmvCny,
        shopTabGmv: row.shopTabGmvCny,
        otherTrafficGmv: row.otherTrafficGmvCny,
        sellerProductCardGmv: row.sellerProductCardGmvCny,
        affiliateProductCardGmv: row.affiliateProductCardGmvCny,
      },
      currency: row.currency,
    }));

    // 区间里没同步到的日子也要占一列 —— 与 Shopee 漏斗一致：空格子标「未同步」，
    // 读者一眼看到哪几天是空的，而不是以为那天只有 0。
    const startDate = formatDate(payload && payload.startDate);
    const endDate = formatDate(payload && payload.endDate);
    const rangeDates = observed.length ? funnelRangeDates(startDate, endDate) : [];
    const byDate = new Map(observed.map(day => [day.eventDate, day]));
    const days = rangeDates.length
      ? rangeDates.map(date => byDate.get(date) || { eventDate: date, metrics: FUNNEL_EMPTY_METRICS })
      : observed;

    const rows = [];
    for (const group of TIKTOK_FUNNEL_GROUPS) {
      for (const def of group.rows) {
        if (group.kind === 'change') {
          const values = days.map((day, i) => funnelChange(
            day.metrics[def.metric],
            i > 0 ? days[i - 1].metrics[def.metric] : null,
          ));
          rows.push({
            key: def.key, label: def.label, group: group.key, groupLabel: group.label,
            kind: 'change', format: 'percent', values,
          });
        } else {
          rows.push({
            key: def.key, label: def.label, group: group.key, groupLabel: group.label,
            kind: 'body', format: def.format, values: days.map(day => day.metrics[def.key]),
            cnyValues: days.map(day => (day.cny ? day.cny[def.key] : null)),
            fetch: 'api',
          });
        }
      }
    }
    const currency = (payload && payload.summary && payload.summary.currency)
      || (observed[0] && observed[0].currency) || '';
    const dates = days.map(day => day.eventDate);
    // 缺口提示按「真实落库的日期」算，不是按补齐后的日期轴。
    const missingDates = observed.length && rangeDates.length
      ? funnelMissingDates(observed.map(day => day.eventDate), startDate, endDate)
      : [];
    return { dates, rows, currency, missingDates };
  }

  function funnelDateLabel(date) {
    const parts = String(date).split('-');
    if (parts.length !== 3) return date;
    return `${Number(parts[1])}/${Number(parts[2])}`;
  }

  function funnelHead(dates) {
    const cells = dates.map(date => `<th class="funnel-date-head">${escapeHtml(funnelDateLabel(date))}</th>`).join('');
    return `<tr><th class="funnel-metric-head">指标 / Metric</th>${cells}</tr>`;
  }

  /** 区间内没有落库的日期 —— 只有真的缺了才提示。 */
  function funnelMissingDates(dates, startDate, endDate) {
    if (!startDate || !endDate || !dates.length) return [];
    const have = new Set(dates);
    const range = funnelRangeDates(startDate, endDate);
    if (!range.length) return [];
    return range.filter(date => !have.has(date));
  }

  function funnelRow(row, dates, currency) {
    const cells = row.values
      .map((value, index) => {
        if (isMissing(value)) {
          return '<td class="funnel-empty funnel-gap funnel-gap-pending" '
            + 'title="这一天没有同步到数据，不是 0"><span class="funnel-gap-label">未同步</span></td>';
        }
        const cnyValue = row.cnyValues ? row.cnyValues[index] : null;
        return `<td>${formatFunnelCell(row, value, currency, cnyValue)}</td>`;
      })
      .join('');
    const rowClass = row.kind === 'change' ? 'funnel-change-row' : 'funnel-metric-row';
    const label = escapeHtml(row.label)
      + `<span class="funnel-source-tag">${funnelFetchTag(row)}</span>`;
    return `<tr class="${rowClass}" data-metric="${escapeHtml(row.key)}"><th scope="row">${label}</th>${cells}</tr>`;
  }

  function funnelGroupRow(group, rows) {
    const members = rows.filter(row => row.group === group.key);
    return `<tr class="funnel-group-row"><th colspan="${members.length + 1}">${escapeHtml(group.label)}</th></tr>`;
  }

  function renderFunnel(payload) {
    const head = document.querySelector('#tiktokFunnelHead');
    const body = document.querySelector('#tiktokFunnelBody');
    const notice = document.querySelector('#tiktokFunnelNotice');
    const subtitle = document.querySelector('#tiktokFunnelSubtitle');
    const sourceNote = document.querySelector('#tiktokFunnelSourceNote');
    if (!head || !body) return;

    const model = buildFunnelModel(payload || {});
    currentFunnel = model;
    const { dates, rows, currency } = model;

    if (subtitle) {
      subtitle.textContent = `${formatDate(payload && payload.startDate)} 至 ${formatDate(payload && payload.endDate)}`
        + ` · ${dates.length} 天 · 数据来自 TikTok 官方店铺表现接口（API 同步，按天落库）`;
    }

    head.innerHTML = funnelHead(dates);
    if (!rows.length || !dates.length) {
      body.innerHTML = `<tr><td colspan="${dates.length + 1}" class="empty">还没有流量数据。点「同步流量数据」从 TikTok 拉取。</td></tr>`;
    } else {
      const parts = [];
      for (const group of TIKTOK_FUNNEL_GROUPS) {
        const groupRows = rows.filter(row => row.group === group.key);
        if (group.kind !== 'change') parts.push(funnelGroupRow(group, rows));
        for (const row of groupRows) parts.push(funnelRow(row, dates, currency));
      }
      body.innerHTML = parts.join('');
    }

    if (notice) {
      const parts = [];
      if (!dates.length) {
        parts.push('<div class="tiktok-notice warn">'
          + '<strong>还没有同步过流量数据。</strong>'
          + '<span>访客、浏览、曝光、点击来自 TikTok 店铺表现接口，按天落库；与直播成交共用同一个同步入口。</span></div>');
      }
      const bullets = TIKTOK_FUNNEL_SOURCE_EXPLAIN
        .map(item => `<li><strong>${escapeHtml(item.title)}</strong>：${escapeHtml(item.text)}</li>`)
        .join('');
      parts.push('<div class="tiktok-notice">'
        + '<strong>以下数据来源与口径，相关字段已标明原因：</strong>'
        + `<ul>${bullets}</ul>`
        + '</div>');

      const missingDates = model.missingDates || [];
      if (missingDates.length) {
        const shown = missingDates.slice(0, 8).map(date => escapeHtml(date)).join('、');
        const more = missingDates.length > 8 ? ` 等 ${missingDates.length} 天` : '';
        parts.push('<div class="funnel-gap-notice">'
          + `<strong>流量数据有 ${missingDates.length} 天没有日读数：${shown}${more}。</strong>`
          + '<span>TikTok 店铺表现接口只回溯有限天数，且不保存历史；超出窗口的日子补不回来，'
          + '这些格子标为「未同步」，不是 0。</span>'
          + '<span>还在窗口内的缺口，点上方「同步流量数据」按当前区间重跑即可补回。</span>'
          + '</div>');
      }
      notice.innerHTML = parts.join('');
      notice.classList.remove('hidden');
    }
    if (sourceNote) {
      sourceNote.textContent = '点击率 = 商品点击 ÷ 商品曝光，下单转化率 = 订单数 ÷ 店铺访客，均为同日相邻两级相除；'
        + '分母缺失时留空，不当作 0。TikTok 没有开放商品级访客与流量来源，这部分拿不到。';
      sourceNote.classList.remove('hidden');
    }
  }

  function exportFunnelCsv() {
    if (!currentFunnel || !currentFunnel.dates.length) return;
    const { dates, rows } = currentFunnel;
    const lines = [['指标 / Metric', ...dates].join(',')];
    for (const row of rows) {
      const cells = row.values.map(value => (isMissing(value) ? '' : String(value)));
      lines.push([row.label, ...cells].map(cell => `"${String(cell).replaceAll('"', '""')}"`).join(','));
    }
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tiktok-funnel-${formatDate(currentFunnel.dates[0])}-${formatDate(currentFunnel.dates[currentFunnel.dates.length - 1])}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  /**
   * 订单列表的当前数据 —— 导出 CSV 用。
   *
   * 与经营数据页的 `current` 分开存：两个页面各有各的筛选条件，
   * 共用一个变量会让「导出订单」导出成上一次的经营数据。
   */
  let currentOrders = null;
  const orderRowsById = new Map();

  /** 订单状态 —— 平台给的是英文状态码，页面上给中文。 */
  const ORDER_STATUS_TEXT = {
    COMPLETED: '已完成',
    CANCELLED: '已取消',
    DELIVERED: '已送达',
    IN_TRANSIT: '运输中',
    AWAITING_SHIPMENT: '待发货',
    AWAITING_COLLECTION: '待揽收',
    PARTIALLY_SHIPPING: '部分发货',
    SHIPPED: '已发货',
    UNPAID: '待付款',
    RETURNED: '已退货',
  };

  const ORDER_COUNTRY_LABELS = {
    ID: '印度尼西亚', MY: '马来西亚', TH: '泰国', SG: '新加坡',
    PH: '菲律宾', VN: '越南', CN: '中国', BR: '巴西', MX: '墨西哥',
    RU: '俄罗斯', TW: '中国台湾',
  };
  const ORDER_CURRENCY_COUNTRIES = {
    IDR: 'ID', MYR: 'MY', THB: 'TH', SGD: 'SG', PHP: 'PH', VND: 'VN',
    CNY: 'CN', BRL: 'BR', MXN: 'MX', RUB: 'RU', TWD: 'TW',
  };

  function orderCountryCode(row) {
    const direct = String(row?.countryCode || row?.shopCountryCode || '').trim().toUpperCase();
    if (direct) return direct;
    const currency = String(row?.currency || '').trim().toUpperCase();
    return ORDER_CURRENCY_COUNTRIES[currency] || currentTikTokShopCountry() || '';
  }

  function orderCountryTag(row) {
    const code = orderCountryCode(row);
    const label = ORDER_COUNTRY_LABELS[code];
    if (!label) return '<span class="orders-country-tag is-unknown"><b>?</b> 未标注</span>';
    return `<span class="orders-country-tag" title="${escapeHtml(label)}"><b>${escapeHtml(code)}</b> ${escapeHtml(label)}</span>`;
  }

  function formatOrderDateTime(value) {
    if (isMissing(value)) return MISSING;
    const text = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    return text.replace('T', ' ').slice(0, 16);
  }

  function orderStatusText(status) {
    if (!status) return MISSING;
    return ORDER_STATUS_TEXT[status] || status;
  }

  /** 状态的色调 —— 和 Shopee 订单页同一套 pill 配色。 */
  function orderStatusTone(status) {
    if (status === 'CANCELLED' || status === 'RETURNED') return 'bad';
    if (status === 'COMPLETED' || status === 'DELIVERED') return 'good';
    if (status === 'UNPAID' || status === 'AWAITING_SHIPMENT' || status === 'AWAITING_COLLECTION') return 'warn';
    return '';
  }

  /** 当前选中的店铺名与国家 —— 汇总与订单卡片用。 */
  function currentTikTokShopName() {
    const select = document.querySelector('#tiktokOrdersSelect');
    if (!select) return '';
    return select.options && select.selectedIndex >= 0
      ? (select.options[select.selectedIndex].textContent || '').trim()
      : '';
  }

  function currentTikTokShopCountry() {
    const select = document.querySelector('#tiktokOrdersSelect');
    const option = select && select.options && select.selectedIndex >= 0
      ? select.options[select.selectedIndex] : null;
    return option?.dataset?.country || MISSING;
  }

  /**
   * KPI 卡：与 Shopee 订单页同一套结构 —— 订单量一行、营业额按币种一行，各自铺满。
   *
   * ★ 之前这个容器挂着 kpi-grid + health-summary 两个类，
   *   命中 .kpi-grid.health-summary 的纵向 flex，卡片被压成左侧一条竖排窄列。
   *   现在改为 orders-summary-grid（与 Shopee 订单页同款），并给每张卡一行副说明，
   *   四张卡与币种卡的高度、基线对齐。数据口径不变。
   */
  function renderOrderSummary(payload) {
    const host = document.querySelector('#tiktokOrdersSummary');
    if (!host) return;
    const summary = (payload && payload.summary) || {};
    const currencies = (payload && payload.byCurrency) || [];
    const totalOrders = Number(summary.orders) || 0;
    const share = count => (totalOrders > 0 ? `${(((Number(count) || 0) / totalOrders) * 100).toFixed(1)}%` : MISSING);

    const cards = [
      {
        label: '订单总数',
        value: formatNumber(summary.orders),
        sub: '销量 ' + formatNumber(summary.units) + ' 件',
      },
      { label: '已付款', value: formatNumber(summary.paidOrders), sub: `占订单 ${share(summary.paidOrders)}` },
      { label: '已取消', value: formatNumber(summary.cancelledOrders), sub: `占订单 ${share(summary.cancelledOrders)}` },
      {
        label: '取消率',
        value: isMissing(summary.cancelRate) ? MISSING : summary.cancelRate + '%',
        sub: '已取消 ÷ 订单总数',
      },
    ];

    const countsHtml = cards.map(function (card) {
      return '<div class="kpi"><span class="label">' + escapeHtml(card.label) + '</span>'
        + '<div class="value">' + escapeHtml(card.value) + '</div>'
        + (card.sub ? '<div class="kpi-sub">' + escapeHtml(card.sub) + '</div>' : '')
        + '</div>';
    }).join('');

    // ★ 金额按币种分开 —— 跨币种相加没有意义，和 Shopee 订单页同一口径。
    const revenueHtml = currencies.length
      ? currencies.map(function (row) {
        const code = row.currency && row.currency !== 'UNKNOWN' ? row.currency : '';
        const label = '营业额' + (code ? ' · ' + code : '');
        return '<div class="kpi"><span class="label">' + escapeHtml(label) + '</span>'
          + '<div class="value">' + fxMoneyHtml(row.amount, code, row.amountCny) + '</div>'
          + '<div class="kpi-sub">订单 ' + escapeHtml(formatNumber(row.orders)) + ' · 已付款 ' + escapeHtml(formatNumber(row.paidOrders)) + '</div>'
          + '<div class="kpi-sub">客单价 ' + fxMoneyHtml(row.averageOrderValue, code, row.averageOrderValueCny) + '</div>'
          + '</div>';
      }).join('')
      : '<div class="kpi"><span class="label">营业额</span>'
        + '<div class="value">' + escapeHtml(MISSING) + '</div>'
        + '<div class="kpi-sub">没有拿到金额</div></div>';

    host.innerHTML = '<div class="kpi-count-row">' + countsHtml + '</div>'
      + '<div class="kpi-revenue-row">' + revenueHtml + '</div>';
    host.classList.remove('hidden');
  }

  /** 按状态表 —— 按国家分组，点一行筛选下方订单明细（和 Shopee 订单页一致）。 */
  function renderOrderStatusTable(payload) {
    const host = document.querySelector('#tiktokOrdersStatusTable');
    if (!host) return;
    const rows = (payload && payload.byStatus) || [];
    if (!rows.length) {
      host.innerHTML = '<tr><td class="empty" colspan="6">这个区间没有订单。</td></tr>';
      return;
    }
    const active = (payload && payload.status) || '';
    const totalOrders = rows.reduce(function (sum, row) {
      return sum + (Number(row.orders) || 0);
    }, 0);
    const groups = new Map();
    for (const row of rows) {
      const code = orderCountryCode(row) || '__unknown__';
      if (!groups.has(code)) groups.set(code, []);
      groups.get(code).push(row);
    }
    const ordered = [...groups.entries()].sort((a, b) => {
      const sum = list => list.reduce((value, row) => value + (Number(row.orders) || 0), 0);
      return sum(b[1]) - sum(a[1]);
    });
    host.innerHTML = ordered.map(function ([code, groupRows]) {
      const groupOrders = groupRows.reduce((sum, row) => sum + (Number(row.orders) || 0), 0);
      const groupCny = groupRows.reduce((sum, row) => {
        const value = Number(row.amountCny);
        return sum + (Number.isFinite(value) ? value : 0);
      }, 0);
      const hasCny = groupRows.some(row => row.amountCny !== null && row.amountCny !== undefined && Number.isFinite(Number(row.amountCny)));
      const head = '<tr class="orders-status-group-row"><td colspan="6"><div class="orders-status-group">'
        + (code === '__unknown__' ? '—' : orderCountryTag({ countryCode: code }))
        + '<span class="orders-status-group-meta">合计 ' + escapeHtml(formatNumber(groupOrders)) + ' 单'
        + (hasCny ? ' · 折人民币 ¥' + escapeHtml(formatNumber(groupCny)) : '')
        + '</span></div></td></tr>';
      const body = groupRows.map(function (row) {
        const isActive = active && active === row.status;
        const share = row.orders && totalOrders
          ? ((row.orders / totalOrders) * 100).toFixed(1) + '%'
          : MISSING;
        return '<tr>'
          + '<td>' + orderCountryTag(row) + '</td>'
          + '<td><button type="button" class="orders-status-filter'
          + (isActive ? ' is-active' : '')
          + '" data-status="' + escapeHtml(row.status) + '">'
          + escapeHtml(orderStatusText(row.status)) + '</button></td>'
          + '<td>' + escapeHtml(row.currency && row.currency !== 'UNKNOWN' ? row.currency : MISSING) + '</td>'
          + '<td class="num">' + escapeHtml(formatNumber(row.orders)) + '</td>'
          + '<td class="num">' + fxMoneyHtml(row.amount, row.currency, row.amountCny) + '</td>'
          + '<td class="num">' + escapeHtml(share) + '</td>'
          + '</tr>';
      }).join('');
      return head + body;
    }).join('');
  }

  /** 按天表 —— 每天一行，带量条。 */
  function renderOrderDayTable(payload) {
    const host = document.querySelector('#tiktokOrdersDayTable');
    if (!host) return;
    const rows = (payload && payload.byDay) || [];
    if (!rows.length) {
      host.innerHTML = '<tr><td class="empty" colspan="8">这个区间没有订单。</td></tr>';
      return;
    }
    const country = currentTikTokShopCountry();
    const peak = rows.reduce(function (max, row) {
      return Math.max(max, Number(row.orders) || 0);
    }, 0);
    host.innerHTML = rows.map(function (row) {
      const orders = Number(row.orders) || 0;
      const width = peak ? Math.round((orders / peak) * 100) : 0;
      return '<tr>'
        + '<td>' + escapeHtml(formatDate(row.date)) + '</td>'
        + '<td>' + escapeHtml(country) + '</td>'
        // ★ 币种拿不到时显示「—」，**不要把 UNKNOWN 摆到页面上** ——
        //   那是内部的占位值，用户看不懂；Shopee 订单页也是用「—」表示没有。
        + '<td>' + escapeHtml(row.currency && row.currency !== 'UNKNOWN' ? row.currency : MISSING) + '</td>'
        + '<td class="num">' + escapeHtml(formatNumber(orders)) + '</td>'
        + '<td class="num">' + escapeHtml(formatNumber(row.paidOrders)) + '</td>'
        + '<td class="num">' + escapeHtml(formatNumber(row.cancelledOrders)) + '</td>'
        + '<td class="num">' + fxMoneyHtml(row.gmv, row.currency, row.gmvCny) + '</td>'
        + '<td class="orders-day-bar"><span style="width:' + escapeHtml(width) + '%"></span></td>'
        + '</tr>';
    }).join('');
  }

  /** 订单管理状态筛选条 —— 状态来自后端真实返回值。 */
  function renderOrderStatusTabs(payload) {
    const host = document.querySelector('#tiktokOrdersManageStatusTabs');
    if (!host) return;
    const counts = new Map();
    for (const row of ((payload && payload.byStatus) || [])) {
      counts.set(row.status, (counts.get(row.status) || 0) + (Number(row.orders) || 0));
    }
    const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
    const active = (payload && payload.status) || '';
    const tabs = [{ key: '', label: '全部', count: total }];
    for (const [key, count] of counts) tabs.push({ key, label: orderStatusText(key), count });
    host.innerHTML = tabs.map(function (tab) {
      const on = tab.key === active;
      return '<button type="button" class="orders-status-tab' + (on ? ' active' : '') + '"'
        + ' data-tiktok-manage-status="' + escapeHtml(tab.key) + '" aria-pressed="' + (on ? 'true' : 'false') + '">'
        + escapeHtml(tab.label) + '<span class="orders-status-tab-count">' + escapeHtml(formatNumber(tab.count)) + '</span></button>';
    }).join('');
  }

  function renderOrderCard(row, shopName) {
    const items = Array.isArray(row.items) ? row.items : [];
    const currency = row.currency && row.currency !== 'UNKNOWN' ? row.currency : '';
    const itemHtml = items.length ? items.map(function (item) {
      const name = item.productName || item.skuName || MISSING;
      const meta = [];
      if (item.skuName) meta.push('<span>规格：' + escapeHtml(item.skuName) + '</span>');
      if (item.skuId) meta.push('<span class="mono">SKU：' + escapeHtml(item.skuId) + '</span>');
      const thumb = item.imageUrl
        ? '<img class="order-item-thumb" src="' + escapeHtml(item.imageUrl) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.classList.add(\'is-broken\')">'
        : '<span class="order-item-thumb is-empty" aria-hidden="true"></span>';
      return '<div class="order-item">' + thumb
        + '<div class="order-item-main"><div class="order-item-name" title="' + escapeHtml(name) + '">' + escapeHtml(name) + '</div>'
        + '<div class="order-item-meta">' + (meta.join('') || '<span>无规格 / SKU</span>') + '</div></div>'
        + '<div class="order-item-num"><span class="order-item-price">' + fxMoneyHtml(item.unitPrice, currency, item.unitPriceCny) + '</span>'
        + '<span class="order-item-qty">× ' + escapeHtml(formatNumber(item.quantity)) + '</span></div></div>';
    }).join('') : '<div class="order-item-empty">这笔订单没有已同步的商品行。</div>';
    const units = Number(row.units) || items.reduce(function (sum, item) { return sum + (Number(item.quantity) || 0); }, 0);
    return '<article class="order-card" data-order-id="' + escapeHtml(row.orderId || '') + '">'
      + '<header class="order-card-head"><div class="order-card-head-main">'
      + '<span class="pill ' + escapeHtml(orderStatusTone(row.orderStatus)) + '">' + escapeHtml(orderStatusText(row.orderStatus)) + '</span>'
      + '<button type="button" class="order-card-sn mono tiktok-order-link" data-order-id="' + escapeHtml(row.orderId || '') + '" title="查看订单明细">' + escapeHtml(row.orderId || '') + '</button>'
      + '<span class="order-card-shop">' + escapeHtml(shopName || MISSING) + '</span></div>'
      + '<div class="order-card-head-side"><span class="order-card-time">下单 ' + escapeHtml(formatDate(row.orderDate)) + '</span>'
      + '<button type="button" class="ghost order-card-detail tiktok-order-link" data-order-id="' + escapeHtml(row.orderId || '') + '">查看详情</button></div></header>'
      + '<div class="order-card-body"><div class="order-card-items">' + itemHtml + '</div>'
      + '<aside class="order-card-side"><div class="order-card-total"><span>订单金额</span><strong>' + fxMoneyHtml(row.gmvOrderTotal, currency, row.gmvOrderTotalCny) + '</strong></div>'
      + '<div class="order-card-count">共 ' + escapeHtml(formatNumber(items.length)) + ' 种 · ' + escapeHtml(formatNumber(units)) + ' 件</div></aside></div></article>';
  }

  /** 统计页订单明细表 —— 与参考截图 / Shopee 订单统计页一致。 */
  function renderOrderListTable(payload) {
    const host = document.querySelector('#tiktokOrdersListTable');
    if (!host) return;
    const rows = (payload && payload.rows) || [];
    host.innerHTML = rows.length ? rows.map(function (row) {
      const items = Array.isArray(row.items) ? row.items : [];
      const skuCount = new Set(items.map(item => item.skuId || item.skuName).filter(Boolean)).size;
      const currency = row.currency && row.currency !== 'UNKNOWN' ? row.currency : '';
      return '<tr>'
        + '<td>' + orderCountryTag(row) + '</td>'
        + '<td class="mono"><button type="button" class="orders-detail-link tiktok-order-link" data-order-id="'
        + escapeHtml(row.orderId || '') + '" title="查看订单明细">' + escapeHtml(row.orderId || '') + '</button></td>'
        + '<td>' + escapeHtml(row.shopName || currentTikTokShopName() || MISSING) + '</td>'
        + '<td class="orders-status-cell"><span class="pill ' + escapeHtml(orderStatusTone(row.orderStatus)) + '">'
        + escapeHtml(orderStatusText(row.orderStatus)) + '</span></td>'
        + '<td>' + escapeHtml(formatOrderDateTime(row.createdAt || row.orderDate)) + '</td>'
        + '<td>' + escapeHtml(formatOrderDateTime(row.updatedAt || row.syncedAt || row.orderDate)) + '</td>'
        + '<td class="num">' + fxMoneyHtml(row.gmvOrderTotal, currency, row.gmvOrderTotalCny) + '</td>'
        + '<td class="num">' + escapeHtml(formatNumber(items.length)) + '</td>'
        + '<td class="num">' + escapeHtml(formatNumber(skuCount)) + '</td>'
        + '</tr>';
    }).join('') : '<tr><td class="empty" colspan="9">当前筛选 / 搜索条件下没有订单。</td></tr>';

    const statusSelect = document.querySelector('#tiktokOrdersListStatus');
    if (statusSelect) {
      const statuses = Array.isArray(payload?.statuses) ? payload.statuses : [];
      const active = (payload && payload.status) || '';
      statusSelect.innerHTML = '<option value="">全部状态</option>' + statuses.map(function (status) {
        return '<option value="' + escapeHtml(status) + '"' + (status === active ? ' selected' : '') + '>'
          + escapeHtml(orderStatusText(status)) + '</option>';
      }).join('');
    }
    const search = String(payload?.q || '').trim();
    const listSearch = document.querySelector('#tiktokOrdersListSearch');
    const manageSearch = document.querySelector('#tiktokOrdersSearch');
    if (listSearch && document.activeElement !== listSearch) listSearch.value = search;
    if (manageSearch && document.activeElement !== manageSearch) manageSearch.value = search;
  }

  /** 订单管理 —— 与 Shopee 相同的卡片式布局。 */
  function renderOrderList(payload) {
    const host = document.querySelector('#tiktokOrdersManageList');
    const rows = (payload && payload.rows) || [];
    const shopName = currentTikTokShopName();
    if (host) {
      host.innerHTML = rows.length
        ? rows.map(function (row) { return renderOrderCard(row, row.shopName || shopName); }).join('')
        : '<div class="orders-manage-empty">当前筛选 / 搜索条件下没有订单。</div>';
    }
    renderOrderListTable(payload);

    const total = Number(payload && payload.total) || 0;
    const page = Number(payload && payload.page) || 1;
    const pageSize = Number(payload && payload.pageSize) || 50;
    const pages = pageSize > 0 ? Math.max(1, Math.ceil(total / pageSize)) : 1;
    const active = (payload && payload.status) || '';
    const search = String(payload?.q || '').trim();
    const bits = ['共 ' + formatNumber(total) + ' 笔', '第 ' + page + ' / ' + pages + ' 页'];
    if (active) bits.push('状态：' + orderStatusText(active));
    if (search) bits.push('搜索：「' + search + '」');
    const infoText = bits.join(' · ');
    const listInfo = document.querySelector('#tiktokOrdersListInfo');
    const manageInfo = document.querySelector('#tiktokOrdersManageInfo');
    if (listInfo) listInfo.textContent = infoText;
    if (manageInfo) manageInfo.textContent = infoText;
    for (const [prevId, nextId] of [
      ['tiktokOrdersListPrevBtn', 'tiktokOrdersListNextBtn'],
      ['tiktokOrdersPrevBtn', 'tiktokOrdersNextBtn'],
    ]) {
      const prev = document.querySelector('#' + prevId);
      const next = document.querySelector('#' + nextId);
      if (prev) prev.disabled = page <= 1;
      if (next) next.disabled = page >= pages;
    }
    renderOrderStatusTabs(payload);
  }

  /** 订单详情行：文本值统一转义，缺失保持「—」。 */
  function orderDetailLine(label, value, mono) {
    return '<div class="order-detail-row"><span class="order-detail-row-label">'
      + escapeHtml(label) + '</span><span class="order-detail-row-value'
      + (mono ? ' mono' : '') + '">' + escapeHtml(value || MISSING) + '</span></div>';
  }

  function orderDetailMoneyLine(label, value, cnyValue, currency) {
    const shown = isMissing(value) ? MISSING : fxMoneyHtml(value, currency, cnyValue);
    return '<div class="order-detail-row"><span class="order-detail-row-label">'
      + escapeHtml(label) + '</span><span class="order-detail-row-value order-detail-money">'
      + shown + '</span></div>';
  }

  function orderDetailRate(row, currency) {
    if (!row.exchangeRate) return MISSING;
    const rate = Number(row.exchangeRate);
    const text = Number.isFinite(rate) ? String(Number(rate.toFixed(6))) : String(row.exchangeRate);
    return '1 人民币 = ' + text + ' ' + currency;
  }

  function orderDetailTime(value) {
    if (!value) return MISSING;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString('zh-CN', { hour12: false });
  }

  function orderDetailPackageInfo(product) {
    const parts = [];
    const weight = product && product.packageWeight;
    if (weight && Number.isFinite(Number(weight.value))) {
      parts.push('重量 ' + formatNumber(Number(weight.value))
        + (weight.unit ? ' ' + String(weight.unit) : ''));
    }
    const dimensions = product && product.packageDimensions;
    if (dimensions && ['width', 'height', 'length'].every(key => Number.isFinite(Number(dimensions[key])))) {
      parts.push('尺寸 长 ' + formatNumber(Number(dimensions.length))
        + ' × 宽 ' + formatNumber(Number(dimensions.width))
        + ' × 高 ' + formatNumber(Number(dimensions.height))
        + (dimensions.unit ? ' ' + String(dimensions.unit) : ''));
    }
    return parts.join('；');
  }

  function orderDetailTrackingTimeline(tracking) {
    const rows = Array.isArray(tracking) ? tracking : [];
    if (!rows.length) {
      return '<div class="order-detail-row"><span class="order-detail-row-value is-muted">尚未同步到完整物流轨迹。</span></div>';
    }
    return '<div class="tk-detail-timeline">' + rows.map(function (item) {
      return '<div class="tk-detail-timeline-item"><span class="tk-detail-timeline-dot"></span>'
        + '<time>' + escapeHtml(orderDetailTime(item.occurredAt)) + '</time>'
        + '<p>' + escapeHtml(item.description || ('轨迹节点 ' + (item.actionCode ?? ''))) + '</p></div>';
    }).join('') + '</div>';
  }

  const ORDER_ITEM_MONEY_FIELDS = [
    ['originalPrice', '原价'], ['salePrice', '销售价'], ['unitPrice', '下单单价'],
    ['sellerDiscount', '卖家折扣'], ['platformDiscount', '平台折扣'],
    ['buyerServiceFee', '买家服务费'], ['retailDeliveryFee', '零售配送费'],
    ['distanceShippingFee', '距离运费'], ['giftRetailPrice', '赠品价值'],
  ];

  /** 订单详情：先显示列表快照，再按订单号读取完整详情（含权限校验）。 */
  function renderTikTokOrderDetail(row, shopName) {
    const body = document.querySelector('#orderDetailBody');
    const title = document.querySelector('#orderDetailTitle');
    const source = document.querySelector('#orderDetailSource');
    if (!body) return;
    const currency = row.currency && row.currency !== 'UNKNOWN' ? row.currency : '';
    const items = Array.isArray(row.items) ? row.items : [];
    const status = row.orderStatus || '';

    const itemRows = items.length
      ? items.map(function (item) {
        const name = item.productName || item.skuName || MISSING;
        const sku = item.skuName || (item.skuId ? String(item.skuId) : MISSING);
        return '<tr>'
          + '<td class="tk-detail-product">'
          + (typeof window.productThumbHtml === 'function' ? window.productThumbHtml(item) : '')
          + '<span class="product-cell-text"><strong>' + escapeHtml(name) + '</strong>'
          + '<small>商品 ID：' + escapeHtml(item.productId || MISSING) + '</small></span></td>'
          + '<td><span class="mono">' + escapeHtml(sku) + '</span>'
          + '<small class="tk-detail-sub">SKU ID：' + escapeHtml(item.skuId || MISSING)
          + (item.sellerSku ? '<br>卖家 SKU：' + escapeHtml(item.sellerSku) : '') + '</small></td>'
          + '<td class="num">' + escapeHtml(formatNumber(item.quantity)) + '</td>'
          + '<td class="num tk-detail-money">' + fxMoneyHtml(item.unitPrice, currency, item.unitPriceCny) + '</td>'
          + '<td class="num tk-detail-money">' + fxMoneyHtml(item.discountAmount, currency, item.discountAmountCny) + '</td>'
          + '</tr>';
      }).join('')
      : '<tr><td class="empty" colspan="5">这笔订单没有已同步的商品行。</td></tr>';

    let html = '<section class="order-detail-card order-detail-status"><div class="order-detail-status-main">'
      + '<span class="order-detail-state ' + escapeHtml(orderStatusTone(status)) + '">'
      + escapeHtml(orderStatusText(status)) + '</span></div></section>'
      + '<section class="order-detail-card"><div class="order-detail-card-title">订单信息</div>'
      + orderDetailLine('订单号', row.orderId, true)
      + orderDetailLine('店铺', shopName || row.shopName)
      + orderDetailLine('店铺 ID', row.shopId, true)
      + orderDetailLine('下单时间', orderDetailTime(row.createdAt))
      + orderDetailLine('更新时间', orderDetailTime(row.updatedAt))
      + orderDetailLine('支付时间', orderDetailTime(row.paidTime))
      + orderDetailLine('支付方式', row.paymentMethodName || (row.isCod === true ? '货到付款 (COD)' : null))
      + orderDetailLine('订单国家', row.countryCode)
      + orderDetailLine('币种', currency || '平台未给出币种')
      + orderDetailLine('换算汇率', orderDetailRate(row, currency))
      + '</section>';

    html += '<section class="order-detail-card"><div class="order-detail-card-title">商品明细</div>'
      + '<div class="order-detail-table-wrap tk-detail-table-wrap"><table class="tk-detail-table"><thead><tr>'
      + '<th scope="col" data-no-sort>商品</th><th scope="col" data-no-sort>SKU / 规格</th><th scope="col" class="num" data-no-sort>数量</th>'
      + '<th scope="col" class="num" data-no-sort>单价</th><th scope="col" class="num" data-no-sort>折扣</th>'
      + '</tr></thead><tbody>' + itemRows + '</tbody></table></div></div></section>';

    html += '<section class="order-detail-card"><div class="order-detail-card-title">金额（平台口径）</div>'
      + orderDetailMoneyLine('订单实付', row.gmvOrderTotal, row.gmvOrderTotalCny, currency)
      + orderDetailMoneyLine('货款小计', row.gmvSubtotal, row.gmvSubtotalCny, currency)
      + orderDetailMoneyLine('运费', row.shippingFee, row.shippingFeeCny, currency)
      + orderDetailMoneyLine('取消/退款', row.cancellations, row.cancellationsCny, currency)
      + '</section><div class="order-detail-footnote" id="tkDetailLoadNote">正在读取买家、物流、退货与结算明细…</div>';

    if (title) title.textContent = '订单明细 · ' + (row.orderId || '');
    if (source) source.textContent = 'TikTok 订单存档 · 下单日期 ' + formatDate(row.orderDate);
    body.innerHTML = html;

    const requestId = String(row.orderId || '');
    json('/api/shopee-analytics/tiktok/orders/' + encodeURIComponent(requestId) + '/detail?region_group=ROW')
      .then(detail => {
        if (!modalIsOpen(requestId) || !detail) return;
        renderTikTokOrderDetailEnriched(detail, shopName || row.shopName);
      })
      .catch(error => {
        const note = document.querySelector('#tkDetailLoadNote');
        if (note && modalIsOpen(requestId)) note.textContent = '完整详情读取失败：' + (error.message || '未知错误') + '。上方为列表快照。';
      });
  }

  function modalIsOpen(orderId) {
    const modal = document.querySelector('#orderDetailModal');
    const title = document.querySelector('#orderDetailTitle');
    return modal && !modal.classList.contains('hidden') && title
      && title.textContent.endsWith(String(orderId));
  }

  function renderTikTokOrderDetailEnriched(row, shopName) {
    const body = document.querySelector('#orderDetailBody');
    if (!body) return;
    const currency = row.currency && row.currency !== 'UNKNOWN' ? row.currency : '';
    const items = Array.isArray(row.items) ? row.items : [];
    const recipient = row.recipient || {};
    const logistics = row.logistics || {};
    const payment = row.payment || {};
    const address = [recipient.addressLine1, recipient.addressLine2, recipient.addressLine3,
      recipient.addressLine4, recipient.postalCode].filter(Boolean).join(', ') || recipient.fullAddress;

    const itemRows = items.length ? items.map(function (item) {
      const money = ORDER_ITEM_MONEY_FIELDS.filter(([key]) => !isMissing(item[key]))
        .map(([key, label]) => '<div class="tk-detail-fee-line"><span>' + label + '</span><b>'
          + fxMoneyHtml(item[key], currency, item[key + 'Cny']) + '</b></div>').join('');
      return '<tr><td class="tk-detail-product">'
        + (typeof window.productThumbHtml === 'function' ? window.productThumbHtml(item) : '')
        + '<span class="product-cell-text"><strong>' + escapeHtml(item.productName || item.skuName || MISSING) + '</strong>'
        + '<small>商品 ID：' + escapeHtml(item.productId || MISSING) + '</small></span></td>'
        + '<td><span class="mono">' + escapeHtml(item.skuName || item.skuId || MISSING) + '</span>'
        + '<small class="tk-detail-sub">SKU ID：' + escapeHtml(item.skuId || MISSING)
        + (item.sellerSku ? '<br>卖家 SKU：' + escapeHtml(item.sellerSku) : '')
        + (item.packageStatus ? '<br>包裹状态：' + escapeHtml(item.packageStatus) : '') + '</small></td>'
        + '<td class="num">' + escapeHtml(formatNumber(item.quantity)) + '</td>'
        + '<td class="tk-detail-money-cell">' + (money || MISSING) + '</td></tr>';
    }).join('') : '<tr><td class="empty" colspan="4">这笔订单没有已同步的商品行。</td></tr>';

    let html = '<section class="order-detail-card order-detail-status"><div class="order-detail-status-main">'
      + '<span class="order-detail-state ' + escapeHtml(orderStatusTone(row.orderStatus)) + '">'
      + escapeHtml(orderStatusText(row.orderStatus)) + '</span></div></section>';

    html += '<section class="order-detail-card"><div class="order-detail-card-title">订单信息</div>'
      + orderDetailLine('订单号', row.orderId, true)
      + orderDetailLine('店铺', shopName || row.shopName)
      + orderDetailLine('店铺 ID', row.shopId, true)
      + orderDetailLine('买家 ID', row.buyerUserId, true)
      + orderDetailLine('买家邮箱', row.buyerEmail)
      + orderDetailLine('下单时间', orderDetailTime(row.createdAt))
      + orderDetailLine('更新时间', orderDetailTime(row.updatedAt))
      + orderDetailLine('支付时间', orderDetailTime(row.paidTime))
      + orderDetailLine('支付方式', row.paymentMethodName || (row.isCod === true ? '货到付款 (COD)' : null))
      + orderDetailLine('订单类型', row.orderType)
      + orderDetailLine('订单国家', row.countryCode)
      + orderDetailLine('币种', currency || '平台未给出币种')
      + orderDetailLine('换算汇率', orderDetailRate(row, currency))
      + orderDetailLine('同步日期', row.syncedAt)
      + (row.buyerMessage ? orderDetailLine('买家备注', row.buyerMessage) : '')
      + (row.cancelReason ? orderDetailLine('取消原因', row.cancelReason) : '')
      + (row.cancelTime ? orderDetailLine('取消时间', orderDetailTime(row.cancelTime)) : '')
      + '</section>';

    html += '<section class="order-detail-card"><div class="order-detail-card-title">买家与收货信息</div>'
      + orderDetailLine('收件人', recipient.name)
      + orderDetailLine('联系电话', recipient.phone, true)
      + orderDetailLine('详细地址', address)
      + orderDetailLine('地区代码', recipient.regionCode, true)
      + '</section>';

    html += '<section class="order-detail-card"><div class="order-detail-card-title">物流履约</div>'
      + orderDetailLine('履约方式', logistics.fulfillmentType)
      + orderDetailLine('配送类型', logistics.deliveryType)
      + orderDetailLine('物流公司', logistics.shippingProvider)
      + orderDetailLine('物流单号', logistics.trackingNumber, true)
      + orderDetailLine('发货截止', orderDetailTime(logistics.shippingDueTime))
      + orderDetailLine('送达时间', orderDetailTime(logistics.deliveryTime))
      + orderDetailLine('预计送达', orderDetailTime(logistics.deliverySlaTime))
      + orderDetailLine('退仓时间', orderDetailTime(logistics.rtsTime))
      + orderDetailLine('包裹数量', logistics.packages && logistics.packages.length ? logistics.packages.length : null)
      + '<div class="tk-detail-subtitle">完整物流轨迹</div>'
      + orderDetailTrackingTimeline(row.tracking)
      + '</section>';

    html += '<section class="order-detail-card"><div class="order-detail-card-title">商品明细</div>'
      + '<div class="order-detail-table-wrap tk-detail-table-wrap"><table class="tk-detail-table"><thead><tr>'
      + '<th scope="col" data-no-sort>商品</th><th scope="col" data-no-sort>SKU / 规格</th><th scope="col" class="num" data-no-sort>数量</th>'
      + '<th scope="col" data-no-sort>价格与费用</th></tr></thead><tbody>' + itemRows + '</tbody></table></div></div></section>';

    html += '<section class="order-detail-card"><div class="order-detail-card-title">金额（平台口径）</div>'
      + orderDetailMoneyLine('订单实付', row.gmvOrderTotal, row.gmvOrderTotalCny, currency)
      + orderDetailMoneyLine('货款小计', row.gmvSubtotal, row.gmvSubtotalCny, currency)
      + orderDetailMoneyLine('运费', row.shippingFee, row.shippingFeeCny, currency)
      + orderDetailMoneyLine('取消/退款', row.cancellations, row.cancellationsCny, currency)
      + (payment.fees || []).map(fee => orderDetailMoneyLine(fee.label, fee.value, fee.valueCny, currency)).join('')
      + '</section>';

    const returns = Array.isArray(row.returns) ? row.returns : [];
    html += '<section class="order-detail-card"><div class="order-detail-card-title">退货退款（' + returns.length + '）</div>';
    if (!returns.length) {
      html += '<div class="order-detail-row"><span class="order-detail-row-value is-muted">已同步的退货单中没有这笔订单。</span></div>';
    } else {
      html += returns.map(function (refund) {
        const amount = refund.refund_amount || {};
        const refundCurrency = amount.currency || currency;
        return '<div class="tk-detail-refund">'
          + orderDetailLine('退货单号', refund.return_id, true)
          + orderDetailLine('退货状态', refund.return_status)
          + orderDetailLine('退货原因', refund.return_reason_text || refund.return_reason)
          + orderDetailLine('申请时间', orderDetailTime(refund.create_time ? new Date(Number(refund.create_time) * 1000).toISOString() : null))
          + orderDetailLine('更新时间', orderDetailTime(refund.update_time ? new Date(Number(refund.update_time) * 1000).toISOString() : null))
          + orderDetailMoneyLine('退款总额', amount.refund_total, refund.refundTotalCny, refundCurrency)
          + orderDetailMoneyLine('退款商品小计', amount.refund_subtotal, refund.refundSubtotalCny, refundCurrency)
          + orderDetailMoneyLine('退款运费', amount.refund_shipping_fee, refund.refundShippingFeeCny, refundCurrency)
          + orderDetailLine('退货物流', refund.return_provider_name)
          + orderDetailLine('退货单号', refund.return_tracking_number, true)
          + '</div>';
      }).join('');
    }
    html += '</section>';

    const statement = row.settlement;
    html += '<section class="order-detail-card"><div class="order-detail-card-title">结算与平台费用</div>';
    if (!statement) {
      html += '<div class="order-detail-row"><span class="order-detail-row-value is-muted">尚未同步到这笔订单的结算交易。</span></div>';
    } else {
      html += orderDetailMoneyLine('收入', statement.revenue_amount, statement.revenue_amountCny, statement.currency || currency)
        + orderDetailMoneyLine('费税合计', statement.fee_and_tax_amount, statement.fee_and_tax_amountCny, statement.currency || currency)
        + orderDetailMoneyLine('物流成本', statement.shipping_cost_amount, statement.shipping_cost_amountCny, statement.currency || currency)
        + orderDetailMoneyLine('净结算', statement.settlement_amount, statement.settlement_amountCny, statement.currency || currency);
      const lines = Array.isArray(statement.sku_transactions) ? statement.sku_transactions : [];
      html += '<details class="order-detail-more"><summary>SKU 结算与费用拆分（' + lines.length + '）</summary><div class="order-detail-more-body">'
        + lines.map(function (line) {
          const fees = Object.entries((line.fee_tax_breakdown && line.fee_tax_breakdown.fee) || {})
            .filter(([, value]) => Number(value) !== 0).map(([key, value]) => '<div class="tk-detail-fee-line"><span>' + escapeHtml(key) + '</span><b>'
              + fxMoneyHtml(value, statement.currency || currency, null) + '</b></div>').join('');
          return '<div class="tk-detail-refund"><strong>' + escapeHtml(line.product_name || line.sku_name || line.sku_id || 'SKU') + '</strong>'
            + orderDetailMoneyLine('SKU 收入', line.revenue_amount, line.revenue_amountCny, statement.currency || currency)
            + orderDetailMoneyLine('SKU 费税', line.fee_tax_amount, line.fee_tax_amountCny, statement.currency || currency)
            + orderDetailMoneyLine('SKU 物流成本', line.shipping_cost_amount, line.shipping_cost_amountCny, statement.currency || currency)
            + orderDetailMoneyLine('SKU 净结算', line.settlement_amount, line.settlement_amountCny, statement.currency || currency)
            + fees + '</div>';
        }).join('') + '</div></details>';
    }
    html += '</section>';

    const affiliateOrders = Array.isArray(row.affiliateOrders) ? row.affiliateOrders : [];
    html += '<section class="order-detail-card"><div class="order-detail-card-title">联盟推广与佣金（' + affiliateOrders.length + '）</div>';
    if (!affiliateOrders.length) {
      html += '<div class="order-detail-row"><span class="order-detail-row-value is-muted">该订单暂无已同步的联盟记录；若已开通联盟，请补 Read Seller Affiliate Collaboration 授权后同步。</span></div>';
    } else {
      html += affiliateOrders.map(function (affiliate) {
        const moneyCurrency = affiliate.estimatedPaidCommission?.currency || currency;
        return '<div class="tk-detail-refund">'
          + orderDetailLine('联盟订单号', affiliate.orderId, true)
          + orderDetailLine('商品 ID', affiliate.productId, true)
          + orderDetailLine('SKU', affiliate.skuName || affiliate.sellerSku)
          + orderDetailLine('内容类型', affiliate.contentType)
          + orderDetailLine('内容 ID', affiliate.contentId, true)
          + orderDetailLine('结算状态', affiliate.settlementStatus)
          + orderDetailLine('联盟佣金率', isMissing(affiliate.commissionRate) ? null : formatNumber(affiliate.commissionRate) + '%')
          + orderDetailLine('合伙人佣金率', isMissing(affiliate.partnerCommissionRate) ? null : formatNumber(affiliate.partnerCommissionRate) + '%')
          + orderDetailMoneyLine('预估佣金', affiliate.estimatedPaidCommission?.amount, affiliate.estimatedPaidCommission?.amountCny, moneyCurrency)
          + orderDetailMoneyLine('预估合伙人佣金', affiliate.estimatedPaidPartnerCommission?.amount, affiliate.estimatedPaidPartnerCommission?.amountCny, moneyCurrency)
          + '</div>';
      }).join('');
    }
    html += '</section>';

    const products = Array.isArray(row.productDetails) ? row.productDetails : [];
    html += '<section class="order-detail-card"><div class="order-detail-card-title">商品补充信息</div>';
    if (!products.length) {
      html += '<div class="order-detail-row"><span class="order-detail-row-value is-muted">尚未同步商品详情。</span></div>';
    } else {
      html += products.map(function (product) {
        return '<div class="tk-detail-refund">' + orderDetailLine('商品 ID', product.id, true)
          + orderDetailLine('商品名称', product.title) + orderDetailLine('品牌', product.brand)
          + orderDetailLine('商品状态', product.productStatus || product.status)
          + orderDetailLine('包装信息', orderDetailPackageInfo(product))
          + '</div>';
      }).join('');
    }
    html += '</section>';

    html += '<div class="order-detail-footnote">以上字段来自 TikTok 订单存档及已同步的 Open API 明细；缺失值显示「—」，不估算、不反推。'
      + '商品原始 URL、商品成本与利润未由当前平台接口提供，需在卖家中心或成本系统中补充。'
      + '买家姓名、电话和地址按 TikTok 平台返回结果展示；平台若做脱敏，系统无法绕过。请勿导出或外传。</div>';
    body.innerHTML = html;
    const source = document.querySelector('#orderDetailSource');
    if (source) source.textContent = 'TikTok 完整订单详情 · 下单 ' + formatDate(row.orderDate)
      + (row.syncedAt ? ' · 同步于 ' + row.syncedAt : '');
  }

  function openTikTokOrderDetail(orderId) {
    const modal = document.querySelector('#orderDetailModal');
    if (!modal) return;
    const row = orderRowsById.get(String(orderId));
    if (!row) return;
    modal.classList.remove('hidden');
    renderTikTokOrderDetail(row, row.shopName || currentTikTokShopName());
  }

  /**
   * 订单列表页的渲染。
   *
   * @param {object} payload 后端返回：{ rows, total, page, pageSize, summary, byStatus, byDay, byCurrency, statuses }
   */
  function renderOrders(payload) {
    currentOrders = payload || null;
    orderRowsById.clear();
    const rows = (payload && payload.rows) || [];
    for (const row of rows) orderRowsById.set(String(row.orderId), row);
    renderOrderSummary(payload);
    renderOrderStatusTable(payload);
    renderOrderDayTable(payload);
    renderOrderList(payload);
  }

  /**
   * 导出订单 CSV。
   *
   * 导出的是**当前页**的数据 —— 与页面上看到的完全一致，
   * 不做「导出全量」的暗中行为（那会让人以为导出的比看到的全）。
   */
  function exportOrdersCsv() {
    if (!currentOrders) return;
    const rows = Array.isArray(currentOrders.rows) ? currentOrders.rows : [];
    const head = [
      '订单号', '下单日期', '状态', '商品', '数量',
      '订单实付', '货款小计', '运费', '取消/退款', '币种', '商品明细',
    ];
    const lines = [head.join(',')];
    for (const row of rows) {
      const items = Array.isArray(row.items) ? row.items : [];
      const detail = items
        .map(item => `${item.productName || ''}${item.skuName ? ` (${item.skuName})` : ''} x${item.quantity}`)
        .join(' | ');
      const cells = [
        row.orderId || '',
        formatDate(row.orderDate),
        row.orderStatus || '',
        items.length ? `${items[0].productName || ''}${items.length > 1 ? ` +${items.length - 1}` : ''}` : '',
        isMissing(row.units) ? '' : String(row.units),
        isMissing(row.gmvOrderTotal) ? '' : String(row.gmvOrderTotal),
        isMissing(row.gmvSubtotal) ? '' : String(row.gmvSubtotal),
        isMissing(row.shippingFee) ? '' : String(row.shippingFee),
        isMissing(row.cancellations) ? '' : String(row.cancellations),
        row.currency || '',
        detail,
      ];
      lines.push(cells.map(cell => `"${String(cell).replaceAll('"', '""')}"`).join(','));
    }
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tiktok-orders-${formatDate(currentOrders.startDate)}-${formatDate(currentOrders.endDate)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  // ── 商品基础信息（商品库当前快照，与日期区间无关） ─────────────────────
  let currentProductCatalog = null;
  let currentProductCatalogRows = [];

  const PRODUCT_STATUS_LABELS = Object.freeze({
    ACTIVATE: '在售',
    DRAFT: '草稿',
    DELETED: '已删除',
    UNKNOWN: '未知',
  });

  function productStatusLabel(status) {
    const key = String(status || 'UNKNOWN').toUpperCase();
    return PRODUCT_STATUS_LABELS[key] || key;
  }

  /** 售价区间：多个 SKU 取不含税价的最小–最大值；单个价就只显示一个数。返回 HTML（已转义）。 */
  function productPriceLabel(row) {
    if (isMissing(row.priceMin) && isMissing(row.priceMax)) return MISSING;
    const code = row.currency && row.currency !== 'UNKNOWN' ? row.currency : '';
    const min = isMissing(row.priceMin) ? null : Number(row.priceMin);
    const max = isMissing(row.priceMax) ? null : Number(row.priceMax);
    const fx = window.FxUi;
    const useFx = fx && fx.mode() !== 'original' && code;
    if (min !== null && max !== null && min !== max) {
      if (useFx) {
        return `${fx.money(min, code, row.priceMinCny)} – ${fx.money(max, code, row.priceMaxCny)}`;
      }
      const suffix = code ? ` ${code}` : '';
      return `${escapeHtml(formatNumber(min))} – ${escapeHtml(formatNumber(max))}${escapeHtml(suffix)}`;
    }
    const value = min !== null ? min : max;
    const cny = min !== null ? row.priceMinCny : row.priceMaxCny;
    if (useFx) return fx.money(value, code, cny);
    return escapeHtml(formatMoney(value, code));
  }

  /** SKU 明细：每个 SKU 一行（编码、库存、单价），超过 4 个折叠成一行说明。 */
  function productSkuCell(row) {
    const skus = Array.isArray(row.skus) ? row.skus : [];
    if (!skus.length) return MISSING;
    const shown = skus.slice(0, 4).map((sku) => {
      const name = escapeHtml(sku.sellerSku || sku.skuId || '未命名 SKU');
      const stock = isMissing(sku.stock) ? '库存 —' : `库存 ${formatNumber(sku.stock)}`;
      const price = isMissing(sku.price)
        ? ''
        : `<span>${fxMoneyHtml(sku.price, sku.currency || row.currency, sku.priceCny)}</span>`;
      return `<div class="tiktok-product-sku-line"><strong>${name}</strong><span>${escapeHtml(stock)}</span>${price}</div>`;
    }).join('');
    const rest = skus.length > 4
      ? `<div class="tiktok-product-sku-line"><span>… 其余 ${skus.length - 4} 个 SKU</span></div>`
      : '';
    return `<div class="tiktok-product-skus">${shown}${rest}</div>`;
  }

  // ★ TikTok 产品管理四页签状态（商品明细 / 按店铺看 / 折扣活动 / 风险诊断）。
  let tkStatusFilter = '';    // 商品状态筛选（下拉）
  let tkViewMode = 'list';    // list | grid
  let tkPmTab = 'items';      // items | shops | discounts | risks
  let tkCategoryFilter = '';  // 类目筛选（categoryName 类目名称，无详情时回退 categoryId）
  let tkQuick = '';           // 快捷筛选：out_of_stock | draft | deleted | promo
  let tkPmPage = 1;
  let tkPmPageSize = 20;
  let tkSelected = new Set(); // 批量选中的商品 ID

  function filterProductCatalogRows(rows) {
    const search = document.querySelector('#tiktokProductsSearch');
    const needle = search ? String(search.value || '').trim().toLowerCase() : '';
    const wanted = String(tkStatusFilter || '').trim().toUpperCase();
    const cat = String(tkCategoryFilter || '').trim();
    return rows.filter((row) => {
      if (wanted && String(row.status || '').toUpperCase() !== wanted) return false;
      if (cat && String(row.categoryName || row.categoryId || '') !== cat) return false;
      if (tkQuick === 'out_of_stock') {
        if (!isMissing(row.stockTotal) && Number(row.stockTotal) > 0) return false;
      } else if (tkQuick === 'draft') {
        if (String(row.status || '').toUpperCase() !== 'DRAFT' && !row.hasDraft) return false;
      } else if (tkQuick === 'deleted') {
        if (String(row.status || '').toUpperCase() !== 'DELETED') return false;
      } else if (tkQuick === 'promo') {
        // 有促销：商品级促销价或任一 SKU 参加了活动。
        const hasPromo = !isMissing(row.promoPrice)
          || (Array.isArray(row.skus) ? row.skus : []).some(sku => (sku.promotions || []).length > 0);
        if (!hasPromo) return false;
      }
      if (!needle) return true;
      if (String(row.title || '').toLowerCase().includes(needle)) return true;
      if (String(row.productId || '').toLowerCase().includes(needle)) return true;
      return (Array.isArray(row.skus) ? row.skus : []).some(sku =>
        String(sku.sellerSku || '').toLowerCase().includes(needle)
        || String(sku.skuId || '').toLowerCase().includes(needle));
    });
  }

  function renderProductCatalog(payload) {
    const head = document.querySelector('#tkPmHead');
    const body = document.querySelector('#tkPmBody');
    const gridHost = document.querySelector('#tkPmGridView');
    const notice = document.querySelector('#tiktokProductsNotice');
    const summaryHost = document.querySelector('#tiktokProductsSummary');
    const countHost = document.querySelector('#tiktokProductsCount');
    const metaHost = document.querySelector('#tkPmHeadMeta');
    if (!head || !body) return;

    currentProductCatalog = payload || null;
    const rows = (payload && payload.rows) || [];
    const summary = (payload && payload.summary) || {};
    // ★ 「已接店铺」卡：总店铺数取店铺下拉里实际店铺 option 的数量（不含「全部店铺」空值项）；
    //   当前覆盖数 = 全部店铺模式 ? 总店数 : 1。payload.shops 是跨店接口返回的可见店铺清单。
    const shopPicker = document.querySelector('#tiktokProductsSelect');
    const shopOptionCount = shopPicker && typeof shopPicker.querySelectorAll === 'function'
      ? shopPicker.querySelectorAll('option[value]:not([value=""])').length
      : 0;
    const totalShopCount = (payload && Array.isArray(payload.shops) && payload.shops.length)
      ? payload.shops.length
      : (shopOptionCount || 1);
    // ★ 「全部店铺」模式：仅跨店接口（payload.shops 数组）视为全部店铺。
    const isAllShops = Boolean(payload && Array.isArray(payload.shops));
    const shopCount = isAllShops ? totalShopCount : 1;

    // 表头（对齐 Shopee 商品明细格式：图片/商品/SKU规格/类目/原价/促销价/活动起止/库存/经营指标/广告指标/评价/更新时间/操作）。
    // TikTok 商品接口（Product Basic）无销量/广告/评分数据，这些列显示空态「—」。
    head.innerHTML = `<tr>
      <th scope="col" class="pm-check-col"><input type="checkbox" id="tkPmHeadCheckAll" aria-label="全选本页" /></th>
      <th scope="col" class="pm-col-image">图片</th>
      <th scope="col" class="pm-col-product">商品</th>
      <th scope="col" class="pm-col-sku">SKU / 规格</th>
      <th scope="col" class="pm-col-category">类目</th>
      <th scope="col" class="pm-col-price">原价</th>
      <th scope="col" class="pm-col-promotion">促销价</th>
      <th scope="col" class="pm-col-period">活动起止时间</th>
      <th scope="col" class="pm-col-stock">库存</th>
      <th scope="col" class="pm-col-sales">经营指标</th>
      <th scope="col" class="pm-col-ads">广告指标</th>
      <th scope="col" class="pm-col-rating">评价</th>
      <th scope="col" class="pm-col-updated">更新时间</th>
      <th scope="col" class="pm-col-actions">操作</th>
    </tr>`;

    if (metaHost) {
      metaHost.innerHTML = `TikTok 商品档案 · 共 <b>${escapeHtml(formatNumber(summary.total || rows.length))}</b> 个商品`;
    }

    // ★ 缺货 SKU 数：从全部商品（rows 是接口返回的当前页，可能被 limit 截断）的 SKU 里数 stock=0 的。
    //   为对齐 Shopee 的「缺货率 / 缺货 SKU」卡片，这里用商品级的缺货数近似（stockTotal 为 0 的商品）。
    //   缺货率 = 缺货商品数 / 商品总数（Shopee 是缺货 SKU / SKU 总数，TikTok 无 SKU 级缺货汇总，退化为商品级）。
    const outOfStockCount = rows.filter(r => !isMissing(r.stockTotal) && Number(r.stockTotal) === 0).length;
    const oosRate = summary.total ? (outOfStockCount / summary.total) : 0;
    if (summaryHost) {
      if (rows.length) {
        const cards = [
          { label: '缺货率', value: summary.total ? `${(oosRate * 100).toFixed(1)}%` : MISSING, hint: `${formatNumber(outOfStockCount)} 缺货商品 / ${formatNumber(summary.total)} 商品`, tone: outOfStockCount > 0 ? 'danger' : '' },
          { label: '在售商品', value: formatNumber(summary.active), hint: '状态为在售的商品', tone: '' },
          { label: 'SKU 数', value: formatNumber(summary.skuTotal), hint: '各商品 SKU 数合计', tone: '' },
          { label: '库存合计', value: formatNumber(summary.stockTotal), hint: '所有 SKU 库存相加；未上报不补 0', tone: '' },
          { label: '缺货商品', value: formatNumber(outOfStockCount), hint: '库存 = 0 的商品', tone: outOfStockCount > 0 ? 'danger' : '' },
          { label: '已接店铺', value: `${formatNumber(shopCount)} / ${formatNumber(totalShopCount)}`, hint: '当前选中店铺 / 全部店铺', tone: '' },
        ];
        summaryHost.innerHTML = cards.map(card => `<button type="button" class="pm-kpi${card.tone ? ` pm-kpi--${card.tone}` : ''} pm-kpi--static" data-tip="${escapeHtml(card.hint)}"><span>${escapeHtml(card.label)}</span><strong>${escapeHtml(card.value)}</strong><small>${escapeHtml(card.hint)}</small></button>`).join('');
        summaryHost.classList.remove('hidden');
      } else {
        summaryHost.innerHTML = '';
        summaryHost.classList.add('hidden');
      }
    }

    // ★ 填充类目下拉（优先类目名称 categoryName，无详情回退「类目 <ID>」）。
    const catSelect = document.querySelector('#tiktokProductsCategoryFilter');
    if (catSelect) {
      const cats = [...new Set(rows.map(r => String(r.categoryName || r.categoryId || '').trim()).filter(Boolean))].sort();
      const current = catSelect.value;
      catSelect.innerHTML = '<option value="">全部类目</option>'
        + cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
      if (current) catSelect.value = current;
    }

    // ★ 快捷筛选计数（基于原始 rows，不受当前筛选影响）。
    const quickCounts = {
      out_of_stock: rows.filter(r => isMissing(r.stockTotal) || Number(r.stockTotal) === 0).length,
      draft: rows.filter(r => String(r.status || '').toUpperCase() === 'DRAFT' || r.hasDraft).length,
      deleted: rows.filter(r => String(r.status || '').toUpperCase() === 'DELETED').length,
      promo: rows.filter(r => !isMissing(r.promoPrice)
        || (Array.isArray(r.skus) ? r.skus : []).some(sku => (sku.promotions || []).length > 0)).length,
    };
    document.querySelectorAll('[data-tk-quick]').forEach(chip => {
      const key = chip.dataset.tkQuick;
      const count = chip.querySelector('b[data-count]');
      if (count) count.textContent = String(quickCounts[key] || 0);
      chip.classList.toggle('active', tkQuick === key);
    });

    const filteredRows = filterProductCatalogRows(rows);
    currentProductCatalogRows = filteredRows;
    // ★ 分页。
    const totalPages = Math.max(1, Math.ceil(filteredRows.length / tkPmPageSize));
    if (tkPmPage > totalPages) tkPmPage = totalPages;
    const start = (tkPmPage - 1) * tkPmPageSize;
    const tableRows = filteredRows.slice(start, start + tkPmPageSize);
    const pageInfo = document.querySelector('#tkPmPageInfo');
    if (pageInfo) {
      pageInfo.textContent = filteredRows.length
        ? `${formatNumber(start + 1)}–${formatNumber(Math.min(start + tkPmPageSize, filteredRows.length))} / ${formatNumber(filteredRows.length)}`
        : '0';
    }
    const pageSizeSelect = document.querySelector('#tkPmPageSize');
    if (pageSizeSelect) pageSizeSelect.value = String(tkPmPageSize);

    // ★ 状态标签颜色映射。
    const statusTone = (status) => {
      const s = String(status || '').toUpperCase();
      if (s === 'ACTIVATE') return 'normal';
      if (s === 'DRAFT') return 'warn';
      if (s === 'DELETED') return 'muted';
      return 'neutral';
    };
    const statusText = (row) => {
      const label = productStatusLabel(row.status);
      // TikTok 状态有 SELLER_DEACTIVATED 等英文，翻译成中文。
      const map = { ACTIVATE: '在售', DRAFT: '草稿', DELETED: '已删除', SELLER_DEACTIVATED: '停售' };
      const s = String(row.status || '').toUpperCase();
      return map[s] || label;
    };
    const stockText = (row) => {
      if (isMissing(row.stockTotal)) return MISSING;
      const n = Number(row.stockTotal);
      return n === 0 ? '<span class="pm-stock-out">0（缺货）</span>' : formatNumber(n);
    };
    // ★ 促销价：来自 promotionActivityDetail（商品参加的活动价）。有折扣时标注折扣幅度。
    const promoPriceHtml = (row) => {
      if (isMissing(row.promoPrice)) return MISSING;
      const price = formatMoney(row.promoPrice, row.promoCurrency);
      const off = Number(row.promoDiscount);
      const discount = Number.isFinite(off) && off > 0 ? `<small class="pm-muted">-${off}%</small>` : '';
      return `<b>${price}</b>${discount}`;
    };
    // ★ 活动起止时间：来自 promotionActivities（活动级 begin_time/end_time）。多活动取进行中的一段。
    const activityPeriodHtml = (row) => {
      const begin = isMissing(row.activityBegin) ? null : day(row.activityBegin);
      const end = isMissing(row.activityEnd) ? null : day(row.activityEnd);
      if (!begin && !end) return MISSING;
      const type = row.activityType ? `<small class="pm-muted">${escapeHtml(row.activityType)}</small>` : '';
      return `<b>${begin || '—'} ~ ${end || '—'}</b>${type}`;
    };
    const rowHtml = (row) => {
      const tags = [];
      if (row.hasDraft) tags.push('含草稿');
      if (row.isNotForSale) tags.push('停售');
      if (row.auditStatus && row.auditStatus !== 'NONE') tags.push(`审核 ${row.auditStatus}`);
      const tagHtml = tags.map(tag => `<span class="tiktok-product-tag">${escapeHtml(tag)}</span>`).join('');
      const updated = isMissing(row.updatedAt) ? MISSING : formatDate(row.updatedAt);
      const thumb = typeof window.productThumbHtml === 'function' ? window.productThumbHtml(row, { cls: 'pm-thumb' }) : '';
      const name = escapeHtml(row.title || '');
      const checked = tkSelected.has(String(row.productId)) ? ' checked' : '';
      // ★ 「全部店铺」模式：商品来自多家店，meta 行带上店铺标识，避免同 ID 商品混淆。
      const shopTag = isAllShops && row.shopId ? `Shop ${escapeHtml(String(row.shopId))} · ` : '';
      // 缺货判定：stockTotal 为 0（或缺失）视为缺货。
      const isOos = !isMissing(row.stockTotal) && Number(row.stockTotal) === 0;
      const skuCount = Number(row.skuCount) || 0;
      // 类目：优先显示 productDetail 的类目名称（categoryName），无详情时回退「类目 <ID>」。
      const categoryLabel = row.categoryName
        ? escapeHtml(row.categoryName)
        : (row.categoryId ? `类目 ${escapeHtml(row.categoryId)}` : MISSING);
      const statusToneMap = { ACTIVATE: 'normal', DRAFT: 'warn', DELETED: 'muted' };
      const statusToneVal = statusToneMap[String(row.status || '').toUpperCase()] || 'neutral';
      const rowClass = isOos ? 'pm-row pm-row-danger' : 'pm-row';
      return `<tr class="${rowClass}">
        <td class="pm-check-col"><input type="checkbox" class="tk-pm-row-check" data-tk-item="${escapeHtml(row.productId || '')}"${checked} aria-label="选择商品" /></td>
        <td class="pm-image-cell" data-tk-product-detail="${escapeHtml(row.productId || '')}" role="button" tabindex="0" aria-label="查看商品详情">${thumb || '<span class="pm-image-empty">无图</span>'}</td>
        <td class="pm-product-cell">
          <span class="pm-item-link" data-tk-product-detail="${escapeHtml(row.productId || '')}" role="button" tabindex="0" aria-label="查看商品详情" title="点击查看商品详情">
            ${thumb ? '' : ''}
            <span class="pm-item-text">
              <span class="pm-item-name">${name}${tagHtml}</span>
              <span class="pm-item-meta">${shopTag}#${escapeHtml(row.productId || '')}</span>
            </span>
          </span>
        </td>
        <td class="pm-col-sku"><button type="button" class="pm-sku-link" data-tk-sku-detail="${escapeHtml(row.productId || '')}" aria-label="查看 SKU 明细" title="点击查看每个 SKU 的原价、促销价与活动起止时间"><span class="pm-sku-code">${skuCount} 个规格</span><span class="pm-sku-expand">展开 ${skuCount} 个 SKU</span><small>${escapeHtml(row.skus && row.skus.length ? row.skus.slice(0, 2).map(s => s.sellerSku || s.skuId).filter(Boolean).join(' / ') || '默认规格' : '默认规格')}${row.skus && row.skus.length > 2 ? ' …' : ''}</small></button></td>
        <td class="pm-col-category"><span>${categoryLabel}</span><small>${badge(statusText(row), statusToneVal === 'normal' ? 'success' : 'neutral')}</small></td>
        <td class="pm-num pm-col-price"><b>${productPriceLabel(row)}</b><small class="pm-muted">${skuCount} 个规格原价</small></td>
        <td class="pm-num pm-col-promotion">${promoPriceHtml(row)}</td>
        <td class="pm-col-period">${activityPeriodHtml(row)}</td>
        <td class="pm-num pm-col-stock">${metric('库存合计', formatNumber(row.stockTotal), '同一商品下全部 SKU 的库存合计', isOos ? 'danger' : '')}${isOos ? '<small class="pm-text-danger">缺货</small>' : ''}</td>
        <td class="pm-col-sales">${metric('销量', isMissing(row.unitsSold) ? MISSING : formatNumber(row.unitsSold), '店铺口径销量（自然+付费+达人），来自 SKU 表现')}${metric('销售额', formatMoney(row.gmvAmount, row.gmvCurrency), '店铺口径 GMV，来自 SKU 表现')}${metric('浏览', MISSING, 'TikTok 商品接口（Product Basic）不返回浏览量')}</td>
        <td class="pm-col-ads">${metric('花费', MISSING, 'TikTok 商品接口（Product Basic）不返回广告花费')}${metric('GMV', MISSING, 'TikTok 商品接口（Product Basic）不返回广告 GMV')}${metric('ROAS', MISSING, 'TikTok 商品接口（Product Basic）不返回广告 ROAS')}</td>
        <td class="pm-col-rating">${metric('评分', MISSING, 'TikTok 商品接口（Product Basic）不返回商品评分')}${metric('评价', MISSING, 'TikTok 商品接口（Product Basic）不返回评价数')}</td>
        <td class="pm-updated">${escapeHtml(updated)}</td>
        <td class="pm-actions"><button type="button" class="pm-link" data-tk-product-detail="${escapeHtml(row.productId || '')}">详情</button><button type="button" class="pm-link" data-tk-copy-id="${escapeHtml(row.productId || '')}" title="复制商品 ID">复制 ID</button></td>
      </tr>`;
    };
    const cardHtml = (row) => {
      const tags = [];
      if (row.hasDraft) tags.push('含草稿');
      if (row.isNotForSale) tags.push('停售');
      const tagHtml = tags.map(tag => `<span class="tiktok-product-tag">${escapeHtml(tag)}</span>`).join('');
      const name = escapeHtml(row.title || '');
      return `<article class="pm-card">
        <div class="pm-card-thumb">${typeof window.productThumbHtml === 'function' ? window.productThumbHtml(row, { cls: 'pm-thumb' }) : ''}</div>
        <div class="pm-card-body">
          <span class="pm-card-name">${name}${tagHtml}</span>
          <span class="pm-card-meta">#${escapeHtml(row.productId || '')}</span>
          <div class="pm-card-price">${productPriceLabel(row)}</div>
          <div class="pm-card-stats"><span>SKU ${escapeHtml(formatNumber(row.skuCount))}</span><span>库存 ${stockText(row)}</span></div>
          <div class="pm-card-foot"><span class="pm-status pm-status--${statusTone(row.status)}">${escapeHtml(statusText(row))}</span></div>
        </div>
      </article>`;
    };

    const emptyHtml = !rows.length
      ? '<div class="pm-grid-empty">这家店还没有商品快照。请先同步 TikTok 商品（Product Basic），再回来刷新。</div>'
      : '<div class="pm-grid-empty">没有匹配当前筛选条件的商品。</div>';
    const emptyRowHtml = !rows.length
      ? '<tr><td colspan="14" class="empty">这家店还没有商品快照。请先同步 TikTok 商品（Product Basic），再回来刷新。</td></tr>'
      : '<tr><td colspan="14" class="empty">没有匹配当前筛选条件的商品。</td></tr>';

    body.innerHTML = tableRows.length ? tableRows.map(rowHtml).join('') : emptyRowHtml;
    if (gridHost) {
      gridHost.innerHTML = tableRows.length ? tableRows.map(cardHtml).join('') : emptyHtml;
    }
    applyTkViewMode();

    if (countHost) {
      countHost.textContent = rows.length
        ? `显示 ${formatNumber(tableRows.length)} / ${formatNumber(filteredRows.length)} 个商品`
        : '';
    }

    if (notice) {
      const syncHint = summary.lastSyncedAt
        ? `最近一次同步：${formatDate(summary.lastSyncedAt)}。`
        : '';
      if (!rows.length) {
        notice.innerHTML = '<div class="tiktok-notice warn">'
          + '<strong>还没有商品基础信息。</strong>'
          + '<span>商品档案来自 TikTok 商品接口（Product Basic），按商品落库；这家店目前没有商品快照。'
          + '请先同步商品，再回到这里刷新。</span></div>';
      } else {
        notice.innerHTML = '<div class="tiktok-notice">'
          + '<strong>商品档案来自 TikTok 商品接口（Product Basic）的当前快照。</strong>'
          + '<span>名称、状态、SKU、售价与库存都取自商品接口返回的 SKU 结构。'
          + '商品主图来自商品详情接口（Product Detail）。'
          + escapeHtml(syncHint) + '</span></div>';
      }
      notice.classList.remove('hidden');
    }
  }

  /** 列表/卡片视图切换（Shopee 布局）。 */
  function applyTkViewMode() {
    const list = document.querySelector('#tkPmListView');
    const grid = document.querySelector('#tkPmGridView');
    const listBtn = document.querySelector('#tkPmViewListBtn');
    const gridBtn = document.querySelector('#tkPmViewGridBtn');
    if (!list || !grid) return;
    const isGrid = tkViewMode === 'grid';
    list.classList.toggle('hidden', isGrid);
    grid.classList.toggle('hidden', !isGrid);
    if (listBtn) listBtn.classList.toggle('active', !isGrid);
    if (gridBtn) gridBtn.classList.toggle('active', isGrid);
  }

  /** 切换视图模式。 */
  function setTkViewMode(mode) {
    tkViewMode = mode === 'grid' ? 'grid' : 'list';
    applyTkViewMode();
  }

  /** 筛选输入变化时只重画列表，不重新请求。 */
  function applyProductCatalogFilter() {
    if (currentProductCatalog) renderProductCatalog(currentProductCatalog);
  }

  function exportProductCatalogCsv() {
    if (!currentProductCatalog) return;
    const head = [
      '商品名称', '商品ID', '状态', '审核状态', '最低价', '最高价', '币种',
      'SKU数', '库存合计', 'SKU明细', '创建时间', '更新时间', '同步时间',
    ];
    const lines = [head.join(',')];
    for (const row of currentProductCatalogRows) {
      const skus = Array.isArray(row.skus) ? row.skus : [];
      const detail = skus.map((sku) => {
        const price = isMissing(sku.price) ? '' : `,价格${sku.price}`;
        const stock = isMissing(sku.stock) ? '' : `,库存${sku.stock}`;
        return `${sku.sellerSku || sku.skuId || ''}${price}${stock}`;
      }).join(' | ');
      const cells = [
        row.title || '',
        row.productId || '',
        productStatusLabel(row.status),
        row.auditStatus || '',
        isMissing(row.priceMin) ? '' : String(row.priceMin),
        isMissing(row.priceMax) ? '' : String(row.priceMax),
        row.currency || '',
        isMissing(row.skuCount) ? '' : String(row.skuCount),
        isMissing(row.stockTotal) ? '' : String(row.stockTotal),
        detail,
        formatDate(row.createdAt),
        formatDate(row.updatedAt),
        formatDate(row.syncedAt),
      ];
      lines.push(cells.map(cell => `"${String(cell).replaceAll('"', '""')}"`).join(','));
    }
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tiktok-products-${formatDate(new Date().toISOString())}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  // ── TikTok 产品管理四页签：页签切换 / 按店铺看 / 风险诊断 / 批量操作 ────────

  /** 详情字段（label + value），复用 Shopee 版 .product-detail-fact 结构。 */
  function tkDetailFact(label, html) {
    return `<div class="product-detail-fact"><div class="product-detail-fact-label">${escapeHtml(label)}</div>`
      + `<div class="product-detail-fact-value">${html}</div></div>`;
  }

  /** 状态徽章：TikTok 状态 → 彩色胶囊。 */
  function tkStatusPill(status) {
    const key = String(status || 'UNKNOWN').toUpperCase();
    const map = { ACTIVATE: ['在售', 'success'], DRAFT: ['草稿', 'warning'], DELETED: ['已删除', 'neutral'] };
    const pair = map[key] || [productStatusLabel(status), 'neutral'];
    return badge(pair[0], pair[1]);
  }

  /** 当前选中店铺的显示名（从店铺选择器读取，如 [TikTok] Shop 123 → Shop 123）。 */
  function tkShopDisplayName() {
    const picker = document.querySelector('#tiktokProductsSelect');
    if (picker && picker.selectedOptions && picker.selectedOptions.length) {
      const text = String(picker.selectedOptions[0].textContent || '').trim();
      if (text) return text.replace(/^\[TikTok\]\s*/i, '');
    }
    return '';
  }

  /** 详情页签切换（幂等全局委托）。 */
  let tkDetailControlsBound = false;
  function bindTkDetailControls() {
    if (tkDetailControlsBound) return;
    tkDetailControlsBound = true;
    document.addEventListener('click', (event) => {
      const target = event.target && typeof event.target.closest === 'function' ? event.target : null;
      if (!target) return;
      // ★ 图片轮播：对齐 Shopee 详情的 1/N 主图 + 缩略图网格。
      const galleryBtn = target.closest('[data-tk-gallery-step], [data-tk-gallery-index]');
      if (galleryBtn) {
        const shell = galleryBtn.closest('.product-detail-gallery');
        if (shell) {
          const hero = shell.querySelector('.product-detail-hero img');
          const counter = shell.querySelector('[data-tk-gallery-counter]');
          const thumbs = [...shell.querySelectorAll('[data-tk-gallery-index]')];
          const total = thumbs.length;
          if (hero && total) {
            const current = Number(counter && counter.dataset.tkGalleryCounter) || 0;
            const step = galleryBtn.dataset.tkGalleryStep ? Number(galleryBtn.dataset.tkGalleryStep) : 0;
            const index = galleryBtn.dataset.tkGalleryIndex !== undefined
              ? Number(galleryBtn.dataset.tkGalleryIndex)
              : (current + step + total) % total;
            const next = ((index % total) + total) % total;
            const url = thumbs[next] && thumbs[next].dataset.tkGalleryUrl;
            if (url) {
              hero.setAttribute('src', url);
              const anchor = shell.querySelector('.product-detail-hero');
              if (anchor) anchor.setAttribute('href', url);
              if (counter) {
                counter.dataset.tkGalleryCounter = String(next);
                counter.textContent = `${next + 1} / ${total}`;
              }
              thumbs.forEach((t, i) => t.classList.toggle('active', i === next));
            }
          }
        }
        return;
      }
      const tab = target.closest('[data-tk-detail-tab]');
      if (tab) {
        const tabId = tab.dataset.tkDetailTab;
        document.querySelectorAll('#tkProductDetailBody [data-tk-detail-tab]').forEach((btn) => {
          const on = btn === tab;
          btn.classList.toggle('active', on);
          btn.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        document.querySelectorAll('#tkProductDetailBody [data-tk-detail-panel]').forEach((panel) => {
          panel.hidden = panel.dataset.tkDetailPanel !== tabId;
        });
        const panels = document.querySelector('#tkProductDetailBody .product-detail-tab-panels');
        if (panels) panels.scrollTop = 0;
      }
    });
    document.addEventListener('keydown', (event) => {
      const skuModal = document.querySelector('#tkSkuDetailModal');
      if (skuModal && !skuModal.classList.contains('hidden')) {
        if (event.key === 'Escape') closeTkSkuDetail();
        return;
      }
      const modal = document.querySelector('#tkProductDetailModal');
      if (!modal || modal.classList.contains('hidden')) return;
      if (event.key === 'Escape') closeTkProductDetail();
    });
  }

  /** 打开 TikTok 商品详情：对齐 Shopee 全屏详情格式（标题区 + 左图右指标 + 7 页签）。 */
  function openTkProductDetail(productId) {
    bindTkDetailControls();
    const modal = document.querySelector('#tkProductDetailModal');
    const title = document.querySelector('#tkProductDetailTitle');
    const sub = document.querySelector('#tkProductDetailSub');
    const body = document.querySelector('#tkProductDetailBody');
    if (!modal || !body) return;
    const rows = (currentProductCatalog && currentProductCatalog.rows) || [];
    const row = rows.find(r => String(r.productId) === String(productId));
    if (!row) {
      if (title) title.textContent = '商品详情';
      if (sub) sub.textContent = '';
      body.innerHTML = '<p class="content-meta">未找到该商品快照，请刷新后重试。</p>';
      modal.classList.remove('hidden');
      return;
    }

    const name = row.title || `商品 ${row.productId}`;
    const shopName = tkShopDisplayName();
    const skus = Array.isArray(row.skus) ? row.skus : [];
    const skuCount = Number(row.skuCount) || skus.length;
    const firstSku = (skus[0] && (skus[0].sellerSku || skus[0].skuId)) || '';
    if (title) title.textContent = name;
    if (sub) {
      sub.innerHTML = `${shopName ? `${escapeHtml(shopName)} · ` : ''}商品 ID ${escapeHtml(String(row.productId || ''))}`
        + `${firstSku ? ` · SKU ${escapeHtml(String(firstSku))}系列` : ''} ${tkStatusPill(row.status)}`;
    }

    // ★ 图集：productDetail.main_images 有多张（对齐 Shopee 的 1/N 轮播 + 缩略图网格 + 视频）。
    const imageUrl = /^https?:\/\//i.test(String(row.imageUrl || '')) ? row.imageUrl : '';
    const images = (Array.isArray(row.mainImages) && row.mainImages.length)
      ? row.mainImages
      : (imageUrl ? [{ url: imageUrl, thumbUrl: imageUrl }] : []);
    const video = row.video;
    const videoHtml = video && (video.url || video.coverUrl)
      ? `<a class="product-detail-video" href="${escapeHtml(video.url || video.coverUrl)}" target="_blank" rel="noopener" title="商品视频">
           ${video.coverUrl ? `<img src="${escapeHtml(video.coverUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
           <span>▶ 商品视频${video.format ? ` · ${escapeHtml(video.format.toUpperCase())}` : ''}</span>
         </a>` : '';
    const gallery = images.length ? `
      <div class="product-detail-gallery product-detail-gallery--tk">
        <a class="product-detail-hero" href="${escapeHtml(images[0].url || images[0].thumbUrl || '')}" target="_blank" rel="noopener">
          <img src="${escapeHtml(images[0].url || images[0].thumbUrl || '')}" alt="" referrerpolicy="no-referrer" onerror="this.classList.add('content-thumb--empty');this.removeAttribute('src');">
        </a>
        <div class="product-detail-thumbs">
          ${images.map((img, i) => `<button type="button" class="product-detail-thumb${i === 0 ? ' active' : ''}" data-tk-gallery-index="${i}" data-tk-gallery-url="${escapeHtml(img.url || img.thumbUrl || '')}" title="第 ${i + 1} 张">
            <img src="${escapeHtml(img.thumbUrl || img.url || '')}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentElement.classList.add('hidden');this.removeAttribute('src');">
          </button>`).join('')}
        </div>
        <div class="product-detail-nav">
          <button type="button" class="product-detail-nav-btn" data-tk-gallery-step="-1" aria-label="上一张">◀</button>
          <span data-tk-gallery-counter="0">1 / ${images.length}</span>
          <button type="button" class="product-detail-nav-btn" data-tk-gallery-step="1" aria-label="下一张">▶</button>
        </div>
        ${videoHtml}
      </div>` : `<span class="product-detail-hero content-thumb--empty" style="grid-column:1;grid-row:1"></span>`;

    // ★ 关键指标卡：对齐 Shopee 六项（价格区间/库存合计/商品评分/近7天销量/广告ROAS/规格数量）。
    const priceText = productPriceLabel(row);
    const op = row.orderPerf && typeof row.orderPerf === 'object' ? row.orderPerf : {};
    const snapshotFacts = [
      tkDetailFact('价格区间', priceText),
      tkDetailFact('库存合计', escapeHtml(formatNumber(row.stockTotal))),
      tkDetailFact('商品评分', '<span class="pm-muted">—</span>'),
      tkDetailFact('近7天销量', isMissing(op.last7Units) ? '—' : escapeHtml(formatNumber(op.last7Units))),
      tkDetailFact('广告 ROAS', '<span class="pm-muted">—</span>'),
      tkDetailFact('规格数量', escapeHtml(formatNumber(skuCount))),
    ].join('');
    const detailAlerts = [];
    if (!isMissing(row.stockTotal) && Number(row.stockTotal) === 0) detailAlerts.push('<span class="pm-badge pm-badge--danger">P0 缺货</span>');
    if (row.hasDraft) detailAlerts.push('<span class="pm-badge pm-badge--warning">P1 含草稿</span>');
    if (row.isNotForSale) detailAlerts.push('<span class="pm-badge pm-badge--neutral">停售</span>');
    if (isMissing(op.last7Units) || Number(op.last7Units) === 0) detailAlerts.push('<span class="pm-badge pm-badge--warning">P1 低销量</span>');
    const snapshot = `
      <div class="product-detail-snapshot">
        <div class="product-detail-snapshot-head">
          <div class="product-detail-snapshot-title">关键指标</div>
          <div class="product-detail-snapshot-meta">${tkStatusPill(row.status)}${row.syncedAt ? ` · 同步于 ${escapeHtml(String(row.syncedAt).slice(0, 16).replace('T', ' '))}` : ''}</div>
        </div>
        <div class="product-detail-facts product-detail-facts--snapshot">${snapshotFacts}</div>
        <div class="product-detail-alerts">${detailAlerts.length ? detailAlerts.join('') : '<span class="pm-badge pm-badge--success">暂无显著异常</span>'}</div>
      </div>`;

    // ── 概览页签：基本信息（对齐 Shopee「商品档案完整字段」三列网格） ──────
    const categoryHtml = row.categoryName
      ? escapeHtml(row.categoryName)
      : (row.categoryId ? `类目 ${escapeHtml(String(row.categoryId))}` : '—');
    const chainText = Array.isArray(row.categoryChainsFull) && row.categoryChainsFull.length
      ? escapeHtml(row.categoryChainsFull.map(c => c.localName).filter(Boolean).join(' > ')) : '—';
    const salesRegions = Array.isArray(row.salesRegions) && row.salesRegions.length
      ? escapeHtml(row.salesRegions.join('、')) : '—';
    const productTags = Array.isArray(row.productTags) && row.productTags.length
      ? escapeHtml(row.productTags.join('、')) : '—';
    const weightText = (w) => w && isMissing(w.value) === false
      ? `${escapeHtml(formatNumber(w.value))} ${escapeHtml(String(w.unit || ''))}`.trim() : '—';
    const dimText = (d) => d
      ? `${escapeHtml(formatNumber(d.width))} × ${escapeHtml(formatNumber(d.height))} × ${escapeHtml(formatNumber(d.length))} ${escapeHtml(String(d.unit || ''))}`.trim() : '—';
    const attributesText = (Array.isArray(row.attributes) && row.attributes.length)
      ? row.attributes.map(a => `${escapeHtml(a.name)}：${escapeHtml(a.values.length ? a.values.join('、') : '—')}`).join('<br>') : '—';
    const facts = [
      tkDetailFact('价格区间', priceText),
      tkDetailFact('库存合计', escapeHtml(formatNumber(row.stockTotal))),
      tkDetailFact('规格数量', escapeHtml(formatNumber(skuCount))),
      tkDetailFact('品牌', row.brand ? escapeHtml(row.brand) : '—'),
      tkDetailFact('类目', categoryHtml),
      tkDetailFact('类目路径', chainText),
      tkDetailFact('商品状态', tkStatusPill(row.status)),
      tkDetailFact('审核状态', row.auditStatus ? escapeHtml(String(row.auditStatus)) : '—'),
      tkDetailFact('是否多规格', skuCount > 1 ? '是' : '否'),
      tkDetailFact('是否二手', row.isPreOwned ? '是' : '否'),
      tkDetailFact('货到付款(COD)', row.isCodAllowed ? '支持' : '不支持'),
      tkDetailFact('销售地区', salesRegions),
      tkDetailFact('商品标签', productTags),
      tkDetailFact('销售形式', row.sellingFormat ? escapeHtml(String(row.sellingFormat)) : '—'),
      tkDetailFact('包装重量', weightText(row.packageWeight)),
      tkDetailFact('包装尺寸', dimText(row.packageDimensions)),
      tkDetailFact('尺码表', row.sizeCharts ? `${escapeHtml(formatNumber(row.sizeCharts))} 个` : '—'),
      tkDetailFact('物流保险要求', row.shippingInsuranceRequirement ? escapeHtml(row.shippingInsuranceRequirement) : '—'),
      tkDetailFact('预售支持', row.subscribeInfo && row.subscribeInfo.supportSubscribe ? '是' : '否'),
      tkDetailFact('销量(店铺口径)', isMissing(row.unitsSold) ? '—' : escapeHtml(formatNumber(row.unitsSold))),
      tkDetailFact('GMV(店铺口径)', formatMoney(row.gmvAmount, row.gmvCurrency || op.currency)),
      tkDetailFact('SKU 订单数', isMissing(row.skuOrders) ? '—' : escapeHtml(formatNumber(row.skuOrders))),
      tkDetailFact('创建时间', row.createdAt ? escapeHtml(String(row.createdAt).slice(0, 19).replace('T', ' ')) : '—'),
      tkDetailFact('更新时间', row.updatedAt ? escapeHtml(String(row.updatedAt).slice(0, 19).replace('T', ' ')) : '—'),
      tkDetailFact('同步时间', row.syncedAt ? escapeHtml(String(row.syncedAt).slice(0, 19).replace('T', ' ')) : '—'),
    ].join('');
    const attributesSection = `
      <section class="product-detail-section">
        <h3>商品属性 <span class="content-meta">来自商品详情（productDetail.product_attributes）</span></h3>
        <div class="product-detail-facts product-detail-facts--basic">${tkDetailFact('属性', attributesText)}</div>
      </section>`;
    const overviewSection = `
      <section class="product-detail-section">
        <h3>基本信息 <span class="content-meta">商品档案完整字段（Product Basic + productDetail）</span></h3>
        <div class="product-detail-facts product-detail-facts--basic">${facts}</div>
      </section>${attributesSection}`;

    // ── 经营表现页签：订单明细口径 + 店铺 SKU 表现口径 ─────────────────────
    const perfFacts = [
      tkDetailFact('近7天销量（件）', isMissing(op.last7Units) ? '—' : escapeHtml(formatNumber(op.last7Units))),
      tkDetailFact('近7天订单数', isMissing(op.last7Orders) ? '—' : escapeHtml(formatNumber(op.last7Orders))),
      tkDetailFact('近7天销售额', isMissing(op.last7Revenue) ? '—' : formatMoney(op.last7Revenue, op.currency || row.currency)),
      tkDetailFact('累计销量（件）', isMissing(op.units) ? '—' : escapeHtml(formatNumber(op.units))),
      tkDetailFact('累计订单数', isMissing(op.orders) ? '—' : escapeHtml(formatNumber(op.orders))),
      tkDetailFact('累计销售额', isMissing(op.revenue) ? '—' : formatMoney(op.revenue, op.currency || row.currency)),
      tkDetailFact('累计折扣金额', isMissing(op.discount) ? '—' : formatMoney(op.discount, op.currency || row.currency)),
      tkDetailFact('最后下单日期', op.lastOrderDate ? escapeHtml(String(op.lastOrderDate).slice(0, 10)) : '—'),
      tkDetailFact('店铺口径销量', isMissing(row.unitsSold) ? '—' : escapeHtml(formatNumber(row.unitsSold))),
      tkDetailFact('店铺口径 GMV', formatMoney(row.gmvAmount, row.gmvCurrency)),
      tkDetailFact('SKU 订单数', isMissing(row.skuOrders) ? '—' : escapeHtml(formatNumber(row.skuOrders))),
      tkDetailFact('浏览量', '<span class="pm-muted">—</span>'),
    ].join('');
    const performanceSection = `
      <section class="product-detail-section">
        <h3>经营表现 <span class="content-meta">近7天窗口按订单日期；累计口径来自 tiktok_order_items 明细聚合</span></h3>
        <div class="product-detail-facts">${perfFacts}</div>
        <p class="content-meta" style="margin-top:8px">订单明细口径与 shopSkuPerformance 店铺口径分开列示，不混加；TikTok 商品接口不返回点击数、浏览量、加购、转化率等漏斗指标，故显示「—」。</p>
      </section>`;

    // ── 广告投放页签：TikTok 广告数据为广告主/活动级，无商品级归因 ────────
    const adsSection = `
      <section class="product-detail-section">
        <h3>广告投放 <span class="content-meta">商品级广告指标</span></h3>
        <div class="product-detail-facts">
          ${tkDetailFact('花费', '<span class="pm-muted">—</span>')}
          ${tkDetailFact('GMV', '<span class="pm-muted">—</span>')}
          ${tkDetailFact('ROAS', '<span class="pm-muted">—</span>')}
          ${tkDetailFact('点击数', '<span class="pm-muted">—</span>')}
        </div>
        <p class="content-meta" style="margin-top:8px">TikTok Marketing API 返回的是广告主 / 广告活动 / 广告组级别的整合报表（tiktok_ads_daily、tiktok_ads_campaign_daily），<b>没有商品级广告归因字段</b>，无法把花费与 ROAS 落到单个商品，因此不做估算、不混加。</p>
      </section>`;

    // ── 营销活动页签：从商品级促销 + SKU promotions 汇总活动 ─────────────
    const activityMap = new Map();
    if (row.activityType || row.activityBegin || row.activityEnd) {
      const key = `${row.activityType || ''}|${row.activityBegin || ''}|${row.activityEnd || ''}`;
      activityMap.set(key, {
        title: row.promoTitle || '商品活动',
        type: row.activityType,
        status: row.activityStatus,
        begin: row.activityBegin,
        end: row.activityEnd,
        price: row.promoPrice,
        currency: row.promoCurrency,
        discount: row.promoDiscount,
        scope: '商品级',
      });
    }
    skus.forEach((sku) => (sku.promotions || []).forEach((p) => {
      const key = `${p.activityType || ''}|${p.activityBegin || ''}|${p.activityEnd || ''}|${p.title || ''}`;
      if (!activityMap.has(key)) {
        activityMap.set(key, {
          title: p.title || 'SKU 活动', type: p.activityType, status: p.activityStatus,
          begin: p.activityBegin, end: p.activityEnd, price: p.promoPrice,
          currency: p.promoCurrency, discount: p.discount, scope: `SKU ${sku.sellerSku || sku.skuId || ''}`,
        });
      }
    }));
    const activities = [...activityMap.values()];
    const activityRows = activities.length
      ? activities.map(a => `<tr>
          <td>${escapeHtml(a.title || '—')}<small class="pm-muted">${escapeHtml(a.scope)}</small></td>
          <td>${escapeHtml(a.type ? tkActivityTypeLabel(a.type) : '—')}</td>
          <td>${escapeHtml(a.status || '—')}</td>
          <td class="pm-num">${isMissing(a.price) ? '—' : formatMoney(a.price, a.currency || row.currency)}${Number(a.discount) > 0 ? `<small class="pm-muted">-${escapeHtml(formatNumber(a.discount))}%</small>` : ''}</td>
          <td>${escapeHtml(day(a.begin) || '—')}</td>
          <td>${escapeHtml(day(a.end) || '—')}</td>
        </tr>`).join('')
      : '<tr><td colspan="6" class="empty">该商品暂无已入库的促销活动数据。</td></tr>';
    const campaignSection = `
      <section class="product-detail-section">
        <h3>营销活动 <span class="content-meta">${escapeHtml(formatNumber(activities.length))} 个活动 · 来自 promotionActivities / promotionActivityDetail</span></h3>
        <div class="table-wrap content-table-wrap product-detail-table-wrap">
          <table class="content-table pm-table product-detail-sku-table">
            <thead><tr><th>活动</th><th>类型</th><th>状态</th><th>促销价</th><th>开始时间</th><th>结束时间</th></tr></thead>
            <tbody>${activityRows}</tbody>
          </table>
        </div>
      </section>`;

    // ── 联盟推广页签：TK 无商品级联盟计划 ────────────────────────────────
    const affiliateSection = `
      <section class="product-detail-section">
        <h3>联盟推广 <span class="content-meta">联盟公开计划</span></h3>
        <p class="content-meta">TikTok Shop 开放平台已入库的数据集里没有商品级联盟公开计划（open campaign）接口，达人 / 联盟商品维度数据当前为空，因此不展示活动 ID、佣金率与起止时间。</p>
      </section>`;

    // ── 规格与内容页签：规格与价格表 + 商品描述 + 描述图 ──────────────────
    const skuRowsHtml = skus.length
      ? skus.map((sku) => {
          const specText = (sku.salesAttributes || []).length
            ? sku.salesAttributes.map(a => [a.name, a.valueName].filter(Boolean).join(': ')).join(' / ')
            : '默认规格';
          const promos = sku.promotions || [];
          const promoText = promos.length
            ? promos.map(p => `${escapeHtml(tkActivityTypeLabel(p.activityType))}${!isMissing(p.promoPrice) ? ` ${formatMoney(p.promoPrice, p.promoCurrency || sku.currency)}` : ''}${Number(p.discount) > 0 ? ` (-${escapeHtml(formatNumber(p.discount))}%)` : ''}`).join('<br>')
            : '—';
          const activityEnd = promos.find(p => p.activityEnd);
          const currency = sku.currency && sku.currency !== 'UNKNOWN' ? ` ${escapeHtml(String(sku.currency))}` : '';
          const priceVal = isMissing(sku.price) ? '—' : `${formatNumber(sku.price)}${currency}`;
          return `<tr>
            <td>${escapeHtml(specText)}</td>
            <td>${escapeHtml(String(sku.sellerSku || sku.skuId || '—'))}<small class="pm-muted">${escapeHtml(String(sku.skuId || ''))}</small></td>
            <td>${escapeHtml(sku.status || '—')}</td>
            <td>${promoText}</td>
            <td>${row.subscribeInfo && row.subscribeInfo.supportSubscribe ? '是' : '否'}</td>
            <td class="pm-num">${priceVal}</td>
            <td class="pm-num">${!isMissing(sku.taxExclusivePrice) ? `${formatNumber(sku.taxExclusivePrice)}${currency}` : '—'}</td>
            <td>${activityEnd ? escapeHtml(day(activityEnd.activityEnd) || '—') : '—'}</td>
            <td class="pm-num">${isMissing(sku.stock) ? '—' : formatNumber(sku.stock)}</td>
            <td>${sku.skuDimensions ? escapeHtml(dimText(sku.skuDimensions)) : '—'}</td>
            <td>${sku.skuWeight ? escapeHtml(weightText(sku.skuWeight)) : '—'}</td>
            <td>${sku.globalListingPolicy && sku.globalListingPolicy.inventoryType ? escapeHtml(sku.globalListingPolicy.inventoryType) : '—'}</td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="12" class="empty">暂无规格数据。</td></tr>';
    const specsTableSection = `
      <section class="product-detail-section">
        <h3>规格与价格 <span class="content-meta">${escapeHtml(formatNumber(skuCount))} 个规格</span></h3>
        <div class="table-wrap content-table-wrap product-detail-table-wrap">
          <table class="content-table pm-table product-detail-sku-table">
            <thead><tr><th>规格</th><th>SKU</th><th>状态</th><th>促销</th><th>预购</th><th>现价</th><th>原价划线</th><th>活动到期</th><th>库存</th><th>尺寸</th><th>重量</th><th>履约计划</th></tr></thead>
            <tbody>${skuRowsHtml}</tbody>
          </table>
        </div>
      </section>`;
    const desc = row.description && typeof row.description === 'object' ? row.description : { text: '', images: [] };
    const descImagesHtml = (desc.images || []).length
      ? `<div class="product-detail-desc-images">${desc.images.map(u => `<a href="${escapeHtml(u)}" target="_blank" rel="noopener"><img src="${escapeHtml(u)}" alt="" loading="lazy" referrerpolicy="no-referrer"></a>`).join('')}</div>` : '';
    const descSection = (desc.text || (desc.images || []).length) ? `
      <section class="product-detail-section">
        <h3>商品描述 <span class="content-meta">${escapeHtml(formatNumber((desc.images || []).length))} 张图 · 来自 productDetail.description</span></h3>
        ${desc.text ? `<p class="product-detail-desc-text">${escapeHtml(desc.text)}</p>` : ''}
        ${descImagesHtml}
      </section>` : '';
    const specsSection = specsTableSection + descSection;

    // ── 商品评价页签：TK 商品接口不返回评分/评价 ──────────────────────────
    const reviewsSection = `
      <section class="product-detail-section">
        <h3>商品评价 <span class="content-meta">官方商品评价数据</span></h3>
        <div class="product-detail-facts">
          ${tkDetailFact('平均评分', '<span class="pm-muted">—</span>')}
          ${tkDetailFact('评价总数', '<span class="pm-muted">—</span>')}
        </div>
        <p class="content-meta" style="margin-top:8px">TikTok Shop 开放平台的商品接口（Product Basic / productDetail）不返回商品级平均评分与评价总数，已入库数据集里也没有商品评价接口，故显示「—」，不做第三方估算。</p>
      </section>`;

    const detailTabs = [
      { id: 'overview', label: '概览', html: overviewSection },
      { id: 'performance', label: '经营表现', html: performanceSection },
      { id: 'ads', label: '广告投放', html: adsSection },
      { id: 'campaigns', label: '营销活动', count: activities.length || null, html: campaignSection },
      { id: 'affiliate', label: '联盟推广', html: affiliateSection },
      { id: 'specs', label: '规格与内容', count: skuCount, html: specsSection },
      { id: 'reviews', label: '商品评价', html: reviewsSection },
    ];
    const activeTabId = 'overview';
    const detailTabsNav = `
      <div class="content-tabs product-detail-tabs" role="tablist">
        ${detailTabs.map(tab => `<button type="button" role="tab" class="content-tab${tab.id === activeTabId ? ' active' : ''}" aria-selected="${tab.id === activeTabId}" data-tk-detail-tab="${tab.id}">${escapeHtml(tab.label)}${tab.count ? `<span class="product-detail-tab-count">${escapeHtml(formatNumber(tab.count))}</span>` : ''}</button>`).join('')}
      </div>`;
    const detailPanels = detailTabs.map(tab => `
      <div class="product-detail-tab-panel" role="tabpanel" data-tk-detail-panel="${tab.id}"${tab.id === activeTabId ? '' : ' hidden'}>${tab.html}</div>`).join('');

    body.innerHTML = `
      <div class="product-detail-overview-shell">
        ${gallery}
        ${snapshot}
      </div>
      ${detailTabsNav}
      <div class="product-detail-tab-panels">${detailPanels}</div>
      <p class="content-meta product-detail-foot">数据来自已入库的 TikTok 商品档案（productDetail / promotionActivityDetail / tiktok_order_items）${row.syncedAt ? ` · 同步于 ${escapeHtml(String(row.syncedAt).slice(0, 16).replace('T', ' '))}` : ''} · 不实时调平台接口</p>
    `;
    modal.classList.remove('hidden');
  }

  function closeTkProductDetail() {
    const modal = document.querySelector('#tkProductDetailModal');
    if (modal) modal.classList.add('hidden');
  }

  /** 关闭 TikTok SKU 明细弹窗。 */
  function closeTkSkuDetail() {
    const modal = document.querySelector('#tkSkuDetailModal');
    if (modal) modal.classList.add('hidden');
  }

  /** 活动类型中文名。 */
  function tkActivityTypeLabel(type) {
    const map = {
      FLASHSALE: '限时秒杀',
      FIXED_PRICE: '固定价',
      DIRECT_DISCOUNT: '直接折扣',
      SALE: '促销',
    };
    return map[String(type || '').toUpperCase()] || String(type || '活动');
  }

  /** 打开 TikTok SKU 明细弹窗：列出每个 SKU 的编码、原价、促销价、活动起止时间、库存。 */
  function openTkSkuDetail(productId) {
    bindTkDetailControls();
    const modal = document.querySelector('#tkSkuDetailModal');
    const title = document.querySelector('#tkSkuDetailTitle');
    const sub = document.querySelector('#tkSkuDetailSub');
    const body = document.querySelector('#tkSkuDetailBody');
    if (!modal || !body) return;
    const rows = (currentProductCatalog && currentProductCatalog.rows) || [];
    const row = rows.find(r => String(r.productId) === String(productId));
    if (!row) {
      if (title) title.textContent = 'SKU 明细';
      if (sub) sub.textContent = '';
      body.innerHTML = '<p class="content-meta">未找到该商品快照，请刷新后重试。</p>';
      modal.classList.remove('hidden');
      return;
    }

    const name = row.title || `商品 ${row.productId}`;
    if (title) title.textContent = `SKU 明细 · ${name}`;
    if (sub) sub.textContent = `商品 ID ${String(row.productId || '')}`;

    const skus = Array.isArray(row.skus) ? row.skus : [];
    if (!skus.length) {
      body.innerHTML = '<p class="content-meta">该商品暂无 SKU 数据。</p>';
      modal.classList.remove('hidden');
      return;
    }

    // 每个 SKU 一行：编码 + 原价 + 促销价（含活动标签）+ 活动起止时间 + 库存。
    // ★ 商品级促销（product_level=PRODUCT）：促销价挂在商品层，products[].skus[] 为空，
    //   SKU 无独立 promotions，但商品有 row.promoPrice。此时回退到商品级促销价，
    //   让每个 SKU 都展示统一的促销价与活动区间，而不是显示「—」。
    const productPromo = (!isMissing(row.promoPrice) || row.activityBegin || row.activityEnd)
      ? {
          promoPrice: row.promoPrice,
          promoCurrency: row.promoCurrency,
          discount: row.promoDiscount,
          activityType: row.activityType,
          activityStatus: row.activityStatus,
          activityBegin: row.activityBegin,
          activityEnd: row.activityEnd,
        }
      : null;

    const lines = skus.map((sku) => {
      const code = escapeHtml(sku.sellerSku || sku.skuId || '未命名 SKU');
      const original = isMissing(sku.price)
        ? '<span class="pm-muted">—</span>'
        : `<b>${fxMoneyHtml(sku.price, sku.currency || row.currency, sku.priceCny)}</b>`;

      // 促销价：优先取该 SKU 的活动促销价；SKU 无独立活动时回退到商品级促销价。
      const promotions = Array.isArray(sku.promotions) && sku.promotions.length
        ? sku.promotions
        : (productPromo ? [productPromo] : []);
      let promoHtml;
      if (!promotions.length) {
        promoHtml = '<span class="pm-muted">—</span>';
      } else {
        promoHtml = promotions.map((p) => {
          const promoPrice = isMissing(p.promoPrice)
            ? '<span class="pm-muted">—</span>'
            : `<b>${fxMoneyHtml(p.promoPrice, p.promoCurrency || row.currency, null)}</b>`;
          const off = Number(p.discount);
          const discountTag = Number.isFinite(off) && off > 0
            ? `<small class="pm-muted">-${off}%</small>`
            : '';
          const typeTag = p.activityType
            ? `<span class="pm-badge pm-badge--neutral">${escapeHtml(tkActivityTypeLabel(p.activityType))}</span>`
            : '';
          const period = (p.activityBegin || p.activityEnd)
            ? `<small>${escapeHtml(day(p.activityBegin) || '—')} ~ ${escapeHtml(day(p.activityEnd) || '—')}</small>`
            : '<small class="pm-muted">起止时间 —</small>';
          return `<div class="pm-sku-promo-line">${typeTag}${promoPrice}${discountTag}${period}</div>`;
        }).join('');
      }

      // 活动起止时间：合并该 SKU 所有活动的起止区间（无则回退商品级区间，再否则「—」）。
      const periodText = promotions.length
        ? promotions.map(p => `${escapeHtml(day(p.activityBegin) || '—')}~${escapeHtml(day(p.activityEnd) || '—')}`).join('；')
        : '—';

      const stock = isMissing(sku.stock)
        ? '<span class="pm-muted">—</span>'
        : `<span>${escapeHtml(formatNumber(sku.stock))}</span>`;

      return `<tr class="pm-sku-row">
        <td class="pm-sku-row-code"><strong>${code}</strong>${sku.skuId ? `<small class="mono">SKU ID ${escapeHtml(String(sku.skuId))}</small>` : ''}</td>
        <td class="pm-num">${original}</td>
        <td class="pm-sku-row-promo">${promoHtml}</td>
        <td class="pm-sku-row-period">${periodText}</td>
        <td class="pm-num">${stock}</td>
      </tr>`;
    }).join('');

    body.innerHTML = `
      <div class="pm-sku-detail-table-wrap">
        <table class="pm-sku-detail-table">
          <thead>
            <tr>
              <th>SKU / 规格</th>
              <th class="num">原价</th>
              <th>促销价</th>
              <th>活动起止时间</th>
              <th class="num">库存</th>
            </tr>
          </thead>
          <tbody>${lines}</tbody>
        </table>
      </div>
      <p class="content-meta">促销价与活动起止时间来自 TikTok 活动详情。商品级活动（统一促销价）会应用到所有 SKU；仅当商品未参加任何活动时显示「—」。</p>`;

    modal.classList.remove('hidden');
  }

  /** 切换页签（items | shops | discounts | risks）。 */
  function setTkPmTab(tab) {
    tkPmTab = tab;
    document.querySelectorAll('[data-tk-pm-tab]').forEach(btn => {
      const active = btn.dataset.tkPmTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('[data-tk-pm-panel]').forEach(panel => {
      const show = panel.dataset.tkPmPanel === tab;
      panel.classList.toggle('hidden', !show);
    });
    // 快捷筛选栏只在「商品明细」页签显示。
    const quickbar = document.querySelector('.pm-quickbar[data-tk-pm-panel="items"]');
    if (quickbar) quickbar.classList.toggle('hidden', tab !== 'items');
    if (tab === 'shops') {
      if (typeof window.loadTikTokShopSummary === 'function') window.loadTikTokShopSummary();
    } else if (tab === 'risks') {
      renderTkRisk();
    }
  }

  /** 按店铺看：聚合多店铺商品统计（由 app.js 遍历各店 catalog 后传入）。 */
  function renderTkShopSummary(shopRows) {
    const head = document.querySelector('#tkPmShopHead');
    const body = document.querySelector('#tkPmShopBody');
    const meta = document.querySelector('#tkPmShopMeta');
    if (!head || !body) return;
    const rows = Array.isArray(shopRows) ? shopRows : [];
    head.innerHTML = `<tr>
      <th scope="col">国家</th>
      <th scope="col">店铺</th>
      <th scope="col" class="pm-num">商品</th>
      <th scope="col" class="pm-num">在售</th>
      <th scope="col" class="pm-num">草稿</th>
      <th scope="col" class="pm-num">SKU</th>
      <th scope="col" class="pm-num">库存</th>
      <th scope="col" class="pm-num">缺货</th>
      <th scope="col">同步状态</th>
    </tr>`;
    if (meta) meta.textContent = rows.length ? `${rows.length} 家店铺` : '';
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="9" class="empty">还没有接入的 TikTok 店铺。</td></tr>';
      return;
    }
    body.innerHTML = rows.map(shop => {
      const country = shop.countryName ? escapeHtml(shop.countryName) : (shop.countryCode ? escapeHtml(shop.countryCode) : '—');
      const shopId = shop.shopId ? escapeHtml(String(shop.shopId)) : '—';
      const typeLabel = shop.shopTypeLabel ? escapeHtml(shop.shopTypeLabel) : '';
      const oos = Number(shop.outOfStock) || 0;
      const oosCell = oos > 0
        ? `<span class="pm-shop-oos pm-text-danger">${escapeHtml(formatNumber(oos))}</span>`
        : '<span class="pm-muted">0</span>';
      const synced = shop.lastSyncedAt ? formatDate(shop.lastSyncedAt) : '';
      const syncCell = synced
        ? `<span class="pm-sync"><span class="pm-badge pm-badge--success">正常</span><i>${escapeHtml(synced)}</i></span>`
        : '<span class="pm-sync"><span class="pm-badge pm-badge--warning">未同步</span></span>';
      return `<tr class="tk-shop-row" data-tk-shop="${escapeHtml(String(shop.shopId || ''))}">
        <td>${country}</td>
        <td><b>${shopId}</b>${typeLabel ? `<small>${typeLabel}</small>` : ''}</td>
        <td class="pm-num">${escapeHtml(formatNumber(shop.total))}</td>
        <td class="pm-num">${escapeHtml(formatNumber(shop.active))}</td>
        <td class="pm-num">${escapeHtml(formatNumber(shop.draft))}</td>
        <td class="pm-num">${escapeHtml(formatNumber(shop.skuTotal))}</td>
        <td class="pm-num">${escapeHtml(formatNumber(shop.stockTotal))}</td>
        <td class="pm-num">${oosCell}</td>
        <td>${syncCell}</td>
      </tr>`;
    }).join('');
  }

  /** 风险诊断：基于当前店铺商品快照做简单风险（缺货 / 草稿滞留 / 卖家停售）。 */
  function renderTkRisk() {
    const summaryHost = document.querySelector('#tkPmRiskSummary');
    const head = document.querySelector('#tkPmRiskHead');
    const body = document.querySelector('#tkPmRiskBody');
    const notice = document.querySelector('#tkPmRiskNotice');
    if (!head || !body) return;
    const rows = (currentProductCatalog && currentProductCatalog.rows) || [];
    if (!rows.length) {
      if (summaryHost) { summaryHost.innerHTML = ''; summaryHost.classList.add('hidden'); }
      if (notice) { notice.classList.add('hidden'); }
      head.innerHTML = '';
      body.innerHTML = '<tr><td colspan="4" class="empty">还没有商品快照，无法诊断。</td></tr>';
      return;
    }
    const risks = [];
    for (const row of rows) {
      const status = String(row.status || '').toUpperCase();
      if (isMissing(row.stockTotal) || Number(row.stockTotal) === 0) {
        risks.push({ level: 'P0', type: '缺货', title: row.title || `商品 ${row.productId}`, productId: row.productId, detail: '库存为 0 或未同步，访客将无法下单。' });
      } else if (status === 'DRAFT' || row.hasDraft) {
        risks.push({ level: 'P1', type: '草稿滞留', title: row.title || `商品 ${row.productId}`, productId: row.productId, detail: '商品停留在草稿状态，未在售，无法产生订单。' });
      } else if (status === 'SELLER_DEACTIVATED' || row.isNotForSale) {
        risks.push({ level: 'P1', type: '卖家停售', title: row.title || `商品 ${row.productId}`, productId: row.productId, detail: '商品已被停售，需在 TikTok 卖家中心确认原因。' });
      }
    }
    const counts = { P0: risks.filter(r => r.level === 'P0').length, P1: risks.filter(r => r.level === 'P1').length };
    if (summaryHost) {
      if (risks.length) {
        summaryHost.innerHTML = kpiCardsHtml([
          { label: '风险项', value: formatNumber(risks.length), hint: '缺货 / 草稿 / 停售' },
          { label: 'P0 缺货', value: formatNumber(counts.P0), hint: '库存为 0 或未同步' },
          { label: 'P1 隐患', value: formatNumber(counts.P1), hint: '草稿滞留 / 卖家停售' },
        ]);
        summaryHost.classList.remove('hidden');
      } else {
        summaryHost.innerHTML = '';
        summaryHost.classList.add('hidden');
      }
    }
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice">'
        + '<strong>风险诊断基于 TikTok 商品接口快照。</strong>'
        + '<span>与 Shopee 的折扣毛利 / 低分评价等模型不同，TikTok 侧只做缺货、草稿滞留与卖家停售三项事实检查；建议动作需人工复核。</span></div>';
      notice.classList.remove('hidden');
    }
    head.innerHTML = `<tr>
      <th scope="col">级别</th>
      <th scope="col">类型</th>
      <th scope="col">商品</th>
      <th scope="col">说明</th>
    </tr>`;
    if (!risks.length) {
      body.innerHTML = '<tr><td colspan="4" class="empty">未发现缺货、草稿滞留或卖家停售风险。</td></tr>';
      return;
    }
    const tone = (level) => (level === 'P0' ? 'danger' : 'warn');
    body.innerHTML = risks.map(r => `<tr class="pm-row">
      <td><span class="pm-risk-badge pm-risk-badge--${tone(r.level)}">${escapeHtml(r.level)}</span></td>
      <td class="pm-muted">${escapeHtml(r.type)}</td>
      <td class="pm-item-cell"><span class="pm-item-name">${escapeHtml(r.title)}</span><span class="pm-item-meta">#${escapeHtml(r.productId || '')}</span></td>
      <td class="pm-muted">${escapeHtml(r.detail)}</td>
    </tr>`).join('');
  }

  /** 快捷筛选切换。 */
  function setTkQuick(key) {
    tkQuick = tkQuick === key ? '' : key;
    tkPmPage = 1;
    applyProductCatalogFilter();
  }

  /** 类目筛选。 */
  function setTkCategoryFilter(id) {
    tkCategoryFilter = id || '';
    tkPmPage = 1;
    applyProductCatalogFilter();
  }

  /** 状态筛选（下拉）。 */
  function setTkStatusFilter(status) {
    tkStatusFilter = status || '';
    tkPmPage = 1;
    applyProductCatalogFilter();
  }

  /** 分页。 */
  function setTkPmPage(page) {
    tkPmPage = page;
    applyProductCatalogFilter();
  }
  function setTkPmPageSize(size) {
    tkPmPageSize = Number(size) || 20;
    tkPmPage = 1;
    applyProductCatalogFilter();
  }
  function tkPmPrev() { setTkPmPage(Math.max(1, tkPmPage - 1)); }
  function tkPmNext() { setTkPmPage(tkPmPage + 1); }
  function tkSelectedAdd(id) { tkSelected.add(String(id)); }
  function tkSelectedDel(id) { tkSelected.delete(String(id)); }

  /** 批量选择同步。 */
  function syncTkSelection() {
    const selectedCount = document.querySelector('#tkPmSelectedCount');
    if (selectedCount) selectedCount.textContent = `已选 ${tkSelected.size} 项`;
    const checkAll = document.querySelector('#tkPmHeadCheckAll');
    if (checkAll) {
      const pageChecks = Array.from(document.querySelectorAll('.tk-pm-row-check'));
      checkAll.checked = pageChecks.length > 0 && pageChecks.every(c => c.checked);
    }
  }
  function toggleTkSelectAll(checked) {
    document.querySelectorAll('.tk-pm-row-check').forEach(c => {
      const id = c.dataset.tkItem;
      if (checked) tkSelected.add(id); else tkSelected.delete(id);
      c.checked = checked;
    });
    applyProductCatalogFilter();
    syncTkSelection();
  }
  function runTkBulk(action) {
    if (action === 'export') {
      if (!currentProductCatalogRows || !currentProductCatalogRows.length) return;
      const rows = currentProductCatalogRows.filter(r => tkSelected.has(String(r.productId)));
      const target = rows.length ? rows : currentProductCatalogRows;
      const head = ['商品名称', '商品ID', '状态', '最低价', '最高价', '币种', 'SKU数', '库存合计', '更新时间'];
      const lines = [head.join(',')];
      for (const row of target) {
        lines.push([
          row.title || '', row.productId || '', productStatusLabel(row.status),
          isMissing(row.priceMin) ? '' : String(row.priceMin),
          isMissing(row.priceMax) ? '' : String(row.priceMax),
          row.currency || '', isMissing(row.skuCount) ? '' : String(row.skuCount),
          isMissing(row.stockTotal) ? '' : String(row.stockTotal),
          formatDate(row.updatedAt),
        ].map(c => `"${String(c).replaceAll('"', '""')}"`).join(','));
      }
      const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `tiktok-products-selected-${formatDate(new Date().toISOString())}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } else if (action === 'copy') {
      const ids = currentProductCatalogRows
        ? currentProductCatalogRows.filter(r => tkSelected.has(String(r.productId))).map(r => r.productId)
        : [];
      if (ids.length) {
        navigator.clipboard?.writeText(ids.join('\n')).catch(() => {});
      }
    }
  }


  function cellText(el) {
    return String((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
  }
  function csvLine(cells) {
    return cells.map(cell => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(',');
  }
  function downloadCsv(filename, lines) {
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
  function dateStamp() {
    return formatDate(new Date().toISOString());
  }
  function exportDomTable(headId, bodyId, filename) {
    const headRows = Array.from(document.querySelectorAll(`#${headId} tr`))
      .map(tr => Array.from(tr.querySelectorAll('th,td')).map(cellText));
    const bodyRows = Array.from(document.querySelectorAll(`#${bodyId} tr`))
      .filter(tr => !tr.querySelector('td.empty') && !tr.querySelector('.tk-table-state'))
      .map(tr => Array.from(tr.querySelectorAll('th,td')).map(cellText));
    if (!bodyRows.length) return false;
    const lines = headRows.length ? headRows.map(csvLine) : [];
    for (const row of bodyRows) lines.push(csvLine(row));
    downloadCsv(filename, lines);
    return true;
  }
  function exportDomSignals(hostIds, filename) {
    const rows = [['类型', '归类', '标题', '说明', '落地动作']];
    for (const id of hostIds) {
      const host = document.querySelector('#' + id);
      if (!host) continue;
      for (const article of host.querySelectorAll('.tiktok-signal')) {
        rows.push([
          cellText(article.querySelector('.tiktok-signal-kind')),
          /ai-suggestion/.test(article.className) ? 'AI 推测建议' : '数据事实',
          cellText(article.querySelector('.tiktok-signal-title, header h3, header h4, header strong')),
          cellText(article.querySelector('.tiktok-signal-detail')),
          cellText(article.querySelector('.tiktok-signal-action')),
        ]);
      }
    }
    if (rows.length <= 1) return false;
    downloadCsv(filename, rows.map(csvLine));
    return true;
  }
  function exportDomTables(containerId, filename) {
    const host = document.querySelector('#' + containerId);
    if (!host) return false;
    const tables = Array.from(host.querySelectorAll('table'));
    if (!tables.length) return false;
    const lines = [];
    for (const table of tables) {
      const caption = cellText(table.closest('.panel')?.querySelector('h3,h4,.tiktok-ads-sub'));
      if (caption) lines.push(csvLine([caption]));
      for (const tr of table.querySelectorAll('tr')) {
        const cells = Array.from(tr.querySelectorAll('th,td')).map(cellText);
        if (cells.length) lines.push(csvLine(cells));
      }
      lines.push('');
    }
    downloadCsv(filename, lines);
    return true;
  }
  function setTableState(tbodyId, kind, message, retry) {
    const host = document.querySelector('#' + tbodyId);
    if (!host) return;
    if (kind === 'loading') {
      host.innerHTML = '<tr><td class="tk-table-state" colspan="20">'
        + '<div class="tk-skeleton-line"></div><div class="tk-skeleton-line"></div><div class="tk-skeleton-line"></div>'
        + `<div>${escapeHtml(message || '读取中…')}</div></td></tr>`;
    } else if (kind === 'error') {
      host.innerHTML = `<tr><td class="tk-table-state error" colspan="20"><div>${escapeHtml(message || '读取失败。')}</div>`
        + (typeof retry === 'function' ? '<button class="ghost tk-retry-btn" type="button">重试</button>' : '')
        + '</td></tr>';
      if (typeof retry === 'function') {
        const btn = host.querySelector('.tk-retry-btn');
        if (btn) btn.addEventListener('click', retry);
      }
    } else {
      host.innerHTML = `<tr><td class="empty" colspan="20">${escapeHtml(message || '暂无数据。')}</td></tr>`;
    }
    host.classList.remove('hidden');
  }
  const exportAdsCsv = () => exportDomTable('tiktokAdsHead', 'tiktokAdsBody', `tiktok-ads-${dateStamp()}.csv`);
  const exportLiveCsv = () => exportDomTable('tiktokLiveHead', 'tiktokLiveBody', `tiktok-live-${dateStamp()}.csv`);
  const exportStoreDiagnosisCsv = () => exportDomSignals(['tiktokStoreSignals'], `tiktok-store-diagnosis-${dateStamp()}.csv`);
  const exportAdsDiagnosisCsv = () => exportDomSignals(['tiktokAdsDiagnosisSignals'], `tiktok-ads-diagnosis-${dateStamp()}.csv`);
  const exportAdsDetailsCsv = () => exportDomTables('tiktokAdsDetailsBody', `tiktok-ads-details-${dateStamp()}.csv`);
  const exportHealthCsv = () => exportDomTable('tiktokHealthHead', 'tiktokHealthBody', `tiktok-health-${dateStamp()}.csv`);
  const exportCreatorsCsv = () => exportDomTable('tiktokCreatorsHead', 'tiktokCreatorsBody', `tiktok-creators-${dateStamp()}.csv`);

  window.TikTokUI = { render, renderDiagnosis, renderAds, renderAdsDiagnosis, renderAdsDetails, renderHealth, renderCreators, renderLive, renderFunnel, exportCsv, exportFunnelCsv, renderOrders, exportOrdersCsv, openTikTokOrderDetail, renderTikTokOrderDetailEnriched, renderProductCatalog, applyProductCatalogFilter, exportProductCatalogCsv, setTableState, exportAdsCsv, exportLiveCsv, exportStoreDiagnosisCsv, exportAdsDiagnosisCsv, exportAdsDetailsCsv, exportHealthCsv, exportCreatorsCsv, setTkViewMode, setTkStatusFilter, setTkPmTab, renderTkShopSummary, renderTkRisk, setTkQuick, setTkCategoryFilter, setTkPmPage, setTkPmPageSize, tkPmPrev, tkPmNext, tkSelectedAdd, tkSelectedDel, syncTkSelection, toggleTkSelectAll, runTkBulk, openTkProductDetail, closeTkProductDetail, openTkSkuDetail, closeTkSkuDetail };
})();
