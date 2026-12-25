'use strict';

/**
 * 店铺健康监控大盘（数据概览）。
 *
 * 与「授权与店铺」共用 B 端浅色后台规范：可点击状态卡、快捷告警、视图切换、
 * 批量操作、已存视图。所有说明文字收进 tooltip / 可关闭口径浮标，表格只留异常。
 *
 * 风险分级：
 *   P0 高危（迟发率 / 未履约率 / 违规处罚扣分）→ 红色
 *   P1 重要（取消率 / 退货退款率）              → 橙色
 *   P2 一般（客服满意率 / 响应率 / 发货准备时长）→ 黄色
 * 达标项统一灰字弱化，不再铺满绿色对勾。
 */

(function () {
  const STORE_KEY = 'shopee-health-dashboard-v1';
  const SAVED_VIEWS_KEY = 'shopee-health-saved-views-v1';
  const ALERTS_SUBSCRIBED_KEY = 'shopee-health-alert-subscriptions-v1';

  const MEASURE_RISK = {
    shopRating: 'P0',
    lateShipmentRate: 'P0',
    nonFulfillmentRate: 'P0',
    cancellationRate: 'P1',
    returnRefundRate: 'P1',
    csatRate: 'P2',
    responseRate: 'P2',
    preparationTime: 'P2',
  };
  const RISK_LABEL = { P0: 'P0 高危', P1: 'P1 重要', P2: 'P2 一般' };
  const RULE_TEXT = {
    shopRating: 'Shopee 店铺评分低于 4.50 影响搜索权重与活动报名资格。',
    lateShipmentRate: '迟发率 ≥ 10% 触发平台红线，有罚分与关店风险。',
    nonFulfillmentRate: '未履约率 ≥ 10% 触发平台红线，有罚分与关店风险。',
    cancellationRate: '取消率 ≥ 5% 影响店铺流量权重。',
    returnRefundRate: '退货退款率 ≥ 5% 影响流量权重与商品排名。',
    csatRate: '客服满意率 < 70% 影响服务考核。',
    responseRate: '响应率 < 70% 影响聊天回复考核。',
    preparationTime: '发货准备时长 ≥ 2 天影响履约体验。',
  };
  const SHORT_LABEL = {
    shopRating: '店铺评分',
    lateShipmentRate: '迟发率',
    nonFulfillmentRate: '未履约率',
    cancellationRate: '取消率',
    returnRefundRate: '退货率',
    csatRate: '客服满意率',
    responseRate: '响应率',
    preparationTime: '备货时长',
  };
  /** 可配置指标列：默认展示旧版全部核心指标，其余可在「列配置」里打开。 */
  const METRIC_COLUMNS = [
    { key: 'shopRating', label: '店铺评分', risk: 'P0', default: true },
    { key: 'lateShipmentRate', label: '迟发率', risk: 'P0', default: true },
    { key: 'nonFulfillmentRate', label: '未履约率', risk: 'P0', default: true },
    { key: 'cancellationRate', label: '取消率', risk: 'P1', default: true },
    { key: 'csatRate', label: '客服满意率', risk: 'P2', default: true },
    { key: 'preparationTime', label: '备货时长', risk: 'P2', default: true },
    { key: 'returnRefundRate', label: '退货率', risk: 'P1', default: false },
    { key: 'responseRate', label: '响应率', risk: 'P2', default: false },
  ];
  const DEFAULT_COLUMNS = Object.freeze({
    ...Object.fromEntries(METRIC_COLUMNS.map(col => [col.key, col.default])),
    violation: true,
  });
  const ALERT_TABS = [
    { key: '', label: '全部异常' },
    { key: 'violation', label: '扣分处罚店铺' },
    { key: 'lateShipmentRate', label: '迟发率超标' },
    { key: 'nonFulfillmentRate', label: '未履约率超标' },
    { key: 'returnRefundRate', label: '退货率超标' },
    { key: 'cancellationRate', label: '取消率超标' },
  ];
  const FLAGS = {
    ID: '🇮🇩', MY: '🇲🇾', TH: '🇹🇭', SG: '🇸🇬', VN: '🇻🇳', PH: '🇵🇭', TW: '🇨🇳', BR: '🇧🇷', MX: '🇲🇽',
  };
  const SELLER_DOMAIN = {
    ID: 'https://seller.shopee.co.id/portal/sale/performance',
    MY: 'https://seller.shopee.com.my/portal/sale/performance',
    TH: 'https://seller.shopee.co.th/portal/sale/performance',
    SG: 'https://seller.shopee.sg/portal/sale/performance',
    VN: 'https://seller.shopee.vn/portal/sale/performance',
    PH: 'https://seller.shopee.ph/portal/sale/performance',
  };
  const STATUS_TEXT = {
    good: { label: '状态良好', tone: 'good' },
    watch: { label: '需关注', tone: 'watch' },
    poor: { label: '需改进', tone: 'poor' },
    unknown: { label: '数据不足', tone: 'unknown' },
    unconnected: { label: '未连接', tone: 'unconnected' },
  };

  let current = null;
  let initialized = false;
  let state = loadState();

  function loadState() {
    const fallback = {
      viewMode: 'shop',
      statusFilter: '',
      alertFilter: '',
      shopIds: [],
      quickDays: 0,
      customRange: null,
      search: '',
      sortKey: 'risk',
      sortDir: 'desc',
      showZeroAlerts: false,
      defaultViewId: null,
      columns: { ...DEFAULT_COLUMNS },
      caliberClosed: false,
      selected: [],
      detailShopId: null,
      metricPage: 1,
      metricPageSize: 10,
    };
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      return {
        ...fallback,
        ...saved,
        shopIds: Array.isArray(saved.shopIds) ? saved.shopIds : [],
        selected: Array.isArray(saved.selected) ? saved.selected : [],
        columns: { ...DEFAULT_COLUMNS, ...(saved.columns || {}) },
        customRange: saved.customRange && saved.customRange.start && saved.customRange.end ? saved.customRange : null,
        metricPageSize: [10, 20, 50].includes(Number(saved.metricPageSize)) ? Number(saved.metricPageSize) : 10,
      };
    } catch (_) {
      return fallback;
    }
  }

  function saveState() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (_) {}
  }

  function esc(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;').replaceAll("'", '&#039;');
  }

  function q(selector) { return document.querySelector(selector); }
  function qa(selector) { return [...document.querySelectorAll(selector)]; }

  /** 复用全局 i18n 词典翻译动态文案；%s 依次替换为传入值。 */
  function tr(text, ...values) {
    const rendered = window.ShopeeI18n && typeof window.ShopeeI18n.translate === 'function'
      ? window.ShopeeI18n.translate(text) : text;
    return values.length ? rendered.replace(/%s/g, () => String(values.shift())) : rendered;
  }

  function isMissing(value) {
    return value === null || value === undefined || value === '';
  }

  function formatValue(value, kind) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    if (kind === 'percent') return `${(number * 100).toFixed(2)}%`;
    if (kind === 'days') return `${number.toFixed(2)} 天`;
    if (kind === 'hours') return `${number.toFixed(2)} 小时`;
    if (kind === 'score') return number.toFixed(2);
    return String(number);
  }

  function flagOf(code) { return FLAGS[String(code || '').toUpperCase()] || '🏳'; }
  function countryOf(row) {
    const code = row && row.countryCode;
    if (window.CountryNames && typeof window.CountryNames.countryLabel === 'function') {
      return window.CountryNames.countryLabel(code, row.countryName);
    }
    return String((row && row.countryName) || code || '—');
  }

  /** 达标 / 预警 / 超标判定：后端 status 优先，预警按接近阈值 80%（越小越好）或 120%（越大越好）判定。 */
  function classifyMeasure(measure) {
    const risk = MEASURE_RISK[measure && measure.key] || 'P2';
    if (!measure || isMissing(measure.value) || isMissing(measure.target)) {
      return { level: 'missing', risk };
    }
    if (measure.status === 'breached') return { level: 'breached', risk };
    const value = Number(measure.value);
    const target = Number(measure.target);
    if (!Number.isFinite(value) || !Number.isFinite(target) || target === 0) {
      return { level: 'missing', risk };
    }
    const higherIsBetter = measure.better === 'higher';
    const breached = higherIsBetter ? value < target : value >= target;
    if (breached) return { level: 'breached', risk };
    const near = higherIsBetter ? value <= target * 1.2 : value >= target * 0.8;
    return { level: near ? 'warning' : 'met', risk };
  }

  function measureOf(row, key) {
    return (row && row.measures || []).find(item => item.key === key) || null;
  }

  function violationOf(row) {
    return (row && row.violation) || null;
  }

  function violationCounts(row) {
    const v = violationOf(row);
    return {
      penalty: Number(v && v.penaltyPointCount) || 0,
      punishment: Number(v && v.punishmentCount) || 0,
    };
  }

  /** 一行直接列出该店所有超标项，违规处罚排在普通指标之前。 */
  function anomalyTags(row) {
    const tags = [];
    const { penalty, punishment } = violationCounts(row);
    if (penalty || punishment) {
      tags.push({
        level: 'violation',
        text: `⛔ 违规处罚${penalty ? ` 扣分${penalty}` : ''}${punishment ? ` 处罚${punishment}` : ''}`,
        priority: 0,
      });
    }
    for (const measure of row.measures || []) {
      const classified = classifyMeasure(measure);
      if (classified.level === 'breached') {
        tags.push({
          level: 'breached',
          risk: classified.risk,
          key: measure.key,
          text: `${SHORT_LABEL[measure.key] || measure.label}超标`,
          priority: classified.risk === 'P0' ? 1 : classified.risk === 'P1' ? 2 : 3,
        });
      } else if (classified.level === 'warning') {
        tags.push({
          level: 'warning',
          risk: classified.risk,
          key: measure.key,
          text: `${SHORT_LABEL[measure.key] || measure.label}预警`,
          priority: 10,
        });
      }
    }
    return tags.sort((a, b) => a.priority - b.priority);
  }

  function isAlertMatch(row, alertKey) {
    if (!alertKey) return true;
    if (alertKey === 'violation') {
      const { penalty, punishment } = violationCounts(row);
      return Boolean(penalty || punishment);
    }
    const measure = measureOf(row, alertKey);
    return Boolean(measure && classifyMeasure(measure).level === 'breached');
  }

  function isAbnormal(row) {
    return row.status !== 'good' || anomalyTags(row).some(tag => tag.level === 'violation' || tag.level === 'breached');
  }

  /** 用平台返回的上期值重算上期状态，给 4 张卡提供真实环比。 */
  function previousStatus(row) {
    const all = row.allMetrics || [];
    if (!all.length) return null;
    let breached = 0;
    let ratingBreached = false;
    for (const metric of all) {
      if (!metric.primary || isMissing(metric.previous) || !metric.target || isMissing(metric.target.value)) continue;
      const prev = Number(metric.previous);
      const target = Number(metric.target.value);
      if (!Number.isFinite(prev) || !Number.isFinite(target) || !target) continue;
      const bad = metric.better === 'higher' ? prev < target : prev >= target;
      if (bad) {
        breached++;
        if (metric.key === 'shopRating') ratingBreached = true;
      }
    }
    if (ratingBreached) return 'poor';
    return breached ? 'watch' : 'good';
  }

  function sparkline(prev, cur) {
    const a = Number(prev) || 0;
    const b = Number(cur) || 0;
    const mid = Math.round((a + b) / 2 * 100) / 100;
    const points = [a, mid, b];
    const min = Math.min(...points);
    const max = Math.max(...points);
    const span = max - min || 1;
    const coords = points.map((value, index) => `${4 + index * 18},${18 - (value - min) / span * 14}`).join(' ');
    return `<svg class="health-spark" viewBox="0 0 44 22" aria-hidden="true"><polyline points="${coords}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function deltaText(prev, cur) {
    const diff = (Number(cur) || 0) - (Number(prev) || 0);
    if (!diff) return '较上期持平';
    return `较上期 ${diff > 0 ? '+' : ''}${diff}`;
  }

  function eventsForShop(shopId) {
    const key = String(shopId);
    return (current && current.events || []).filter(event => String(event.shopId) === key);
  }

  function eventCountOf(shopId) {
    return eventsForShop(shopId).length;
  }

  /** 顶部筛选 + 看板筛选 + 快捷告警 + 搜索 + 自定义日期共同决定当前可见店铺。 */
  function visibleRows() {
    const rows = (current && current.rows) || [];
    const startDate = state.quickDays
      ? new Date(Date.now() - (Number(state.quickDays) - 1) * 86400000).toISOString().slice(0, 10)
      : '';
    const keyword = String(state.search || '').trim().toLowerCase();
    const range = state.customRange;
    return rows.filter(row => {
      if (state.shopIds.length && !state.shopIds.includes(String(row.shopId))) return false;
      if (state.statusFilter && row.status !== state.statusFilter) return false;
      if (!isAlertMatch(row, state.alertFilter)) return false;
      const date = String(row.eventDate || '').slice(0, 10);
      if (startDate && date && date < startDate) return false;
      if (range && date && (date < range.start || date > range.end)) return false;
      if (keyword) {
        const haystack = [row.displayName, row.shopId, row.brandCode, row.brandName, row.countryName, countryOf(row)]
          .map(value => String(value || '').toLowerCase()).join(' ');
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    });
  }

  function activeMetricColumns() {
    return METRIC_COLUMNS.filter(col => state.columns[col.key] !== false);
  }

  function renderSummary(rows) {
    const host = q('#healthSummary');
    if (!host) return;
    const count = status => rows.filter(row => row.status === status).length;
    const cur = {
      total: rows.length,
      good: count('good'),
      watch: count('watch'),
      poor: count('poor'),
    };
    const prev = {
      total: rows.length,
      good: rows.filter(row => previousStatus(row) === 'good').length,
      watch: rows.filter(row => previousStatus(row) === 'watch').length,
      poor: rows.filter(row => previousStatus(row) === 'poor').length,
    };
    const cards = [
      { key: '', label: '店铺总数', value: cur.total, prev: prev.total, tone: 'total', hint: '当前筛选下的店铺' },
      { key: 'good', label: '✅ 状态良好', value: cur.good, prev: prev.good, tone: 'good', hint: '全部指标达标' },
      { key: 'watch', label: '⚠️ 需关注', value: cur.watch, prev: prev.watch, tone: 'watch', hint: '存在超标或预警指标' },
      { key: 'poor', label: '🔴 需改进', value: cur.poor, prev: prev.poor, tone: 'poor', hint: '店铺评分或 P0 指标触发红线' },
    ];
    const total = cur.total || 1;
    const composition = `<span class="health-kpi-composition" title="良好 ${cur.good} / 需关注 ${cur.watch} / 需改进 ${cur.poor}"
      data-health-tip="${esc(`状态构成\n良好 ${cur.good}（${(cur.good / total * 100).toFixed(0)}%）\n需关注 ${cur.watch}（${(cur.watch / total * 100).toFixed(0)}%）\n需改进 ${cur.poor}（${(cur.poor / total * 100).toFixed(0)}%）`)}">
      <i class="seg-good" style="width:${(cur.good / total * 100).toFixed(1)}%"></i>
      <i class="seg-watch" style="width:${(cur.watch / total * 100).toFixed(1)}%"></i>
      <i class="seg-poor" style="width:${(cur.poor / total * 100).toFixed(1)}%"></i>
    </span>`;
    host.innerHTML = cards.map(card => {
      const active = card.key !== '' && state.statusFilter === card.key;
      return `
      <button type="button" class="health-kpi-card ${card.tone}${active ? ' is-active' : ''}"
              data-health-status="${esc(card.key)}" aria-pressed="${active ? 'true' : 'false'}">
        <span class="health-kpi-top"><span class="health-kpi-label">${esc(card.label)}</span>
          <span class="health-kpi-delta" data-health-tip="${esc(`${deltaText(card.prev, card.value)}\n对比基准：平台返回的上期指标值（与当前筛选同口径的上一周期）`)}">${esc(deltaText(card.prev, card.value))}</span></span>
        <span class="health-kpi-bottom"><strong class="health-kpi-value">${esc(String(card.value))}</strong>
          ${card.tone === 'total' ? composition : sparkline(card.prev, card.value)}</span>
        <span class="health-kpi-hint">${esc(card.hint)}</span>
      </button>`;
    }).join('');
    host.classList.remove('hidden');
  }

  /** 可关闭的口径提示浮标 —— 长说明收进问号 tooltip，不常驻表格上方。 */
  function renderCaliber() {
    const bar = q('#healthCaliberBar');
    if (!bar || !current) return;
    if (state.caliberClosed) {
      bar.classList.add('hidden');
      return;
    }
    const measures = (current.sources && current.sources.measures) || {};
    const product = (current.sources && current.sources.productTraffic) || {};
    const apiCut = measures.lastDataDate || '未知';
    const importCut = product.lastDataDate || '未知';
    bar.classList.remove('hidden');
    const rangeText = state.customRange
      ? `${state.customRange.start} ~ ${state.customRange.end}`
      : state.quickDays ? `近 ${state.quickDays} 天` : '全部可见日期';
    bar.innerHTML = `
      <span class="health-caliber-icon" aria-hidden="true">ⓘ</span>
      <span class="health-caliber-text">API 同步数据截止 <b>${esc(apiCut)}</b>；商品流量明细为导入数据，截止 <b>${esc(importCut)}</b>、不自动更新，两类口径不可直接对比。当前筛选区间：${esc(rangeText)}。</span>
      <span class="health-caliber-tip" tabindex="0" aria-label="数据口径详情">
        <button type="button" class="health-caliber-help" aria-label="问号提示">?</button>
        <span class="health-caliber-tipbox" role="tooltip">
          <b>为什么不能两类数据直接对比？</b><br>
          API 同步指标来自 Shopee ERP 接口，截止 ${esc(apiCut)}，会随同步任务更新；
          商品流量明细来自卖家中心导出后手工导入，截止 ${esc(importCut)}，导入后不会自动更新。
          两者统计窗口不同，环比与交叉对比请在同一数据源内完成。<br><br>
          <b>如何读「—」和「0」？</b><br>
          单元格「—」表示平台这次没有返回该指标明细，<b>0 条表示平台未返回明细，不是问题不存在</b>；
          请结合店铺后台或「查看详情」核对，不要直接当作达标。
        </span>
      </span>
      <button type="button" class="health-caliber-close" data-health-caliber-close aria-label="关闭口径提示">✕</button>`;
  }

  function alertCounts(rows) {
    return ALERT_TABS.reduce((acc, tab) => {
      acc[tab.key] = tab.key ? rows.filter(row => isAlertMatch(row, tab.key)).length : rows.length;
      return acc;
    }, {});
  }

  function renderAlertBar(rows) {
    const host = q('#healthAlertBar');
    if (!host) return;
    const counts = alertCounts(rows);
    const positive = ALERT_TABS.filter(tab => !tab.key || counts[tab.key] > 0);
    const zero = ALERT_TABS.filter(tab => tab.key && counts[tab.key] === 0);
    const visible = state.showZeroAlerts ? ALERT_TABS : positive;
    const chip = tab => {
      const on = Boolean(tab.key) && state.alertFilter === tab.key;
      return `
      <button type="button" class="auth-chip health-alert-chip${tab.key ? '' : ' is-neutral'}${on ? ' is-on' : ''}${counts[tab.key] === 0 && tab.key ? ' is-zero' : ''}"
              data-health-alert="${esc(tab.key)}" aria-pressed="${on ? 'true' : 'false'}">
        ${esc(tab.label)} <span>${counts[tab.key]}</span>
      </button>`;
    };
    host.innerHTML = visible.map(chip).join('') +
      (zero.length ? `<button type="button" class="health-alert-more" data-health-alert-more aria-expanded="${state.showZeroAlerts ? 'true' : 'false'}" title="${zero.map(tab => esc(tab.label)).join('、')}">${state.showZeroAlerts ? '收起 0 告警' : '更多 0 告警'}</button>` : '');
  }

  const MISSING_TIP = '— 表示平台未返回该指标读数\n0 条表示平台未返回明细，不是问题不存在；请结合店铺后台核对。';

  function renderMetricCell(row, key) {
    const measure = measureOf(row, key);
    if (!measure) return `<span class="health-empty" data-health-tip="${esc(`${SHORT_LABEL[key] || key}\n${MISSING_TIP}`)}">—</span>`;
    const c = classifyMeasure(measure);
    const target = isMissing(measure.target) ? '' : ` <span class="health-target">${esc(measure.comparator || '')} ${esc(formatValue(measure.target, measure.kind))}</span>`;
    const previous = (row.allMetrics || []).find(item => item.key === key);
    const prevValue = previous && !isMissing(previous.previous) ? formatValue(previous.previous, previous.kind) : '—';
    const delta = previous && !isMissing(previous.previous) && !isMissing(measure.value)
      ? (Number(measure.value) - Number(previous.previous))
      : null;
    const deltaStr = delta === null || !Number.isFinite(delta) ? '—'
      : `${delta > 0 ? '+' : ''}${measure.kind === 'percent' ? (delta * 100).toFixed(2) + '%' : delta.toFixed(2)}`;
    const tip = esc([
      `${SHORT_LABEL[key] || measure.label} · ${RISK_LABEL[c.risk] || ''}`,
      `阈值：${measure.comparator || ''} ${formatValue(measure.target, measure.kind)}`,
      `本期：${formatValue(measure.value, measure.kind)}`,
      `上期：${prevValue}（环比 ${deltaStr}）`,
      RULE_TEXT[key] || '',
      isMissing(measure.value) ? '0 条表示平台未返回明细，不是问题不存在。' : '',
    ].filter(Boolean).join('\n'));
    return `<span class="health-metric-hit level-${c.level} risk-${c.risk}" data-health-tip="${tip}">
      <span class="health-metric-value">${esc(formatValue(measure.value, measure.kind))}</span>${target}
    </span>`;
  }

  function violationCell(row) {
    const { penalty, punishment } = violationCounts(row);
    if (!penalty && !punishment) return '<span class="health-empty">—</span>';
    const parts = [];
    if (penalty) parts.push(`扣分 ${penalty}`);
    if (punishment) parts.push(`处罚 ${punishment}`);
    const tip = esc(`⛔ 违规处罚 · P0 高危\n${parts.join(' · ')}\n平台已记录罚分或处罚，优先于普通指标超标处理。`);
    return `<span class="health-violation-badge" data-health-tip="${tip}">⛔ ${esc(parts.join(' · '))}</span>`;
  }

  function statusCell(row) {
    const spec = STATUS_TEXT[row.status] || STATUS_TEXT.unknown;
    return `<span class="health-status-pill ${spec.tone}"><i></i>${esc(spec.label)}</span>`;
  }

  function shopCell(row) {
    const name = row.displayName || `Shop ${row.shopId}`;
    const initial = esc(String(name).trim().charAt(0).toUpperCase() || '#');
    const date = String(row.eventDate || '').slice(0, 10);
    const source = row.dataSource || 'API 同步';
    const tip = date
      ? `店铺 ID：${row.shopId}\n数据日期：${date}\n数据来源：${source}`
      : `店铺 ID：${row.shopId}\n${MISSING_TIP}`;
    return `<span class="health-shop-cell" data-health-tip="${esc(tip)}">
      <span class="health-shop-avatar">${initial}</span>
      <span class="health-shop-meta">
        <span class="health-shop-name" title="${esc(name)}">${esc(name)}</span>
        <span class="health-shop-id" title="${esc(date ? `数据日期：${date} · 数据来源：${source}` : `数据日期：— · 店铺 ID：${row.shopId}`)}">${esc(String(row.shopId))} · ${date ? esc(date) : '—'} · ${esc(source)}</span>
      </span>
    </span>`;
  }

  /** 风险分：违规处罚 > P0 超标 > P1 超标 > 状态，供默认排序使用。 */
  function riskScore(row) {
    const tags = anomalyTags(row);
    const v = tags.find(t => t.level === 'violation') ? 100 : 0;
    const p0 = tags.filter(t => t.level === 'breached' && t.risk === 'P0').length * 10;
    const p1 = tags.filter(t => t.level === 'breached' && t.risk === 'P1').length * 3;
    return v + p0 + p1 + (row.status === 'poor' ? 8 : row.status === 'watch' ? 2 : 0);
  }

  function sortIndicator(key) {
    if (state.sortKey !== key) return '<i class="health-sort-arrow" aria-hidden="true">↕</i>';
    return `<i class="health-sort-arrow is-on" aria-hidden="true">${state.sortDir === 'desc' ? '▼' : '▲'}</i>`;
  }

  function sortHeader(label, key, extra = '', cls = '') {
    return `<th scope="col" class="health-sortable${state.sortKey === key ? ' is-sorted' : ''}${cls ? ' ' + cls : ''}"><button type="button" class="health-sort-btn" data-health-sort="${esc(key)}">${esc(label)}${sortIndicator(key)}</button>${extra}</th>`;
  }

  function sortedShopRows(rows) {
    const key = state.sortKey || 'risk';
    const dir = state.sortDir === 'asc' ? 1 : -1;
    const metricValue = (row, mKey) => {
      const measure = measureOf(row, mKey);
      return measure && !isMissing(measure.value) ? Number(measure.value) : null;
    };
    return [...rows].sort((a, b) => {
      let av, bv;
      if (key === 'risk') { av = riskScore(a); bv = riskScore(b); }
      else if (key === 'shopRating' || METRIC_COLUMNS.some(col => col.key === key)) {
        av = metricValue(a, key); bv = metricValue(b, key);
      } else if (key === 'violation') {
        const ca = violationCounts(a), cb = violationCounts(b);
        av = ca.penalty + ca.punishment; bv = cb.penalty + cb.punishment;
      } else if (key === 'name') {
        return dir * String(a.displayName || '').localeCompare(String(b.displayName || ''), 'zh');
      } else if (key === 'date') {
        return dir * String(a.eventDate || '').localeCompare(String(b.eventDate || ''));
      } else { av = riskScore(a); bv = riskScore(b); }
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return dir * (av - bv);
    });
  }

  /** 异常摘要：最多 3 个标签 +「+N」，其余进 tooltip / 详情弹窗；违规列显示时不再重复扣分标签。 */
  function renderAnomalyCell(row) {
    const all = anomalyTags(row);
    const tags = state.columns.violation !== false
      ? all.filter(tag => tag.level !== 'violation')
      : all;
    if (!tags.length) return '<td class="health-anomaly-cell"><span class="health-anomaly-none">达标</span></td>';
    const visible = tags.slice(0, 3);
    const rest = tags.slice(3);
    const fullTip = `${all.map(tag => `· ${tag.text}`).join('\n')}\n点击「查看详情」查看全部指标`;
    const tagsHtml = visible.map(tag => `<span class="health-anomaly ${tag.level}${tag.risk ? ' risk-' + tag.risk : ''}"${tag.key ? ` data-health-jump="${esc(tag.key)}"` : ''}>${esc(tag.text)}</span>`).join('') +
      (rest.length ? `<button type="button" class="health-anomaly-more" data-health-detail-shop="${esc(String(row.shopId))}" data-health-tip="${esc(rest.map(tag => `· ${tag.text}`).join('\n'))}">+${rest.length} 项</button>` : '');
    return `<td class="health-anomaly-cell"><div class="health-anomaly-tags" data-health-tip="${esc(fullTip)}">${tagsHtml}</div></td>`;
  }

  function renderShopView(rows) {
    const head = q('#healthOverviewHead');
    const body = q('#healthOverviewBody');
    if (!head || !body) return;
    const metrics = activeMetricColumns();
    const showViolation = state.columns.violation !== false;
    const colCount = 5 + metrics.length + (showViolation ? 1 : 0) + 1;
    const allChecked = rows.length > 0 && rows.every(row => state.selected.includes(String(row.shopId)));
    head.innerHTML = `<tr>
      <th scope="col" class="health-check-col health-sticky-check"><input type="checkbox" id="healthCheckAll" aria-label="全选当前店铺" ${allChecked ? 'checked' : ''}></th>
      ${sortHeader('国家 / 品牌', 'name', '', 'health-sticky-country')}
      <th scope="col" class="health-sticky-shop">店铺名称 + ID</th>
      ${sortHeader('健康状态', 'risk')}
      <th scope="col" class="health-anomaly-head">异常摘要</th>
      ${metrics.map(col => sortHeader(col.label, col.key, col.risk ? ` <em class="health-risk-mark ${col.risk.toLowerCase()}">${col.risk}</em>` : '')).join('')}
      ${showViolation ? sortHeader('违规扣分', 'violation') : ''}
      <th scope="col" class="health-sticky-ops">操作</th>
    </tr>`;
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="${colCount}" class="empty">当前筛选下没有店铺，试试放宽状态或告警条件。</td></tr>`;
      return;
    }
    body.innerHTML = sortedShopRows(rows).map(row => {
      const eventCount = eventCountOf(row.shopId);
      const checked = state.selected.includes(String(row.shopId)) ? 'checked' : '';
      return `<tr class="health-row ${esc(row.status)}" data-shop-id="${esc(String(row.shopId))}">
        <td class="health-check-col health-sticky-check"><input type="checkbox" class="health-row-check" value="${esc(String(row.shopId))}" ${checked} aria-label="选择 ${esc(row.displayName || row.shopId)}"></td>
        <td class="health-country-cell health-sticky-country"><span class="auth-flag" title="${esc(countryOf(row))}">${flagOf(row.countryCode)}</span> ${esc(countryOf(row))}
          <small class="health-brand-sub">${esc(row.brandCode || row.brandName || '—')}</small></td>
        <th scope="row" class="health-sticky-shop">${shopCell(row)}</th>
        <td>${statusCell(row)}</td>
        ${renderAnomalyCell(row)}
        ${metrics.map(col => `<td>${renderMetricCell(row, col.key)}</td>`).join('')}
        ${showViolation ? `<td>${violationCell(row)}</td>` : ''}
        <td class="health-ops-cell health-sticky-ops">
          <button type="button" class="health-all-btn" data-health-detail-shop="${esc(String(row.shopId))}">查看详情</button>
          ${eventCount ? `<button type="button" class="health-events-btn" data-health-events-shop="${esc(String(row.shopId))}" title="查看这家店的绩效与违规事件">事件 ${eventCount} 条</button>` : ''}
        </td>
      </tr>`;
    }).join('');
  }

  /** 按品牌或国家聚合：站点/品牌均值 + 异常统计。 */
  function renderGroupView(rows, mode) {
    const head = q('#healthOverviewHead');
    const body = q('#healthOverviewBody');
    if (!head || !body) return;
    const label = mode === 'brand' ? '品牌' : '国家站点';
    const groups = new Map();
    for (const row of rows) {
      const key = mode === 'brand' ? (row.brandCode || row.brandName || '未分品牌') : (row.countryCode || '未知');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    head.innerHTML = `<tr>
      <th scope="col">${label}</th>
      <th scope="col">店铺数</th>
      <th scope="col">状态分布</th>
      <th scope="col">平均店铺评分</th>
      <th scope="col">平均迟发率</th>
      <th scope="col">平均未履约率</th>
      <th scope="col">超标 / 处罚</th>
      <th scope="col">风险等级</th>
    </tr>`;
    if (!groups.size) {
      body.innerHTML = `<tr><td colspan="8" class="empty">当前筛选下没有可汇总的店铺。</td></tr>`;
      return;
    }
    const avg = (list, key) => {
      const values = list.map(row => {
        const m = measureOf(row, key);
        return m && !isMissing(m.value) ? Number(m.value) : null;
      }).filter(value => value !== null && Number.isFinite(value));
      return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    };
    const entries = [...groups.entries()].map(([key, list]) => {
      const good = list.filter(row => row.status === 'good').length;
      const watch = list.filter(row => row.status === 'watch').length;
      const poor = list.filter(row => row.status === 'poor').length;
      const breaches = list.reduce((sum, row) => sum + anomalyTags(row).filter(t => t.level === 'breached' || t.level === 'violation').length, 0);
      const violations = list.reduce((sum, row) => sum + (violationCounts(row).penalty + violationCounts(row).punishment), 0);
      const risk = poor || violations ? 'P0' : breaches || watch ? 'P1' : 'P2';
      return { key, list, good, watch, poor, breaches, violations, risk };
    }).sort((a, b) => (b.violations + b.poor * 5 + b.breaches) - (a.violations + a.poor * 5 + a.breaches));

    body.innerHTML = entries.map(entry => {
      const rating = avg(entry.list, 'shopRating');
      const late = avg(entry.list, 'lateShipmentRate');
      const fulfill = avg(entry.list, 'nonFulfillmentRate');
      const groupLabel = mode === 'country'
        ? `${flagOf(entry.key)} ${countryOf(entry.list[0])} (${esc(entry.key)})`
        : esc(entry.key);
      return `<tr class="health-row ${entry.risk === 'P0' ? 'poor' : 'watch'}">
        <td><strong>${groupLabel}</strong></td>
        <td>${entry.list.length}</td>
        <td class="health-dist"><span class="dist-good">${entry.good}</span> / <span class="dist-watch">${entry.watch}</span> / <span class="dist-poor">${entry.poor}</span></td>
        <td>${rating === null ? '—' : rating.toFixed(2)}</td>
        <td>${late === null ? '—' : (late * 100).toFixed(2) + '%'}</td>
        <td>${fulfill === null ? '—' : (fulfill * 100).toFixed(2) + '%'}</td>
        <td><b>${entry.breaches}</b> 项超标${entry.violations ? ` · <span class="health-violation-badge">⛔ ${entry.violations} 条处罚</span>` : ''}</td>
        <td><span class="health-risk-pill ${entry.risk.toLowerCase()}">${RISK_LABEL[entry.risk]}</span></td>
      </tr>`;
    }).join('');
  }

  function renderNotice() {
    const notice = q('#healthNotice');
    if (!notice) return;
    const missing = (current && current.missing) || [];
    if (!missing.length) {
      notice.classList.add('hidden');
      notice.innerHTML = '';
      return;
    }
    notice.classList.remove('hidden');
    notice.innerHTML = `<div class="health-missing-inline">还有 ${missing.length} 家店未读到健康数据：${missing.map(row => esc(row.displayName || `Shop ${row.shopId}`)).join('、')}</div>`;
  }

  function renderTable(rows) {
    const overviewWrap = q('#healthOverviewWrap');
    const detailWrap = q('#healthDetailWrap');
    if (state.viewMode === 'detail') {
      overviewWrap?.classList.add('hidden');
      detailWrap?.classList.remove('hidden');
      // 明细视图沿用原有全指标表，并沿用当前筛选；口径说明由上方浮标承担。
      window.ShopeeShopHealth?.render({ ...current, rows }, { tableOnly: true });
      return;
    }
    detailWrap?.classList.add('hidden');
    overviewWrap?.classList.remove('hidden');
    if (state.viewMode === 'brand' || state.viewMode === 'country') renderGroupView(rows, state.viewMode);
    else renderShopView(rows);
  }

  function renderToolbar() {
    const select = q('#healthViewMode');
    if (select) select.value = state.viewMode;
    const quickButtons = qa('[data-health-quick-days]');
    quickButtons.forEach(button => {
      button.classList.toggle('is-on', !state.customRange && Number(button.dataset.healthQuickDays) === Number(state.quickDays));
    });
    const customBtn = q('#healthCustomRangeBtn');
    if (customBtn) customBtn.classList.toggle('is-on', Boolean(state.customRange));
    const search = q('#healthSearch');
    if (search && search.value !== (state.search || '')) search.value = state.search || '';
    q('#healthSearchClear')?.classList.toggle('hidden', !state.search);
    renderShopMultiButton();
    renderSavedViews();
    renderColumnsPopover();
    renderBatchBar();
  }

  function renderColumnsPopover() {
    const host = q('#healthColumnsPop');
    if (!host) return;
    host.innerHTML = `<div class="health-columns-head">
      <span>选择要显示的指标列</span>
      <button type="button" class="auth-chip-reset" data-health-columns-reset>恢复默认</button>
    </div>` + METRIC_COLUMNS.map(col => `
      <label class="health-shop-multi-item">
        <input type="checkbox" data-health-column="${esc(col.key)}" ${state.columns[col.key] !== false ? 'checked' : ''}>
        <span>${esc(col.label)}${col.risk ? ` <em class="health-risk-mark ${col.risk.toLowerCase()}">${col.risk}</em>` : ''}</span>
      </label>`).join('') + `
      <label class="health-shop-multi-item">
        <input type="checkbox" data-health-column="violation" ${state.columns.violation !== false ? 'checked' : ''}>
        <span>违规扣分</span>
      </label>`;
  }

  function renderShopMultiButton() {
    const button = q('#healthShopMultiBtn');
    const pop = q('#healthShopMultiPop');
    if (!button || !pop) return;
    const all = (current && current.rows) || [];
    if (state.shopIds.length) button.textContent = `店铺 已选 ${state.shopIds.length} ▾`;
    else button.textContent = '全部店铺 ▾';
    pop.innerHTML = `<div class="health-shop-multi-head">
      <button type="button" class="auth-chip-reset" data-health-shop-clear>清空选择</button>
    </div>` + all.map(row => `
      <label class="health-shop-multi-item">
        <input type="checkbox" value="${esc(String(row.shopId))}" ${state.shopIds.includes(String(row.shopId)) ? 'checked' : ''}>
        <span>${flagOf(row.countryCode)} ${esc(row.displayName || `Shop ${row.shopId}`)}</span>
      </label>`).join('');
  }

  function getSavedViews() {
    try {
      const list = JSON.parse(localStorage.getItem(SAVED_VIEWS_KEY) || '[]');
      if (!Array.isArray(list)) return [];
      let changed = false;
      const normalized = list.map((view, index) => {
        if (view && !view.id) { view.id = `sv-${Date.now()}-${index}`; changed = true; }
        return view;
      });
      if (changed) { try { localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(normalized)); } catch (_) {} }
      return normalized;
    } catch (_) { return []; }
  }

  function renderSavedViews() {
    const host = q('#healthSavedViews');
    const optgroup = q('#healthSavedViewOptions');
    const views = getSavedViews();
    if (optgroup) {
      optgroup.innerHTML = views.map(view =>
        `<option value="saved:${esc(view.id)}">${esc(view.label)}${state.defaultViewId === view.id ? '（默认）' : ''}</option>`
      ).join('');
    }
    if (!host) return;
    if (!views.length) { host.innerHTML = ''; return; }
    host.innerHTML = `<span class="auth-saved-label">已存视图</span>` + views.map((view, index) => `
      <span class="auth-saved-item${state.defaultViewId === view.id ? ' is-default' : ''}">
        <button type="button" data-health-saved-apply="${index}" title="应用视图：${esc(view.label)}">${esc(view.label)}${state.defaultViewId === view.id ? ' ★' : ''}</button>
        <button type="button" class="auth-saved-star" data-health-saved-default="${index}" title="设为默认视图" aria-label="设为默认视图">★</button>
        <button type="button" class="auth-saved-rename" data-health-saved-rename="${index}" title="重命名视图" aria-label="重命名视图">✎</button>
        <button type="button" class="auth-saved-del" data-health-saved-del="${index}" aria-label="删除视图">✕</button>
      </span>`).join('');
  }

  function renderBatchBar() {
    const bar = q('#healthBatchBar');
    const count = q('#healthBatchCount');
    if (!bar || !count) return;
    if (!state.selected.length) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    count.textContent = `已选 ${state.selected.length} 家店铺`;
  }

  function showToast(message, tone = 'info') {
    const el = q('#healthToast');
    if (!el) return;
    el.textContent = message;
    el.className = `auth-toast health-toast is-${tone}`;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.add('hidden'), 3600);
  }

  function setLoading(loading) {
    const el = q('#healthLoading');
    if (!el) return;
    if (!loading) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    const measures = (current && current.sources && current.sources.measures) || {};
    const product = (current && current.sources && current.sources.productTraffic) || {};
    el.classList.remove('hidden');
    el.innerHTML = `<span class="health-loading-spin" aria-hidden="true"></span>
      正在同步数据源：API 同步指标（截止 ${esc(measures.lastDataDate || '读取中')}）／导入数据（截止 ${esc(product.lastDataDate || '读取中')}）…`;
  }

  function render(data) {
    current = data || current;
    if (!current) return;
    const rows = visibleRows();
    renderSummary(rows);
    renderCaliber();
    renderAlertBar(rows);
    renderNotice();
    renderToolbar();
    renderTable(rows);
  }

  /** 同步顶部全局日期与快捷周期，使筛选在视图切换时保持携带。 */
  function setQuickDays(days) {
    state.quickDays = Number(days) || 0;
    state.customRange = null;
    if (state.quickDays) {
      const end = new Date();
      const start = new Date(end.getTime() - (state.quickDays - 1) * 86400000);
      const startInput = q('#startDate');
      const endInput = q('#endDate');
      if (startInput) startInput.value = start.toISOString().slice(0, 10);
      if (endInput) endInput.value = end.toISOString().slice(0, 10);
    }
    saveState();
    render();
  }

  function setCustomRange(start, end) {
    if (!start || !end || start > end) { showToast('请填写有效的起止日期', 'error'); return; }
    state.customRange = { start, end };
    state.quickDays = 0;
    const startInput = q('#startDate');
    const endInput = q('#endDate');
    if (startInput) startInput.value = start;
    if (endInput) endInput.value = end;
    saveState();
    render();
    showToast(`已按 ${start} ~ ${end} 筛选`, 'ok');
  }

  function resetFilters() {
    state.statusFilter = '';
    state.alertFilter = '';
    state.shopIds = [];
    state.quickDays = 0;
    state.customRange = null;
    state.search = '';
    state.selected = [];
    state.sortKey = 'risk';
    state.sortDir = 'desc';
    saveState();
    render();
    showToast('已重置健康大盘筛选', 'ok');
  }

  function csvCell(value) {
    return `"${String(value ?? '').replaceAll('"', '""')}"`;
  }

  function downloadCsv(filename, head, lines) {
    const content = [head.map(csvCell).join(','), ...lines.map(line => line.map(csvCell).join(','))].join('\n');
    const blob = new Blob(['﻿' + content], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  function exportRows(rows, onlyAbnormal) {
    const target = onlyAbnormal ? rows.filter(isAbnormal) : rows;
    if (!target.length) { showToast('没有可导出的店铺', 'error'); return; }
    const metrics = activeMetricColumns();
    const showViolation = state.columns.violation !== false;
    const head = [
      '国家', '品牌', '店铺', '店铺ID', '健康状态', '异常摘要',
      ...metrics.map(col => col.label),
      ...(showViolation ? ['违规扣分'] : []),
      '数据日期', '数据来源',
    ];
    const kindOf = key => (key === 'shopRating' ? 'score' : key === 'preparationTime' ? 'days' : 'percent');
    const lines = target.map(row => [
      countryOf(row), row.brandCode || row.brandName || '', row.displayName || '', row.shopId,
      (STATUS_TEXT[row.status] || STATUS_TEXT.unknown).label,
      anomalyTags(row).map(tag => tag.text).join('｜'),
      ...metrics.map(col => formatValue(measureOf(row, col.key)?.value, kindOf(col.key))),
      ...(showViolation ? [`${violationCounts(row).penalty} 扣分 / ${violationCounts(row).punishment} 处罚`] : []),
      String(row.eventDate || '').slice(0, 10),
      row.dataSource || 'API 同步',
    ]);
    downloadCsv(`店铺健康${onlyAbnormal ? '异常' : '全量'}-${new Date().toISOString().slice(0, 10)}.csv`, head, lines);
    showToast(`已导出 ${target.length} 家店铺（${head.length} 列）`, 'ok');
  }

  function runBatch(action) {
    if (!action) return;
    if (action === 'clear') {
      state.selected = [];
      saveState();
      render();
      return;
    }
    const rows = visibleRows().filter(row => state.selected.includes(String(row.shopId)));
    if (!rows.length) { showToast('请先勾选需要操作的店铺', 'error'); return; }
    if (action === 'export_abnormal') { exportRows(rows, true); return; }
    if (action === 'export_all') { exportRows(rows, false); return; }
    if (action === 'open_shopee') {
      if (rows.length > 4) { showToast('一次最多打开 4 家店铺后台，避免浏览器拦截', 'error'); return; }
      rows.forEach(row => {
        const url = SELLER_DOMAIN[row.countryCode] || 'https://seller.shopee.cn/';
        window.open(url, '_blank', 'noopener');
      });
      showToast(`已打开 ${rows.length} 家店铺后台`, 'ok');
      return;
    }
    if (action === 'subscribe_alerts') {
      try {
        const currentSubs = JSON.parse(localStorage.getItem(ALERTS_SUBSCRIBED_KEY) || '[]');
        const merged = [...new Set([...currentSubs, ...rows.map(row => String(row.shopId))])];
        localStorage.setItem(ALERTS_SUBSCRIBED_KEY, JSON.stringify(merged));
      } catch (_) {}
      showToast(`已为 ${rows.length} 家店铺开启告警订阅`, 'ok');
    }
  }

  function openShopDetail(shopId) {
    const row = ((current && current.rows) || []).find(item => String(item.shopId) === String(shopId));
    const modal = q('#healthShopDetailModal');
    const title = q('#healthShopDetailTitle');
    const sub = q('#healthShopDetailSub');
    const body = q('#healthShopDetailBody');
    if (!row || !modal || !body) return;
    state.detailShopId = String(row.shopId);
    state.metricPage = 1;
    title.textContent = row.displayName || `Shop ${row.shopId}`;
    sub.textContent = `${flagOf(row.countryCode)} ${countryOf(row)} · ${row.brandCode || '—'} · 店铺 ID ${row.shopId} · 数据日期 ${String(row.eventDate || '—').slice(0, 10)}`;
    const metrics = row.allMetrics || [];
    const metricsHtml = metrics.map(metric => {
      const classified = classifyMeasure({ ...metric, value: metric.current, status: metric.status });
      const target = metric.target ? `${metric.target.comparator || ''} ${formatValue(metric.target.value, metric.kind)}` : '—';
      const diff = !isMissing(metric.current) && !isMissing(metric.previous)
        ? Number(metric.current) - Number(metric.previous) : null;
      const diffText = diff === null || !Number.isFinite(diff) ? '—'
        : `${diff > 0 ? '+' : ''}${metric.kind === 'percent' ? (diff * 100).toFixed(2) + '%' : diff.toFixed(2)}`;
      const spark = !isMissing(metric.previous) && !isMissing(metric.current)
        ? sparkline(Number(metric.previous), Number(metric.current)) : '';
      return `<tr class="level-${classified.level}">
        <td>${esc(metric.label)}${metric.primary ? ' <em class="health-primary-tag">核心</em>' : ''}</td>
        <td class="health-metric-value">${esc(formatValue(metric.current, metric.kind))}</td>
        <td>${esc(formatValue(metric.previous, metric.kind))}</td>
        <td>${esc(diffText)}</td>
        <td>${esc(target)}</td>
        <td>${spark}</td>
        <td><span class="health-risk-pill ${classified.risk.toLowerCase()}">${RISK_LABEL[classified.risk]}</span>
          <span class="health-metric-status ${classified.level}">${classified.level === 'breached' ? '超标' : classified.level === 'warning' ? '预警' : classified.level === 'met' ? '达标' : '无读数'}</span></td>
      </tr>`;
    }).join('');
    const events = eventsForShop(row.shopId);
    const violations = events.filter(event => event.kind === 'penalty_point' || event.kind === 'punishment');
    const sellerUrl = SELLER_DOMAIN[row.countryCode] || 'https://seller.shopee.cn/';
    const violationHtml = violations.length
      ? violations.slice(0, 30).map(event => `<tr>
          <td>${esc(String(event.eventDate || '').slice(0, 10))}</td>
          <td><span class="health-violation-badge">⛔ ${esc(event.kind === 'penalty_point' ? '绩效罚分' : '店铺处罚')}</span></td>
          <td>${esc(event.title || '—')}</td>
          <td>${esc(event.detail || '—')}</td>
          <td><a href="${esc(sellerUrl)}" target="_blank" rel="noopener">Shopee 后台 ↗</a></td>
        </tr>`).join('')
      : '<tr><td colspan="5" class="health-empty">本期无违规处罚记录</td></tr>';
    body.innerHTML = `
      <div class="health-detail-section">
        <h3>全部指标 <small>本期 / 上期 / 环比 / 平台阈值 / 趋势</small></h3>
        <div class="health-detail-scroll"><table class="health-detail-table"><thead><tr>
          <th scope="col">指标</th><th scope="col">本期</th><th scope="col">上期</th><th scope="col">环比</th>
          <th scope="col">平台阈值</th><th scope="col">趋势</th><th scope="col">风险 / 状态</th>
        </tr></thead><tbody>${metricsHtml || '<tr><td colspan="7" class="health-empty">平台暂未返回指标</td></tr>'}</tbody></table></div>
      </div>
      <div class="health-detail-section">
        <h3>违规 / 处罚事件 <small>${violations.length} 条，优先展示</small></h3>
        <div class="health-detail-scroll"><table class="health-detail-table"><thead><tr>
          <th scope="col">事件时间</th><th scope="col">处罚类型</th><th scope="col">标题</th><th scope="col">说明</th><th scope="col">后台</th>
        </tr></thead><tbody>${violationHtml}</tbody></table></div>
      </div>
      <div class="health-detail-section">
        <h3>指标事件列表 <small id="healthMetricEventsCount"></small></h3>
        <div class="health-detail-scroll"><table class="health-detail-table"><thead><tr>
          <th scope="col">事件时间</th><th scope="col">指标</th><th scope="col">订单号</th><th scope="col">标题</th><th scope="col">说明</th>
        </tr></thead><tbody id="healthMetricEventsBody"></tbody></table></div>
        <div class="health-event-pager" id="healthMetricEventsPager"></div>
      </div>`;
    renderMetricEventSection();
    modal.classList.remove('hidden');
  }

  function metricEventsOfShop(shopId) {
    return eventsForShop(shopId).filter(event =>
      event.kind === 'metric_source' || event.kind === 'late_order' || event.kind === 'listing_issue');
  }

  /** 指标事件列表翻页：只重绘列表与分页条，保持弹窗滚动位置与上方三个分区不变。 */
  function renderMetricEventSection() {
    const events = state.detailShopId ? metricEventsOfShop(state.detailShopId) : [];
    const count = q('#healthMetricEventsCount');
    const tbody = q('#healthMetricEventsBody');
    const pager = q('#healthMetricEventsPager');
    if (!tbody || !pager) return;
    const total = events.length;
    const pageSize = state.metricPageSize;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Math.max(1, Number(state.metricPage) || 1), pages);
    state.metricPage = page;
    const summary = `${tr('共 %s 条', total)} · ${tr('第 %s / %s 页', page, pages)}`;
    if (count) count.textContent = total ? summary : tr('本期无指标事件');
    if (!total) {
      tbody.innerHTML = `<tr><td colspan="5" class="health-empty">${tr('本期无指标事件')}</td></tr>`;
      pager.innerHTML = '';
      return;
    }
    tbody.innerHTML = events.slice((page - 1) * pageSize, page * pageSize).map(event => `<tr>
      <td>${esc(String(event.eventDate || '').slice(0, 10))}</td>
      <td>${esc(SHORT_LABEL[event.metricKey] || event.metricKey || '指标事件')}</td>
      <td>${esc(event.orderSn || '—')}</td>
      <td>${esc(event.title || '—')}</td>
      <td>${esc(event.detail || '—')}</td>
    </tr>`).join('');
    const nums = [];
    for (let n = Math.max(1, page - 2); n <= Math.min(pages, page + 2); n++) nums.push(n);
    const pageButtons = (nums[0] > 1 ? '<span class="health-event-pager-dots">…</span>' : '')
      + nums.map(n => `<button type="button" class="health-event-page-btn${n === page ? ' is-current' : ''}" data-health-event-page="${n}" aria-current="${n === page ? 'page' : 'false'}">${n}</button>`).join('')
      + (nums[nums.length - 1] < pages ? '<span class="health-event-pager-dots">…</span>' : '');
    pager.innerHTML = `
      <span class="health-event-pager-size">${tr('每页')}
        <select id="healthEventPageSize" aria-label="指标事件每页条数">
          ${[10, 20, 50].map(size => `<option value="${size}"${size === pageSize ? ' selected' : ''}>${size}</option>`).join('')}
        </select>
      </span>
      <span class="health-event-pager-info">${summary}</span>
      <span class="health-event-pager-nav">
        <button type="button" class="health-event-page-btn" data-health-event-page="first"${page === 1 ? ' disabled' : ''} aria-label="${tr('首页')}">«</button>
        <button type="button" class="health-event-page-btn" data-health-event-page="prev"${page === 1 ? ' disabled' : ''} aria-label="${tr('上一页')}">‹</button>
        ${pageButtons}
        <button type="button" class="health-event-page-btn" data-health-event-page="next"${page === pages ? ' disabled' : ''} aria-label="${tr('下一页')}">›</button>
        <button type="button" class="health-event-page-btn" data-health-event-page="last"${page === pages ? ' disabled' : ''} aria-label="${tr('末页')}">»</button>
      </span>`;
  }

  function closeShopDetail() {
    q('#healthShopDetailModal')?.classList.add('hidden');
  }

  function showTooltip(target, event) {
    const tip = q('#healthMetricTooltip');
    if (!tip) return;
    const text = target.getAttribute('data-health-tip');
    if (!text) return;
    tip.innerHTML = text.split('\n').map(line => `<div>${esc(line)}</div>`).join('');
    tip.classList.remove('hidden');
    const rect = tip.getBoundingClientRect();
    const x = Math.min(window.innerWidth - rect.width - 12, Math.max(12, event.clientX + 12));
    const y = Math.min(window.innerHeight - rect.height - 12, Math.max(12, event.clientY + 14));
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  }

  function hideTooltip() {
    q('#healthMetricTooltip')?.classList.add('hidden');
  }

  function init() {
    if (initialized) return;
    initialized = true;
    // 状态卡点击筛选
    q('#healthSummary')?.addEventListener('click', event => {
      const card = event.target.closest('[data-health-status]');
      if (!card) return;
      state.statusFilter = state.statusFilter === card.dataset.healthStatus ? '' : card.dataset.healthStatus;
      saveState();
      render();
    });
    // 快捷告警标签（含 0 项折叠）
    q('#healthAlertBar')?.addEventListener('click', event => {
      if (event.target.closest('[data-health-alert-more]')) {
        state.showZeroAlerts = !state.showZeroAlerts;
        saveState();
        renderAlertBar(visibleRows());
        return;
      }
      const chip = event.target.closest('[data-health-alert]');
      if (!chip) return;
      state.alertFilter = state.alertFilter === chip.dataset.healthAlert ? '' : chip.dataset.healthAlert;
      saveState();
      render();
    });
    // 口径浮标关闭 / 问号提示
    q('#healthCaliberBar')?.addEventListener('click', event => {
      if (event.target.closest('[data-health-caliber-close]')) {
        state.caliberClosed = true;
        saveState();
        renderCaliber();
      }
    });
    q('#healthCaliberHelpBtn')?.addEventListener('click', () => {
      if (state.caliberClosed) {
        state.caliberClosed = false;
        saveState();
        renderCaliber();
      }
      q('#healthCaliberBar')?.querySelector('.health-caliber-help')?.focus();
    });
    // 快捷时间
    q('#healthQuickRanges')?.addEventListener('click', event => {
      const btn = event.target.closest('[data-health-quick-days]');
      if (btn) setQuickDays(Number(btn.dataset.healthQuickDays));
    });
    // 视图切换（含已保存视图下拉入口）
    q('#healthViewMode')?.addEventListener('change', event => {
      const value = event.target.value;
      if (value.startsWith('saved:')) {
        const view = getSavedViews().find(item => item.id === value.slice(6));
        if (view) applySavedView(view);
        else renderToolbar();
        return;
      }
      state.viewMode = value;
      saveState();
      render();
    });
    // 搜索店铺 / ID / 品牌
    q('#healthSearch')?.addEventListener('input', event => {
      state.search = event.target.value;
      saveState();
      render();
    });
    q('#healthSearchClear')?.addEventListener('click', () => {
      state.search = '';
      saveState();
      render();
    });
    // 自定义日期区间
    q('#healthCustomRangeBtn')?.addEventListener('click', () => {
      const pop = q('#healthCustomRangePop');
      if (!pop) return;
      const range = state.customRange || { start: q('#startDate')?.value || '', end: q('#endDate')?.value || '' };
      if (q('#healthCustomStart')) q('#healthCustomStart').value = range.start;
      if (q('#healthCustomEnd')) q('#healthCustomEnd').value = range.end;
      pop.classList.toggle('hidden');
    });
    q('#healthCustomApply')?.addEventListener('click', () => {
      setCustomRange(q('#healthCustomStart')?.value, q('#healthCustomEnd')?.value);
      q('#healthCustomRangePop')?.classList.add('hidden');
    });
    q('#healthResetBtn')?.addEventListener('click', resetFilters);
    // 列配置
    q('#healthColumnsBtn')?.addEventListener('click', () => {
      q('#healthColumnsPop')?.classList.toggle('hidden');
    });
    q('#healthColumnsPop')?.addEventListener('change', event => {
      const input = event.target.closest('[data-health-column]');
      if (!input) return;
      state.columns[input.dataset.healthColumn] = input.checked;
      saveState();
      render();
    });
    q('#healthColumnsPop')?.addEventListener('click', event => {
      if (event.target.closest('[data-health-columns-reset]')) {
        state.columns = { ...DEFAULT_COLUMNS };
        saveState();
        render();
        showToast('已恢复默认指标列', 'ok');
      }
    });
    document.addEventListener('click', event => {
      for (const [hostId, btnId] of [
        ['healthColumns', 'healthColumnsBtn'],
        ['healthCustomRange', 'healthCustomRangeBtn'],
      ]) {
        const host = q(`#${hostId}`);
        if (host && !host.contains(event.target)) {
          q(`#${hostId}Pop`)?.classList.add('hidden');
          q(`#${btnId}`)?.setAttribute('aria-expanded', 'false');
        }
      }
    });
    // 店铺多选下拉
    q('#healthShopMultiBtn')?.addEventListener('click', () => {
      const pop = q('#healthShopMultiPop');
      pop?.classList.toggle('hidden');
      q('#healthShopMultiBtn')?.setAttribute('aria-expanded', pop && !pop.classList.contains('hidden') ? 'true' : 'false');
    });
    q('#healthShopMultiPop')?.addEventListener('change', event => {
      const input = event.target.closest('input[type="checkbox"]');
      if (!input) return;
      const id = input.value;
      if (input.checked && !state.shopIds.includes(id)) state.shopIds.push(id);
      if (!input.checked) state.shopIds = state.shopIds.filter(item => item !== id);
      saveState();
      render();
    });
    q('#healthShopMultiPop')?.addEventListener('click', event => {
      if (event.target.closest('[data-health-shop-clear]')) {
        state.shopIds = [];
        saveState();
        render();
      }
    });
    document.addEventListener('click', event => {
      const multi = q('#healthShopMulti');
      if (multi && !multi.contains(event.target)) {
        q('#healthShopMultiPop')?.classList.add('hidden');
        q('#healthShopMultiBtn')?.setAttribute('aria-expanded', 'false');
      }
    });
    // 保存 / 应用 / 重命名 / 设为默认 / 删除自定义视图
    const applySavedView = view => {
      state = {
        ...state,
        ...view,
        shopIds: [...(view.shopIds || [])],
        customRange: view.customRange || null,
        search: view.search || '',
        columns: { ...DEFAULT_COLUMNS, ...(view.columns || {}) },
        selected: [],
      };
      saveState();
      render();
      showToast(`已应用视图「${view.label}」`, 'ok');
    };
    q('#healthSaveViewBtn')?.addEventListener('click', () => {
      const label = window.prompt('为当前筛选条件命名（例如「马来西亚Redragon高危店铺」）', '');
      if (!label || !label.trim()) return;
      const views = getSavedViews();
      const name = label.trim().slice(0, 28);
      views.push({
        id: `sv-${Date.now()}`,
        label: name,
        statusFilter: state.statusFilter,
        alertFilter: state.alertFilter,
        shopIds: [...state.shopIds],
        viewMode: state.viewMode,
        quickDays: state.quickDays,
        customRange: state.customRange,
        search: state.search,
        columns: { ...state.columns },
      });
      try { localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(views.slice(-12))); } catch (_) {}
      renderSavedViews();
      showToast(`已保存视图「${name}」`, 'ok');
    });
    q('#healthSavedViews')?.addEventListener('click', event => {
      const apply = event.target.closest('[data-health-saved-apply]');
      const del = event.target.closest('[data-health-saved-del]');
      const rename = event.target.closest('[data-health-saved-rename]');
      const star = event.target.closest('[data-health-saved-default]');
      const views = getSavedViews();
      if (apply) {
        const view = views[Number(apply.dataset.healthSavedApply)];
        if (view) applySavedView(view);
      } else if (star) {
        const view = views[Number(star.dataset.healthSavedDefault)];
        if (!view) return;
        state.defaultViewId = state.defaultViewId === view.id ? null : view.id;
        saveState();
        renderSavedViews();
        showToast(state.defaultViewId ? `已将「${view.label}」设为默认视图` : '已取消默认视图', 'ok');
      } else if (rename) {
        const view = views[Number(rename.dataset.healthSavedRename)];
        if (!view) return;
        const next = window.prompt('重命名视图', view.label);
        if (!next || !next.trim()) return;
        view.label = next.trim().slice(0, 28);
        try { localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(views)); } catch (_) {}
        renderSavedViews();
      } else if (del) {
        const removed = views.splice(Number(del.dataset.healthSavedDel), 1)[0];
        if (removed && state.defaultViewId === removed.id) state.defaultViewId = null;
        saveState();
        try { localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(views)); } catch (_) {}
        renderSavedViews();
      }
    });
    // 批量操作
    q('#healthBatchRun')?.addEventListener('click', () => {
      const select = q('#healthBatchAction');
      runBatch(select?.value);
      if (select) select.value = '';
    });
    q('#healthBatchBar')?.addEventListener('click', event => {
      const btn = event.target.closest('[data-health-batch]');
      if (btn) runBatch(btn.dataset.healthBatch);
    });
    // 表格委托：排序、全选、单选、查看详情、事件弹窗、异常标签跳转
    q('#healthOverviewWrap')?.addEventListener('click', event => {
      const sortBtn = event.target.closest('[data-health-sort]');
      if (!sortBtn) return;
      const key = sortBtn.dataset.healthSort;
      if (state.sortKey === key) state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
      else { state.sortKey = key; state.sortDir = 'desc'; }
      saveState();
      renderTable(visibleRows());
    });
    q('#healthOverviewWrap')?.addEventListener('change', event => {
      if (event.target.id === 'healthCheckAll') {
        state.selected = event.target.checked ? visibleRows().map(row => String(row.shopId)) : [];
        saveState();
        renderTable(visibleRows());
        renderBatchBar();
        return;
      }
      const check = event.target.closest('.health-row-check');
      if (check) {
        const id = check.value;
        if (check.checked && !state.selected.includes(id)) state.selected.push(id);
        if (!check.checked) state.selected = state.selected.filter(item => item !== id);
        saveState();
        renderBatchBar();
      }
    });
    q('#healthPanel')?.addEventListener('click', event => {
      const detail = event.target.closest('[data-health-detail-shop]');
      if (detail) { openShopDetail(detail.dataset.healthDetailShop); return; }
      const jump = event.target.closest('[data-health-jump]');
      if (jump) {
        const row = jump.closest('tr');
        const shopId = row?.dataset.shopId;
        const metricKey = jump.dataset.healthJump;
        if (shopId) {
          const measure = measureOf((current?.rows || []).find(item => String(item.shopId) === String(shopId)), metricKey);
          if (measure) state.alertFilter = metricKey;
          saveState();
          render();
        }
      }
    });
    q('#healthShopDetailClose')?.addEventListener('click', closeShopDetail);
    q('#healthShopDetailModal')?.addEventListener('click', event => {
      const pageBtn = event.target.closest('[data-health-event-page]');
      if (pageBtn && !pageBtn.disabled) {
        const events = metricEventsOfShop(state.detailShopId);
        const pages = Math.max(1, Math.ceil(events.length / state.metricPageSize));
        const action = pageBtn.dataset.healthEventPage;
        const next = action === 'first' ? 1
          : action === 'prev' ? Math.max(1, state.metricPage - 1)
          : action === 'next' ? Math.min(pages, state.metricPage + 1)
          : action === 'last' ? pages
          : Number(action);
        if (Number.isFinite(next) && next >= 1 && next <= pages) {
          state.metricPage = next;
          renderMetricEventSection();
        }
        return;
      }
      if (event.target.id === 'healthShopDetailModal') closeShopDetail();
    });
    q('#healthShopDetailModal')?.addEventListener('change', event => {
      if (event.target.id !== 'healthEventPageSize') return;
      const size = Number(event.target.value);
      if (![10, 20, 50].includes(size)) return;
      state.metricPageSize = size;
      state.metricPage = 1;
      saveState();
      renderMetricEventSection();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        closeShopDetail();
        hideTooltip();
      }
    });
    // 指标悬浮 tooltip
    q('#healthPanel')?.addEventListener('mouseover', event => {
      const hit = event.target.closest('[data-health-tip]');
      if (hit) showTooltip(hit, event);
    });
    q('#healthPanel')?.addEventListener('mousemove', event => {
      const hit = event.target.closest('[data-health-tip]');
      if (hit && !q('#healthMetricTooltip')?.classList.contains('hidden')) showTooltip(hit, event);
    });
    q('#healthPanel')?.addEventListener('mouseout', event => {
      if (event.target.closest('[data-health-tip]')) hideTooltip();
    });
    // 默认视图：进入大盘时自动套用（若用户未手动改过筛选）
    try {
      if (state.defaultViewId && !sessionStorage.getItem('health-view-touched')) {
        const view = getSavedViews().find(item => item.id === state.defaultViewId);
        if (view) applySavedView(view);
      }
      sessionStorage.setItem('health-view-touched', '1');
    } catch (_) {}
  }

  window.ShopeeHealthDashboard = {
    render,
    setLoading,
    setQuickDays,
    setCustomRange,
    resetFilters,
    exportCsv: () => exportRows(visibleRows(), false),
    exportAbnormalCsv: () => exportRows(visibleRows(), true),
    getState: () => ({ ...state }),
    init,
  };
  init();
})();
