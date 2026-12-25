(function () {
  'use strict';

  /**
   * 能力边界与 API 权限管理页（Shopee 子页签「能力边界与权限」）。
   *
   * 四块内容：平台能力总览 / 店铺能力适配 / API包权限 / 风险与限制。
   * 授权状态与授权台同源：/shops、/shop-connections、/app/status-all；
   * 权限包与风险说明来自权威目录 /capability-packages（不另造数据）。
   */
  const API = '/api/shopee-analytics';
  const TABS = [
    { key: 'overview', label: '平台能力总览' },
    { key: 'shops', label: '店铺能力适配' },
    { key: 'packages', label: 'API包权限' },
    { key: 'risks', label: '风险与限制' },
  ];
  const DOMAINS = [
    { key: 'product', label: '商品管理', roles: ['ERP', 'PRODUCT'], tip: '商品列表、刊登状态、类目、SKU 价格与库存（ERP / Product Management）' },
    { key: 'order', label: '订单管理', roles: ['ERP', 'ORDER_ANALYSIS'], tip: '订单明细、履约状态、退款退货与订单分析（ERP / Order Analysis）' },
    { key: 'finance', label: '财务数据', roles: ['ERP', 'BRAND_PORTAL'], tip: 'Payout 账单、佣金、广告费扣款与品牌销售表现（ERP / Brand Portal）' },
    { key: 'marketing', label: '营销能力', roles: ['MARKETING', 'STORE_OPS_BRAIN', 'ADS'], tip: '联盟达人佣金、广告花费与 ROAS；BI 自然流量平台无可用端点' },
    { key: 'live', label: '直播能力', roles: ['VIDEO', 'ONLINE', 'BRAND_PORTAL'], tip: '短视频表现、直播表现与品牌主体直播总览' },
  ];
  const MISSING_PRIORITY = ['BRAND_PORTAL', 'ERP', 'ADS', 'VIDEO', 'ONLINE', 'MARKETING', 'STORE_OPS_BRAIN', 'ORDER_ANALYSIS', 'PRODUCT'];
  const HIGH_RISK_ROLES = ['BRAND_PORTAL', 'ERP', 'ADS'];
  const TONE_TEXT = { ready: '已连通', pending: '未授权', callback: '部分异常', disabled: '平台不支持' };

  const state = {
    tab: 'shops',
    catalog: null,
    shops: [],
    statuses: [],
    connections: [],
    availability: {},
    unavailable: {},
    applicationNames: {},
    loaded: false,
    loading: false,
    error: '',
    country: '',
    brand: '',
    onlyIssue: false,
    riskFilter: 'all',
  };

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function brandLabelOf(shop) {
    const code = String(shop && shop.brandCode || '').trim();
    const name = String(shop && shop.brandName || '').trim();
    if (name && code && name.toUpperCase() === code.toUpperCase()) return code;
    return name || code || '—';
  }

  function flagOf(code) {
    const map = { ID: '🇮🇩', MY: '🇲🇾', TH: '🇹🇭', VN: '🇻🇳', PH: '🇵🇭', SG: '🇸🇬', TW: '🇨🇳', BR: '🇧🇷', MX: '🇲🇽' };
    return map[String(code || '').toUpperCase()] || '🌐';
  }

  async function request(path) {
    const response = await fetch(path, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`${path} → HTTP ${response.status}`);
    return response.json();
  }

  async function load() {
    if (state.loading) return;
    state.loading = true;
    state.error = '';
    render();
    try {
      const [catalog, shopsPayload, statusPayload, connPayload] = await Promise.all([
        request(`${API}/capability-packages`),
        request(`${API}/shops?include_inactive=1`),
        request(`${API}/app/status-all`),
        request(`${API}/shop-connections`),
      ]);
      const named = (connPayload.shops || []).find(row => row && row.applicationNames);
      state.catalog = catalog;
      state.shops = shopsPayload.shops || [];
      state.statuses = statusPayload.apps || [];
      state.connections = connPayload.shops || [];
      state.availability = (named && named.applicationAvailability) || {};
      state.unavailable = (named && named.applicationUnavailable) || {};
      state.applicationNames = (named && named.applicationNames) || {};
      state.loaded = true;
    } catch (error) {
      state.error = String(error && error.message || error);
    } finally {
      state.loading = false;
      render();
    }
  }

  /** 与授权台完全同源的四态判定：绿连通 / 红未授权 / 黄部分异常 / 灰平台不支持。 */
  function appState(shopId, role) {
    // ★ ERP 与 Brand Portal 的状态在 /shop-connections 的 erp / brandPortal 里，
    //   不在 /app/status-all 的按角色列表里 —— 跟授权台 buildAuthModel 取同一处。
    const connectionField = role === 'ERP' ? 'erp' : role === 'BRAND_PORTAL' ? 'brandPortal' : null;
    let entry = {};
    if (connectionField) {
      const connRow = state.connections.find(item => String(item.shopId) === String(shopId)) || {};
      entry = connRow[connectionField] || {};
    } else {
      entry = state.statuses.find(item => String(item.shopId) === String(shopId) && item.role === role) || {};
    }
    const availability = state.availability[role] || 'usable';
    const unavailable = availability === 'platform_unavailable';
    const reauthRequired = entry.tokenNeedsReauthorization === true;
    const callback = !entry.tokenPresent && (
      Boolean(entry.authorizationFailed && entry.authorizationFailed.code)
      || Boolean(entry.authorizationUnreturned && entry.authorizationUnreturned.attempts > 0)
      || Boolean(entry.tokenRefreshError)
    );
    const authorized = Boolean(entry.tokenPresent) && !reauthRequired;
    let tone = 'pending';
    if (unavailable) tone = 'disabled';
    else if (authorized) tone = 'ready';
    else if (callback || reauthRequired) tone = 'callback';
    const name = roleName(role);
    const unavailableEntry = state.unavailable[role] || {};
    const reasons = (unavailableEntry.capabilities || []).map(cap => cap.note || cap.reason).filter(Boolean);
    const tooltip = tone === 'disabled'
      ? `${name} · 平台实测无法获取数据，不可授权${reasons.length ? '：' + reasons.join('、') : ''}`
      : tone === 'ready' ? `${name} · 授权正常连通`
        : tone === 'callback' ? `${name} · ${reauthRequired ? '授权已失效，需重新授权' : '授权回调异常'}`
          : `${name} · 未授权，点击发起授权`;
    return { tone, authorized, tooltip, name };
  }

  function roleName(role) {
    return state.applicationNames[role] || ({
      ERP: 'Shopee ERP',
      BRAND_PORTAL: 'Shopee Brand Portal',
      MARKETING: 'Affiliate Marketing',
      STORE_OPS_BRAIN: 'Marketing',
      VIDEO: 'Video',
      ONLINE: 'Livestream',
      ORDER_ANALYSIS: 'Order Analysis',
      PRODUCT: 'Product Management',
      ADS: 'Shopee Ads',
    }[role]) || role;
  }

  function buildModel() {
    const shops = state.shops.map(shop => {
      const apps = {};
      for (const role of MISSING_PRIORITY) apps[role] = appState(shop.shopId, role);
      const enabled = MISSING_PRIORITY.filter(role => apps[role].tone !== 'disabled');
      const ready = enabled.filter(role => apps[role].tone === 'ready').length;
      const missing = enabled.filter(role => !apps[role].authorized);
      const domains = DOMAINS.map(domain => {
        const states = domain.roles.map(role => apps[role].tone);
        let tone = 'pending';
        if (states.every(t => t === 'disabled')) tone = 'disabled';
        else if (states.includes('callback')) tone = 'callback';
        else if (states.includes('ready')) tone = 'ready';
        return { ...domain, tone, roles: domain.roles.map(role => ({ role, name: roleName(role), ...apps[role] })) };
      });
      const missingNames = missing.map(role => roleName(role));
      return {
        shop,
        apps,
        domains,
        ready,
        total: enabled.length,
        missing,
        missingNames,
        highRiskMissing: missing.filter(role => HIGH_RISK_ROLES.includes(role)),
        hasIssue: missing.length > 0 || domains.some(d => d.tone === 'callback'),
        firstReauthRole: missing.find(role => apps[role].tone !== 'disabled') || '',
      };
    });
    const totalShops = shops.length;
    const complete = shops.filter(row => row.ready === row.total && row.total > 0).length;
    const withGap = shops.filter(row => row.hasIssue).length;
    const packages = (state.catalog && state.catalog.packages || []).map(pkg => {
      const authorizedShops = shops.filter(row => row.apps[pkg.role] && row.apps[pkg.role].authorized).length;
      const status = authorizedShops === 0 ? 'pending'
        : authorizedShops === totalShops ? 'ready' : 'partial';
      return { ...pkg, authorizedShops, totalShops, status };
    });
    const highRiskPackages = packages.filter(pkg => pkg.risk === 'high' && pkg.status !== 'ready').length;
    const platformRisks = (state.catalog && state.catalog.risks || []).filter(r => r.category === 'platform_unavailable').length;
    const riskTotal = highRiskPackages + platformRisks + withGap;
    return { shops, packages, totalShops, complete, withGap, highRiskPackages, platformRisks, riskTotal };
  }

  function badge(tone, extra = '') {
    return `<span class="capauth-badge is-${esc(tone)}" title="${esc(TONE_TEXT[tone] || tone)}"><i></i><em>${esc(TONE_TEXT[tone] || tone)}</em>${extra}</span>`;
  }

  function summaryCard(label, value, sub, tone, tip) {
    return `<div class="capauth-kpi is-${esc(tone)}" title="${esc(tip)}">
      <span class="capauth-kpi-label">${esc(label)}</span>
      <strong class="capauth-kpi-value">${esc(value)}</strong>
      <span class="capauth-kpi-sub">${esc(sub)}</span>
    </div>`;
  }

  function renderSummary(model) {
    return `<div class="capauth-summary">
      ${summaryCard('完整接入', model.complete, `共 ${model.totalShops} 家店铺`, model.complete === model.totalShops ? 'good' : 'neutral', '9 个可授权应用全部连通且无异常')}
      ${summaryCard('能力缺口', model.withGap, `${model.totalShops - model.complete} 家未满配`, model.withGap ? 'warn' : 'good', '存在未授权或授权异常能力项的店铺数')}
      ${summaryCard('高风险', model.riskTotal, `${model.highRiskPackages} 个高风险包未齐 · ${model.platformRisks} 项平台不可得`, model.riskTotal ? 'high' : 'good', '高风险权限包未齐 + 平台能力取不到 + 有缺口店铺')}
      ${summaryCard('权限包', model.packages.length, `${model.packages.filter(p => p.status === 'ready').length} 个全店覆盖`, 'neutral', '来自 Shopee 开放平台 API Permissions 权限池')}
    </div>`;
  }

  function renderOverview(model) {
    const highRisks = (state.catalog && state.catalog.risks || []).filter(r => r.severity === 'high');
    const coverage = DOMAINS.map(domain => {
      const readyCount = model.shops.filter(row => {
        const item = row.domains.find(d => d.key === domain.key);
        return item && item.tone === 'ready';
      }).length;
      const pct = model.totalShops ? Math.round(readyCount / model.totalShops * 100) : 0;
      return `<tr>
        <td><strong>${esc(domain.label)}</strong></td>
        <td class="capauth-muted" title="${esc(domain.tip)}">${esc(domain.roles.map(r => r.name).join(' / '))}</td>
        <td><div class="capauth-bar" title="${esc(domain.tip)}"><span style="width:${pct}%"></span></div></td>
        <td class="capauth-num">${readyCount}/${model.totalShops}</td>
        <td>${badge(readyCount === model.totalShops ? 'ready' : readyCount ? 'callback' : 'pending')}</td>
      </tr>`;
    }).join('');
    return `<div class="capauth-panel">
      <div class="capauth-panel-head"><h3>前置高风险</h3><span>${highRisks.length} 项必须知道的平台事实</span></div>
      <div class="capauth-alert-list">
        ${highRisks.map(risk => `<div class="capauth-alert is-high" title="${esc(risk.testedWith || risk.detail)}">
          <span class="capauth-alert-tag">${esc(risk.category === 'api_not_applied' ? 'API 未申请' : '平台取不到')}</span>
          <strong>${esc(risk.title)}</strong>
          <span class="capauth-alert-action">${esc(risk.action)}</span>
        </div>`).join('')}
        ${model.highRiskPackages ? `<div class="capauth-alert is-high" title="BRAND_PORTAL / ACCOUNT_HEALTH / BUSINESS_INSIGHTS 为高风险权限包">
          <span class="capauth-alert-tag">店铺未授权</span>
          <strong>${model.highRiskPackages} 个高风险权限包未全店覆盖</strong>
          <span class="capauth-alert-action">到「店铺能力适配」逐个补授权</span>
        </div>` : ''}
      </div>
    </div>
    <div class="capauth-grid-two">
      <div class="capauth-panel">
        <div class="capauth-panel-head"><h3>能力域覆盖（Shopee）</h3><span>按真实令牌状态统计</span></div>
        <table class="capauth-table"><thead><tr><th>能力域</th><th>来源应用</th><th>覆盖率</th><th>已连通</th><th>状态</th></tr></thead><tbody>${coverage}</tbody></table>
      </div>
      <div class="capauth-panel">
        <div class="capauth-panel-head"><h3>平台边界</h3><span>Shopee vs TikTok Shop</span></div>
        <table class="capauth-table"><thead><tr><th>维度</th><th>Shopee</th><th>TikTok Shop</th></tr></thead><tbody>
          <tr><td>开放平台授权</td><td><span class="capauth-yes">● 已接入（9 应用）</span></td><td><span class="capauth-yes">● 授权入口已接入</span></td></tr>
          <tr><td>商品 / 订单 / 广告数据</td><td><span class="capauth-yes">● 按应用类别授权</span></td><td><span class="capauth-muted">本系统尚未接入数据同步</span></td></tr>
          <tr><td>品牌主体级权限</td><td><span class="capauth-yes">● Brand Portal</span></td><td><span class="capauth-muted">—</span></td></tr>
          <tr><td>权限管理粒度</td><td>应用类别 + API Permissions 双层</td><td>本系统仅授权入口，不做 API 包管理</td></tr>
        </tbody></table>
      </div>
    </div>
    <div class="capauth-panel">
      <div class="capauth-panel-head"><h3>应用类别的能力边界</h3><span>官方 ${(state.catalog && state.catalog.categoryScopes || []).length} 类 · 平台定的事实</span></div>
      <div class="capauth-table-wrap" id="erpApplicationLimits"><table class="capauth-table"><thead><tr>
        <th scope="col">应用类别</th><th scope="col">核心用途</th><th scope="col">能拿到</th><th scope="col">不能拿到</th><th scope="col">缺了怎么办</th>
      </tr></thead><tbody>
        ${(state.catalog && state.catalog.categoryScopes || []).map(scope => `<tr title="${esc(scope.officialDescription || '')}">
          <td><strong>${esc(scope.category)}</strong></td>
          <td>${esc(scope.purpose)}</td>
          <td>${esc(scope.canGet.join('、'))}</td>
          <td class="capauth-muted">${esc(scope.cannotGet.join('、'))}</td>
          <td class="capauth-muted">${esc(scope.cannotGet.length ? '换对应类别应用，或卖家中心导出后导入' : '按下方步骤勾权限包')}</td>
        </tr>`).join('')}
      </tbody></table></div>
    </div>`;
  }

  function renderShops(model) {
    const countries = [...new Set(model.shops.map(row => row.shop.countryCode).filter(Boolean))].sort();
    const brands = [...new Set(model.shops.map(row => brandLabelOf(row.shop)).filter(v => v !== '—'))].sort();
    const rows = model.shops.filter(row => {
      if (state.country && row.shop.countryCode !== state.country) return false;
      if (state.brand && brandLabelOf(row.shop) !== state.brand) return false;
      if (state.onlyIssue && !row.hasIssue) return false;
      return true;
    });
    const body = rows.map(row => {
      const shop = row.shop;
      const firstMissingRole = row.highRiskMissing[0] || row.missing[0] || '';
      const missingText = row.missingNames.slice(0, 2).map(name => `缺少：${name}`).join('；')
        + (row.missingNames.length > 2 ? ` 等 ${row.missingNames.length} 项` : '');
      return `<tr class="capauth-shop-row${row.hasIssue ? ' has-issue' : ''}">
        <td class="capauth-country" title="${esc(shop.countryName || shop.countryCode)}">${flagOf(shop.countryCode)} ${esc(shop.countryCode || '—')}</td>
        <td class="capauth-brand">${esc(brandLabelOf(shop))}</td>
        <td class="capauth-shop">
          <div class="capauth-shop-name" title="${esc(shop.displayName || '')}">${esc(shop.operatorLabel || shop.displayName || shop.shopId)}</div>
          <small>#${esc(shop.shopId)}</small>
        </td>
        <td>${badge(row.ready === row.total ? 'ready' : row.missing.some(r => row.apps[r].tone === 'callback') ? 'callback' : 'pending', `<b>${row.ready}/${row.total}</b>`)}</td>
        ${row.domains.map(domain => `<td class="capauth-domain" title="${esc(domain.tip + ' · ' + domain.roles.map(r => `${r.name}:${TONE_TEXT[r.tone]}`).join('，'))}">
          ${badge(domain.tone)}
        </td>`).join('')}
        <td class="capauth-gap">${row.hasIssue ? `<span class="capauth-gap-text" title="${esc(row.missingNames.join('、') || '授权异常')}">${esc(missingText || '授权异常')}</span>` : '<span class="capauth-ok-text">无缺口</span>'}</td>
        <td class="capauth-ops">
          <button type="button" class="capauth-btn" data-auth-manage="${esc(shop.shopId)}" title="查看这家店每个应用的授权与端点说明">查看详情</button>
          ${firstMissingRole && row.apps[firstMissingRole] && row.apps[firstMissingRole].tone !== 'disabled'
            ? `<button type="button" class="capauth-btn is-primary" data-auth-badge="${esc(firstMissingRole)}" data-shop-id="${esc(shop.shopId)}" title="重新授权 ${esc(roleName(firstMissingRole))}">重新授权</button>`
            : '<span class="capauth-muted">—</span>'}
        </td>
      </tr>`;
    }).join('');
    return `<div class="capauth-toolbar">
      <label>国家 <select data-capauth-country><option value="">全部国家</option>${countries.map(code => `<option value="${esc(code)}"${state.country === code ? ' selected' : ''}>${esc(code)}</option>`).join('')}</select></label>
      <label>品牌 <select data-capauth-brand><option value="">全部品牌</option>${brands.map(name => `<option value="${esc(name)}"${state.brand === name ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select></label>
      <label class="capauth-check"><input type="checkbox" data-capauth-issue${state.onlyIssue ? ' checked' : ''} /> 只看异常店铺</label>
      <span class="capauth-toolbar-meta">显示 ${rows.length}/${model.totalShops} 家 · 绿=已连通 红=未授权 黄=部分异常 灰=平台不支持</span>
    </div>
    <div class="capauth-table-wrap"><table class="capauth-table capauth-matrix"><thead><tr>
      <th>国家</th><th>品牌</th><th>店铺 / ID</th><th>授权状态</th>
      ${DOMAINS.map(d => `<th title="${esc(d.tip)}">${esc(d.label)}</th>`).join('')}
      <th>缺口提示</th><th>操作</th>
    </tr></thead><tbody>${body || '<tr><td colspan="11" class="capauth-muted">没有符合条件的店铺</td></tr>'}</tbody></table></div>`;
  }

  function renderPackages(model) {
    const rows = model.packages.filter(pkg => state.riskFilter === 'all' || pkg.risk === state.riskFilter);
    const riskLabel = { high: '高风险', medium: '中风险', low: '低风险' };
    const statusLabel = { ready: '全店已授权', partial: '部分店铺', pending: '未授权' };
    return `<div class="capauth-toolbar">
      <span class="capauth-toolbar-meta">权限池来自 Shopee 开放平台 App Management → API Permissions；「授权状态」按当前 10 家店真实令牌统计</span>
      <label>风险 <select data-capauth-risk><option value="all"${state.riskFilter === 'all' ? ' selected' : ''}>全部</option>
        ${['high', 'medium', 'low'].map(key => `<option value="${key}"${state.riskFilter === key ? ' selected' : ''}>${riskLabel[key]}</option>`).join('')}
      </select></label>
    </div>
    <div class="capauth-table-wrap"><table class="capauth-table"><thead><tr>
      <th>API 包 / 权限池</th><th>能力模块</th><th>业务影响</th><th>授权状态</th><th>风险等级</th><th>申请入口</th>
    </tr></thead><tbody>
      ${rows.map(pkg => `<tr class="capauth-pkg-row is-${esc(pkg.risk)}" title="${esc([pkg.note, pkg.testedWith, pkg.alternative].filter(Boolean).join('｜'))}">
        <td><strong>${esc(pkg.name)}</strong><small class="capauth-muted">后台勾选：${esc(pkg.whatToCheck)}</small></td>
        <td>${esc(pkg.module)}<small class="capauth-muted">${esc(pkg.backendName || '')} · ${esc(pkg.partnerId || '')}</small></td>
        <td>${esc(pkg.businessImpact)}${pkg.unavailable ? `<span class="capauth-pkg-flag">平台取不到</span>` : ''}</td>
        <td>${badge(pkg.status === 'ready' ? 'ready' : pkg.status === 'partial' ? 'callback' : 'pending', `<b>${pkg.authorizedShops}/${pkg.totalShops}</b>`)}<small class="capauth-muted">${statusLabel[pkg.status]}</small></td>
        <td><span class="capauth-risk is-${esc(pkg.risk)}">${riskLabel[pkg.risk]}</span></td>
        <td class="capauth-muted" title="${esc(pkg.endpoint || '')}">${esc(pkg.appCategory || '—')}</td>
      </tr>`).join('')}
    </tbody></table></div>`;
  }

  function renderRisks(model) {
    const catalogRisks = state.catalog && state.catalog.risks || [];
    const groups = [
      { key: 'platform_unavailable', title: '平台能力取不到', tone: 'high', items: catalogRisks.filter(r => r.category === 'platform_unavailable') },
      { key: 'api_not_applied', title: 'API 未申请 / 权限包未勾', tone: 'high', items: catalogRisks.filter(r => r.category === 'api_not_applied') },
      {
        key: 'shop_not_authorized', title: '店铺未授权', tone: 'warn',
        items: model.highRiskPackages ? [{
          title: `${model.highRiskPackages} 个高风险权限包未全店覆盖`,
          detail: `涉及 ${model.withGap} 家有缺口的店铺；优先补齐 BRAND_PORTAL（访客与直播总览唯一来源）与 ACCOUNT_HEALTH（店铺健康与罚分）。`,
          action: '在「店铺能力适配」点「查看详情」或「重新授权」',
        }] : [],
      },
      { key: 'sync_caliber_mismatch', title: '数据同步口径不一致', tone: 'medium', items: catalogRisks.filter(r => r.category === 'sync_caliber_mismatch') },
    ];
    return `<div class="capauth-risk-groups">${groups.map(group => `<section class="capauth-panel capauth-risk-group is-${group.tone}">
      <div class="capauth-panel-head"><h3>${esc(group.title)}</h3><span>${group.items.length} 项</span></div>
      ${group.items.length ? `<ul class="capauth-risk-list">${group.items.map(item => `<li title="${esc(item.testedWith || item.endpoint || item.detail)}">
        <div class="capauth-risk-main"><strong>${esc(item.title)}</strong><span>${esc(item.detail)}</span></div>
        <div class="capauth-risk-action">${esc(item.action)}</div>
      </li>`).join('')}</ul>` : '<p class="capauth-muted capauth-risk-empty">当前无此项风险</p>'}
    </section>`).join('')}</div>
    <details class="capauth-howto"><summary>缺了数怎么办 · 如何在开放平台申请 / 修改 API 权限包</summary>
      <ol class="how-to-list"><li>打开 <a href="https://open.shopee.com/app-management" target="_blank" rel="noopener">open.shopee.com</a> → App Management → App List</li>
      <li>按 Partner ID 找到对应应用（不是按系统角色名）：系统里的 STORE_OPS_BRAIN 对应后台的 <strong>Marketing</strong>，Live Partner ID <strong>2041936</strong></li>
      <li>应用详情 → API Permissions → 勾选上表「后台勾选」列对应的权限包并保存；要勾接口权限，先确认是哪个权限包</li>
      <li>如需重新提交 Go Live 审核（约 24 小时），通过后回本页「刷新状态」</li>
      <li>权限变更后回授权台重新授权相关店铺，旧令牌可能不含新权限</li>
      <li>平台上没有这个端点时勾权限也没用 —— 访客数据目前没有任何能取它的接口，只能从卖家中心导出后导入</li></ol>
    </details>`;
  }

  function render() {
    const host = document.getElementById('shopeeCapabilityGuide');
    if (!host) return;
    const model = state.loaded ? buildModel() : null;
    const content = state.loading
      ? '<p class="capauth-muted">正在加载能力边界与授权状态…</p>'
      : state.error
        ? `<p class="capauth-error">加载失败：${esc(state.error)} <button type="button" class="capauth-btn" data-capauth-refresh>重试</button></p>`
        : `<div class="capauth-toolbar-top"><div><h2>能力边界与 API 权限管理</h2><p>Shopee Open Platform · 应用类别与 API 权限双层授权，一店一行看真实能力缺口</p></div>
             <button type="button" class="capauth-btn" data-capauth-refresh>刷新状态</button></div>
           ${renderSummary(model)}
           <nav class="capauth-tabs" role="tablist" aria-label="能力边界分区">${TABS.map(tab => `<button type="button" class="capauth-tab${state.tab === tab.key ? ' is-active' : ''}" role="tab" aria-selected="${state.tab === tab.key}" data-capauth-tab="${tab.key}">${tab.label}</button>`).join('')}</nav>
           <div class="capauth-content" role="tabpanel">
             ${state.tab === 'overview' ? renderOverview(model)
               : state.tab === 'shops' ? renderShops(model)
                 : state.tab === 'packages' ? renderPackages(model)
                   : renderRisks(model)}
           </div>`;
    host.innerHTML = content;
    bind(host);
  }

  function bind(host) {
    host.querySelectorAll('[data-capauth-tab]').forEach(button => {
      button.addEventListener('click', () => {
        state.tab = button.dataset.capauthTab;
        render();
      });
    });
    host.querySelectorAll('[data-capauth-refresh]').forEach(button => {
      button.addEventListener('click', () => load());
    });
    const country = host.querySelector('[data-capauth-country]');
    if (country) country.addEventListener('change', () => { state.country = country.value; render(); });
    const brand = host.querySelector('[data-capauth-brand]');
    if (brand) brand.addEventListener('change', () => { state.brand = brand.value; render(); });
    const issue = host.querySelector('[data-capauth-issue]');
    if (issue) issue.addEventListener('change', () => { state.onlyIssue = issue.checked; render(); });
    const risk = host.querySelector('[data-capauth-risk]');
    if (risk) risk.addEventListener('change', () => { state.riskFilter = risk.value; render(); });
  }

  window.ShopeeCapabilityAuth = { render, load, buildModel, TABS, DOMAINS, TONE_TEXT };
})();
