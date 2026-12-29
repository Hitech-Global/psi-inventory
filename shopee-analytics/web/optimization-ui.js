/* global window, document */
'use strict';

/**
 * 系统优化路线图（P0–P3）的前端呈现层。
 *
 * 不侵入 app.js —— 监听 app.js 已经派发的 shopee:view-changed，
 * 只在对应视图动态插入面板，失败时只在本面板内报错，不影响主页面。
 *
 * 面板：
 *   P0-① 数据健康度矩阵（系统设置 → 平台接入 → Shopee 子页签）
 *   P0-② Brand Portal 授权引导（矩阵内 + connections 视图）
 *   P0-③ 指标口径标签（overview KPI 区）
 */

(function () {
  const BASE = '/api/shopee-analytics';

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  async function getJson(url) {
    const response = await fetch(url, { headers: { accept: 'application/json' } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `HTTP ${response.status}`);
    return payload;
  }

  function toneOf(status) {
    if (status === 'ok') return 'good';
    if (status === 'needs_brand_portal' || status === 'no_endpoint') return 'info';
    return 'warn';
  }

  // ── P0-① 数据健康度矩阵 ────────────────────────────────────
  function matrixHtml(payload) {
    const domains = payload.domains || [];
    const shops = payload.shops || [];
    const head = domains.map(d => `<th class="matrix-domain" title="${esc(d.key)}">${esc(d.label)}</th>`).join('');
    const rows = shops.map(shop => {
      const cells = domains.map(d => {
        const cell = (shop.cells || []).find(c => c.key === d.key);
        if (!cell) return `<td class="matrix-cell"><span class="matrix-pill tone-warn">—</span></td>`;
        const tone = toneOf(cell.status);
        const title = `${cell.statusLabel} · ${cell.rows} 行${cell.lastDate ? ' · 至 ' + cell.lastDate : ''} · ${cell.hint}`;
        const mark = cell.status === 'ok' ? '●' : (cell.status === 'needs_brand_portal' ? '◇' : '○');
        return `<td class="matrix-cell"><span class="matrix-pill tone-${tone}" title="${esc(title)}">${mark}<span class="matrix-pill-label">${esc(cell.statusLabel)}</span></span></td>`;
      }).join('');
      return `<tr>
        <td class="matrix-shop"><strong>${esc(shop.shopName)}</strong><span class="matrix-shop-sub">${esc(shop.countryCode)} · ${esc(shop.brandCode)}</span></td>
        ${cells}
        <td class="matrix-count">${shop.okCount}/${shop.cells.length}</td>
      </tr>`;
    }).join('');

    const bpShops = shops.filter(s => (s.cells || []).some(c => c.key === 'shopBi' && c.status === 'needs_brand_portal'));
    const bpNotice = bpShops.length
      ? `<div class="opt-notice info">
           <div class="opt-notice-title">◇ ${bpShops.length} 家店的访客 / 店铺 BI / 直播总览需要 Brand Portal 授权</div>
           <div class="opt-notice-body">这些域平台只通过 Brand Portal（品牌主体）提供，未授权时无法自动同步，只能靠卖家中心导出导入。
           「直播应用」授权了也不够——平台上没有「列出这家店播过哪几场」的端点。
           <a href="#platformShopeeApps">去上方应用授权 →</a></div>
         </div>`
      : '';

    return `<section class="panel opt-panel" id="optHealthMatrixPanel">
      <div class="panel-head">
        <div>
          <h2>数据健康度矩阵</h2>
          <p>一家店 × 一个数据域 = 一格。一眼看出哪个域有数、哪个域空着、空的原因是什么。悬停可看详情与原因。</p>
        </div>
        <div class="panel-head-actions">
          <span class="opt-grade">来源等级 <b>A</b> · 数据库一手统计</span>
          <button class="ghost" type="button" id="optMatrixRefresh">刷新</button>
        </div>
      </div>
      ${bpNotice}
      <div class="table-wrap status-table-wrap">
        <table class="matrix-table">
          <thead><tr><th>店铺</th>${head}<th>有数/总域</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="' + (domains.length + 2) + '" class="empty">没有已激活的店铺。</td></tr>'}</tbody>
        </table>
      </div>
      <div class="opt-legend">
        <span><b class="tone-good">●</b> 有数据</span>
        <span><b class="tone-warn">○</b> 无数据/未同步</span>
        <span><b class="tone-info">◇</b> 需 Brand Portal</span>
        <span class="opt-limitation">行数只表示有落库，不代表覆盖完整日期；具体缺口见左侧「数据状态」页。</span>
      </div>
    </section>`;
  }

  function showMatrixError(message) {
    const host = document.getElementById('optHealthMatrixHost');
    if (!host) return;
    host.innerHTML = `<section class="panel opt-panel"><div class="panel-head"><h2>数据健康度矩阵</h2></div>
      <div class="opt-notice warn"><div class="opt-notice-title">读取失败</div><div class="opt-notice-body">${esc(message)}</div></div></section>`;
  }

  let matrixLoaded = false;
  async function loadHealthMatrix(force) {
    const host = document.getElementById('optHealthMatrixHost');
    if (!host) return;
    if (matrixLoaded && !force) return;
    try {
      const payload = await getJson(`${BASE}/optimization/health-matrix`);
      host.innerHTML = matrixHtml(payload);
      matrixLoaded = true;
      const refresh = document.getElementById('optMatrixRefresh');
      if (refresh) refresh.addEventListener('click', () => loadHealthMatrix(true));
    } catch (error) {
      showMatrixError(error.message);
    }
  }

  // 矩阵合并到「系统设置 → 平台接入 → Shopee」子页签下（幂等）。
  // 平台接入模块是按需加载的，面板还没建好时返回 false，等它建好后再次调用。
  function ensureMatrixHost() {
    const panel = document.getElementById('platformPanelShopee');
    if (!panel) return false;
    if (document.getElementById('optHealthMatrixHost')) return true;
    const host = document.createElement('div');
    host.id = 'optHealthMatrixHost';
    const sub = panel.querySelector('#shopeeSubMatrix');
    const guide = document.getElementById('shopeeCapabilityGuide');
    if (sub) sub.appendChild(host);
    else if (guide) guide.parentNode.insertBefore(host, guide);
    else panel.appendChild(host);
    return true;
  }

  // ── P0-③ 指标口径标签（overview）──────────────────────────
  function ensureMetricSourcesNote() {
    const view = document.getElementById('view-overview');
    if (!view || document.getElementById('optMetricSourcesNote')) return;
    const note = document.createElement('div');
    note.id = 'optMetricSourcesNote';
    note.className = 'opt-metric-note';
    note.innerHTML = `<span class="opt-metric-note-badge">口径</span>
      总览里的销售额 / 订单来自「店铺 BI 报表或订单汇总」，访客 / 点击只有卖家中心导出才有（API 取不到）。
      每个数都标了来源：API 同步会自己更新，导出导入只到导入那天。来源等级 A（一手）/ B（官方端点）/ C（页面核对）。`;
    view.insertBefore(note, view.firstChild);
  }

  // ── P1-① 广告决策台（ads 视图）─────────────────────────────
  function fmtNum(v) {
    const n = Number(v) || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
    return String(Math.round(n));
  }
  function fmtMoney(v) {
    return '¥' + (Number(v) || 0).toFixed(2);
  }
  function fmtAmount(v) {
    return Number(v || 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  }
  // 广告花费：人民币折算值是主值，原币写在第二行方便核对；缺汇率显示「—」而不是 ¥0.00。
  function moneyCell(row) {
    const original = row.currency
      ? `${fmtAmount(row.expense)} ${esc(row.currency)}`
      : fmtAmount(row.expense);
    if (row.expenseCny === null || row.expenseCny === undefined) {
      return `<td>—<div class="opt-kpi-note">${original}（未配置汇率）</div></td>`;
    }
    return `<td>${fmtMoney(row.expenseCny)}<div class="opt-kpi-note">${original}</div></td>`;
  }

  function decisionFilterContext() {
    const shopValue = document.getElementById('shopSelect')?.value || '';
    const shopId = Number(shopValue);
    const startDate = document.getElementById('startDate')?.value || '';
    const endDate = document.getElementById('endDate')?.value || '';
    return {
      shopIds: Number.isInteger(shopId) && shopId > 0 ? [shopId] : [],
      startDate: /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : '',
      endDate: /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : '',
    };
  }

  function decisionQueryString(ctx) {
    const params = new URLSearchParams();
    if (ctx.shopIds.length) params.set('shop_ids', ctx.shopIds.join(','));
    if (ctx.startDate && ctx.endDate) {
      params.set('start_date', ctx.startDate);
      params.set('end_date', ctx.endDate);
    } else {
      params.set('days', '30');
    }
    return params.toString();
  }

  const SETTING_FIELD_LABELS = {
    status: '状态', biddingMethod: '竞价方式', campaignBudget: '日预算',
    targetRoas: 'Target ROAS', enhancedCpc: '增强 CPC', selectedKeywordCount: '关键词数',
  };

  function decisionHtml(board, settings, ctx) {
    const rangeLabel = board.windowStart && board.windowEnd
      ? `${board.windowStart} → ${board.windowEnd}（${board.windowDays} 天）`
      : `近 ${board.windowDays} 天`;
    const scopeLabel = board.shopIds && board.shopIds.length
      ? `店铺 ${board.shopIds.join('、')}`
      : '全部店铺';
    const wasteList = board.waste || [];
    const scaleList = board.scale || [];
    const settingList = settings.campaigns || [];
    const productCell = r => {
      const thumb = typeof window.productThumbHtml === 'function' ? window.productThumbHtml(r) : '';
      const name = r.itemName ? esc(r.itemName) : `#${esc(r.itemId)}`;
      return `<td><span class="product-cell">${thumb}<span class="product-cell-text"><strong class="opt-product-name">${name}</strong><small class="opt-product-id">#${esc(r.itemId)}</small></span></span></td>`;
    };
    const wasteRows = wasteList.map(r =>
      `<tr><td>${esc(r.shopId)}</td>${productCell(r)}${moneyCell(r)}<td>${fmtNum(r.clicks)}</td><td>${fmtNum(r.orders)}</td></tr>`
    ).join('') || `<tr><td colspan="5" class="empty">${esc(rangeLabel)}没有「花了钱零订单」的商品。</td></tr>`;
    const scaleRows = scaleList.map(r =>
      `<tr><td>${esc(r.shopId)}</td>${productCell(r)}<td>${r.roas.toFixed(2)}</td>${moneyCell(r)}<td>${fmtNum(r.orders)}</td></tr>`
    ).join('') || `<tr><td colspan="5" class="empty">${esc(rangeLabel)}没有 ROAS ≥ 3 的商品。</td></tr>`;
    const missingCurrencies = (board.fx && board.fx.missingCurrencies) || [];
    const missingNote = missingCurrencies.length
      ? `<div class="opt-kpi-note">未配置汇率：${missingCurrencies.map(esc).join('、')}（这些币种的花费未折算，显示原币）</div>`
      : '';
    const settingRows = settingList.slice(0, 10).map(r => {
      const fields = (r.lastChangedFields || []).map(key => SETTING_FIELD_LABELS[key] || key).join('、');
      return `<tr><td>${esc(r.shopId)}</td><td>${esc(r.campaignId)}</td><td>${r.changes}</td><td>${r.snapshots == null ? '—' : r.snapshots}</td><td>${r.lastChangeAt ? esc(r.lastChangeAt.slice(0, 10)) : '—'}</td><td>${esc(fields || '—')}</td></tr>`;
    }).join('') || `<tr><td colspan="6" class="empty">${esc(rangeLabel)}没有实际发生设置变更的 Campaign。</td></tr>`;
    return `<section class="panel opt-panel opt-decision-panel" id="optDecisionPanel">
      <details class="opt-decision-details">
        <summary class="opt-decision-summary">
          <span class="opt-decision-summary-main">
            <strong>广告决策台 · 可执行清单</strong>
            <span class="opt-decision-chip warn">浪费花费 ${wasteList.length}</span>
            <span class="opt-decision-chip good">放量候选 ${scaleList.length}</span>
            <span class="opt-decision-chip info">设置变更 ${settingList.length}</span>
          </span>
          <span class="opt-decision-range">${esc(rangeLabel)} · ${esc(scopeLabel)} · 点击展开</span>
        </summary>
        <div class="opt-decision-body">
          <div class="opt-decision-note">宽归因口径，只当线索，不当广告归因。来源等级 <b>A</b> · shopee_ad_item_daily · 随顶部店铺/日期筛选。</div>
          <div class="opt-two-col">
            <div>
              <div class="opt-subhead waste">浪费花费榜 · 建议暂停/降出价</div>
              <div class="table-wrap"><table><thead><tr><th>店铺</th><th>商品</th><th>花费（折人民币）</th><th>点击</th><th>订单</th></tr></thead><tbody>${wasteRows}</tbody></table></div>
            </div>
            <div>
              <div class="opt-subhead scale">放量候选 · ROAS ≥ 3</div>
              <div class="table-wrap"><table><thead><tr><th>店铺</th><th>商品</th><th>ROAS</th><th>花费（折人民币）</th><th>订单</th></tr></thead><tbody>${scaleRows}</tbody></table></div>
            </div>
          </div>
          <div class="opt-subhead">设置变更回溯 · 实际发生变更的 Campaign</div>
          <div class="table-wrap"><table><thead><tr><th>店铺</th><th>Campaign</th><th>实际变更次数</th><th>快照数</th><th>最近变更</th><th>变更字段</th></tr></thead><tbody>${settingRows}</tbody></table></div>
          ${missingNote}
          <div class="opt-limitation-inline">${esc(board.limitations[0])} ${esc(settings.hint)}</div>
        </div>
      </details>
    </section>`;
  }

  async function loadDecisionBoard(force) {
    const host = document.getElementById('optDecisionHost');
    if (!host) return;
    const ctx = decisionFilterContext();
    const query = decisionQueryString(ctx);
    if (host.dataset.loaded && host.dataset.key === query && !force) return;
    try {
      const [board, settings] = await Promise.all([
        getJson(`${BASE}/optimization/ad-decision/waste-scale?${query}`),
        getJson(`${BASE}/optimization/ad-decision/settings?${query}`),
      ]);
      host.innerHTML = decisionHtml(board, settings, ctx);
      host.dataset.loaded = '1';
      host.dataset.key = query;
    } catch (error) {
      host.innerHTML = `<section class="panel opt-panel"><div class="opt-notice warn"><div class="opt-notice-title">广告决策台读取失败</div><div class="opt-notice-body">${esc(error.message)}</div></div></section>`;
    }
  }

  function ensureDecisionHost() {
    const view = document.getElementById('view-ads');
    if (!view || document.getElementById('optDecisionHost')) return;
    const host = document.createElement('div');
    host.id = 'optDecisionHost';
    // ★ 放到 Product Card / 各广告页签之后，折叠为摘要条：不占首屏，也不脱离顶部店铺和日期筛选。
    view.appendChild(host);
  }

  // ── P1-② 费用闭环（orders 视图）────────────────────────────
  function feeHtml(data) {
    const coverage = data.coverage === null ? '—' : (data.coverage * 100).toFixed(1) + '%';
    // ★ 佣金合计 = 逐币种按当前汇率折算后的人民币合计；
    //   null 表示没有任何币种能折算（汇率没配），显示「—」而不是 0。
    const commission = (data.commissionTotal === null || data.commissionTotal === undefined)
      ? '—'
      : fmtMoney(data.commissionTotal);
    // 原币明细：方便核对人民币合计是怎么来的（按金额从大到小）。
    const byCur = data.commissionByCurrency || {};
    const parts = Object.keys(byCur)
      .filter(code => Number(byCur[code]) !== 0)
      .sort((a, b) => Number(byCur[b]) - Number(byCur[a]))
      .map(code => `${Number(byCur[code]).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} ${esc(code)}`);
    const detail = parts.length ? `<div class="opt-kpi-note">${parts.join(' · ')}</div>` : '';
    const missingCurrencies = (data.fx && data.fx.missingCurrencies) || [];
    const missingNote = missingCurrencies.length
      ? `<div class="opt-kpi-note">未配置汇率：${missingCurrencies.map(esc).join('、')}（未计入合计）</div>`
      : '';
    // ★ 托管金额（订单结算 escrow_amount）—— 后端已经逐币种折算好了，
    //   以前前端只渲染了佣金合计，托管金额完全没摆出来。
    const escrow = (data.escrowTotal === null || data.escrowTotal === undefined)
      ? '—'
      : fmtMoney(data.escrowTotal);
    const escrowByCur = data.escrowByCurrency || {};
    const escrowParts = Object.keys(escrowByCur)
      .filter(code => Number(escrowByCur[code]) !== 0)
      .sort((a, b) => Number(escrowByCur[b]) - Number(escrowByCur[a]))
      .map(code => `${Number(escrowByCur[code]).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} ${esc(code)}`);
    const escrowDetail = escrowParts.length
      ? `<div class="opt-kpi-note">${escrowParts.join(' · ')}</div>` : '';
    const unknownCurrency = Number(data.unknownCurrencyCount) || 0;
    const unknownNote = unknownCurrency > 0
      ? `<div class="opt-kpi-note">另有 ${unknownCurrency.toLocaleString('zh-CN')} 条费用缺币种，未计入合计</div>`
      : '';
    return `<section class="panel opt-panel" id="optFeePanel">
      <div class="panel-head">
        <div><h2>订单费用与可算利润</h2><p>费用不是全量覆盖。只有费用齐全的订单才进利润计算，缺失的不能当 0 成本。</p></div>
        <span class="opt-grade">来源等级 <b>A</b></span>
      </div>
      <div class="opt-mini-kpi">
        <div><span>订单总数</span><b>${data.ordersCount}</b><div class="opt-kpi-note">当前筛选区间内已同步的订单</div></div>
        <div><span>有费用记录</span><b>${data.feeCount}</b><div class="opt-kpi-note">已抓到结算费用的订单</div></div>
        <div><span>费用覆盖率</span><b>${coverage}</b><div class="opt-kpi-note">有费用记录 ÷ 订单总数</div></div>
        <div><span>佣金合计（折人民币）</span><b>${commission}</b>${detail}${missingNote}</div>
        <div><span>托管金额（折人民币）</span><b>${escrow}</b>${escrowDetail}${missingNote}${unknownNote}</div>
      </div>
      <div class="opt-limitation-inline">${esc(data.hint)} ${(data.limitations || []).map(esc).join(' ')}</div>
    </section>`;
  }
  async function loadFeeClosure(force) {
    const host = document.getElementById('optFeeHost');
    if (!host) return;
    if (host.dataset.loaded && !force) return;
    try {
      host.innerHTML = feeHtml(await getJson(`${BASE}/optimization/fee-closure`));
      host.dataset.loaded = '1';
    } catch (error) {
      host.innerHTML = `<div class="opt-notice warn">费用闭环读取失败：${esc(error.message)}</div>`;
    }
  }
  function ensureFeeHost() {
    const view = document.getElementById('view-orders');
    if (!view || document.getElementById('optFeeHost')) return;
    const host = document.createElement('div');
    host.id = 'optFeeHost';
    view.insertBefore(host, view.firstChild);
  }

  // ── P2-① 直播分层（content 视图）───────────────────────────
  function liveHtml(data) {
    const tone = data.layer === 'has_data' ? 'good' : 'info';
    return `<section class="panel opt-panel" id="optLivePanel">
      <div class="panel-head"><div><h2>直播数据状态</h2><p>把「直播没数据」拆开：没开播、未同步，还是需要 Brand Portal。不拿空表硬充看板。</p></div></div>
      <div class="opt-notice ${tone === 'good' ? 'info' : 'info'}">
        <div class="opt-notice-title">${esc(data.statusLabel)}</div>
        <div class="opt-notice-body">${esc(data.statusHint)}</div>
      </div>
      <div class="opt-mini-kpi">
        <div><span>直播日记录</span><b>${data.liveDays}</b></div>
        <div><span>场次记录</span><b>${data.sessions}</b></div>
        <div><span>最近日期</span><b>${esc(data.lastDate || '—')}</b></div>
      </div>
      <div class="opt-limitation-inline">${esc(data.note)}</div>
    </section>`;
  }
  async function loadLiveLayers(force) {
    const host = document.getElementById('optLiveHost');
    if (!host) return;
    if (host.dataset.loaded && !force) return;
    try {
      host.innerHTML = liveHtml(await getJson(`${BASE}/optimization/livestream-layers`));
      host.dataset.loaded = '1';
    } catch (error) {
      host.innerHTML = `<div class="opt-notice warn">直播数据状态读取失败：${esc(error.message)}</div>`;
    }
  }
  function ensureLiveHost() {
    if (document.getElementById('optLiveHost')) return;
    const host = document.createElement('div');
    host.id = 'optLiveHost';
    // ★「直播数据状态」只属于「直播」页签 ——
    //   以前挂在 view-content 最前面，切到短视频/联盟营销也一直显示，
    //   看着像短视频页也带了直播看板。挂进直播面板里就会跟着页签显示/隐藏。
    const livePanel = document.getElementById('contentPanelLive');
    if (livePanel) {
      livePanel.insertBefore(host, livePanel.firstChild);
      return;
    }
    const view = document.getElementById('view-content');
    if (view) view.insertBefore(host, view.firstChild);
  }

  // ── P3-② 数据新鲜度（status 视图）──────────────────────────
  function bindImportButtons(root) {
    root.querySelectorAll('[data-import-btn]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = document.getElementById(btn.dataset.importBtn);
        if (target) target.click();
        else btn.textContent = '入口在下方状态面板';
      });
    });
  }
  function freshnessHtml(data) {
    const rows = (data.items || []).map(i => {
      const tone = i.state === 'fresh' ? 'good' : (i.state === 'stale' || i.state === 'old' ? 'warn' : 'bad');
      const label = { fresh: '新鲜', stale: '陈旧', old: '过期', never: '从未同步', unavailable: '不可查' }[i.state] || i.state;
      const syncText = i.hoursAgo === null ? '—' : `${i.hoursAgo} 小时前`;
      const dateLine = i.lastDate ? `<small class="opt-fresh-sub">截至 ${esc(i.lastDate)}</small>` : '';
      const coverage = data.shopsTotal ? `${i.shopsCovered}/${data.shopsTotal}` : (i.shopsCovered || '—');
      const actionBtn = i.action === 'import_traffic'
        ? '<button class="opt-import-btn" type="button" data-import-btn="openShopTrafficImportBtn">导入访客数据</button>'
        : i.action === 'import_livestream'
          ? '<button class="opt-import-btn" type="button" data-import-btn="openShopLivestreamImportBtn">导入直播报表</button>'
          : '';
      const authLink = i.needs === 'brand_portal'
        ? '<a class="opt-fresh-link" href="/connections.html" target="_blank" rel="noopener">去授权 →</a>'
        : '';
      const reason = i.reason
        ? `<div class="opt-fresh-reason">${esc(i.reason)}</div>${actionBtn}${authLink}`
        : '';
      return `<tr>
        <td>${esc(i.label)}</td>
        <td><strong>${syncText}</strong>${dateLine}</td>
        <td class="opt-fresh-coverage">${coverage}</td>
        <td><span class="status-dot-text tone-${tone}"><i class="status-dot" aria-hidden="true"></i>${label}</span></td>
        <td>${reason}</td>
      </tr>`;
    }).join('');
    const attention = Number(data.attentionCount) || 0;
    const stale = Number(data.staleCount) || 0;
    const never = Number(data.neverCount) || 0;
    const summary = attention
      ? `${attention} 个域需关注（${stale} 陈旧/过期${never ? ` · ${never} 从未同步` : ''}）`
      : '全部数据域新鲜';
    return `<section class="panel opt-panel" id="optFreshnessPanel">
      <div class="panel-head">
        <div><h2>数据新鲜度监控</h2><p>每个数据域距最近一次同步多久、覆盖几家店。阈值：≤36h 新鲜、36–96h 陈旧、>96h 过期。</p></div>
        <div class="panel-head-actions">
          <span class="opt-grade">来源等级 <b>A</b> · ${summary}</span>
          <button class="ghost" type="button" id="optFreshnessRefresh">刷新</button>
        </div>
      </div>
      <div class="table-wrap"><table><thead><tr><th>数据域</th><th>最近同步</th><th>覆盖店铺</th><th>状态</th><th>原因与操作</th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>`;
  }
  async function loadFreshness(force) {
    const host = document.getElementById('optFreshnessHost');
    if (!host) return;
    if (host.dataset.loaded && !force) return;
    try {
      host.innerHTML = freshnessHtml(await getJson(`${BASE}/optimization/freshness`));
      host.dataset.loaded = '1';
      const refresh = host.querySelector('#optFreshnessRefresh');
      if (refresh) refresh.addEventListener('click', () => loadFreshness(true));
      bindImportButtons(host);
    } catch (error) {
      host.innerHTML = `<div class="opt-notice warn">新鲜度读取失败：${esc(error.message)}</div>`;
    }
  }
  function ensureFreshnessHost() {
    const extra = document.getElementById('statusExtraHost');
    const view = document.getElementById('view-status');
    if (!view || document.getElementById('optFreshnessHost')) return;
    const host = document.createElement('div');
    host.id = 'optFreshnessHost';
    // 折叠进「数据域新鲜度与导入说明」，主视觉只保留一张店铺状态主表。
    if (extra) extra.appendChild(host);
    else view.insertBefore(host, view.firstChild);
  }

  // ── P1-③ 数据导入中心 + P0-② Brand Portal 批量引导 ──────────
  // 平台没有 Brand Ads / Live Ads 的投放数据端点，也没有「列出直播场次」的端点；
  // 这些只能卖家中心导出导入。这里把入口和原因集中说明，不再只藏在各页小字里。
  function ensureImportCenter() {
    const view = document.getElementById('view-status');
    if (!view || document.getElementById('optImportCenter')) return;
    const host = document.createElement('div');
    host.id = 'optImportCenter';
    host.innerHTML = `<section class="panel opt-panel">
      <div class="panel-head">
        <div>
          <h2>数据导入中心</h2>
          <p>平台没有接口的数据，只能卖家中心导出后从这里导入。点击按钮打开对应导入框；每一类都写明为什么必须导入。</p>
        </div>
      </div>
      <div class="opt-import-grid">
        <div class="opt-import-card">
          <h4>访客数据</h4>
          <p>访客 / 点击 API 取不到，需卖家中心导出导入。</p>
          <button class="opt-import-btn" type="button" data-import-btn="openShopTrafficImportBtn">导入访客数据</button>
        </div>
        <div class="opt-import-card">
          <h4>广告报告</h4>
          <p>「加入购物车」等字段开放平台 Ads 接口没有，需导出报告。</p>
          <button class="opt-import-btn" type="button" data-import-btn="openSellerCentreAdImportBtn">导入广告报告</button>
        </div>
        <div class="opt-import-card">
          <h4>品牌 / 直播广告（Brand Ads · Live Ads）</h4>
          <p>平台没有投放数据端点（不是权限没勾）。只能卖家中心导出；Live 单场表现需已知 session_id 才可查。</p>
          <span class="opt-import-note">无接口 · 走导出导入</span>
          <button class="opt-import-btn" type="button" data-import-btn="openShopLivestreamImportBtn">导入直播报表</button>
          <a class="opt-fresh-link" href="/connections.html" target="_blank" rel="noopener">去 Brand Portal 授权 →</a>
        </div>
        <div class="opt-import-card">
          <h4>通用数据导入</h4>
          <p>订单 / 商品 / 其他卖家中心报表，从通用导入入口进来。</p>
          <button class="opt-import-btn" type="button" data-import-btn="openStatusImportBtn">打开通用导入</button>
        </div>
      </div>
      <div class="opt-bp-guide">
        <div>
          <strong>◇ Brand Portal 批量引导</strong>
          <span>访客、店铺 BI、直播总览由 Brand Portal（品牌主体）提供；未授权时这些域只能导入、不自动更新。</span>
        </div>
        <a href="/connections.html" target="_blank" rel="noopener">去平台接入页完成授权 →</a>
      </div>
    </section>`;
    const extra = document.getElementById('statusExtraHost');
    if (extra) extra.appendChild(host);
    else {
      const freshness = document.getElementById('optFreshnessHost');
      if (freshness && freshness.nextSibling) view.insertBefore(host, freshness.nextSibling);
      else view.appendChild(host);
    }
    bindImportButtons(host);
  }

  function onViewChanged(event) {
    const view = event && event.detail && event.detail.view;
    if (view === 'status') {
      ensureFreshnessHost();
      ensureImportCenter();
      loadFreshness(false);
    } else if (view === 'settings') {
      ensureMatrixHost();
      loadHealthMatrix(false);
    } else if (view === 'overview') {
      ensureMetricSourcesNote();
    } else if (view === 'ads') {
      ensureDecisionHost();
      loadDecisionBoard(false);
    } else if (view === 'orders') {
      ensureFeeHost();
      loadFeeClosure(false);
    } else if (view === 'content') {
      ensureLiveHost();
      loadLiveLayers(false);
    }
  }

  window.addEventListener('shopee:view-changed', onViewChanged);

  // 决策台跟随顶部店铺 / 日期筛选：变更时按新条件重新读取（同一条件缓存复用）。
  function refreshDecisionOnFilterChange() {
    if (!document.getElementById('optDecisionHost')) return;
    if (document.getElementById('view-ads')?.classList.contains('hidden')) return;
    loadDecisionBoard(false).catch(() => {});
  }
  window.addEventListener('shopee-date-range-changed', refreshDecisionOnFilterChange);
  document.addEventListener('change', event => {
    if (event.target && event.target.id === 'shopSelect') refreshDecisionOnFilterChange();
  });

  // app.js 可能在 optimization-ui.js 之后才完成首屏 switchView，
  // 也可能之前就已经切到默认视图 —— 两种都覆盖：DOMContentLoaded 后再探测一次。
  function probeInitialView() {
    const visible = (id) => {
      const el = document.getElementById(id);
      return el && !el.classList.contains('hidden');
    };
    if (visible('view-status')) {
      ensureFreshnessHost(); ensureImportCenter();
      loadFreshness(false);
    }
    if (visible('view-settings')) {
      ensureMatrixHost(); loadHealthMatrix(false);
    }
    if (visible('view-overview')) ensureMetricSourcesNote();
    if (visible('view-ads')) { ensureDecisionHost(); loadDecisionBoard(false); }
    if (visible('view-orders')) { ensureFeeHost(); loadFeeClosure(false); }
    if (visible('view-content')) { ensureLiveHost(); loadLiveLayers(false); }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(probeInitialView, 100));
  } else {
    setTimeout(probeInitialView, 100);
  }

  window.ShopeeOptimization = { ensureMatrixHost, loadHealthMatrix, matrixHtml };
})();
