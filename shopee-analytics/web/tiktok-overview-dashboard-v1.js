'use strict';

/**
 * TikTok 经营总览驾驶舱 —— 与 Shopee 经营总览共用 .od-* 卡片网格与紧凑样式。
 *
 * 数据来源（全部真实落库报表，不编造指标、不跨口径相加）：
 *   - /api/shopee-analytics/tiktok/shops/:shopId/overview     订单口径日汇总 + 覆盖度
 *   - /api/shopee-analytics/tiktok/marketing/daily            广告日报表（GMV Max / 整合报表）
 *   - /api/shopee-analytics/tiktok/shops/:shopId/orders/regions 订单地区分布
 *   - /api/shopee-analytics/tiktok/shops/:shopId/products     商品成交排行
 *
 * 口径约束：订单实付(order_level)、平台归因(platform_attributed)、纯付费(paid_only)
 * 三者互不推导，各自成行 / 成组，绝不合并成一个「总 GMV」。
 */
(() => {
  const state = {
    shopId: '',
    period: 'today',
    rankLimit: 10,
    data: null,
    ads: null,
    regions: null,
    products: null,
    loading: false,
  };

  const AMAP_SOC = Object.freeze({
    ID: 'IDN', MY: 'MYS', TH: 'THA', SG: 'SGP', PH: 'PHL', VN: 'VNM',
    CN: 'CHN', BR: 'BRA', MX: 'MEX', RU: 'RUS', TW: 'TWN',
  });
  const SOC_TO_CODE = Object.freeze(Object.fromEntries(
    Object.entries(AMAP_SOC).map(([code, soc]) => [soc, code]),
  ));
  const COUNTRY_LABEL_JA = Object.freeze({
    ID: 'インドネシア', MY: 'マレーシア', TH: 'タイ', SG: 'シンガポール', PH: 'フィリピン',
    VN: 'ベトナム', CN: '中国', BR: 'ブラジル', MX: 'メキシコ', RU: 'ロシア', TW: '台湾',
  });
  const COUNTRY_FULL_LABEL = Object.freeze({
    ID: '印度尼西亚', MY: '马来西亚', TH: '泰国', SG: '新加坡', PH: '菲律宾',
    VN: '越南', CN: '中国', BR: '巴西', MX: '墨西哥', RU: '俄罗斯', TW: '中国台湾',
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
  function pct(value, digits = 2) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return `${num(value, digits)}%`;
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
  function sumField(rows, field) {
    let total = null;
    for (const row of rows || []) {
      const value = row && row[field];
      if (value === null || value === undefined || value === '') continue;
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) continue;
      total = (total || 0) + parsed;
    }
    return total;
  }
  function ratio(a, b, scale = 1) {
    if (a === null || b === null || !Number.isFinite(Number(b)) || Number(b) === 0) return null;
    return (Number(a) / Number(b)) * scale;
  }
  function delta(cur, prev) {
    if (cur === null || prev === null || !Number.isFinite(Number(prev)) || Number(prev) === 0) return null;
    return ((Number(cur) - Number(prev)) / Math.abs(Number(prev))) * 100;
  }
  function dateKey(value) {
    return String(value || '').slice(0, 10);
  }
  function addDays(iso, offset) {
    const t = Date.parse(`${iso}T00:00:00Z`);
    if (!Number.isFinite(t)) return '';
    return new Date(t + offset * 86400000).toISOString().slice(0, 10);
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
    } catch (error) { /* 回落中文 */ }
    return zh;
  }
  function heatColor(ratioValue) {
    const r = Math.max(0, Math.min(1, Number(ratioValue) || 0));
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

  // ── 过滤口径与周期（全部基于真实 daily 行）────────────────────
  function orderDaily() {
    const rows = (state.data && state.data.daily) || [];
    return rows.filter(row => String(row.attributionBasis || '') === 'order_level');
  }
  function periodWindow() {
    const filters = readFilters();
    const end = filters.endDate || dateKey(new Date().toISOString().slice(0, 10));
    if (state.period === 'today') return { startDate: end, endDate: end, label: end };
    if (state.period === '7d') return { startDate: addDays(end, -6), endDate: end, label: `${addDays(end, -6)} ~ ${end}` };
    if (state.period === '30d') return { startDate: addDays(end, -29), endDate: end, label: `${addDays(end, -29)} ~ ${end}` };
    // 上月自然月
    const dt = new Date(`${end}T00:00:00Z`);
    const firstThisMonth = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-01`;
    const lastMonthEnd = addDays(firstThisMonth, -1);
    const ldt = new Date(`${lastMonthEnd}T00:00:00Z`);
    const firstLastMonth = `${ldt.getUTCFullYear()}-${String(ldt.getUTCMonth() + 1).padStart(2, '0')}-01`;
    return { startDate: firstLastMonth, endDate: lastMonthEnd, label: `${firstLastMonth} ~ ${lastMonthEnd}` };
  }
  function rowsInWindow(rows, start, end) {
    if (!start || !end) return [];
    return rows.filter(row => {
      const day = dateKey(row.eventDate);
      return day >= start && day <= end;
    });
  }
  function aggregate(rows) {
    return {
      sales: sumField(rows, 'gmvOrderTotalCny'),
      subtotal: sumField(rows, 'gmvSubtotalCny'),
      orders: sumField(rows, 'orders'),
      units: sumField(rows, 'units'),
      cancellations: sumField(rows, 'cancellations'),
    };
  }
  function adRows() {
    return (state.ads && state.ads.rows) || [];
  }
  function adAggregate(rows) {
    const attributed = rows.filter(row => String(row.attributionBasis) === 'platform_attributed');
    const paid = rows.filter(row => String(row.attributionBasis) === 'paid_only');
    const attrGmv = sumField(attributed, 'gmvOrderTotalCny');
    const paidSpend = sumField(paid, 'spendCny');
    const impressions = sumField(paid, 'impressions');
    const clicks = sumField(paid, 'clicks');
    const paidOrders = sumField(paid, 'orders');
    return {
      attrGmv, paidSpend, impressions, clicks,
      roi: ratio(attrGmv, paidSpend),
      ctr: ratio(clicks, impressions, 100),
      cpc: ratio(paidSpend, clicks),
      cpm: ratio(paidSpend, impressions, 1000),
      attrOrders: sumField(attributed, 'orders'),
      paidOrders,
      attributed, paid,
    };
  }
  function readFilters() {
    const $ = id => document.getElementById(id);
    return {
      startDate: $('startDate')?.value || '',
      endDate: $('endDate')?.value || '',
      shopId: state.shopId || $('tiktokShopSelect')?.value || '',
    };
  }
  function buildParams(extra = {}) {
    const f = readFilters();
    const params = new URLSearchParams();
    if (f.startDate) params.set('start_date', f.startDate);
    if (f.endDate) params.set('end_date', f.endDate);
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
    }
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

  // ── 地图（与 Shopee 经营总览同一套高德世界行政区图层）───────────
  function amapKey() {
    const key = typeof window !== 'undefined' && window.__AMAP_KEY__;
    return typeof key === 'string' ? key.trim() : '';
  }
  function amapSecurityCode() {
    const code = typeof window !== 'undefined' && window.__AMAP_SECURITY_CODE__;
    return typeof code === 'string' ? code.trim() : '';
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
    if (mapInstance) { try { mapInstance.destroy(); } catch (error) { /* ignore */ } }
    mapInstance = null;
    mapLayer = null;
    mapLabels = [];
  }
  function fitSeaView() {
    const host = document.getElementById('odTkMapHost');
    if (!mapInstance || !host || typeof mapInstance.setZoomAndCenter !== 'function') return;
    const width = host.clientWidth || 300;
    const height = host.clientHeight || 220;
    const degPerPx = Math.max(46 / width, 28 / height);
    const zoom = Math.max(3.4, Math.min(4.2, Math.log2(360 / (256 * degPerPx))));
    try { mapInstance.setZoomAndCenter(zoom, [118, 4], true); } catch (error) { /* ignore */ }
  }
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
          mapLabels.push(new window.AMap.Text({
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
          }));
        }
      } catch (error) { /* 图层失败保留底图 */ }
    };
    if (window.AMap && window.AMap.DistrictLayer && window.AMap.DistrictLayer.World) draw();
    else if (window.AMap && typeof window.AMap.plugin === 'function') window.AMap.plugin(['AMap.DistrictLayer.World'], draw);
  }
  function initAmap() {
    const host = document.getElementById('odTkMapHost');
    const box = document.getElementById('odTkMapBox');
    if (!host || !box || !amapKey()) return;
    const token = mapToken;
    ensureAmapSdk(() => {
      if (token !== mapToken) return;
      const liveHost = document.getElementById('odTkMapHost');
      const liveBox = document.getElementById('odTkMapBox');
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
      return '#e2e8f0';
    };
    const label = (code, x, y, name) => {
      const row = byCode.get(code);
      const count = row ? (row.revenueOrders || row.orders || 0) : 0;
      return `<text x="${x}" y="${y}" text-anchor="middle" font-size="9" font-weight="600" fill="#0f172a">${esc(name)}</text>`
        + `<text x="${x}" y="${y + 11}" text-anchor="middle" font-size="8" fill="#334155">${num(count)} 单</text>`;
    };
    return `<svg class="od-map-svg" viewBox="0 0 300 260" aria-label="东南亚订单分布">
      <rect x="0" y="0" width="300" height="260" fill="#f8fbff"></rect>
      <path d="M112 42 L138 42 L145 64 L132 84 L138 112 L120 128 L108 104 L102 74 Z" fill="${intensity('TH')}" stroke="#fff" stroke-width="1.5"></path>
      ${label('TH', 123, 78, 'Thailand')}
      <path d="M132 128 L154 130 L160 146 L176 160 L166 170 L146 156 L128 148 Z" fill="${intensity('MY')}" stroke="#fff" stroke-width="1.5"></path>
      ${label('MY', 148, 152, 'Malaysia')}
      <circle cx="162" cy="174" r="4.5" fill="${intensity('SG')}" stroke="#fff" stroke-width="1.2"></circle>
      <text x="170" y="178" font-size="8" fill="#334155">Singapore</text>
      <path d="M126 168 L154 172 L184 168 L214 176 L244 184 L258 200 L246 212 L222 208 L206 222 L184 216 L164 232 L142 220 L128 200 L118 184 Z" fill="${intensity('ID')}" stroke="#fff" stroke-width="1.5"></path>
      ${label('ID', 190, 200, 'Indonesia')}
    </svg>`;
  }

  // ── 驾驶舱卡片 ────────────────────────────────────────────
  function renderRealtime(daily) {
    const latestDay = daily.reduce((max, row) => {
      const day = dateKey(row.eventDate);
      return day > max ? day : max;
    }, '');
    const cur = rowsInWindow(daily, latestDay, latestDay);
    const prevDay = latestDay ? addDays(latestDay, -1) : '';
    const prev = rowsInWindow(daily, prevDay, prevDay);
    const a = aggregate(cur);
    const b = aggregate(prev);
    const item = (label, value, sub, title) => `
      <div class="od-rt-item">
        <div class="od-rt-label">${esc(label)}${infoIcon(title)}</div>
        <div class="od-rt-value">${value}<span class="od-caret">⌄</span></div>
        <div class="od-rt-sub">${latestDay ? `上期同日 ${sub}` : `昨日 ${sub}`}</div>
      </div>`;
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">实时销售数据 <span class="od-arrow">›</span>${infoIcon('TikTok 订单口径（order_level），按已落库日报表展示最新有数据日；不做跨口径合计')}</div>
        <div class="od-card-tools"><span>最新日：${esc(latestDay || '—')}</span><span class="od-gear">⚙</span></div>
      </div>
      <div class="od-rt-grid">
        ${item('订单实付(CNY)', money(a.sales), money(b.sales), '订单口径实付金额按系统汇率折算人民币')}
        ${item('订单数', num(a.orders), num(b.orders), '订单口径订单数')}
        ${item('销量', num(a.units), num(b.units), '订单口径商品件数')}
      </div>
    </article>`;
  }

  function renderChart(daily, win, prevStart, prevEnd) {
    const curRows = rowsInWindow(daily, win.startDate, win.endDate);
    const prevRows = rowsInWindow(daily, prevStart, prevEnd);
    const byDay = rows => {
      const map = new Map();
      for (const row of rows) {
        const day = dateKey(row.eventDate);
        map.set(day, (map.get(day) || 0) + (Number(row.gmvOrderTotalCny) || 0));
      }
      return map;
    };
    const curMap = byDay(curRows);
    const prevMap = byDay(prevRows);
    const days = [...curMap.keys()].sort().slice(-24);
    const rows = days.map((day, idx) => {
      const prevDay = prevStart ? addDays(prevStart, idx) : '';
      return { day, today: curMap.get(day) || 0, yesterday: prevMap.get(prevDay) || 0 };
    });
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
    const groupW = plotW / Math.max(1, rows.length);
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
      const dataset = `data-hour="${i}" data-yesterday="${row.yesterday || 0}" data-today="${row.today || 0}" data-day="${esc(row.day)}"`;
      return `<rect class="od-chart-bar" ${dataset} x="${x}" y="${padT + plotH - hY}" width="${barW}" height="${Math.max(hY, 0)}" rx="1.5" fill="#14b8a6"></rect>`
        + `<rect class="od-chart-bar" ${dataset} x="${x + barW + 2}" y="${padT + plotH - hT}" width="${barW}" height="${Math.max(hT, 0)}" rx="1.5" fill="#2563eb"></rect>`
        + (rows.length <= 12 || i % 3 === 0 ? `<text class="od-chart-axis" x="${padL + i * groupW + groupW / 2}" y="${height - 5}" text-anchor="middle">${esc(row.day.slice(5))}</text>` : '');
    }).join('');
    return `<div class="od-chart-legend">
        <span><i class="od-chart-dot yesterday"></i>上期订单实付</span>
        <span><i class="od-chart-dot today"></i>本期订单实付</span>
      </div>
      <div class="od-chart-wrap" id="odTkChartWrap">
        <svg class="od-chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-label="本期与上期订单实付日趋势对比">
          ${grid}${bars}
        </svg>
      </div>`;
  }

  function renderComposite(daily) {
    const win = periodWindow();
    const days = Math.max(1, Math.round((Date.parse(`${win.endDate}T00:00:00Z`) - Date.parse(`${win.startDate}T00:00:00Z`)) / 86400000) + 1);
    const prevEnd = addDays(win.startDate, -1);
    const prevStart = addDays(prevEnd, -(days - 1));
    const cur = aggregate(rowsInWindow(daily, win.startDate, win.endDate));
    const prev = aggregate(rowsInWindow(daily, prevStart, prevEnd));
    // TikTok 无小时级数据；「今日」周期下柱图至少展示近 7 天日趋势，避免只有一根柱。
    const chartWin = state.period === 'today'
      ? { startDate: addDays(win.endDate, -6), endDate: win.endDate }
      : win;
    const chartDays = Math.max(1, Math.round((Date.parse(`${chartWin.endDate}T00:00:00Z`) - Date.parse(`${chartWin.startDate}T00:00:00Z`)) / 86400000) + 1);
    const chartPrevEnd = addDays(chartWin.startDate, -1);
    const chartPrevStart = addDays(chartPrevEnd, -(chartDays - 1));
    const tabs = [
      ['today', '今日'], ['7d', '近7天'], ['30d', '近30天'], ['lastMonth', '上月'],
    ].map(([key, label]) => `<button type="button" class="od-period-tab ${state.period === key ? 'active' : ''}" data-odtk-period="${key}">${label}</button>`).join('');
    const tiles = [
      { label: '订单实付(CNY)', value: money(cur.sales), ch: delta(cur.sales, prev.sales), focus: true },
      { label: '订单数', value: num(cur.orders), ch: delta(cur.orders, prev.orders), focus: false },
      { label: '销量', value: num(cur.units), ch: delta(cur.units, prev.units), focus: false },
      { label: '取消数', value: num(cur.cancellations), ch: delta(cur.cancellations, prev.cancellations), focus: false },
    ].map(tile => `<div class="od-kpi-tile ${tile.focus ? 'is-focus' : ''}" title="环比上一等长周期（TikTok 订单口径）">
        <div class="od-kpi-label">${esc(tile.label)}</div>
        <div class="od-kpi-value">${tile.value}</div>
        <div class="od-kpi-change">环比 ${change(tile.ch)}</div>
      </div>`).join('');
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">综合指标 <span class="od-arrow">›</span>${infoIcon('按所选周期与上一等长周期比较，均取 TikTok 订单口径；金额折算 CNY')}</div>
        <div class="od-card-tools"><span>${esc(win.label)}</span><span class="od-gear">⚙</span></div>
      </div>
      <div class="od-period-tabs">${tabs}</div>
      <div class="od-kpi-grid" style="margin-top:8px">${tiles}</div>
      ${renderChart(daily, chartWin, chartPrevStart, chartPrevEnd)}
    </article>`;
  }

  function renderAdHighlights(ad) {
    const group = (title, items) => `<div>
        <div class="od-todo-group-title">${esc(title)}</div>
        <div class="od-todo-grid">${items.map(([label, value, hint]) => `
          <div class="od-todo-pill" title="${esc(hint || '')}"><span>${esc(label)}</span><b>${esc(value)}</b></div>`).join('')}</div>
      </div>`;
    const groups = group('GMV Max（平台归因）', [
      ['平台归因 GMV', money(ad.attrGmv), '含自然流量，与纯付费花费不可相加'],
      ['归因订单', num(ad.attrOrders), 'GMV Max 报表订单数'],
      ['平台归因 ROI', ad.roi === null ? '—' : num(ad.roi, 2), '归因 GMV ÷ 纯付费花费'],
      ['归因每单金额', ad.attrGmv === null || !ad.attrOrders ? '—' : money(ad.attrGmv / ad.attrOrders), '归因 GMV ÷ 归因订单'],
    ]) + group('整合报表（纯付费）', [
      ['纯付费花费', money(ad.paidSpend), '真实广告花费'],
      ['纯付费曝光', num(ad.impressions), '整合报表曝光'],
      ['纯付费点击', num(ad.clicks), '整合报表点击'],
      ['点击率', pct(ad.ctr), '点击 ÷ 曝光'],
    ]);
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">广告核心指标 ${infoIcon('GMV Max（平台归因）与整合报表（纯付费）口径不同，分组展示、不相加')}</div>
      </div>
      <div class="od-todo-groups">${groups}</div>
    </article>`;
  }

  function renderMonthly(daily) {
    const filters = readFilters();
    const end = filters.endDate || dateKey(new Date().toISOString().slice(0, 10));
    const dt = new Date(`${end}T00:00:00Z`);
    const month = dt.getUTCMonth() + 1;
    const first = `${dt.getUTCFullYear()}-${String(month).padStart(2, '0')}-01`;
    const nextMonth = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1));
    const last = addDays(nextMonth.toISOString().slice(0, 10), -1);
    const daysInMonth = Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86400000) + 1;
    const daysLeft = Math.max(0, Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${end}T00:00:00Z`)) / 86400000));
    const progress = Math.min(100, Math.max(0, ((daysInMonth - daysLeft) / daysInMonth) * 100));
    const currentSales = aggregate(rowsInWindow(daily, first, end)).sales;
    const circumference = 2 * Math.PI * 26;
    const dash = circumference * progress / 100;
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">月度业绩(${month}月) <span class="od-arrow">›</span></div>
      </div>
      <div class="od-monthly-body">
        <div class="od-monthly-left">
          <div class="od-monthly-note">距离月底还有 ${num(daysLeft)} 天</div>
          <div class="od-progress"><div class="od-progress-fill" style="width:${progress}%"></div></div>
          <div class="od-monthly-dates"><span>${esc(first)}</span><span>${esc(last)}</span></div>
        </div>
        <div class="od-monthly-right">
          <div class="od-donut">
            <svg viewBox="0 0 66 66" width="66" height="66">
              <circle cx="33" cy="33" r="26" fill="none" stroke="#e2e8f0" stroke-width="6"></circle>
              <circle cx="33" cy="33" r="26" fill="none" stroke="#3b82f6" stroke-width="6" stroke-linecap="round"
                      stroke-dasharray="${dash.toFixed(1)} ${circumference.toFixed(1)}" transform="rotate(-90 33 33)"></circle>
            </svg>
            <div class="od-donut-label"><span>目标进度</span><b>${pct(progress, 0)}</b></div>
          </div>
          <div class="od-monthly-figures">
            <div><i class="od-swatch"></i>本月订单实付</div>
            <strong>${money(currentSales)}</strong>
            <div>目标销售额 未设置</div>
          </div>
        </div>
      </div>
      <div class="od-footnote">目标进度按当月时间进度展示；TikTok 暂未配置月度销售额目标。</div>
    </article>`;
  }

  function renderAdList(ad) {
    const rows = [
      ['平台归因 GMV', money(ad.attrGmv), 'GMV Max · 含自然流量'],
      ['纯付费花费', money(ad.paidSpend), '整合报表 · 真实花费'],
      ['平台归因 ROI', ad.roi === null ? '—' : num(ad.roi, 2), '归因 GMV ÷ 纯付费花费'],
      ['纯付费曝光', num(ad.impressions), '整合报表'],
      ['纯付费点击', num(ad.clicks), '整合报表'],
      ['点击率', pct(ad.ctr), '点击 ÷ 曝光'],
      ['单次点击花费', ad.cpc === null ? '—' : money(ad.cpc), '花费 ÷ 点击'],
      ['归因订单量', num(ad.attrOrders), 'GMV Max 报表'],
    ].map(([label, value, hint]) => `<div class="od-ad-row">
        <span class="od-ad-label" title="${esc(hint)}">${esc(label)}</span>
        <span class="od-ad-val">${value}<span class="od-caret">⌄</span><span class="od-ad-prev">${esc(hint)}</span></span>
      </div>`).join('');
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">实时广告数据 <span class="od-arrow">›</span>${infoIcon('来自 TikTok Marketing API 已落库日报表；平台归因与纯付费两个口径分别展示')}</div>
      </div>
      <div class="od-ad-list">${rows}</div>
    </article>`;
  }

  function renderDist(regions) {
    const places = (regions && regions.provinces) || [];
    const countryRows = (regions && regions.countries) || [];
    const rows = places.length ? places : countryRows;
    const totalOrders = rows.reduce((sum, row) => sum + (row.revenueOrders || row.orders || 0), 0);
    const body = rows.slice(0, 10).map((row, idx) => {
      const validOrders = row.revenueOrders || row.orders || 0;
      const units = row.units || 0;
      const share = totalOrders > 0 ? (validOrders / totalOrders) * 100 : 0;
      const labelText = row.label || row.countryCode || '未标注地区';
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
        <div class="od-map-box" id="odTkMapBox">
          <div class="od-map-fallback">${renderMapFallback(regions)}</div>
          <div class="od-map-host" id="odTkMapHost" role="img" aria-label="东南亚订单分布"></div>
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

  function renderLeaderboard(products) {
    const all = (products && products.products) || products || [];
    const sorted = [...all].sort((a, b) => (Number(b.grossAmountCny) || 0) - (Number(a.grossAmountCny) || 0)).slice(0, state.rankLimit);
    const f = readFilters();
    const rows = sorted.map((row, idx) => `<tr>
      <td>${idx < 3 ? `<span class="od-medal rank-${idx + 1}">${idx + 1}</span>` : `<span class="od-rank-plain">${idx + 1}</span>`}</td>
      <td class="od-tk-product-name" title="${esc(row.productName || '')}">${esc(row.productName || row.productId || '')}</td>
      <td>${esc(row.productId || '')}</td>
      <td>${num(row.units)}</td>
      <td>${num(row.orderCount)}</td>
      <td>${money(row.grossAmountCny)}</td>
      <td>${money(row.discountsCny)}</td>
    </tr>`).join('');
    return `<article class="od-card">
      <div class="od-card-head">
        <div class="od-card-title">排行榜 <span class="od-arrow">›</span></div>
        <div class="od-rank-toolbar">
          <select class="od-select" data-odtk-rank-limit aria-label="显示条数">
            ${[10, 20, 50].map(n => `<option value="${n}" ${state.rankLimit === n ? 'selected' : ''}>显示${n}条</option>`).join('')}
          </select>
          <span class="od-date-tag">${esc(f.startDate || '')} ~ ${esc(f.endDate || '')}</span>
        </div>
      </div>
      <div class="table-wrap">
        <table class="od-rank-table">
          <thead><tr>
            <th>排名</th><th>商品</th><th>商品 ID</th><th>销量</th>
            <th>订单数</th><th>商品金额(CNY)</th><th>折扣(CNY)</th>
          </tr></thead>
          <tbody>${rows || '<tr><td colspan="7" class="od-empty-inline">当前筛选没有商品数据</td></tr>'}</tbody>
        </table>
      </div>
      <div class="od-footnote">商品金额与折扣来自订单侧，按系统汇率折算 CNY；结算口径仅到订单与账单层，不做商品级推导。</div>
    </article>`;
  }

  function bindEvents(root) {
    root.querySelectorAll('[data-odtk-period]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.period = btn.dataset.odtkPeriod;
        if (state.data) render();
      });
    });
    root.querySelector('[data-odtk-rank-limit]')?.addEventListener('change', event => {
      state.rankLimit = Number(event.target.value) || 10;
      if (state.products) render();
    });
    const chart = root.querySelector('#odTkChartWrap');
    const tip = document.createElement('div');
    tip.className = 'od-chart-tip';
    tip.style.display = 'none';
    chart?.appendChild(tip);
    root.querySelectorAll('.od-chart-bar').forEach(bar => {
      bar.addEventListener('mouseenter', event => {
        tip.innerHTML = `<strong>${esc(bar.dataset.day || '')}</strong>`
          + `<div class="od-chart-tip-row"><i class="od-chart-dot yesterday"></i>上期订单实付<b>${money(Number(bar.dataset.yesterday))}</b></div>`
          + `<div class="od-chart-tip-row"><i class="od-chart-dot today"></i>本期订单实付<b>${money(Number(bar.dataset.today))}</b></div>`;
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
    const host = document.getElementById('tiktokOverviewDashboard');
    if (!host || !state.data) return;
    disposeMap();
    const daily = orderDaily();
    const ad = adAggregate(adRows());
    host.innerHTML = `<div class="od-root">
      <div class="od-row-top">
        <div class="od-col">${renderRealtime(daily)}${renderComposite(daily)}</div>
        <div class="od-col">${renderAdHighlights(ad)}${renderMonthly(daily)}</div>
      </div>
      <div class="od-row-mid">
        ${renderAdList(ad)}
        ${renderDist(state.regions)}
      </div>
      ${renderLeaderboard(state.products)}
    </div>`;
    bindEvents(host);
    initAmap();
  }

  async function load() {
    if (state.loading) return;
    const host = document.getElementById('tiktokOverviewDashboard');
    if (!host) return;
    const filters = readFilters();
    if (!filters.shopId) return;
    state.shopId = filters.shopId;
    state.loading = true;
    try {
      const shopPath = encodeURIComponent(filters.shopId);
      const dashParams = buildParams();
      const regionEnd = filters.endDate || dateKey(new Date().toISOString().slice(0, 10));
      const regionStart = addDays(regionEnd, -6);
      const [overview, ads, regions, products] = await Promise.all([
        fetchJson(`/api/shopee-analytics/tiktok/shops/${shopPath}/overview?${dashParams}`),
        fetchJson(`/api/shopee-analytics/tiktok/marketing/daily?${buildParams({ shop_id: filters.shopId })}`).catch(() => ({ rows: [] })),
        fetchJson(`/api/shopee-analytics/tiktok/shops/${shopPath}/orders/regions?start_date=${regionStart}&end_date=${regionEnd}`).catch(() => ({ countries: [], provinces: [] })),
        fetchJson(`/api/shopee-analytics/tiktok/shops/${shopPath}/products?${dashParams}`).catch(() => ({ products: [] })),
      ]);
      state.data = overview;
      state.ads = ads;
      state.regions = regions;
      state.products = products;
      render();
      host.classList.remove('hidden');
      const details = document.getElementById('tiktokOverviewDetailSections');
      if (details) details.classList.remove('hidden');
    } catch (error) {
      host.innerHTML = `<div class="od-card"><div class="od-empty-inline">TikTok 经营总览加载失败：${esc(error.message)}</div></div>`;
      host.classList.remove('hidden');
    } finally {
      state.loading = false;
    }
  }

  window.TikTokOverviewDashboard = { load, render, state };

  const autoLoad = () => {
    const view = document.getElementById('view-tiktok');
    if (view && !view.classList.contains('hidden')) load();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoLoad, { once: true });
  else autoLoad();
})();
