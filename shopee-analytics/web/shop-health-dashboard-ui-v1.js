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
      caliberClosed: false,
      selected: [],
    };
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      return { ...fallback, ...saved, shopIds: Array.isArray(saved.shopIds) ? saved.shopIds : [], selected: Array.isArray(saved.selected) ? saved.selected : [] };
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

  /** 顶部筛选 + 看板筛选 + 快捷告警共同决定当前可见店铺。 */
  function visibleRows() {
    const rows = (current && current.rows) || [];
    const startDate = state.quickDays
      ? new Date(Date.now() - (Number(state.quickDays) - 1) * 86400000).toISOString().slice(0, 10)
      : '';
    return rows.filter(row => {
      if (state.shopIds.length && !state.shopIds.includes(String(row.shopId))) return false;
      if (state.statusFilter && row.status !== state.statusFilter) return false;
      if (!isAlertMatch(row, state.alertFilter)) return false;
      if (startDate && row.eventDate && String(row.eventDate).slice(0, 10) < startDate) return false;
      return true;
    });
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
    host.innerHTML = cards.map(card => `
      <button type="button" class="health-kpi-card ${card.tone}${state.statusFilter === card.key ? ' is-active' : ''}"
              data-health-status="${esc(card.key)}" aria-pressed="${state.statusFilter === card.key ? 'true' : 'false'}">
        <span class="health-kpi-top"><span class="health-kpi-label">${esc(card.label)}</span>
          <span class="health-kpi-delta">${esc(deltaText(card.prev, card.value))}</span></span>
        <span class="health-kpi-bottom"><strong class="health-kpi-value">${esc(String(card.value))}</strong>
          ${sparkline(card.prev, card.value)}</span>
        <span class="health-kpi-hint">${esc(card.hint)}</span>
      </button>`).join('');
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
    bar.innerHTML = `
      <span class="health-caliber-icon" aria-hidden="true">ⓘ</span>
      <span class="health-caliber-text">API 同步数据截止 <b>${esc(apiCut)}</b>；商品流量明细为导入数据，截止 <b>${esc(importCut)}</b>、不自动更新，两类口径不可直接对比。</span>
      <span class="health-caliber-tip" tabindex="0" aria-label="数据口径详情">
        <button type="button" class="health-caliber-help" aria-label="问号提示">?</button>
        <span class="health-caliber-tipbox" role="tooltip">
          <b>为什么不能两类数据直接对比？</b><br>
          API 同步指标来自 Shopee ERP 接口，截止 ${esc(apiCut)}，会随同步任务更新；
          商品流量明细来自卖家中心导出后手工导入，截止 ${esc(importCut)}，导入后不会自动更新。
          两者统计窗口不同，环比与交叉对比请在同一数据源内完成。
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
    host.innerHTML = ALERT_TABS.map(tab => `
      <button type="button" class="auth-chip health-alert-chip${state.alertFilter === tab.key ? ' is-on' : ''}"
              data-health-alert="${esc(tab.key)}" aria-pressed="${state.alertFilter === tab.key ? 'true' : 'false'}">
        ${esc(tab.label)} <span>${counts[tab.key]}</span>
      </button>`).join('');
  }

  function renderMetricCell(row, key) {
    const measure = measureOf(row, key);
    if (!measure) return '<span class="health-empty">—</span>';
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
    ].join('\n'));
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
    return `<span class="health-shop-cell">
      <span class="health-shop-avatar">${initial}</span>
      <span class="health-shop-meta">
        <span class="health-shop-name" title="${esc(name)}">${esc(name)}</span>
        <span class="health-shop-id">${esc(String(row.shopId))} · ${esc(String(row.eventDate || '').slice(0, 10) || '—')}</span>
      </span>
    </span>`;
  }

  function renderShopView(rows) {
    const head = q('#healthOverviewHead');
    const body = q('#healthOverviewBody');
    if (!head || !body) return;
    const allChecked = rows.length > 0 && rows.every(row => state.selected.includes(String(row.shopId)));
    head.innerHTML = `<tr>
      <th scope="col" class="health-check-col"><input type="checkbox" id="healthCheckAll" aria-label="全选当前店铺" ${allChecked ? 'checked' : ''}></th>
      <th scope="col">国家 / 品牌</th>
      <th scope="col">店铺名称 + ID</th>
      <th scope="col">健康状态</th>
      <th scope="col">异常摘要</th>
      <th scope="col">店铺评分</th>
      <th scope="col">迟发率 <em class="health-risk-mark p0">P0</em></th>
      <th scope="col">未履约率 <em class="health-risk-mark p0">P0</em></th>
      <th scope="col">违规扣分</th>
      <th scope="col">操作</th>
    </tr>`;
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="10" class="empty">当前筛选下没有店铺，试试放宽状态或告警条件。</td></tr>';
      return;
    }
    // 风险高的排前面：违规处罚 > P0 超标 > P1 超标 > 其他
    const sorted = [...rows].sort((a, b) => {
      const score = row => {
        const tags = anomalyTags(row);
        const v = tags.find(t => t.level === 'violation') ? 100 : 0;
        const p0 = tags.filter(t => t.level === 'breached' && t.risk === 'P0').length * 10;
        const p1 = tags.filter(t => t.level === 'breached' && t.risk === 'P1').length * 3;
        return v + p0 + p1 + (row.status === 'poor' ? 8 : row.status === 'watch' ? 2 : 0);
      };
      return score(b) - score(a);
    });
    body.innerHTML = sorted.map(row => {
      const tags = anomalyTags(row);
      const tagsHtml = tags.length
        ? tags.map(tag => `<span class="health-anomaly ${tag.level}${tag.risk ? ' risk-' + tag.risk : ''}"${tag.key ? ` data-health-jump="${esc(tag.key)}"` : ''}>${esc(tag.text)}</span>`).join('')
        : '<span class="health-anomaly-none">达标</span>';
      const eventCount = eventCountOf(row.shopId);
      const checked = state.selected.includes(String(row.shopId)) ? 'checked' : '';
      return `<tr class="health-row ${esc(row.status)}" data-shop-id="${esc(String(row.shopId))}">
        <td class="health-check-col"><input type="checkbox" class="health-row-check" value="${esc(String(row.shopId))}" ${checked} aria-label="选择 ${esc(row.displayName || row.shopId)}"></td>
        <td class="health-country-cell"><span class="auth-flag" title="${esc(countryOf(row))}">${flagOf(row.countryCode)}</span> ${esc(countryOf(row))}
          <small class="health-brand-sub">${esc(row.brandCode || row.brandName || '—')}</small></td>
        <th scope="row">${shopCell(row)}</th>
        <td>${statusCell(row)}</td>
        <td class="health-anomaly-cell"><div class="health-anomaly-tags">${tagsHtml}</div></td>
        <td>${renderMetricCell(row, 'shopRating')}</td>
        <td>${renderMetricCell(row, 'lateShipmentRate')}</td>
        <td>${renderMetricCell(row, 'nonFulfillmentRate')}</td>
        <td>${violationCell(row)}</td>
        <td class="health-ops-cell">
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
      button.classList.toggle('is-on', Number(button.dataset.healthQuickDays) === Number(state.quickDays));
    });
    renderShopMultiButton();
    renderSavedViews();
    renderBatchBar();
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
      return Array.isArray(list) ? list : [];
    } catch (_) { return []; }
  }

  function renderSavedViews() {
    const host = q('#healthSavedViews');
    if (!host) return;
    const views = getSavedViews();
    if (!views.length) { host.innerHTML = ''; return; }
    host.innerHTML = `<span class="auth-saved-label">已存视图</span>` + views.map((view, index) => `
      <span class="auth-saved-item">
        <button type="button" data-health-saved-apply="${index}" title="应用视图：${esc(view.label)}">${esc(view.label)}</button>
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
    const head = ['国家', '品牌', '店铺', '店铺ID', '健康状态', '异常摘要', '店铺评分', '迟发率', '未履约率', '取消率', '退货率', '违规处罚', '数据日期'];
    const lines = target.map(row => [
      countryOf(row), row.brandCode || row.brandName || '', row.displayName || '', row.shopId,
      (STATUS_TEXT[row.status] || STATUS_TEXT.unknown).label,
      anomalyTags(row).map(tag => tag.text).join('｜'),
      formatValue(measureOf(row, 'shopRating')?.value, 'score'),
      formatValue(measureOf(row, 'lateShipmentRate')?.value, 'percent'),
      formatValue(measureOf(row, 'nonFulfillmentRate')?.value, 'percent'),
      formatValue(measureOf(row, 'cancellationRate')?.value, 'percent'),
      formatValue(measureOf(row, 'returnRefundRate')?.value, 'percent'),
      `${violationCounts(row).penalty} 扣分 / ${violationCounts(row).punishment} 处罚`,
      String(row.eventDate || '').slice(0, 10),
    ]);
    downloadCsv(`店铺健康${onlyAbnormal ? '异常' : '全量'}-${new Date().toISOString().slice(0, 10)}.csv`, head, lines);
    showToast(`已导出 ${target.length} 家店铺`, 'ok');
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
    const metricEvents = events.filter(event => event.kind === 'metric_source' || event.kind === 'late_order' || event.kind === 'listing_issue');
    const metricEventHtml = metricEvents.length
      ? metricEvents.slice(0, 30).map(event => `<tr>
          <td>${esc(String(event.eventDate || '').slice(0, 10))}</td>
          <td>${esc(SHORT_LABEL[event.metricKey] || event.metricKey || '指标事件')}</td>
          <td>${esc(event.orderSn || '—')}</td>
          <td>${esc(event.title || '—')}</td>
          <td>${esc(event.detail || '—')}</td>
        </tr>`).join('') + (metricEvents.length > 30 ? `<tr><td colspan="5" class="health-empty">仅展示最近 30 条，完整明细请到「全部事件中心」查看（共 ${metricEvents.length} 条）</td></tr>` : '')
      : '<tr><td colspan="5" class="health-empty">本期无指标事件</td></tr>';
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
        <h3>指标事件列表 <small>展示最近 ${Math.min(metricEvents.length, 30)} / ${metricEvents.length} 条</small></h3>
        <div class="health-detail-scroll"><table class="health-detail-table"><thead><tr>
          <th scope="col">事件时间</th><th scope="col">指标</th><th scope="col">订单号</th><th scope="col">标题</th><th scope="col">说明</th>
        </tr></thead><tbody>${metricEventHtml}</tbody></table></div>
      </div>`;
    modal.classList.remove('hidden');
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
    // 快捷告警标签
    q('#healthAlertBar')?.addEventListener('click', event => {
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
    // 快捷时间
    q('#healthQuickRanges')?.addEventListener('click', event => {
      const btn = event.target.closest('[data-health-quick-days]');
      if (btn) setQuickDays(Number(btn.dataset.healthQuickDays));
    });
    // 视图切换
    q('#healthViewMode')?.addEventListener('change', event => {
      state.viewMode = event.target.value;
      saveState();
      render();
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
    // 保存 / 应用 / 删除自定义视图
    q('#healthSaveViewBtn')?.addEventListener('click', () => {
      const label = window.prompt('为当前筛选条件命名（例如「马来西亚Redragon高危店铺」）', '');
      if (!label || !label.trim()) return;
      const views = getSavedViews();
      views.push({
        label: label.trim().slice(0, 28),
        statusFilter: state.statusFilter,
        alertFilter: state.alertFilter,
        shopIds: [...state.shopIds],
        viewMode: state.viewMode,
        quickDays: state.quickDays,
      });
      try { localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(views.slice(-12))); } catch (_) {}
      renderSavedViews();
      showToast(`已保存视图「${label.trim().slice(0, 28)}」`, 'ok');
    });
    q('#healthSavedViews')?.addEventListener('click', event => {
      const apply = event.target.closest('[data-health-saved-apply]');
      const del = event.target.closest('[data-health-saved-del]');
      const views = getSavedViews();
      if (apply) {
        const view = views[Number(apply.dataset.healthSavedApply)];
        if (!view) return;
        state = { ...state, ...view, shopIds: [...(view.shopIds || [])], selected: [] };
        saveState();
        render();
        showToast(`已应用视图「${view.label}」`, 'ok');
      } else if (del) {
        views.splice(Number(del.dataset.healthSavedDel), 1);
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
    // 表格委托：全选、单选、查看详情、事件弹窗、异常标签跳转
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
      if (event.target.id === 'healthShopDetailModal') closeShopDetail();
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
  }

  window.ShopeeHealthDashboard = {
    render,
    setLoading,
    setQuickDays,
    exportCsv: () => exportRows(visibleRows(), false),
    exportAbnormalCsv: () => exportRows(visibleRows(), true),
    getState: () => ({ ...state }),
    init,
  };
  init();
})();
