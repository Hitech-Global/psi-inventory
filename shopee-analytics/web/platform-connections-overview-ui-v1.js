'use strict';

/**
 * 「系统设置 → 平台接入」弹窗「数据概览」。
 *
 * 数据完全来自 /api/shopee-analytics/erp-capability（数据库一手统计），
 * 与主站「ERP 数据 → 数据总览」同源；这里补上 PRD 要的筛选器、
 * 异步读取任务、单元格弹窗、经营明细抽屉、空值二义、阈值告警与同步日志面板。
 */

(() => {
  const API = '/api/shopee-analytics';
  const TASK_API = `${API}/platform-connections`;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const num = value => {
    const n = Number(value);
    return Number.isFinite(n) ? n.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) : '—';
  };
  const pct = value => value === null || value === undefined || value === '' ? '—' : `${num(Number(value) * (Number(value) <= 1 ? 100 : 1))}%`;

  const state = {
    data: null,
    loading: false,
    filters: { country: '', brand: '', shopId: '', startDate: '', endDate: '' },
    logs: [],
  };

  const $ = selector => document.querySelector(selector);

  function queryString() {
    const params = new URLSearchParams();
    const f = state.filters;
    if (f.country) params.set('country', f.country);
    if (f.brand) params.set('brand', f.brand);
    if (f.shopId) params.set('shop_id', String(f.shopId));
    if (f.startDate) params.set('start_date', f.startDate);
    if (f.endDate) params.set('end_date', f.endDate);
    return params.toString();
  }

  function notice(message, tone = '') {
    const node = $('#shopeeErpNotice');
    if (!node) return;
    node.className = `erp-notice ${tone}`;
    node.textContent = message;
  }

  function dash(kind, title) {
    // 空值两种语义：未授权无权限 / 暂无业务数据 —— 不能都写成一个横杠。
    return `<span class="oam-dash oam-dash-${esc(kind)}" title="${esc(title)}">—</span>`;
  }

  function alertCell(value, text, threshold, over) {
    const bad = value !== null && value !== undefined && value !== '' && over(Number(value), threshold);
    return `<span class="${bad ? 'oam-alert' : ''}"${bad ? ` title="超过阈值 ${threshold}"` : ''}>${esc(text)}</span>`;
  }

  function renderFilterBar() {
    const host = $('#shopeeErpOverview');
    if (!host || $('#oamOverviewFilter')) return;
    const data = state.data;
    const shops = (data?.shops || []);
    const countries = [...new Set(shops.map(s => s.countryCode).filter(Boolean))].sort();
    const brands = [...new Set(shops.map(s => s.brandCode || s.brandName).filter(Boolean))].sort();
    const bar = document.createElement('div');
    bar.id = 'oamOverviewFilter';
    bar.className = 'oam-overview-filter';
    bar.innerHTML = `<div class="oam-filter-row">
      <label>国家 <select data-oam-filter="country"><option value="">全部国家</option>${countries.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select></label>
      <label>品牌 <select data-oam-filter="brand"><option value="">全部品牌</option>${brands.map(b => `<option value="${esc(b)}">${esc(b)}</option>`).join('')}</select></label>
      <label>店铺 <select data-oam-filter="shopId"><option value="">全部店铺</option>${shops.map(s => `<option value="${esc(s.shopId)}">${esc(s.operatorLabel || s.displayName || s.shopId)}</option>`).join('')}</select></label>
      <label>日期 <input type="date" data-oam-filter="startDate"> — <input type="date" data-oam-filter="endDate"></label>
      <button type="button" class="oam-filter-btn primary-btn" data-oam-overview="read">读取数据</button>
      <button type="button" class="oam-filter-btn" data-oam-overview="reset">重置</button>
      <span class="oam-filter-hint" id="oamOverviewTaskHint"></span>
    </div>`;
    host.insertBefore(bar, host.firstChild);
    bar.addEventListener('change', event => {
      const key = event.target.dataset.oamFilter;
      if (!key) return;
      state.filters[key] = event.target.value;
      load();
    });
    bar.addEventListener('click', event => {
      const kind = event.target.closest('[data-oam-overview]')?.dataset.oamOverview;
      if (kind === 'reset') {
        state.filters = { country: '', brand: '', shopId: '', startDate: '', endDate: '' };
        bar.querySelectorAll('[data-oam-filter]').forEach(input => { input.value = ''; });
        load();
      } else if (kind === 'read') readData();
    });
  }

  function renderCapabilityRows(data) {
    const host = $('#erpCapabilityRows');
    if (!host) return;
    const capabilities = data.capabilities || [];
    host.innerHTML = capabilities.map((item, index) => {
      const has = Number(item.totalDays) > 0;
      const amount = item.coverageLabel || `${item.shopsWithData || 0} 家 · ${num(item.totalDays || 0)} 条`;
      const info = item.endpointInfo || {};
      const application = item.application ? (item.applicationCategory || item.application) : '';
      let remedy = '<span class="apps-note-detail">—</span>';
      if (info.unavailable) {
        remedy = `<button type="button" class="oam-link" data-oam-risk="${esc(item.key)}">平台上没有这个端点</button>`;
        if (info.note) remedy += `<br /><span class="apps-note-detail">${esc(info.note)}</span>`;
      } else if (has) remedy = '<span class="bound-tag api">已同步</span>';
      else if (info.permissionPool) remedy = `<button type="button" class="oam-link" data-oam-risk="${esc(item.key)}">要勾接口权限</button><br /><span class="apps-note-detail">后台勾上 <code>${esc(String(info.permissionPool).toLowerCase())}</code></span>`;
      return `<tr>
        <td class="apps-app">${esc(item.name)}<small>${esc(item.source || '')}</small></td>
        <td class="apps-note">${application ? `<span class="bound-tag api">${esc(application)} 类</span>` : dash('noauth', '该能力未绑定应用类别')}</td>
        <td class="apps-note"><code>${esc(item.endpoint || '—')}</code></td>
        <td class="apps-note">${esc((item.fields || []).join('、') || '—')}</td>
        <td><button type="button" class="oam-cell-btn${has ? ' is-good' : ''}" data-oam-cap-index="${index}">${has ? esc(amount) : '还没有'}</button></td>
        <td>${item.lastDate ? esc(item.lastDate) : dash('nodata', '暂无业务数据')}</td>
        <td class="apps-note">${remedy}</td>
      </tr>`;
    }).join('') || '<tr><td class="empty" colspan="7">没有可显示的能力项。</td></tr>';
    host.querySelectorAll('[data-oam-cap-index]').forEach(button => {
      button.addEventListener('click', () => openCapabilityDialog(capabilities[Number(button.dataset.oamCapIndex)]));
    });
    host.querySelectorAll('[data-oam-risk]').forEach(button => {
      button.addEventListener('click', () => window.PlatformConnectionsConsole?.openGuideRisks?.());
    });
  }

  function openCapabilityDialog(item) {
    if (!item || !window.PlatformConnectionsConsole) return;
    const shops = state.data?.shops || [];
    const withData = shops.filter(shop => erpReady(shop));
    const without = shops.filter(shop => !erpReady(shop));
    const info = item.endpointInfo || {};
    window.PlatformConnectionsConsole.track('risk.detail', { capability: item.key });
    window.PlatformConnectionsConsole.openDialog({
      title: `能力详情 · ${item.name}`,
      html: `<p><strong>接口</strong> <code>${esc(item.endpoint || '—')}</code>　<strong>应用类别</strong> ${esc(item.applicationCategory || item.application || '—')}</p>
        <p><strong>输出字段</strong> ${esc((item.fields || []).join('、') || '—')}</p>
        <h4>成功店铺清单（${withData.length}）</h4>
        <p>${withData.length ? withData.map(s => esc(s.operatorLabel || s.displayName || s.shopId)).join('、') : '暂无'}</p>
        <h4>失败 / 未授权店铺清单（${without.length}）</h4>
        <p>${without.length ? without.map(s => esc(s.operatorLabel || s.displayName || s.shopId)).join('、') : '暂无'}</p>
        <h4>报错信息</h4>
        <p>${item.lastDate ? `最近同步 ${esc(item.lastDate)}；当前无报错` : (info.unavailable ? esc(info.note || '平台上没有这个端点') : '未读取到数据，可能需要勾选接口权限或重新授权')}</p>`,
      foot: '<button type="button" data-oam-cap-sync>手动同步</button><button type="button" data-oam-cap-close>关闭</button>',
      onFoot(foot) {
        foot.querySelector('[data-oam-cap-close]').addEventListener('click', () => window.PlatformConnectionsConsole.closeDialog());
        foot.querySelector('[data-oam-cap-sync]').addEventListener('click', async () => {
          window.PlatformConnectionsConsole.closeDialog();
          window.PlatformConnectionsConsole.track('sync.read', { capability: item.key });
          await window.PlatformConnectionsConsole.createTask('read-data', `手动同步 ${item.name}`, { capability: item.key });
          window.PlatformConnectionsConsole.toast('已创建后台同步任务，进度见右上角消息铃铛');
        });
      },
    });
  }

  function erpReady(shop) {
    const apps = shop.applications || {};
    return apps.ERP === 'authorized' || apps.ERP === 'reauth_required';
  }

  function renderShopRows(data) {
    const rows = $('#erpShopRows');
    const head = $('#erpShopHead');
    if (!rows || !head) return;
    const shops = data.shops || [];
    head.innerHTML = `<tr>${['国家', '品牌', '店铺', '已接应用', '营业额', '访客', '下单转化率', '经营明细', '店铺评分', '迟发率', '退货单', '退款金额', '优惠券', '折扣活动', '绩效事件', '数据日期'].map(label => `<th scope="col">${label}</th>`).join('')}</tr>`;
    rows.innerHTML = shops.map((shop, index) => {
      const bi = shop.bi || null;
      const health = shop.health || null;
      const apps = shop.applications || {};
      const ready = erpReady(shop);
      const connected = Object.entries(apps).filter(([, v]) => v === 'authorized' || v === 'reauth_required').map(([role]) => role);
      const noauth = dash('noauth', '未授权无权限');
      const nodata = dash('nodata', '暂无业务数据');
      const erpCell = value => ready ? value : noauth;
      const date = (bi && bi.eventDate) || (health && health.eventDate) || null;
      const returns = shop.returns || null;
      const vouchers = shop.vouchers || { count: 0, used: 0 };
      const discounts = shop.discounts || { count: 0, ongoing: 0 };
      const cells = [
        esc(shop.countryCode || ''),
        esc(shop.brandName || shop.brandCode || '—'),
        `<span class="apps-app">${esc(shop.operatorLabel || shop.displayName || shop.shopId)}<small>#${esc(shop.shopId)}</small></span>`,
        connected.length ? connected.map(role => `<span class="bound-tag api">${esc(role)}</span>`).join(' ') : '<span class="bound-tag manual">未接</span>',
        bi && bi.sales !== null && bi.sales !== undefined ? `<span class="erp-cell-stack"><strong>${num(bi.sales)}</strong><small>${esc(shop.currency || '')}</small></span>` : nodata,
        bi && bi.uniqueVisitors !== null && bi.uniqueVisitors !== undefined ? num(bi.uniqueVisitors) : nodata,
        bi && bi.orderConversionRate !== null && bi.orderConversionRate !== undefined ? pct(bi.orderConversionRate) : nodata,
        bi ? `<button type="button" class="oam-cell-btn" data-oam-drawer="${index}">展开 ${BI_FIELDS.length} 项</button>` : nodata,
        erpCell(health && health.shopRating !== null && health.shopRating !== undefined
          ? alertCell(health.shopRating, num(health.shopRating), 4.5, (v, t) => v < t) : nodata),
        erpCell(health && health.lateShipmentRate !== null && health.lateShipmentRate !== undefined
          ? alertCell(health.lateShipmentRate, pct(health.lateShipmentRate), 5, (v) => (v <= 1 ? v * 100 : v) > 5) : nodata),
        erpCell(returns ? num(returns.returnCount || 0) : '0'),
        erpCell(ready && returns && returns.refundTotalCny !== null && returns.refundTotalCny !== undefined ? `¥${num(returns.refundTotalCny)}` : nodata),
        erpCell(vouchers.count ? `${num(vouchers.count)} 张<small>已用 ${num(vouchers.used)} 次</small>` : '0'),
        erpCell(discounts.count ? `${num(discounts.count)} 个<small>进行中 ${num(discounts.ongoing)} 个</small>` : '0'),
        erpCell(shop.eventCount ? num(shop.eventCount) : '0'),
        date ? esc(String(date).slice(0, 10)) : nodata,
      ];
      return `<tr data-erp-shop="${esc(shop.shopId)}">${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`;
    }).join('') || `<tr><td class="empty" colspan="16">当前筛选没有店铺。</td></tr>`;
    rows.querySelectorAll('[data-oam-drawer]').forEach(button => {
      button.addEventListener('click', () => openDrawer(shops[Number(button.dataset.oamDrawer)]));
    });
  }

  // 与主站 web/app.js 的 ERP_BI_FIELDS / ERP_BI_EXPORT_FIELDS 保持一致：
  // 前 13 项来自品牌主体经营接口，后 10 项来自卖家中心「店铺数据」报表导入。
  const BI_FIELDS = [
    ['sales', '营业额'], ['orders', '订单数'], ['unitsSold', '销量'],
    ['productClicks', '商品点击'], ['productViews', '商品浏览'], ['uniqueVisitors', '访客数'],
    ['itemConversionRate', '商品转化率'], ['orderConversionRate', '下单转化率'],
    ['voucherSales', '优惠券销售额'], ['voucherBuyers', '用券买家数'], ['voucherUsageRate', '用券率'],
    ['voucherCir', '券折扣率'], ['voucherCost', '券成本'],
    ['salesPerOrder', '客单价'], ['cancelledOrders', '取消订单数'], ['cancelledSales', '取消金额'],
    ['returnedOrders', '退货订单数'], ['returnedSales', '退货金额'], ['buyers', '买家数'],
    ['newBuyers', '新买家数'], ['existingBuyers', '老买家数'], ['potentialBuyers', '潜在买家数'],
    ['repeatPurchaseRate', '复购率'],
  ];
  const BI_EXPORT_OFFSET = 13;
  const BI_RATE_KEYS = new Set([
    'itemConversionRate', 'orderConversionRate', 'voucherUsageRate',
    'voucherCir', 'repeatPurchaseRate',
  ]);

  function openDrawer(shop) {
    if (!shop) return;
    let drawer = $('#oamDrawer');
    if (!drawer) {
      drawer = document.createElement('aside');
      drawer.id = 'oamDrawer';
      drawer.className = 'oam-drawer hidden';
      document.body.appendChild(drawer);
    }
    const bi = shop.bi || {};
    const biRows = fields => fields.map(([key, label]) => {
      const value = bi[key];
      const text = value === null || value === undefined || value === ''
        ? dash('nodata', '暂无业务数据')
        : esc(BI_RATE_KEYS.has(key) ? pct(value) : num(value));
      return `<tr><th>${esc(label)}</th><td>${text}</td></tr>`;
    }).join('');
    drawer.innerHTML = `<div class="oam-drawer-head"><strong>经营明细 · ${esc(shop.operatorLabel || shop.displayName || shop.shopId)}</strong>
      <button type="button" class="oam-icon-btn" data-oam-drawer-close aria-label="关闭">✕</button></div>
      <div class="oam-drawer-body"><p class="oam-drawer-hint">店铺 #${esc(shop.shopId)} · ${esc(shop.currency || '')} · 全部 ${BI_FIELDS.length} 项 BI 明细</p>
      <table class="apps-table"><tbody>${biRows(BI_FIELDS.slice(0, BI_EXPORT_OFFSET))}</tbody></table>
      <small class="erp-bi-source">数据来源：品牌主体（Brand Portal）经营接口，非 ERP 应用提供</small>
      <table class="apps-table"><tbody>${biRows(BI_FIELDS.slice(BI_EXPORT_OFFSET))}</tbody></table>
      <small class="erp-bi-source">数据来源：卖家中心「店铺数据（Shop Statistics）」报表导入</small>
      </div>`;
    drawer.classList.remove('hidden');
    drawer.querySelector('[data-oam-drawer-close]').addEventListener('click', () => drawer.classList.add('hidden'));
    window.PlatformConnectionsConsole?.track?.('risk.detail', { drawer: 'bi', shopId: shop.shopId });
  }

  function renderSyncLog() {
    const host = $('#shopeeErpOverview');
    if (!host) return;
    let panel = $('#oamSyncLog');
    if (!panel) {
      panel = document.createElement('section');
      panel.id = 'oamSyncLog';
      panel.className = 'panel oam-sync-log';
      host.appendChild(panel);
    }
    const logs = window.PlatformConnectionsConsole?.state?.tasks || [];
    panel.innerHTML = `<div class="apps-head"><h3>同步日志</h3><p>本次会话的后台任务记录：任务 ID、进度、返回状态与耗时。抓取执行明细由 /data/sync-jobs 提供。</p></div>
      <div class="apps-table-wrap"><table class="apps-table"><thead><tr><th>任务</th><th>任务 ID</th><th>类型</th><th>进度</th><th>状态</th><th>开始</th><th>耗时</th></tr></thead><tbody>
      ${logs.length ? logs.slice(0, 20).map(task => `<tr>
        <td>${esc(task.label)}</td><td><code>${esc(String(task.id).slice(0, 8))}</code></td>
        <td>${esc(task.type)}</td><td>${esc(`${task.progress?.percent || 0}% · ${task.progress?.label || ''}`)}</td>
        <td>${esc(task.status)}</td><td>${esc(new Date(task.createdAt).toLocaleTimeString('zh-CN', { hour12: false }))}</td>
        <td>${esc(Math.max(0, Math.round((Date.now() - Date.parse(task.updatedAt || task.createdAt)) / 1000)))}s</td>
      </tr>`).join('') : '<tr><td class="empty" colspan="7">暂无同步记录。点击「读取数据」或右上角「刷新状态」创建后台任务。</td></tr>'}
      </tbody></table></div>`;
  }

  async function readData() {
    const button = $('[data-oam-overview="read"]');
    if (button) button.disabled = true;
    const started = Date.now();
    window.PlatformConnectionsConsole?.track?.('sync.read', { tab: 'overview' });
    try {
      // 真正的抓取由既有 /data/sync-jobs 执行；这里先创建统一任务，
      // 再按当前筛选读取一次真实数据并刷新表格。
      const task = await window.PlatformConnectionsConsole.createTask('read-data', '读取数据 · 数据概览', { filters: state.filters });
      await load();
      const hint = $('#oamOverviewTaskHint');
      if (hint) hint.textContent = `任务 ${String(task?.id || '').slice(0, 8)} · 耗时 ${((Date.now() - started) / 1000).toFixed(1)}s`;
      notice('已按成功落库的数据刷新；失败步骤可再次点「读取数据」重试。', 'good');
      window.PlatformConnectionsConsole?.toast?.('读取完成 · 消息铃铛已推送任务结果', 'good');
    } catch (error) {
      notice(`读取数据失败：${error.message}`, 'bad');
      window.PlatformConnectionsConsole?.toast?.(`读取数据失败 · request_id: ${error.requestId || '—'}`, 'bad');
    } finally { if (button) button.disabled = false; }
  }

  async function load() {
    if (state.loading) return;
    state.loading = true;
    try {
      const qs = queryString();
      const response = await fetch(`${API}/erp-capability${qs ? `?${qs}` : ''}`, { headers: { accept: 'application/json' } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
      state.data = data;
      renderFilterBar();
      renderCapabilityRows(data);
      renderShopRows(data);
      renderSyncLog();
      notice('', '');
    } catch (error) {
      notice(`数据读取失败：${error.message} · request_id: ${error.requestId || '—'}`, 'bad');
    } finally { state.loading = false; }
  }

  window.loadShopeeErpOverview = load;
  // 任务中心有新进展时同步日志跟着更新。
  window.addEventListener('pc:tasks-updated', renderSyncLog);
})();
