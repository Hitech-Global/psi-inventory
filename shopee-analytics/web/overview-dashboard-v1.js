'use strict';

/**
 * 经营总览驾驶舱 —— 按运营看板截图版式呈现：
 *   第一行：实时销售数据 + 综合指标 | 今日待办事项 + 月度业绩
 *   第二行：实时广告数据 | 订单分布（近 7 天地图 + 城市/国家榜）
 *   第三行：排行榜（销售榜 / 利润榜 / 退货榜）
 *
 * 所有数字来自 /api/shopee-analytics/overview-dashboard 与 /orders/regions 的真实数据，
 * 金额统一按系统汇率折算为 CNY；无数据源的字段显示「—」而不是编造。
 */
(() => {
  const state = {
    period: 'today',
    rankMode: 'sales',
    rankLimit: 10,
    rankShop: '',
    data: null,
    regions: null,
    loading: false,
  };

  const COUNTRY_LABEL = {
    ID: '印尼', MY: '马来西亚', TH: '泰国', SG: '新加坡',
    PH: '菲律宾', VN: '越南', TW: '中国台湾',
  };
  const COUNTRY_COLOR = {
    ID: '#f97316', MY: '#38bdf8', TH: '#a5d8f3', SG: '#a5d8f3',
    PH: '#e2e8f0', VN: '#e2e8f0',
  };
  // 高德世界行政区图层用 SOC 代码识别国家；与订单洞察页同一套映射。
  const AMAP_SOC = Object.freeze({
    ID: 'IDN', MY: 'MYS', TH: 'THA', SG: 'SGP', PH: 'PHL', VN: 'VNM',
    CN: 'CHN', BR: 'BRA', MX: 'MEX', RU: 'RUS', TW: 'TWN',
  });
  const SOC_TO_CODE = Object.freeze(Object.fromEntries(
    Object.entries(AMAP_SOC).map(([code, soc]) => [soc, code]),
  ));
  const COUNTRY_FULL_LABEL = Object.freeze({
    ID: '印度尼西亚', MY: '马来西亚', TH: '泰国', SG: '新加坡', PH: '菲律宾',
    VN: '越南', CN: '中国', BR: '巴西', MX: '墨西哥', RU: '俄罗斯', TW: '中国台湾',
  });
  // 日文国名显式兜底：部分地名（如中国台湾）词典未收录时不让中文漏到日文画面。
  const COUNTRY_LABEL_JA = Object.freeze({
    ID: 'インドネシア', MY: 'マレーシア', TH: 'タイ', SG: 'シンガポール', PH: 'フィリピン',
    VN: 'ベトナム', CN: '中国', BR: 'ブラジル', MX: 'メキシコ', RU: 'ロシア', TW: '台湾',
  });
  const MAP_CENTERS = Object.freeze({
    ID: [111.5, -3.6], MY: [101.8, 4.8], TH: [99.0, 15.6], SG: [106.3, 0.0],
    PH: [123.2, 12.6], VN: [108.8, 16.2], BR: [-51.9, -14.2], MX: [-102.5, 23.6],
    RU: [95.0, 61.0],
  });
  const HEAT_STOPS = [
    [0, [126, 200, 227]],
    [0.35, [246, 214, 82]],
    [0.7, [245, 138, 46]],
    [1, [232, 62, 28]],
  ];
  let mapInstance = null;
  let mapLayer = null;
  let mapLabels = [];
  let mapToken = 0;

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }
  function num(value, digits = 0) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return new Intl.NumberFormat('en-US', {
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(Number(value));
  }
  function money(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return `¥${num(value, 2)}`;
  }
  function cny(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return `CNY ${num(value, 2)}`;
  }
  function pct(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return `${num(value, 2)}%`;
  }
  function change(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '<span>—</span>';
    const cls = value > 0 ? 'od-up' : value < 0 ? 'od-down' : '';
    const arrow = value > 0 ? '↑' : value < 0 ? '↓' : '';
    return `<span class="${cls}">${arrow} ${num(Math.abs(value), 2)}%</span>`;
  }
  function infoIcon(title) {
    return `<span class="od-info" title="${esc(title || '')}">i</span>`;
  }

  // ── 地图（高德世界行政区图层）──────────────────────────────
  // ★ 延迟读取全局：defer 脚本按文档顺序执行，amap-key-runtime.js 排在本文件之后，
  //   只有真正要画地图时才取 Key，避免加载那一刻读到还没注入的空串。
  function amapKey() {
    const key = typeof window !== 'undefined' && window.__AMAP_KEY__;
    return typeof key === 'string' ? key.trim() : '';
  }
  function amapSecurityCode() {
    const code = typeof window !== 'undefined' && window.__AMAP_SECURITY_CODE__;
    return typeof code === 'string' ? code.trim() : '';
  }
  function currentLocale() {
    try {
      const i18n = window.ShopeeI18n;
      return (i18n && typeof i18n.locale === 'function' && i18n.locale()) || 'zh';
    } catch (error) { return 'zh'; }
  }
  function amapLanguageCode() {
    return { zh: 'zh', ja: 'ja', en: 'en', id: 'id', th: 'th', vi: 'vi', pt: 'pt', es: 'es' }[currentLocale()] || 'en';
  }
  /** 地图标签的国家名跟随界面语言：优先走词典翻译，拿不到再回落中文全称。 */
  function localizedCountryName(code) {
    const zh = COUNTRY_FULL_LABEL[code] || code;
    const locale = currentLocale();
    if (locale === 'ja' && COUNTRY_LABEL_JA[code]) return COUNTRY_LABEL_JA[code];
    try {
      const i18n = window.ShopeeI18n;
      if (locale !== 'zh' && i18n && typeof i18n.translate === 'function') {
        const translated = i18n.translate(zh, locale);
        if (translated && translated !== zh) return translated;
      }
    } catch (error) { /* 翻译失败回落中文 */ }
    return zh;
  }
  /** 0~1 比例 → 色阶颜色（与订单洞察地图一致：低浅蓝 → 高橙红）。 */
  function heatColor(ratio) {
    const r = Math.max(0, Math.min(1, Number(ratio) || 0));
    for (let i = 1; i < HEAT_STOPS.length; i += 1) {
      const [r1, c1] = HEAT_STOPS[i];
      if (r <= r1) {
        const [r0, c0] = HEAT_STOPS[i - 1];
        const t = (r - r0) / ((r1 - r0) || 1);
        const mix = c0.map((v, idx) => Math.round(v + (c1[idx] - v) * t));
        return `rgb(${mix[0]},${mix[1]},${mix[2]})`;
      }
    }
    const last = HEAT_STOPS[HEAT_STOPS.length - 1][1];
    return `rgb(${last[0]},${last[1]},${last[2]})`;
  }
  function ensureAmapSdk(callback) {
    if (window.AMap) { callback(); return; }
    const key = amapKey();
    if (!key) return;
    const securityCode = amapSecurityCode();
    if (securityCode) {
      window._AMapSecurityConfig = Object.assign({}, window._AMapSecurityConfig, { securityJsCode: securityCode });
    }
    const existing = document.querySelector('script[src*="webapi.amap.com/maps"]');
    if (existing) {
      if (window.AMap) { callback(); return; }
      existing.addEventListener('load', () => { if (window.AMap) callback(); });
      return;
    }
    const script = document.createElement('script');
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(key)}`;
    script.async = true;
    script.onload = () => { if (window.AMap) callback(); };
    document.head.appendChild(script);
  }
  function disposeMap() {
    mapToken += 1;
    if (mapInstance) {
      try { mapInstance.destroy(); } catch (error) { /* ignore */ }
    }
    mapInstance = null;
    mapLayer = null;
    mapLabels = [];
  }
  /** 按国家订单量给高德世界行政区图层上色，并给有数据的国家加药丸标签。 */
  function applyChoroplethMap(regions) {
    const countries = (regions && regions.countries) || [];
    const valueOf = row => Number(row.revenueOrders || row.orders) || 0;
    const max = Math.max(1, ...countries.map(valueOf));
    const heat = new Map();
    for (const row of countries) {
      const soc = AMAP_SOC[String(row.countryCode || '').toUpperCase()];
      const value = valueOf(row);
      if (soc && value > 0) heat.set(soc, { ratio: value / max, value });
    }
    const draw = () => {
      if (!mapInstance) return;
      const World = window.AMap && window.AMap.DistrictLayer && window.AMap.DistrictLayer.World;
      if (!World) return;
      try {
        mapLayer = new World({ zIndex: 10, zooms: [2, 15] });
        if (typeof mapLayer.setStyles === 'function') {
          mapLayer.setStyles({
            fill: props => {
              const soc = String((props && props.SOC) || '').toUpperCase();
              const hit = heat.get(soc);
              return hit ? heatColor(hit.ratio) : '#e9eef5';
            },
            'nation-stroke': '#ffffff',
            'coastline-stroke': '#ffffff',
          });
        }
        mapInstance.add(mapLayer);
        for (const [soc, hit] of heat) {
          const code = SOC_TO_CODE[soc];
          const center = MAP_CENTERS[code];
          if (!center) continue;
          const label = new window.AMap.Text({
            map: mapInstance,
            text: `${localizedCountryName(code)} ${num(hit.value)}`,
            position: center,
            anchor: 'center',
            zIndex: 120,
            style: {
              'background-color': 'rgba(255,255,255,.92)',
              border: '1px solid rgba(15,23,42,.08)',
              'border-radius': '999px',
              padding: '2px 7px',
              'font-size': '11px',
              'font-weight': '700',
              'line-height': '1.4',
              color: '#0f172a',
              'white-space': 'nowrap',
              'box-shadow': '0 1px 3px rgba(15,23,42,.12)',
            },
          });
          mapLabels.push(label);
        }
      } catch (error) { /* 图层失败时至少保留高德底图 */ }
    };
    if (window.AMap && window.AMap.DistrictLayer && window.AMap.DistrictLayer.World) draw();
    else if (window.AMap && typeof window.AMap.plugin === 'function') window.AMap.plugin(['AMap.DistrictLayer.World'], draw);
  }
  /**
   * 按容器宽高自动取景：收紧留边，让东南亚有数据国家铺满地图区域，避免大片灰白空白。
   * 覆盖 95°~141°E、-12°~20°N（印尼主要群岛、泰马新菲越均在内）。
   * AMap 2.0 每缩放级瓦片 256px，经度跨度 = 360 / 2^zoom 度。
   */
  function fitSeaView() {
    const host = document.getElementById('odMapHost');
    if (!mapInstance || !host || typeof mapInstance.setZoomAndCenter !== 'function') return;
    const width = host.clientWidth || 300;
    const height = host.clientHeight || 220;
    const lonSpan = 46; // 95~141°E
    const latSpan = 28; // -10~18°N
    const degPerPx = Math.max(lonSpan / width, latSpan / height);
    const zoom = Math.max(3.4, Math.min(4.2, Math.log2(360 / (256 * degPerPx))));
    try { mapInstance.setZoomAndCenter(zoom, [118, 4], true); } catch (error) { /* ignore */ }
  }
  function initAmap() {
    const host = document.getElementById('odMapHost');
    const box = document.getElementById('odMapBox');
    if (!host || !box) return;
    if (!amapKey()) return; // 未配置 Key 时保留内置示意图
    const token = mapToken;
    ensureAmapSdk(() => {
      if (token !== mapToken) return;
      const liveHost = document.getElementById('odMapHost');
      const liveBox = document.getElementById('odMapBox');
      if (!liveHost || !liveBox) return;
      try {
        liveHost.innerHTML = '';
        mapInstance = new window.AMap.Map(liveHost, {
          zoom: 3.4,
          center: [118, 4],
          viewMode: '2D',
          mapStyle: 'amap://styles/whitesmoke',
          showLabel: false,
          features: ['bg', 'road'],
          dragEnable: true,
          zoomEnable: true,
          scrollWheel: false,
          doubleClickZoom: false,
          resizeEnable: true,
          languageCode: amapLanguageCode(),
          logoLanguage: currentLocale() === 'zh' ? 'zh' : 'en',
        });
        liveBox.classList.add('is-amap');
        applyChoroplethMap(state.regions || {});
        if (typeof mapInstance.on === 'function') {
          mapInstance.on('complete', () => {
            try { mapInstance.resize(); } catch (error) { /* ignore */ }
            fitSeaView();
          });
        }
        fitSeaView();
      } catch (error) {
        disposeMap();
        liveBox.classList.remove('is-amap');
      }
    });
  }

  function filters() {
    const $ = id => document.getElementById(id);
    return {
      country: $('countryFilter')?.value || '',
      brand: $('brandFilter')?.value || '',
      shopId: $('shopSelect')?.value || '',
      startDate: $('startDate')?.value || '',
      endDate: $('endDate')?.value || '',
    };
  }

  function buildParams(f, { includeShop = true } = {}) {
    const params = new URLSearchParams();
    if (f.country) params.set('country', f.country);
    if (f.brand) params.set('brand', f.brand);
    if (includeShop && f.shopId) params.set('shop_ids', f.shopId);
    if (f.startDate) params.set('start_date', f.startDate);
    if (f.endDate) params.set('end_date', f.endDate);
    return params;
  }

  async function fetchJson(url) {
    const response = await fetch(url, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
    const text = await response.text();
    let payload;
    try { payload = text ? JSON.parse(text) : {}; } catch (_) { throw new Error('响应不完整'); }
    if (!response.ok || payload.error) throw new Error(payload.message || payload.error || `HTTP ${response.status}`);
    return payload;
  }

  function renderRealtime(data) {
    const rt = data.realtime || {};
    const item = (label, value, sub, title) => `
      <div class="od-rt-item">
        <div class="od-rt-label">${esc(label)}${infoIcon(title)}</div>
        <div class="od-rt-value">${value}<span class="od-caret">⌄</span></div>
        <div class="od-rt-sub">昨日 ${sub}</div>
      </div>`;
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">实时销售数据 <span class="od-arrow">›</span>${infoIcon('按 Asia/Shanghai 统计今日已付款且在履约/完成的订单，按系统汇率折算人民币')}</div>
        <div class="od-card-tools"><span>更新时间：${esc(data.displayTime || '')}</span><span class="od-gear">⚙</span></div>
      </div>
      <div class="od-rt-grid">
        ${item('有效销售额(CNY)', money(rt.sales), money(rt.prevSales), '有效订单的实付金额合计（CNY）')}
        ${item('有效订单量', num(rt.orders), num(rt.prevOrders), '已付款且在履约 / 完成的订单笔数')}
        ${item('有效销量', num(rt.units), num(rt.prevUnits), '有效订单中的商品件数')}
      </div>
    </article>`;
  }

  function renderChart(hourly) {
    const rows = Array.isArray(hourly) ? hourly : [];
    const width = 560;
    const height = 146;
    const padL = 42;
    const padR = 8;
    const padT = 8;
    const padB = 20;
    const plotH = height - padT - padB;
    const plotW = width - padL - padR;
    const rawMax = Math.max(1, ...rows.flatMap(r => [r.yesterday || 0, r.today || 0]));
    const step = 10 ** Math.floor(Math.log10(rawMax));
    const yMax = Math.ceil(rawMax / step) * step * (rawMax / step > 5 ? 1.5 : 1);
    const ticks = [0, .25, .5, .75, 1];
    const groupW = plotW / 24;
    const barW = Math.max(3, Math.min(8, groupW * 0.32));
    const grid = ticks.map(t => {
      const y = padT + plotH * (1 - t);
      return `<line class="od-chart-grid" x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}"></line>`
        + `<text class="od-chart-axis" x="${padL - 6}" y="${y + 3}" text-anchor="end">${num(yMax * t)}</text>`;
    }).join('');
    const bars = rows.map((row, i) => {
      const x = padL + i * groupW + (groupW - barW * 2 - 2) / 2;
      const hY = plotH * Math.min(1, (row.yesterday || 0) / yMax);
      const hT = plotH * Math.min(1, (row.today || 0) / yMax);
      const xY = x;
      const xT = x + barW + 2;
      const label = `${String(row.hour).padStart(2, '0')}:00`;
      const dataset = `data-hour="${row.hour}" data-yesterday="${row.yesterday || 0}" data-today="${row.today || 0}"`;
      return `<rect class="od-chart-bar" ${dataset} x="${xY}" y="${padT + plotH - hY}" width="${barW}" height="${Math.max(hY, 0)}" rx="1.5" fill="#14b8a6"></rect>`
        + `<rect class="od-chart-bar" ${dataset} x="${xT}" y="${padT + plotH - hT}" width="${barW}" height="${Math.max(hT, 0)}" rx="1.5" fill="#2563eb"></rect>`
        + (row.hour % 2 === 0 ? `<text class="od-chart-axis" x="${padL + i * groupW + groupW / 2}" y="${height - 5}" text-anchor="middle">${String(row.hour).padStart(2, '0')}</text>` : '');
    }).join('');
    return `<div class="od-chart-legend">
        <span><i class="od-chart-dot yesterday"></i>昨日有效销售额</span>
        <span><i class="od-chart-dot today"></i>今日有效销售额</span>
      </div>
      <div class="od-chart-wrap" id="odChartWrap">
        <svg class="od-chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-label="今日与昨日有效销售额分时对比">
          ${grid}${bars}
        </svg>
      </div>`;
  }

  function renderComposite(data) {
    const periods = (data.composite && data.composite.periods) || {};
    const cur = periods[state.period] || periods.today || {};
    const tabs = [
      ['today', '今日'], ['7d', '近7天'], ['30d', '近30天'], ['lastMonth', '上月'],
    ].map(([key, label]) => `<button type="button" class="od-period-tab ${state.period === key ? 'active' : ''}" data-od-period="${key}">${label}</button>`).join('');
    const tiles = [
      { label: '销售额(CNY)', value: money(cur.sales), change: cur.change?.sales, focus: false },
      { label: '有效销售额(CNY)', value: money(cur.validSales), change: cur.change?.validSales, focus: true },
      { label: '订单量', value: num(cur.orders), change: cur.change?.orders, focus: false },
      { label: '有效订单量', value: num(cur.validOrders), change: cur.change?.validOrders, focus: false },
    ].map(tile => `<div class="od-kpi-tile ${tile.focus ? 'is-focus' : ''}" title="环比上一等长周期">
        <div class="od-kpi-label">${esc(tile.label)}</div>
        <div class="od-kpi-value">${tile.value}</div>
        <div class="od-kpi-change">环比 ${change(tile.change)}</div>
      </div>`).join('');
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">综合指标 <span class="od-arrow">›</span>${infoIcon('按所选周期与上一等长周期比较；金额统一折算 CNY')}</div>
        <div class="od-card-tools"><span>${esc(cur.startDate || '')} ~ ${esc(cur.endDate || '')}</span><span class="od-gear">⚙</span></div>
      </div>
      <div class="od-period-tabs">${tabs}</div>
      <div class="od-kpi-grid" style="margin-top:8px">${tiles}</div>
      ${renderChart(data.composite?.hourly || [])}
    </article>`;
  }

  function renderTodos(data) {
    const groups = (data.todos || []).map(group => `
      <div>
        <div class="od-todo-group-title">${esc(group.group)}</div>
        <div class="od-todo-grid">${(group.items || []).map(item => `
          <div class="od-todo-pill ${item.count > 0 ? 'has-alert' : ''}" title="${esc(item.hint || '')}">
            <span>${esc(item.label)}</span><b>${num(item.count)}</b>
          </div>`).join('')}</div>
      </div>`).join('');
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">今日待办事项 ${infoIcon('基于商品表现、广告、退货、评论与店铺健康事件汇总，悬停可看口径')}</div>
      </div>
      <div class="od-todo-groups">${groups || '<div class="od-empty-inline">暂无待办数据</div>'}</div>
    </article>`;
  }

  function renderMonthly(data) {
    const m = data.monthly || {};
    const progress = Math.max(0, Math.min(100, m.elapsedPct || 0));
    const circumference = 2 * Math.PI * 26;
    const dash = circumference * progress / 100;
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">月度业绩(${m.month || ''}月) <span class="od-arrow">›</span></div>
      </div>
      <div class="od-monthly-body">
        <div class="od-monthly-left">
          <div class="od-monthly-note">距离月底还有 ${num(m.daysLeft)} 天</div>
          <div class="od-progress"><div class="od-progress-fill" style="width:${progress}%"></div></div>
          <div class="od-monthly-dates"><span>${esc(m.startDate || '')}</span><span>${esc(m.endDate || '')}</span></div>
        </div>
        <div class="od-monthly-right">
          <div class="od-donut">
            <svg viewBox="0 0 66 66" width="66" height="66">
              <circle cx="33" cy="33" r="26" fill="none" stroke="#e2e8f0" stroke-width="6"></circle>
              <circle cx="33" cy="33" r="26" fill="none" stroke="#3b82f6" stroke-width="6" stroke-linecap="round"
                      stroke-dasharray="${dash.toFixed(1)} ${circumference.toFixed(1)}" transform="rotate(-90 33 33)"></circle>
            </svg>
            <div class="od-donut-label"><span>目标进度</span><b>${pct(m.elapsedPct)}</b></div>
          </div>
          <div class="od-monthly-figures">
            <div><i class="od-swatch"></i>当前有效销售额</div>
            <strong>${money(m.currentSales)}</strong>
            <div>目标销售额 ${m.targetSales == null ? '未设置' : money(m.targetSales)}</div>
          </div>
        </div>
      </div>
      <div class="od-footnote">目标进度暂按当月时间进度展示；月度销售额目标可在后续配置。</div>
    </article>`;
  }

  function renderAds(data) {
    const a = data.adRealtime || {};
    const p = a.prev || {};
    const rows = [
      ['广告花费', cny(a.expense), cny(p.expense)],
      ['广告销售额', cny(a.gmv), cny(p.gmv)],
      ['点击率', pct(a.ctr), pct(p.ctr)],
      ['转化率', pct(a.cvr), pct(p.cvr)],
      ['ROAS', a.roas == null ? '—' : num(a.roas, 2), p.roas == null ? '—' : num(p.roas, 2)],
      ['曝光量', num(a.impressions), num(p.impressions)],
      ['点击量', num(a.clicks), num(p.clicks)],
      ['广告订单量', num(a.orders), num(p.orders)],
    ].map(([label, value, prev]) => `<div class="od-ad-row">
        <span class="od-ad-label">${label}</span>
        <span class="od-ad-val">${value}<span class="od-caret">⌄</span><span class="od-ad-prev">昨日 ${prev}</span></span>
      </div>`).join('');
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">实时广告数据 <span class="od-arrow">›</span></div>
      </div>
      <div class="od-ad-list">${rows}</div>
    </article>`;
  }

  /**
   * 无高德 Key / SDK 加载失败时的内联示意图（只画主要站点轮廓）。
   * 配置了 Key 时由 initAmap() 用真实行政区图层替换它。
   */
  function renderMapFallback(regions) {
    const countries = (regions && regions.countries) || [];
    const byCode = new Map(countries.map(row => [(row.countryCode || '').toUpperCase(), row]));
    const total = countries.reduce((sum, row) => sum + (row.revenueOrders || row.orders || 0), 0);
    const intensity = code => {
      const row = byCode.get(code);
      const share = total > 0 ? ((row?.revenueOrders || row?.orders || 0) / total) : 0;
      if (share > 0.55) return '#ef4444';
      if (share > 0.2) return '#f97316';
      if (share > 0.05) return '#fb923c';
      if (share > 0) return '#fde68a';
      return COUNTRY_COLOR[code] || '#e2e8f0';
    };
    const label = (code, x, y, name) => {
      const row = byCode.get(code);
      const count = row ? (row.revenueOrders || row.orders || 0) : 0;
      return `<text x="${x}" y="${y}" text-anchor="middle" font-size="9" font-weight="600" fill="#0f172a">${esc(name)}</text>`
        + `<text x="${x}" y="${y + 11}" text-anchor="middle" font-size="8" fill="#334155">${num(count)} 单</text>`;
    };
    return `<svg class="od-map-svg" viewBox="0 0 300 260" aria-label="东南亚订单分布">
      <rect x="0" y="0" width="300" height="260" fill="#f8fbff"></rect>
      <!-- 泰国 -->
      <path d="M112 42 L138 42 L145 64 L132 84 L138 112 L120 128 L108 104 L102 74 Z" fill="${intensity('TH')}" stroke="#fff" stroke-width="1.5"></path>
      ${label('TH', 123, 78, 'Thailand')}
      <!-- 马来西亚 -->
      <path d="M132 128 L154 130 L160 146 L176 160 L166 170 L146 156 L128 148 Z" fill="${intensity('MY')}" stroke="#fff" stroke-width="1.5"></path>
      ${label('MY', 148, 152, 'Malaysia')}
      <!-- 新加坡 -->
      <circle cx="162" cy="174" r="4.5" fill="${intensity('SG')}" stroke="#fff" stroke-width="1.2"></circle>
      <text x="170" y="178" font-size="8" fill="#334155">Singapore</text>
      <!-- 印尼 -->
      <path d="M126 168 L154 172 L184 168 L214 176 L244 184 L258 200 L246 212 L222 208 L206 222 L184 216 L164 232 L142 220 L128 200 L118 184 Z" fill="${intensity('ID')}" stroke="#fff" stroke-width="1.5"></path>
      ${label('ID', 190, 200, 'Indonesia')}
    </svg>`;
  }

  function renderDist(regions) {
    const places = (regions && regions.provinces) || [];
    const countryRows = (regions && regions.countries) || [];
    // 优先显示省 / 城市级排名（TikTok 订单），不足时按国家补齐
    const rows = places.length ? places : countryRows;
    const totalOrders = rows.reduce((sum, row) => sum + (row.revenueOrders || row.orders || 0), 0);
    const medals = ['🥇', '🥈', '🥉'];
    const body = rows.slice(0, 10).map((row, idx) => {
      const validOrders = row.revenueOrders || row.orders || 0;
      const units = row.units || 0;
      const share = totalOrders > 0 ? (validOrders / totalOrders) * 100 : 0;
      const labelText = row.label || row.countryCode || '未标注地区';
      const code = (row.countryCode || '').toUpperCase();
      const display = labelText.startsWith('印度尼西亚 · ') ? labelText.replace('印度尼西亚 · ', '印尼 ')
        : labelText.startsWith('印度尼西亚') ? '印尼 ****'
        : labelText.startsWith('马来西亚') ? '马来西亚 ****'
        : labelText.startsWith('泰国') ? '泰国 ****'
        : labelText;
      return `<tr>
        <td>${idx < 3 ? `<span class="od-medal rank-${idx + 1}">${idx + 1}</span>` : `<span class="od-rank-plain">${idx + 1}</span>`}</td>
        <td><span class="od-region-link" title="${esc(labelText)}">${esc(display)}</span></td>
        <td>${units > 0 ? num(units) : '<span title="平台未返回省级销量">—</span>'}</td>
        <td>${num(validOrders)}</td>
        <td>${num(share, 2)}%</td>
      </tr>`;
    }).join('');
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">订单分布(近7天) <span class="od-arrow">›</span>${infoIcon('按 TikTok 订单收货省 / 市统计；无省 / 市数据时按国家统计')}</div>
        <div class="od-card-tools"><span>订单</span><span class="od-gear">⌄</span></div>
      </div>
      <div class="od-dist-body">
        <div class="od-map-box" id="odMapBox">
          <div class="od-map-fallback">${renderMapFallback(regions)}</div>
          <div class="od-map-host" id="odMapHost" role="img" aria-label="东南亚订单分布"></div>
          <div class="od-map-legend"><span>高</span><div class="od-map-legend-bar"></div><span>低</span></div>
        </div>
        <div class="od-dist-table-wrap">
        <table class="od-dist-table">
          <thead><tr><th>排名</th><th>城市</th><th>有效销量</th><th>有效订单量</th><th>有效订单量占比</th></tr></thead>
          <tbody>${body || '<tr><td colspan="5" class="od-empty-inline">当前范围暂无地区分布数据</td></tr>'}</tbody>
        </table>
        </div>
      </div>
    </article>`;
  }

  function rankValue(row) {
    if (state.rankMode === 'return') return row.returnCount || 0;
    if (state.rankMode === 'profit') return row.profit;
    return row.validSales || 0;
  }

  function renderLeaderboard(data) {
    const all = (data.leaderboard || []).filter(row => !state.rankShop || String(row.shopId) === state.rankShop);
    const sorted = [...all].sort((a, b) => {
      const av = rankValue(a);
      const bv = rankValue(b);
      if (av === null && bv === null) return (b.validSales || 0) - (a.validSales || 0);
      if (av === null) return 1;
      if (bv === null) return -1;
      return bv - av;
    }).slice(0, state.rankLimit);
    const tabs = [['sales', '销售榜'], ['profit', '利润榜'], ['return', '退货榜']]
      .map(([key, label]) => `<button type="button" class="od-rank-tab ${state.rankMode === key ? 'active' : ''}" data-od-rank-mode="${key}">${label}</button>`).join('');
    const shops = (data.shops || []).map(s => `<option value="${s.shopId}" ${state.rankShop === String(s.shopId) ? 'selected' : ''}>${esc(s.displayName)}</option>`).join('');
    const f = filters();
    const rows = sorted.map((row, idx) => `<tr>
      <td>${idx < 3 ? `<span class="od-medal rank-${idx + 1}">${idx + 1}</span>` : `<span class="od-rank-plain">${idx + 1}</span>`}</td>
      <td><span class="od-spark" title="查看店铺诊断" data-od-shop="${row.shopId}">📈</span></td>
      <td><span class="od-rank-shop"><span class="od-shop-flag">${esc(row.countryCode || '')}</span><span>${esc(row.displayName)}（${esc(row.countryName || COUNTRY_LABEL[row.countryCode] || row.countryCode || '')}）</span></span></td>
      <td>${num(row.validUnits)}</td>
      <td>${num(row.validOrders)}</td>
      <td>${money(row.validSales)}</td>
      <td>${row.profit == null ? '—' : money(row.profit)}</td>
      <td>${row.profitRate == null ? '—' : pct(row.profitRate)}</td>
    </tr>`).join('');
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">排行榜 <span class="od-arrow">›</span></div>
        <div class="od-rank-toolbar">
          <div class="od-rank-tabs">${tabs}</div>
          <select class="od-select" data-od-rank-shop aria-label="按店铺筛选">
            <option value="">全部店铺</option>${shops}
          </select>
          <select class="od-select" data-od-rank-limit aria-label="显示条数">
            ${[10, 20, 50].map(n => `<option value="${n}" ${state.rankLimit === n ? 'selected' : ''}>显示${n}条</option>`).join('')}
          </select>
          <span class="od-date-tag">${esc(f.startDate || '')} ~ ${esc(f.endDate || '')}</span>
        </div>
      </div>
      <div class="table-wrap">
        <table class="od-rank-table">
          <thead><tr>
            <th>排名</th><th>分析</th><th>店铺</th><th>有效销量</th>
            <th>有效订单量</th><th>有效销售额(CNY)</th><th>利润(CNY)</th><th>利润率</th>
          </tr></thead>
          <tbody>${rows || '<tr><td colspan="8" class="od-empty-inline">当前筛选没有店铺数据</td></tr>'}</tbody>
        </table>
      </div>
      <div class="od-footnote">利润与利润率依赖商品成本配置；未配置成本时显示「—」，不做估算。</div>
    </article>`;
  }

  function bindEvents(root) {
    root.querySelectorAll('[data-od-period]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.period = btn.dataset.odPeriod;
        if (state.data) render();
      });
    });
    root.querySelectorAll('[data-od-rank-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.rankMode = btn.dataset.odRankMode;
        if (state.data) render();
      });
    });
    root.querySelector('[data-od-rank-shop]')?.addEventListener('change', event => {
      state.rankShop = event.target.value;
      if (state.data) render();
    });
    root.querySelector('[data-od-rank-limit]')?.addEventListener('change', event => {
      state.rankLimit = Number(event.target.value) || 10;
      if (state.data) render();
    });
    root.querySelectorAll('[data-od-shop]').forEach(el => {
      el.addEventListener('click', () => {
        const shopSelect = document.getElementById('shopSelect');
        if (shopSelect) shopSelect.value = el.dataset.odShop;
        if (typeof window.switchView === 'function') window.switchView('store');
      });
    });
    const chart = root.querySelector('#odChartWrap');
    const tip = document.createElement('div');
    tip.className = 'od-chart-tip';
    tip.style.display = 'none';
    chart?.appendChild(tip);
    root.querySelectorAll('.od-chart-bar').forEach(bar => {
      bar.addEventListener('mouseenter', event => {
        const hour = bar.dataset.hour;
        tip.innerHTML = `<strong>${String(hour).padStart(2, '0')}:00 – ${String(hour).padStart(2, '0')}:59</strong>`
          + `<div class="od-chart-tip-row"><i class="od-chart-dot yesterday"></i>昨日有效销售额<b>${money(Number(bar.dataset.yesterday))}</b></div>`
          + `<div class="od-chart-tip-row"><i class="od-chart-dot today"></i>今日有效销售额<b>${money(Number(bar.dataset.today))}</b></div>`;
        tip.style.display = 'block';
        const rect = chart.getBoundingClientRect();
        const barRect = event.target.getBoundingClientRect();
        const left = Math.min(Math.max(8, barRect.left - rect.left - 80), Math.max(8, rect.width - 185));
        tip.style.left = `${left}px`;
        tip.style.top = '8px';
      });
      bar.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
    });
  }

  function render() {
    const host = document.getElementById('overviewDashboard');
    if (!host || !state.data) return;
    disposeMap();
    host.innerHTML = `<div class="od-root">
      <div class="od-row-top">
        <div class="od-col">${renderRealtime(state.data)}${renderComposite(state.data)}</div>
        <div class="od-col">${renderTodos(state.data)}${renderMonthly(state.data)}</div>
      </div>
      <div class="od-row-mid">
        ${renderAds(state.data)}
        ${renderDist(state.regions)}
      </div>
      ${renderLeaderboard(state.data)}
    </div>`;
    bindEvents(host);
    initAmap();
  }

  async function load() {
    if (state.loading) return;
    const host = document.getElementById('overviewDashboard');
    if (!host) return;
    state.loading = true;
    try {
      const f = filters();
      const dashParams = buildParams(f);
      const end = f.endDate || new Date().toISOString().slice(0, 10);
      const start = new Date(Date.parse(`${end}T00:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10);
      const regionParams = new URLSearchParams({ start_date: start, end_date: end });
      if (f.country) regionParams.set('country', f.country);
      if (f.brand) regionParams.set('brand', f.brand);
      if (f.shopId) regionParams.set('shop_ids', f.shopId);
      const [dash, regions] = await Promise.all([
        fetchJson(`/api/shopee-analytics/overview-dashboard?${dashParams}`),
        fetchJson(`/api/shopee-analytics/orders/regions?${regionParams}`).catch(() => ({ countries: [], provinces: [] })),
      ]);
      state.data = dash;
      state.regions = regions;
      render();
      host.classList.remove('hidden');
      const details = document.getElementById('overviewDetailSections');
      if (details) details.classList.remove('hidden');
    } catch (error) {
      host.innerHTML = `<div class="od-card"><div class="od-empty-inline">经营总览加载失败：${esc(error.message)}</div></div>`;
      host.classList.remove('hidden');
    } finally {
      state.loading = false;
    }
  }

  window.OverviewDashboard = { load, render, state };

  // app.js 的 init() 是异步的；若它在 deferred 脚本执行顺序里先跑完加载，
  // 这里兜底在首屏主动拉一次，避免经营总览停在空白。
  const autoLoad = () => {
    const view = document.getElementById('view-overview');
    if (view && !view.classList.contains('hidden')) load();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoLoad, { once: true });
  else autoLoad();
})();
