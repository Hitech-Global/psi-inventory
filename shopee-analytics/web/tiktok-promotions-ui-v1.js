'use strict';

/**
 * TikTok 板块「店铺活动」页 UI。
 * 数据源：/tiktok/shops/:shopId/promotions（落库促销 + 优惠券的补全聚合）；
 * 官方商品/SKU 折扣明细按需从 /tiktok/shops/:shopId/promotions/:activityId/detail 补全。
 */
(() => {
  const BASE = '/api/shopee-analytics';
  const ACTIVITY_COLUMNS = [
    { key: 'id', label: '活动 ID', cls: 'mono' },
    { key: 'title', label: '活动标题', cls: 'title' },
    { key: 'activityTypeLabel', label: '活动类型' },
    { key: 'statusLabel', label: '状态', cls: 'status' },
    { key: 'discountSummary', label: '折扣摘要' },
    { key: 'productLevelLabel', label: '商品层级' },
    { key: 'beginTime', label: '开始时间', cls: 'time' },
    { key: 'endTime', label: '结束时间', cls: 'time' },
    { key: 'durationText', label: '持续' },
    { key: 'participationLimit', label: '参与限制' },
  ];
  const COUPON_COLUMNS = [
    { key: 'id', label: '券 ID', cls: 'mono' },
    { key: 'title', label: '券标题', cls: 'title' },
    { key: 'displayTypeLabel', label: '券类型' },
    { key: 'statusLabel', label: '状态', cls: 'status' },
    { key: 'discountSummary', label: '优惠' },
    { key: 'thresholdSummary', label: '门槛' },
    { key: 'productScopeLabel', label: '适用范围' },
    { key: 'usageSummary', label: '用量限制' },
    { key: 'claimRange', label: '领取时间', cls: 'time' },
    { key: 'redemptionSummary', label: '兑换有效期' },
    { key: 'targetSegmentLabel', label: '目标人群' },
    { key: 'promoCode', label: '促销码', cls: 'mono' },
  ];
  const ACTIVITY_STATUS_OPTIONS = [
    ['', '全部状态'], ['ONGOING', '进行中'], ['NOT_START', '未开始'],
    ['EXPIRED', '已过期'], ['DEACTIVATED', '已停用'],
  ];
  const COUPON_STATUS_OPTIONS = [
    ['', '全部状态'], ['ONGOING', '进行中'], ['ACTIVE', '生效中'], ['NOT_START', '未开始'],
    ['EXPIRED', '已过期'], ['DEACTIVATED', '已停用'],
  ];
  const ACTIVITY_TYPE_OPTIONS = [
    ['', '全部类型'], ['FIXED_PRICE', '固定价折扣'], ['DIRECT_DISCOUNT', '百分比折扣'],
    ['FLASHSALE', '商家秒杀'], ['LIVE_FLASHSALE', '直播秒杀'],
    ['CREATOR_LIVE_FLASHSALE', '达人直播秒杀'], ['SHIPPING_DISCOUNT', '运费折扣'],
    ['BUY_MORE_SAVE_MORE', '多买多优惠'], ['BUY_X_GET_Y', '买 X 赠 Y'], ['GIFT_WITH_PURCHASE', '购物赠礼'],
  ];
  const COUPON_TYPE_OPTIONS = [
    ['', '全部类型'], ['REGULAR', '普通券'], ['PROMO_CODE', '促销码'],
    ['LIVE', '直播券'], ['CHAT', '聊天券'], ['REVIEW', '评价券'], ['CREATOR_EXCLUSIVE', '达人专属券'],
  ];

  const state = {
    shopId: '',
    tab: 'activities',
    status: '',
    type: '',
    keyword: '',
    data: null,
    loading: false,
  };

  function $(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
  }
  function num(value) {
    const n = Number(value || 0);
    return Number.isFinite(n) ? n.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) : '0';
  }
  async function json(url, options) {
    const res = await fetch(url, options);
    if (!res.ok) {
      let detail = `${res.status} ${res.statusText}`;
      let code = '';
      try {
        const body = await res.json();
        detail = body.message || body.error || detail;
        code = body.error || '';
      } catch {}
      const error = new Error(detail);
      error.status = res.status;
      error.code = code;
      throw error;
    }
    return res.json();
  }
  function notice(kind, text) {
    const box = $('tiktokPromotionsNotice');
    if (!box) return;
    if (!text) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.classList.remove('hidden');
    const reauth = /SCOPE|TOKEN|AUTH|105005|40130|UNAUTHORIZED/i.test(String(text));
    box.innerHTML = '<div class="tiktok-notice ' + esc(kind) + '">' + esc(text)
      + (reauth ? ' <button type="button" class="ghost tk-promo-reauth" data-promo-reauth>去平台接入补授权</button>' : '')
      + '</div>';
    box.querySelector('[data-promo-reauth]')?.addEventListener('click', () => {
      const go = window.goToPlatformConnections;
      if (typeof go === 'function') go();
      else window.location.href = '/connections';
    });
  }
  function columns() { return state.tab === 'coupons' ? COUPON_COLUMNS : ACTIVITY_COLUMNS; }
  function rows() {
    const data = state.data || {};
    return state.tab === 'coupons' ? (data.coupons || []) : (data.activities || []);
  }
  function filteredRows() {
    const keyword = state.keyword.trim().toLowerCase();
    return rows().filter(row => {
      if (state.status && row.status !== state.status) return false;
      if (state.type && (state.tab === 'coupons' ? row.displayType : row.activityType) !== state.type) return false;
      if (!keyword) return true;
      const hay = [row.id, row.title, row.promoCode, row.discountSummary, row.activityTypeLabel, row.displayTypeLabel]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.includes(keyword);
    });
  }
  function syncFilterOptions() {
    const statusSelect = $('tiktokPromotionsStatus');
    const typeSelect = $('tiktokPromotionsType');
    if (statusSelect) {
      statusSelect.innerHTML = (state.tab === 'coupons' ? COUPON_STATUS_OPTIONS : ACTIVITY_STATUS_OPTIONS)
        .map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('');
      statusSelect.value = ACTIVITY_STATUS_OPTIONS.some(([v]) => v === state.status)
        || COUPON_STATUS_OPTIONS.some(([v]) => v === state.status) ? state.status : '';
      state.status = statusSelect.value;
    }
    if (typeSelect) {
      typeSelect.innerHTML = (state.tab === 'coupons' ? COUPON_TYPE_OPTIONS : ACTIVITY_TYPE_OPTIONS)
        .map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('');
      typeSelect.value = (state.tab === 'coupons' ? COUPON_TYPE_OPTIONS : ACTIVITY_TYPE_OPTIONS)
        .some(([v]) => v === state.type) ? state.type : '';
      state.type = typeSelect.value;
    }
  }
  function statusTone(status) {
    if (status === 'ONGOING' || status === 'ACTIVE') return 'ok';
    if (status === 'NOT_START') return 'info';
    if (status === 'EXPIRED') return 'muted';
    return 'warn';
  }
  function renderSummary() {
    const el = $('tiktokPromotionsSummary');
    if (!el) return;
    const s = (state.data && state.data.summary) || {};
    const meta = (state.data && state.data.meta) || [];
    const errored = meta.filter(m => m.lastCode);
    const cards = [
      ['促销活动', num(s.activityCount), '已落库活动条数'],
      ['进行中活动', num(s.ongoingActivities), '当前生效'],
      ['未开始活动', num(s.upcomingActivities), '等待开始'],
      ['优惠券', num(s.couponCount), '已落库券条数'],
      ['进行中券', num(s.ongoingCoupons), '当前可领 / 可用'],
      ['最近同步', s.syncedAt ? String(s.syncedAt).replace('T', ' ').slice(0, 16) : '未同步',
        errored.length ? `${errored.length} 项同步受限` : '来源：TikTok Promotion API'],
    ];
    el.innerHTML = cards.map(([label, value, hint]) =>
      '<div class="kpi-card"><div class="kpi-label">' + esc(label) + '</div>'
      + '<div class="kpi-value">' + esc(value) + '</div>'
      + '<div class="kpi-hint">' + esc(hint) + '</div></div>'
    ).join('');
  }
  function renderTable() {
    const head = $('tiktokPromotionsHead');
    const body = $('tiktokPromotionsBody');
    const title = $('tiktokPromotionsTableTitle');
    const meta = $('tiktokPromotionsTableMeta');
    if (!head || !body) return;
    const cols = columns();
    const all = rows();
    const list = filteredRows();
    if (title) title.textContent = state.tab === 'coupons' ? '优惠券明细' : '促销活动明细';
    if (meta) {
      const sync = (state.data && state.data.summary && state.data.summary.syncedAt)
        ? ' · 最近同步 ' + String(state.data.summary.syncedAt).replace('T', ' ').slice(0, 16) : '';
      meta.textContent = `共 ${all.length} 条，当前显示 ${list.length} 条${sync}`;
    }
    head.innerHTML = '<tr>' + cols.map(c => `<th>${esc(c.label)}</th>`).join('') + '<th>操作</th></tr>';
    if (!list.length) {
      body.innerHTML = '<tr><td class="empty" colspan="' + (cols.length + 1) + '">'
        + (all.length ? '没有符合筛选条件的结果。' : '暂无已同步的活动数据，点击「同步活动与优惠券」从 TikTok 拉取。')
        + '</td></tr>';
      return;
    }
    body.innerHTML = list.map(row => {
      const tds = cols.map(c => {
        let cell = esc(row[c.key] === undefined || row[c.key] === null || row[c.key] === '' ? '-' : row[c.key]);
        if (c.cls === 'status') {
          cell = '<span class="tk-promo-status tone-' + statusTone(row.status) + '">' + cell + '</span>';
        }
        return `<td class="${esc(c.cls || '')}">${cell}</td>`;
      }).join('');
      return '<tr>' + tds
        + '<td><button type="button" class="ghost tk-promo-detail-btn" data-promo-kind="' + esc(state.tab)
        + '" data-promo-id="' + esc(row.id) + '">详情</button></td></tr>';
    }).join('');
    body.querySelectorAll('[data-promo-id]').forEach(btn => {
      btn.addEventListener('click', () => openDetail(btn.dataset.promoKind, btn.dataset.promoId));
    });
  }
  function renderTabs() {
    document.querySelectorAll('[data-promo-tab]').forEach(btn => {
      const active = btn.dataset.promoTab === state.tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }
  function render() {
    renderTabs();
    syncFilterOptions();
    renderSummary();
    renderTable();
  }
  async function load() {
    if (!state.shopId) {
      notice('warn', '还没有选中的 TikTok 店铺，请先选择一家已接入的店铺。');
      render();
      return;
    }
    notice('', '');
    try {
      state.data = await json(`${BASE}/tiktok/shops/${encodeURIComponent(state.shopId)}/promotions`);
      const errored = (state.data.meta || []).filter(m => m.lastCode);
      if (errored.length) {
        notice('warn', `部分数据同步受限：${errored.map(m => `${m.dataset}（${m.lastCode}）`).join('、')}`
          + '。请确认已授权 Promotion Information 权限。');
      }
      render();
    } catch (error) {
      notice('error', '读取店铺活动失败：' + error.message);
      state.data = { activities: [], coupons: [], summary: {}, meta: [] };
      render();
    }
  }
  async function sync() {
    if (!state.shopId) { notice('error', '请先选择店铺'); return; }
    const btn = $('tiktokPromotionsSyncBtn');
    if (btn) { btn.disabled = true; btn.textContent = '同步中…'; }
    notice('info', '正在从 TikTok 同步促销活动与优惠券…');
    try {
      const res = await json(`${BASE}/tiktok/shops/${encodeURIComponent(state.shopId)}/openapi/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ datasets: ['promotionActivities', 'promotionCoupons'], limit: 100 }),
      });
      const failed = (res.steps || []).filter(s => !s.ok);
      notice(failed.length ? 'warn' : 'info',
        `同步完成：成功 ${res.syncedCount} 项` + (failed.length
          ? `，失败 ${failed.length} 项（首个：${failed[0].dataset} ${failed[0].code || ''} ${failed[0].message || ''}）`
          : ''));
      await load();
    } catch (error) {
      notice('error', '同步失败：' + error.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '同步活动与优惠券'; }
    }
  }
  function detailFields(row, kind) {
    const fields = kind === 'coupons'
      ? [['券 ID', row.id], ['标题', row.title], ['券类型', row.displayTypeLabel], ['状态', row.statusLabel],
        ['优惠', row.discountSummary], ['门槛', row.thresholdSummary], ['适用范围', row.productScopeLabel],
        ['用量限制', row.usageSummary], ['领取时间', row.claimRange], ['兑换有效期', row.redemptionSummary],
        ['目标人群', row.targetSegmentLabel], ['促销码', row.promoCode], ['创建来源', row.creationSource],
        ['创建时间', row.createTime], ['更新时间', row.updateTime]]
      : [['活动 ID', row.id], ['标题', row.title], ['活动类型', row.activityTypeLabel], ['状态', row.statusLabel],
        ['折扣摘要', row.discountSummary], ['商品层级', row.productLevelLabel], ['开始时间', row.beginTime],
        ['结束时间', row.endTime], ['持续时间', row.durationText], ['参与限制', row.participationLimit],
        ['活动指令', row.activityCommands], ['创建时间', row.createTime], ['更新时间', row.updateTime]];
    return '<div class="tk-promo-detail-grid">' + fields.map(([k, v]) =>
      '<div class="tk-promo-detail-item"><span>' + esc(k) + '</span><strong>' + esc(v || '-') + '</strong></div>'
    ).join('') + '</div>';
  }
  function openDetail(kind, id) {
    const modal = $('tiktokPromotionDetailModal');
    const title = $('tiktokPromotionDetailTitle');
    const sub = $('tiktokPromotionDetailSub');
    const body = $('tiktokPromotionDetailBody');
    if (!modal || !body) return;
    const list = kind === 'coupons' ? ((state.data && state.data.coupons) || []) : ((state.data && state.data.activities) || []);
    const row = list.find(item => String(item.id) === String(id));
    if (!row) return;
    if (title) title.textContent = row.title || row.id;
    if (sub) sub.textContent = (kind === 'coupons' ? '优惠券' : '促销活动') + ' · #' + row.id + ' · ' + (row.statusLabel || '');
    const rawBlock = '<details class="tk-promo-raw"><summary>查看已落库原始字段</summary><pre>'
      + esc(JSON.stringify(row.raw || {}, null, 2)) + '</pre></details>';
    const actionBlock = kind === 'activities'
      ? '<div class="tk-promo-detail-actions"><button type="button" class="primary" data-promo-fetch-detail="'
        + esc(row.id) + '">向官方补全商品 / 折扣明细</button></div><div id="tiktokPromotionLiveDetail"></div>'
      : '';
    body.innerHTML = detailFields(row, kind) + actionBlock + rawBlock;
    modal.classList.remove('hidden');
    body.querySelector('[data-promo-fetch-detail]')?.addEventListener('click', event => {
      event.currentTarget.disabled = true;
      event.currentTarget.textContent = '拉取中…';
      fetchLiveDetail(row.id, event.currentTarget);
    });
  }
  async function fetchLiveDetail(activityId, btn) {
    const host = $('tiktokPromotionLiveDetail');
    if (!host) return;
    try {
      const res = await json(`${BASE}/tiktok/shops/${encodeURIComponent(state.shopId)}/promotions/${encodeURIComponent(activityId)}/detail`);
      const data = (res && res.data) || {};
      const productKeys = ['products', 'product_list', 'items', 'skus', 'activity_products'];
      const found = productKeys.filter(k => Array.isArray(data[k]) && data[k].length);
      let html = '<div class="tk-promo-live-head">官方活动详情（Get Activity）已补全</div>';
      if (data.discount) {
        html += '<div class="tk-promo-live-sub">折扣与门槛明细</div><pre>'
          + esc(JSON.stringify(data.discount, null, 2)) + '</pre>';
      }
      for (const key of found) {
        html += '<div class="tk-promo-live-sub">' + esc(key) + '（' + data[key].length + ' 项）</div><pre>'
          + esc(JSON.stringify(data[key].slice(0, 20), null, 2)) + '</pre>';
      }
      if (!data.discount && !found.length) {
        html += '<div class="tk-promo-live-sub">该活动官方未返回商品或折扣明细</div>';
      }
      html += '<details class="tk-promo-raw"><summary>官方完整响应</summary><pre>'
        + esc(JSON.stringify(data, null, 2)) + '</pre></details>';
      host.innerHTML = html;
      if (btn) { btn.disabled = false; btn.textContent = '重新拉取官方详情'; }
    } catch (error) {
      const msg = error.status === 403
        ? '仅超级管理员可触发官方实时详情拉取。'
        : '官方详情拉取失败：' + error.message;
      host.innerHTML = '<div class="tiktok-notice warn">' + esc(msg) + '</div>';
      if (btn) { btn.disabled = false; btn.textContent = '重试补全详情'; }
    }
  }
  function closeDetail() {
    $('tiktokPromotionDetailModal')?.classList.add('hidden');
  }
  function exportCsv() {
    const list = filteredRows();
    if (!list.length) { notice('warn', '当前没有可导出的活动数据'); return; }
    const cols = columns();
    const cell = v => '"' + String(v ?? '').replaceAll('"', '""') + '"';
    const lines = [cols.map(c => cell(c.label)).join(',')];
    for (const row of list) lines.push(cols.map(c => cell(row[c.key])).join(','));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tiktok-promotions-${state.tab}-${state.shopId || 'all'}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function bindEvents() {
    document.querySelectorAll('[data-promo-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.promoTab;
        state.status = '';
        state.type = '';
        render();
      });
    });
    $('tiktokPromotionsStatus')?.addEventListener('change', e => { state.status = e.target.value; renderTable(); });
    $('tiktokPromotionsType')?.addEventListener('change', e => { state.type = e.target.value; renderTable(); });
    $('tiktokPromotionsSearch')?.addEventListener('input', e => { state.keyword = e.target.value; renderTable(); });
    $('tiktokPromotionsSyncBtn')?.addEventListener('click', sync);
    $('tiktokPromotionsRefreshBtn')?.addEventListener('click', load);
    $('tiktokPromotionsExportBtn')?.addEventListener('click', exportCsv);
    $('closeTiktokPromotionDetailBtn')?.addEventListener('click', closeDetail);
    $('tiktokPromotionDetailModal')?.addEventListener('click', e => {
      if (e.target.id === 'tiktokPromotionDetailModal') closeDetail();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !$('tiktokPromotionDetailModal')?.classList.contains('hidden')) closeDetail();
    });
  }
  async function renderView({ shopId } = {}) {
    if (shopId) state.shopId = String(shopId);
    const select = $('tiktokPromotionsSelect');
    if (select && state.shopId) select.value = state.shopId;
    await load();
  }
  bindEvents();
  window.TikTokPromotionsUI = { render: renderView, load, sync, exportCsv, openDetail, closeDetail, state };
})();
