'use strict';

/**
 * 产品管理页：这家店有哪些商品、上没上架、价格与库存是多少。
 *
 * ★ 商品档案来自 Product Management 应用（后台 Product Management · Live 2058445）——
 *   官方那一类管的是商品本身：商品列表、刊登状态、类目、SKU 价格与库存。
 *   ★ 页面不替它吹牛：没授权就明说「还没授权」，
 *     不把 ADS 顺带拉来的那部分说成是商品管理的数。
 *
 * ★ 商品是「一家店一个商品」，而同一家店在不同市场是不同的钱 ——
 *   所以价格一律带这家店自己的币种，不折人民币。
 */

(function () {
  const DEFAULT_PAGE_SIZE = 20;
  let pageSize = DEFAULT_PAGE_SIZE;   // 每页条数，可由 page-size-ui 控件改（10/20/50）
  let current = null;
  let page = 1;
  let total = 0;
  let detailBound = false;
  let risksLoaded = false;   // 风险诊断按需加载一次；阈值变更后由重诊断刷新
  // ★ 折扣活动页签：按商品反查 ERP 折扣，按需加载；顶部筛选变化时同步刷新。
  let discountLoaded = false;
  let discountPage = 1;
  let discountTotal = 0;
  const DISCOUNT_PAGE_SIZE = 20;
  // ★ 商品详情请求缓存 / 预取与页签懒渲染：
  //   悬停商品标题时预取，重复打开同商品 60 秒内直接复用；首次只把当前页签放进 DOM，
  //   其余页签切到时再注入，减少一次 innerHTML 的解析量，让「加载中…」更快消失。
  const detailCache = new Map();       // key -> { at, data }
  const detailInflight = new Map();    // key -> Promise
  const detailTabHtml = new Map();     // tabId -> 该页签完整 HTML（懒注入用）
  const DETAIL_CACHE_TTL = 60000;
  const DETAIL_CACHE_MAX = 20;
  // 排序：column 是给后端的语义名（白名单映射在后端），dir 为 ''/asc/desc
  let sortBy = '';
  let sortDir = '';
  let toastTimer = 0;

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function isMissing(value) {
    return value === null || value === undefined || value === '';
  }

  /** 轻量提示条：加载失败 / 导出结果都走这里，不静默吞错。 */
  function toast(message, kind) {
    const host = document.querySelector('#productsToast');
    if (!host) return;
    host.textContent = String(message || '');
    host.classList.toggle('products-toast--error', kind === 'error');
    host.classList.remove('hidden');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => host.classList.add('hidden'), 3200);
  }

  /** 关键词高亮：命中搜索词就包一层 <mark>；对原文切片后逐段转义，防 XSS。 */
  function highlight(text, keyword) {
    const raw = String(text == null ? '' : text);
    const term = String(keyword || '').trim();
    if (!term) return escapeHtml(raw);
    const index = raw.toLowerCase().indexOf(term.toLowerCase());
    if (index < 0) return escapeHtml(raw);
    return escapeHtml(raw.slice(0, index))
      + '<mark class="products-hit">' + escapeHtml(raw.slice(index, index + term.length)) + '</mark>'
      + escapeHtml(raw.slice(index + term.length));
  }

  /** 当前搜索词（供高亮用）。 */
  function currentKeyword() {
    const search = document.querySelector('#productsSearch');
    return search ? search.value.trim() : '';
  }

  /**
   * 库存健康度单元格。
   * ★ 「平台没报库存」(null) 和「真的缺货」(0) 是两回事：
   *   没报 → 灰色「未上报」；缺货 SKU>0 -> 红色；有库存但偏低（合计<=10）→ 黄色；否则正常。
   */
  function stockCell(row) {
    const out = row.outOfStockSkuCount;
    const total = row.stockTotal;
    if (total === null || total === undefined) {
      return '<td class="num"><span class="stock-tag stock-tag--unknown">未上报</span></td>';
    }
    if (Number(out) > 0) {
      return `<td class="num"><span class="stock-tag stock-tag--out">${escapeHtml(formatNumber(total))}</span>`
        + `<small class="content-sub stock-sub">${escapeHtml(formatNumber(out))} 规格缺货</small></td>`;
    }
    if (Number(total) <= 10) {
      return `<td class="num"><span class="stock-tag stock-tag--low">${escapeHtml(formatNumber(total))}</span></td>`;
    }
    return `<td class="num">${escapeHtml(formatNumber(total))}</td>`;
  }

  /**
   * 更新时间单元格：列宽有限，只显示日期（YYYY-MM-DD），完整时间放 title；
   * 超过 7 天没同步的打「数据陈旧」标记，避免拿旧数当现状。
   */
  function updatedCell(row) {
    const update = row.updateTime ? new Date(Number(row.updateTime) * 1000) : null;
    const synced = row.syncedAt ? new Date(row.syncedAt) : null;
    const stamp = update && Number.isFinite(update.getTime())
      ? update
      : (synced && Number.isFinite(synced.getTime()) ? synced : null);
    if (!stamp) return '<td class="num">—</td>';
    const pad = value => String(value).padStart(2, '0');
    const day = `${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())}`;
    const full = `${day} ${pad(stamp.getHours())}:${pad(stamp.getMinutes())}`;
    const stale = synced && Number.isFinite(synced.getTime())
      && Math.floor((Date.now() - synced.getTime()) / 86400000) >= 7
      ? '<small class="content-sub content-stale">数据陈旧</small>' : '';
    return `<td class="num updated-cell" title="更新 ${escapeHtml(full)}">${escapeHtml(day)}${stale}</td>`;
  }

  /** 指标缺失判断：null / undefined / 空串一律视作没有数，显示「—」不补 0。 */
  function perfMissing(value) {
    return value === null || value === undefined || value === '';
  }

  /** 列表指标小项：标签 + 值（缺值显示「—」并弱化），悬停 title 给口径说明。 */
  function perfStat(label, value, title) {
    const empty = perfMissing(value);
    const tip = title ? ` title="${escapeHtml(title)}"` : '';
    return `<span class="perf-stat${empty ? ' is-empty' : ''}"${tip}>`
      + `<span class="perf-k">${escapeHtml(label)}</span>`
      + `<span class="perf-v">${escapeHtml(empty ? '—' : String(value))}</span></span>`;
  }

  /** 一行指标：flex-wrap 自动换行（按小项整体折行，不把长串「— · —」挤成一团）。 */
  function perfRow(stats, cls) {
    const body = (stats || []).filter(Boolean).join('');
    return body ? `<span class="perf-row${cls ? ` ${cls}` : ''}">${body}</span>` : '';
  }

  const perfNum = value => (perfMissing(value) || !Number.isFinite(Number(value)) ? null : formatNumber(value));
  const perfMoney = (value, currency) => (perfMissing(value) || !Number.isFinite(Number(value)) ? null : formatPrice(value, currency || ''));
  const perfPct = value => (perfMissing(value) || !Number.isFinite(Number(value)) ? null : `${(Number(value) * 100).toFixed(1)}%`);
  const perfFixed = (value, digits = 2) => (perfMissing(value) || !Number.isFinite(Number(value)) ? null : Number(value).toFixed(digits));

  /** 距今天数（按 UTC 日界）：用来标记过期很久的卖家中心导出（如 10-01 的数据）。 */
  function perfDaysSince(dateText) {
    const time = Date.parse(`${String(dateText || '').slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(time)) return null;
    const now = new Date();
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    return Math.floor((today - time) / 86400000);
  }

  /**
   * 联盟（AMS）指标摘要：优先多周期快照（row.amsPeriod：近 7 天优先、近 30 天兜底），
   * 没有周期记录时退回单日快照（perf.ams*，带日期）。两者都没有返回 null。
   */
  function amsSummary(row) {
    const perf = row.performance || {};
    const p = row.amsPeriod;
    if (p && (!perfMissing(p.sales) || !perfMissing(p.orders) || !perfMissing(p.clicks))) {
      const days = Number(p.windowDays) || (p.periodType === 'Last7d' ? 7 : 30);
      return {
        label: days === 7 ? '联盟近7天' : `联盟近${days}天`,
        range: p.dateRange || '',
        sales: p.sales, orders: p.orders, clicks: p.clicks, roi: p.roi,
        commission: p.commission, buyers: p.totalBuyers, newBuyers: p.newBuyers,
      };
    }
    const hasDaily = !perfMissing(perf.amsSales) || !perfMissing(perf.orders) || !perfMissing(perf.amsClicks)
      || !perfMissing(perf.roi) || !perfMissing(perf.estCommission);
    if (hasDaily) {
      return {
        label: perf.amsDate ? `联盟 ${String(perf.amsDate).slice(5)}` : '联盟单日',
        range: perf.amsDate || '',
        sales: perf.amsSales, orders: perf.orders, clicks: perf.amsClicks, roi: perf.roi,
        commission: perf.estCommission, buyers: perf.totalBuyers, newBuyers: perf.newBuyers,
      };
    }
    return null;
  }

  /**
   * 经营指标单元格：订单口径销量 / 官方累计浏览 + 卖家中心转化加购（有数才显示）
   * + 联盟（AMS）多周期或单日快照；没有联盟记录时只留一行弱提示，不铺一整行「—」。
   * ★ 缺数据一律显示「—」或「无数据」，不拿 0 冒充。
   */
  function performanceCell(row, currency) {
    const perf = row.performance || {};
    const hasOfficialViews = !perfMissing(perf.officialViews);
    const viewsRaw = hasOfficialViews ? perf.officialViews
      : (!perfMissing(perf.pageViews) ? perf.pageViews : perf.visitors);
    const rows = [
      perfRow([
        perfStat('销量', perfNum(perf.orderUnits), '近7天销量（官方订单接口，全渠道，不含已取消/未付款订单）'),
        perfStat('浏览', perfNum(viewsRaw), hasOfficialViews
          ? '官方累计浏览量（get_item_extra_info，平台累计口径）'
          : '浏览量（卖家中心口径，导入后才有）'),
      ], 'is-main'),
    ];
    // 转化 / 加购只有卖家中心导出才有：有导入记录或数值时才占一行（否则流量列已提示未导入）。
    const hasTrafficMetric = !perfMissing(perf.trafficDate)
      || !perfMissing(perf.conversionRate) || !perfMissing(perf.addToCart);
    if (hasTrafficMetric) {
      rows.push(perfRow([
        perfStat('转化', perfPct(perf.conversionRate), '卖家中心订单转化率（导出导入后才有）'),
        perfStat('加购', perfNum(perf.addToCart), '卖家中心加购件数（导出导入后才有）'),
      ]));
    }
    const ams = amsSummary(row);
    if (ams) {
      const rangeTip = ams.range ? ` · 区间 ${ams.range}` : '';
      const tag = `<span class="perf-tag" title="联盟营销（AMS）官方商品绩效 · ${escapeHtml(ams.label)}${escapeHtml(rangeTip)}">${escapeHtml(ams.label)}</span>`;
      const buyers = perfMissing(ams.buyers)
        ? null
        : `${perfNum(ams.buyers)}${perfMissing(ams.newBuyers) ? '' : `（新 ${perfNum(ams.newBuyers)}）`}`;
      rows.push(perfRow([
        tag,
        perfStat('销售', perfMoney(ams.sales, currency), '联盟销售额（店铺币种）'),
        perfStat('订单', perfNum(ams.orders), '联盟订单数'),
      ], 'is-ams'));
      rows.push(perfRow([
        perfStat('点击', perfNum(ams.clicks), '联盟点击'),
        perfStat('ROI', perfFixed(ams.roi, 2), '联盟 ROI'),
        perfStat('佣金', perfMoney(ams.commission, currency), '联盟预估佣金（估算口径，不是结算金额）'),
      ]));
      if (buyers !== null) {
        rows.push(perfRow([
          perfStat('买家', buyers, '联盟买家数（含新买家数）'),
        ], 'is-sub'));
      }
    } else {
      rows.push('<span class="perf-note" title="联盟营销（AMS）官方接口近7天/近30天都没有该商品的绩效记录（未参加联盟或窗口内无成交）">联盟近7天无数据</span>');
    }
    return `<td class="num"><span class="perf-cell">${rows.join('')}</span></td>`;
  }

  /**
   * 列表「流量/访问」列：卖家中心口径（曝光/点击/CTR/访客/加购/跳失/确认）。
   * ★ 未导入时只显示一行「卖家中心流量未导入」，不再铺 5 行「—」；
   *   有数据时按小项折行，并标注数据日期（导出较旧时给出提示）。
   */
  function trafficCell(perf, currency) {
    const p = perf || {};
    const has = key => !perfMissing(p[key]);
    const any = [
      'impressions', 'trafficClicks', 'ctr', 'visitors', 'addToCart', 'addToCartRate',
      'uniqueImpressions', 'uniqueClicks', 'searchClicks', 'bounceVisitors', 'bounceRate',
      'addToCartVisitors', 'trafficUnitsConfirmed', 'trafficSalesConfirmed', 'trafficBuyersConfirmed',
      'trafficUnits', 'trafficSales', 'trafficOrders', 'trafficBuyers',
    ].some(has);
    if (!any) {
      return '<td class="num"><span class="perf-cell"><span class="perf-note" '
        + 'title="在卖家中心导出「商品表现」并通过导入脚本入库后显示：曝光 / 点击 / CTR / 访客 / 加购 / 跳失 / 确认销量">'
        + '卖家中心流量未导入</span></span></td>';
    }
    const rows = [];
    if (has('impressions') || has('trafficClicks') || has('ctr')) {
      rows.push(perfRow([
        perfStat('曝光', perfNum(p.impressions), '卖家中心曝光量'),
        perfStat('点击', perfNum(p.trafficClicks), '卖家中心点击数'),
        perfStat('CTR', perfPct(p.ctr), '点击率 = 点击 / 曝光'),
      ], 'is-main'));
    }
    if (has('visitors') || has('addToCart') || has('addToCartRate')) {
      rows.push(perfRow([
        perfStat('访客', perfNum(p.visitors), '商品访客数'),
        perfStat('加购', perfNum(p.addToCart), '加购件数'),
        perfStat('加购率', perfPct(p.addToCartRate), '加购率'),
      ]));
    }
    if (has('uniqueImpressions') || has('uniqueClicks') || has('searchClicks')) {
      rows.push(perfRow([
        perfStat('独曝', perfNum(p.uniqueImpressions), '独立曝光量'),
        perfStat('独击', perfNum(p.uniqueClicks), '独立点击量'),
        perfStat('搜索点击', perfNum(p.searchClicks), '搜索点击'),
      ]));
    }
    if (has('bounceVisitors') || has('bounceRate') || has('addToCartVisitors')) {
      rows.push(perfRow([
        perfStat('跳失', perfNum(p.bounceVisitors), '跳失访客数'),
        perfStat('跳失率', perfPct(p.bounceRate), '跳失率'),
        perfStat('加购访客', perfNum(p.addToCartVisitors), '加购访客数'),
      ]));
    }
    if (has('trafficUnitsConfirmed') || has('trafficSalesConfirmed') || has('trafficBuyersConfirmed')) {
      rows.push(perfRow([
        perfStat('确认件', perfNum(p.trafficUnitsConfirmed), '卖家中心确认口径销量（件）'),
        perfStat('确认额', perfMoney(p.trafficSalesConfirmed, currency), '卖家中心确认口径销售额'),
        perfStat('确认买家', perfNum(p.trafficBuyersConfirmed), '卖家中心确认口径买家数'),
      ]));
    }
    if (has('trafficDate')) {
      const age = perfDaysSince(p.trafficDate);
      const stale = age !== null && age >= 30;
      rows.push(`<span class="perf-foot${stale ? ' is-stale' : ''}" title="卖家中心导出的数据日期${stale ? '（距今超过 30 天，仅供参考）' : ''}">`
        + `卖家中心 ${escapeHtml(String(p.trafficDate).slice(5))}${stale ? ' · 较旧' : ''}</span>`);
    }
    return `<td class="num"><span class="perf-cell">${rows.join('')}</span></td>`;
  }

  /** 列表「广告（近7天）」列：商品级广告汇总（官方 Ads 接口）。 */
  function adsCell(row, currency) {
    const ads = row.ads;
    if (!ads) {
      return '<td class="num"><span class="perf-cell"><span class="perf-note" '
        + 'title="官方广告接口近7天没有该商品的曝光记录">近7天无广告数据</span></span></td>';
    }
    const rows = [
      perfRow([
        perfStat('曝', perfNum(ads.impressions), '广告曝光'),
        perfStat('击', perfNum(ads.clicks), '广告点击'),
        perfStat('CTR', perfPct(ads.ctr), '广告点击率'),
      ], 'is-main'),
      perfRow([
        perfStat('花费', perfMoney(ads.expense, currency), '广告花费'),
        perfStat('GMV', perfMoney(ads.broadGmv, currency), '广告 GMV（含直接与间接）'),
        perfStat('ROAS', perfFixed(ads.roas, 2), '广告 ROAS = 广告 GMV / 花费'),
      ]),
      perfRow([
        perfStat('单', perfNum(ads.broadOrders), '广告订单数'),
        perfStat('件', perfNum(ads.broadUnits), '广告成交件数'),
        perfStat('CR', perfPct(ads.cr), '广告转化率 = 广告订单 / 广告点击'),
        perfStat('直接 ROI', perfFixed(ads.directRoi, 2), '直接 ROI = 直接 GMV / 花费'),
      ]),
    ];
    if (!perfMissing(ads.directGmv) || !perfMissing(ads.latestDate)) {
      const parts = [];
      if (!perfMissing(ads.directGmv)) parts.push(perfStat('直接 GMV', perfMoney(ads.directGmv, currency), '直接成交 GMV'));
      const dateText = !perfMissing(ads.latestDate)
        ? `<span class="perf-foot-inline" title="广告数据最近日期（滚动近7天汇总）">${escapeHtml(String(ads.latestDate).slice(5))}</span>` : '';
      if (parts.length || dateText) rows.push(`<span class="perf-row is-sub">${parts.join('')}${dateText}</span>`);
    }
    return `<td class="num"><span class="perf-cell">${rows.join('')}</span></td>`;
  }

  /**
   * 商品评价单元格（平均评分 / 评价数）。
   * ★ 来自官方 get_item_extra_info；第三方聚合数据兜底。
   *   0 条就是「暂无评价」，其余缺失显示「—」，不编造。
   */
  function ratingCell(row) {
    const r = row.ratings;
    if (!r || (perfMissing(r.ratingStar) && perfMissing(r.ratingCount))) {
      return '<td class="num"><span class="perf-cell"><span class="perf-note" '
        + 'title="官方接口未返回该商品的评价数据">暂无评价数据</span></span></td>';
    }
    const count = perfMissing(r.ratingCount) ? null : Number(r.ratingCount);
    const star = perfMissing(r.ratingStar) ? null : Number(r.ratingStar);
    const srcLabel = r.source === 'shopee_official' ? '官方' : (r.source || '');
    const source = [srcLabel, r.site || ''].filter(Boolean).join(' · ');
    if (count === 0) {
      return '<td class="num"><span class="perf-cell">'
        + '<span class="perf-note" title="官方接口 comment_count=0：该商品还没有买家评价">暂无评价</span>'
        + (source ? `<span class="perf-foot">0 条 · ${escapeHtml(source)}</span>` : '')
        + '</span></td>';
    }
    // ★ 列头已写明「评价」，这里直接用「★ 4.9 · 128 条」，比带标签更紧凑、不折行。
    const parts = [];
    if (star !== null) parts.push(`<span class="perf-v" title="平均评分">★ ${star.toFixed(1)}</span>`);
    if (count !== null) parts.push(`<span class="perf-v" title="评价数">${escapeHtml(formatNumber(count))} 条</span>`);
    const rows = [`<span class="perf-row is-main">${parts.join('<span class="perf-sep">·</span>')}</span>`];
    if (source) rows.push(`<span class="perf-foot">${escapeHtml(source)}</span>`);
    return `<td class="num"><span class="perf-cell rating-cell">${rows.join('')}</span></td>`;
  }

  /** 可排序表头：点击列头切换 asc/desc，服务端全量排序（不是只排当前页）。 */
  function sortableHead(columns) {
    return `<tr>${columns.map(col => {
      if (!col.key) return `<th>${escapeHtml(col.label)}</th>`;
      const active = sortBy === col.key;
      const arrow = active ? (sortDir === 'asc' ? ' ↑' : ' ↓') : '';
      const cls = active ? ' sort-active' : '';
      return `<th class="sortable${cls}"><button type="button" class="sort-btn" data-sort-by="${col.key}" `
        + `title="点击按${escapeHtml(col.label)}排序">${escapeHtml(col.label)}${arrow}</button></th>`;
    }).join('')}</tr>`;
  }
  /**
   * 商品主图缩略图。取 image_urls 的第一张；没有就画一个占位块。
   * ★ 图片是 Shopee CDN 直链；加载失败时把这一张藏掉，不留破图。
   */
  function thumbCell(row) {
    const urls = Array.isArray(row.imageUrls) ? row.imageUrls : [];
    const first = urls.find(u => typeof u === 'string' && u.trim());
    if (!first) return '<td class="content-thumb-cell"><span class="content-thumb content-thumb--empty"></span></td>';
    const safe = escapeHtml(first);
    return `<td class="content-thumb-cell"><img class="content-thumb" src="${safe}" alt="" loading="lazy" `
      + `onerror="this.classList.add('content-thumb--empty');this.removeAttribute('src');"></td>`;
  }

  /** 类目单元格：有名称只显示名称（ID 与完整名称放 title），没有就只显示 ID。 */
  function categoryCell(row) {
    const id = row.categoryId ? String(row.categoryId) : '';
    if (!id) return '<td class="num">—</td>';
    if (row.categoryName) {
      const tip = `类目 ${row.categoryName}（ID ${id}）`;
      return `<td class="category-cell" title="${escapeHtml(tip)}"><span class="category-name">${escapeHtml(row.categoryName)}</span></td>`;
    }
    return `<td class="num">${escapeHtml(id)}</td>`;
  }

  function formatNumber(value) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return number.toLocaleString('zh-CN');
  }

  function formatTime(epochSeconds) {
    if (isMissing(epochSeconds)) return '—';
    const value = Number(epochSeconds);
    if (!Number.isFinite(value)) return '—';
    return new Date(value * 1000).toLocaleString('zh-CN', { hour12: false });
  }

  /** 价格：带这家店的币种，不折人民币（商品价是市场里的价）。 */
  function formatPrice(value, currency) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    const text = number.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
    return currency ? `${text} ${escapeHtml(currency)}` : text;
  }

  function priceRange(row) {
    const min = row.priceMin;
    const max = row.priceMax;
    if (isMissing(min) && isMissing(max)) return '—';
    if (!isMissing(min) && !isMissing(max) && Number(min) !== Number(max)) {
      const cur = row.currency ? ` ${escapeHtml(row.currency)}` : '';
      return `${formatPrice(min, '')}~${formatPrice(max, '')}${cur}`;
    }
    return formatPrice(isMissing(min) ? max : min, row.currency);
  }

  /**
   * 价格单元格。
   * ★ 单规格（含合成的 model_id=0 那行）：只显示一个价。
   * ★ 多规格：区间看不出「哪个 SKU 多少钱」，所以在区间下挂一个可展开的
   *   「N 个规格价格」，逐个列出 规格名 · SKU · 价格 · 库存；不点开不占地方。
   */
  function priceCell(row, currency) {
    const range = priceRange({ ...row, currency });
    const models = Array.isArray(row.models) ? row.models : [];
    if (models.length <= 1) return `<td class="num">${range}</td>`;
    const lines = models.map(model => {
      const label = model.modelName || model.modelSku || `规格 ${model.modelId}`;
      const sku = model.modelName && model.modelSku
        ? `<small class="sku-price-sku">${escapeHtml(model.modelSku)}</small>` : '';
      const stock = isMissing(model.stock)
        ? ''
        : `<small class="sku-price-stock">库存 ${escapeHtml(formatNumber(model.stock))}</small>`;
      return `<li><span class="sku-price-name">${escapeHtml(label)}${sku}</span>`
        + `<span class="sku-price-value">${formatPrice(model.currentPrice, currency)}</span>${stock}</li>`;
    }).join('');
    return `<td class="num price-cell">
        <span class="price-range">${range}</span>
        <details class="sku-prices">
          <summary>${models.length} 个规格价格</summary>
          <ul class="sku-price-list">${lines}</ul>
        </details>
      </td>`;
  }

  const STATUS_TEXT = {
    NORMAL: '在售',
    BANNED: '被封禁',
    UNLIST: '已下架',
    DELETED: '已删除',
    DISPLAY_HIDDEN: '展示中隐藏',
    IN_REVIEW: '审核中',
    PENDING: '待上架',
  };

  function statusLabel(status) {
    if (!status) return '—';
    const key = String(status).toUpperCase();
    return STATUS_TEXT[key] || String(status);
  }

  function statusPill(status) {
    if (!status) return '<span class="health-empty">—</span>';
    const key = String(status).toUpperCase();
    const cls = key === 'NORMAL' ? 'good' : (key === 'DELETED' ? 'muted' : 'watch');
    return `<span class="health-pill ${cls}"><span class="health-pill-dot"></span>${escapeHtml(statusLabel(key))}</span>`;
  }

  function shopOf(shopId) {
    const shops = (current && current.shops) || [];
    return shops.find(shop => Number(shop.shopId) === Number(shopId)) || null;
  }

  function shopTitle(shopId) {
    const shop = shopOf(shopId);
    return shop ? (shop.displayName || shop.shopId) : shopId;
  }

  /**
   * 国家标签单元格：优先中文国名，退回国家代码；都没有就显示「—」。
   * ★ 只从店铺资料里已经落库的 countryName / countryCode 推断，不编造。
   *   样式复用 .orders-country-tag（与订单各表口径一致）。
   */
  function countryCell(shopId) {
    const shop = shopOf(shopId);
    const name = (shop && (shop.countryName || shop.countryCode)) || '';
    if (!name) return '<td><span class="health-empty">—</span></td>';
    const code = shop && shop.countryCode ? String(shop.countryCode).trim().toUpperCase() : '';
    const label = escapeHtml(name);
    const badge = code ? `<b>${escapeHtml(code)}</b> ` : '';
    return `<td><span class="orders-country-tag" title="${label}">${badge}${label}</span></td>`;
  }

  function appStateLabel(app) {
    if (!app) return '<span class="health-empty">—</span>';
    if (!app.credentialConfigured) return '<span class="health-pill poor"><span class="health-pill-dot"></span>未配置凭据</span>';
    if (app.tokenRefreshError) return '<span class="health-pill poor"><span class="health-pill-dot"></span>授权已失效</span>';
    if (app.tokenPresent) return '<span class="health-pill good"><span class="health-pill-dot"></span>已授权</span>';
    return '<span class="health-pill watch"><span class="health-pill-dot"></span>未授权</span>';
  }

  function renderSummary(summary) {
    const host = document.querySelector('#productsSummary');
    if (!host) return;
    const cards = [
      { label: '商品总数', value: formatNumber(summary.itemCount), hint: '当前筛选下的商品' },
      { label: '在售商品', value: formatNumber(summary.normalItemCount), hint: '状态为在售' },
      { label: 'SKU 数', value: formatNumber(summary.skuCount), hint: '规格总数' },
      { label: '库存合计', value: formatNumber(summary.stockTotal), hint: '所有 SKU 加起来 · 平台没报库存时为 —' },
      { label: '缺货 SKU', value: formatNumber(summary.outOfStockSkuCount), hint: '库存为 0 的规格 · 同样是 —' },
      { label: '已接应用', value: `${formatNumber(summary.authorizedShopCount)} / ${formatNumber(summary.shopCount)}`, hint: '连了 Product Management 的店' },
    ];
    host.innerHTML = cards.map(card => `
      <div class="kpi">
        <div class="label">${escapeHtml(card.label)}</div>
        <div class="value">${escapeHtml(card.value)}</div>
        <div class="kpi-sub" title="${escapeHtml(card.hint)}">${escapeHtml(card.hint)}</div>
      </div>`).join('');
    host.classList.remove('hidden');
  }

  function renderNotice(data) {
    const host = document.querySelector('#productsNotice');
    if (!host) return;
    const summary = data.summary || {};
    const lines = [];
    if (!summary.credentialConfigured) {
      lines.push('系统还没有配置 Product Management 应用的凭据（SHOPEE_PRODUCT_PARTNER_ID / SHOPEE_PRODUCT_PARTNER_KEY），暂时连不了它。');
    } else if (Number(summary.authorizedShopCount || 0) < Number(summary.shopCount || 0)) {
      lines.push(`有 ${Number(summary.shopCount) - Number(summary.authorizedShopCount)} 家店还没授权 Product Management 应用 —— 商品的刊登状态、类目与库存以它为准，页面上现有的部分来自广告应用的商品读数。`);
      lines.push('去「平台接入」给这些店授权；在 Shopee 开放平台给该应用登记 Redirect URL Domain：analytics.hitechanalysis.top。');
    } else {
      lines.push('所有可见店铺都已授权 Product Management 应用，商品状态与库存以它为准。');
    }
    host.innerHTML = lines.map(line => `<p>${escapeHtml(line)}</p>`).join('');
    host.classList.remove('hidden');
  }

  function renderItems(data) {
    const head = document.querySelector('#productsHead');
    const body = document.querySelector('#productsBody');
    const meta = document.querySelector('#productsMeta');
    if (!head || !body) return;
    // ★ 只有后端排序白名单里有的列才可点（name/sku/price/stock/synced），
    //   国家、图片、店铺、状态、类目列保持静态，避免表头高亮与实际排序不符。
    // ★ 列顺序：国家（首列）→ 店铺 → 图片 → 商品 …；图片从原首位移到店铺之后。
    const columns = [
      { label: '国家' },
      { label: '店铺' },
      { label: '图片' },
      { label: '商品', key: 'name' },
      { label: 'SKU', key: 'sku' },
      { label: '状态' },
      { label: '类目' },
      { label: '价格', key: 'price' },
      { label: '库存', key: 'stock' },
      { label: '经营指标' },
      { label: '流量/访问' },
      { label: '广告（近7天）' },
      { label: '评价' },
      { label: '更新时间', key: 'synced' },
    ];
    head.innerHTML = sortableHead(columns);
    const rows = data.items || [];
    if (meta) {
      meta.textContent = `${formatNumber(data.total || 0)} 个商品 · 第 ${page} 页`;
    }
    if (!rows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">还没有商品数据。授权 Product Management 应用（或先跑一次同步）后，这里会显示每家店的商品、状态、价格与库存。</td></tr>`;
      return;
    }
    body.innerHTML = rows.map(row => {
      const shop = shopOf(row.shopId);
      const currency = (shop && shop.currency) || '';
      const name = row.itemName || `商品 ${row.itemId}`;
      const keyword = currentKeyword();
      return `
      <tr>
        ${countryCell(row.shopId)}
        <td>${escapeHtml(shopTitle(row.shopId))}</td>
        ${thumbCell(row)}
        <td class="content-title-cell">
          <button type="button" class="product-detail-link" data-product-detail="${escapeHtml(row.shopId)}:${escapeHtml(row.itemId)}" title="查看商品详情"><strong>${highlight(name, keyword)}</strong></button>
          ${row.itemSku ? `<small class="content-sub">${highlight(row.itemSku, keyword)}</small>` : ''}
        </td>
        <td class="num">${escapeHtml(formatNumber(row.skuCount))}</td>
        <td>${statusPill(row.itemStatus)}</td>
        ${categoryCell(row)}
        ${priceCell(row, currency)}
        ${stockCell(row)}
        ${performanceCell(row, currency)}
        ${trafficCell(row.performance, currency)}
        ${adsCell(row, currency)}
        ${ratingCell(row)}
        ${updatedCell(row)}
      </tr>`;
    }).join('');
  }

  function renderShops(data) {
    const head = document.querySelector('#productsShopHead');
    const body = document.querySelector('#productsShopBody');
    if (!head || !body) return;
    const columns = ['店铺', '国家', '商品数', '在售', 'SKU', '库存', '缺货 SKU', '商品广告（近7天）', '最近同步', 'Product Management'];
    head.innerHTML = `<tr>${columns.map(label => `<th>${escapeHtml(label)}</th>`).join('')}</tr>`;
    const rows = data.shops || [];
    if (!rows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">没有可见的店铺。</td></tr>`;
      return;
    }
    body.innerHTML = rows.map(row => {
      const summary = row.summary || {};
      const synced = summary.lastSyncedAt
        ? String(summary.lastSyncedAt).slice(0, 16).replace('T', ' ')
        : '—';
      return `
      <tr>
        <td>${escapeHtml(row.displayName || row.shopId)}</td>
        <td>${escapeHtml(row.countryName || row.countryCode || '—')}</td>
        <td class="num">${escapeHtml(formatNumber(summary.itemCount))}</td>
        <td class="num">${escapeHtml(formatNumber(summary.normalItemCount))}</td>
        <td class="num">${escapeHtml(formatNumber(summary.skuCount))}</td>
        <td class="num">${escapeHtml(formatNumber(summary.stockTotal))}</td>
        <td class="num">${escapeHtml(formatNumber(summary.outOfStockSkuCount))}</td>
        <td class="num">${(() => {
          const ads = summary.ads;
          if (!ads) return '—';
          const pct = v => (v !== null && v !== undefined ? `${(Number(v) * 100).toFixed(1)}%` : '—');
          const money = v => (v !== null && v !== undefined ? formatPrice(v, row.currency || '') : '—');
          const roas = ads.broadRoas !== null && ads.broadRoas !== undefined ? Number(ads.broadRoas).toFixed(2) : '—';
          return `<span class="perf-cell"><span class="perf-main">曝 ${escapeHtml(formatNumber(ads.impressions))} · 击 ${escapeHtml(formatNumber(ads.clicks))} · CTR ${escapeHtml(pct(ads.ctr))}</span>`
            + `<small class="content-sub">花费 ${escapeHtml(money(ads.expense))} · GMV ${escapeHtml(money(ads.broadGmv))} · ROAS ${escapeHtml(roas)}</small>`
            + `<small class="content-sub">订单 ${escapeHtml(formatNumber(ads.broadOrders))} · CPC ${escapeHtml(money(ads.cpc))}${ads.latestDate ? ` · ${escapeHtml(String(ads.latestDate).slice(5))}` : ''}</small></span>`;
        })()}</td>
        <td class="num">${escapeHtml(synced)}</td>
        <td>${appStateLabel(row.productApp)}</td>
      </tr>`;
    }).join('');
  }

  /* ───────────────────────── 风险诊断 ─────────────────────────
   * ★ 【数据事实】来自后端基于已入库字段算出的 risks[].fact；
   *   【建议动作】来自下面的规则库，属于 AI 推测，需人工判断 —— 页面上分开呈现。
   */
  const RISK_RULES = {
    OUT_OF_STOCK: { label: '库存断货', advice: '核对仓库实物库存，及时补货或下架缺货规格，避免买家下单后无法发货。' },
    BAD_STATUS: { label: '状态异常', advice: '到卖家中心确认被封禁/审核/隐藏的具体原因，按平台要求整改后恢复上架。' },
    STALE: { label: '数据陈旧', advice: '检查该店铺 Product Management 授权是否失效、同步任务是否卡住，必要时手动触发一次同步。' },
    PRICE_OUTLIER: { label: '规格价差过大', advice: '核对各规格价格是否录错（小数点点错、单位不一致），异常高价会吓退买家并影响类目均价。' },
  };
  const SEVERITY_LABEL = { high: '高', medium: '中', low: '低' };

  function renderRiskSummary(data) {
    const host = document.querySelector('#productsRiskSummary');
    if (!host) return;
    const items = Array.isArray(data.items) ? data.items : [];
    const byCode = {};
    for (const item of items) {
      for (const risk of item.risks || []) {
        byCode[risk.code] = (byCode[risk.code] || 0) + 1;
      }
    }
    const cards = [
      { label: '异常商品', value: items.length, hint: '命中至少一条风险' },
      { label: '库存断货', value: byCode.OUT_OF_STOCK || 0, hint: '有规格库存为 0' },
      { label: '状态异常', value: byCode.BAD_STATUS || 0, hint: '封禁/审核/待上架/隐藏' },
      { label: '数据陈旧', value: byCode.STALE || 0, hint: '超过阈值未同步' },
      { label: '规格价差', value: byCode.PRICE_OUTLIER || 0, hint: '最高价≥最低价×阈值' },
    ];
    host.innerHTML = cards.map(card => `
      <div class="kpi"><div class="label">${escapeHtml(card.label)}</div>
        <div class="value">${escapeHtml(String(card.value))}</div>
        <div class="kpi-sub" title="${escapeHtml(card.hint)}">${escapeHtml(card.hint)}</div></div>`).join('');
    host.classList.remove('hidden');
  }

  function renderRisks(data) {
    const head = document.querySelector('#productsRiskHead');
    const body = document.querySelector('#productsRiskBody');
    if (!head || !body) return;
    const columns = ['图片', '级别', '店铺', '商品', '类目', '风险类型', '数据事实', '建议动作（推测）'];
    head.innerHTML = `<tr>${columns.map(label => `<th>${escapeHtml(label)}</th>`).join('')}</tr>`;
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">未发现异常。当前筛选下的商品都没有命中风险规则（阈值可在右上角调整）。</td></tr>`;
      return;
    }
    const flat = [];
    for (const item of items) {
      for (const risk of item.risks || []) flat.push({ item, risk });
    }
    flat.sort((a, b) => {
      const order = { high: 0, medium: 1, low: 2 };
      return (order[a.risk.severity] ?? 9) - (order[b.risk.severity] ?? 9);
    });
    body.innerHTML = flat.map(({ item, risk }) => {
      const rule = RISK_RULES[risk.code] || { label: risk.code, advice: '请人工核查该异常。' };
      const sev = SEVERITY_LABEL[risk.severity] || '—';
      const sevCls = risk.severity === 'high' ? 'high' : (risk.severity === 'medium' ? 'medium' : 'low');
      const detail = String(item.shopId) + ':' + String(item.itemId);
      return `<tr>
        ${thumbCell(item)}
        <td><span class="risk-sev risk-sev--${sevCls}">${sev}</span></td>
        <td>${escapeHtml(shopTitle(item.shopId))}</td>
        <td class="content-title-cell"><button type="button" class="product-detail-link" data-product-detail="${escapeHtml(detail)}"><strong>${escapeHtml(item.itemName)}</strong></button></td>
        <td>${escapeHtml(item.categoryName || '—')}</td>
        <td><span class="risk-tag">${escapeHtml(rule.label)}</span></td>
        <td class="risk-fact">${escapeHtml(risk.fact)}</td>
        <td class="risk-advice">${escapeHtml(rule.advice)}</td>
      </tr>`;
    }).join('');
  }

  /* ───────────────────────── 折扣活动（按商品反查） ─────────────────────────
   * ★ 与 ERP 页「商品折扣活动」同源（shopee_discounts + shopee_discount_items），
   *   这里按商品聚合，解决「这只商品参加了哪些折扣」的反查诉求。
   */
  const DISCOUNT_STATUS_TEXT = { ongoing: '进行中', upcoming: '待开始', expired: '已结束' };

  function discountPill(status) {
    const text = DISCOUNT_STATUS_TEXT[status] || status || '—';
    const cls = status === 'ongoing' ? 'good' : (status === 'expired' ? 'muted' : 'watch');
    return `<span class="health-pill ${cls}"><span class="health-pill-dot"></span>${escapeHtml(text)}</span>`;
  }

  function discountRateText(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return '—';
    return `−${Math.round(num * 100)}%`;
  }

  function discountDateText(start, end) {
    const fmt = v => (v ? formatTime(v) : '—');
    return `${fmt(start)} ~ ${fmt(end)}`;
  }

  function renderDiscounts(data) {
    const head = document.querySelector('#productsDiscountHead');
    const body = document.querySelector('#productsDiscountBody');
    if (!head || !body) return;
    const columns = ['图片', '国家', '店铺', '商品', '类目', '折扣活动', '活动与价格明细'];
    head.innerHTML = `<tr>${columns.map(label => `<th>${escapeHtml(label)}</th>`).join('')}</tr>`;
    const rows = Array.isArray(data.rows) ? data.rows : [];
    const shopMap = new Map((Array.isArray(data.shops) ? data.shops : [])
      .map(shop => [Number(shop.shopId), shop]));
    if (!rows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">当前筛选下没有折扣活动。可在状态下拉切换「全部 / 已结束」，或调整顶部国家、品牌、店铺与商品筛选。</td></tr>`;
    } else {
      body.innerHTML = rows.map(row => {
        const shop = shopMap.get(Number(row.shopId)) || {};
        const currency = shop.currency || null;
        const key = `${row.shopId}:${row.itemId}`;
        const discounts = Array.isArray(row.discounts) ? row.discounts : [];
        const details = discounts.map(d => {
          const spec = d.modelName ? escapeHtml(d.modelName)
            : (d.modelId !== null && d.modelId !== undefined ? `规格 #${escapeHtml(d.modelId)}` : '全规格');
          const price = `${formatPrice(d.originalPrice, currency)} → ${formatPrice(d.promotionPrice, currency)}`;
          const stock = isMissing(d.promotionStock)
            ? ''
            : `<small class="content-sub">促销库存 <b>${escapeHtml(formatNumber(d.promotionStock))}</b></small>`;
          return `<div class="pm-discount-detail">
            <div class="pm-discount-detail-head">${discountPill(d.status)}
              <strong>${escapeHtml(d.discountName || '（未命名活动）')}</strong>
              <small class="content-sub">#${escapeHtml(d.discountId || '—')}</small>
              <span class="pm-discount-rate">${escapeHtml(discountRateText(d.discountRate))}</span>
            </div>
            <div class="pm-discount-detail-body"><span>${spec}</span> · <span>${price}</span>
              · <span>${escapeHtml(discountDateText(d.startTime, d.endTime))}</span>${stock}</div>
          </div>`;
        }).join('');
        const badge = [];
        if (row.ongoingCount) badge.push(`${discountPill('ongoing')} <b>${escapeHtml(formatNumber(row.ongoingCount))}</b>`);
        if (row.upcomingCount) badge.push(`${discountPill('upcoming')} <b>${escapeHtml(formatNumber(row.upcomingCount))}</b>`);
        if (row.expiredCount) badge.push(`${discountPill('expired')} <b>${escapeHtml(formatNumber(row.expiredCount))}</b>`);
        return `<tr>
          ${thumbCell(row)}
          <td>${escapeHtml(shop.countryName || shop.countryCode || '—')}</td>
          <td>${escapeHtml(shop.displayName || row.shopId)}<small class="content-sub">#${escapeHtml(row.shopId)}</small></td>
          <td class="content-title-cell"><button type="button" class="product-detail-link" data-product-detail="${escapeHtml(key)}"><strong>${escapeHtml(row.itemName || `#${row.itemId}`)}</strong></button>${row.itemSku ? `<small class="content-sub">${escapeHtml(row.itemSku)}</small>` : ''}</td>
          <td>${escapeHtml(row.categoryName || '—')}</td>
          <td><span class="risk-tag"><b>${escapeHtml(formatNumber(row.campaignCount))}</b> 个活动</span>
            <small class="content-sub"><b>${escapeHtml(formatNumber(row.rowCount))}</b> 个规格行</small>
            ${badge.length ? `<small class="content-sub">${badge.join(' · ')}</small>` : ''}
            <small class="content-sub">最大力度 <b>${escapeHtml(discountRateText(row.bestDiscount))}</b></small></td>
          <td class="pm-discount-details">${details || '<span class="health-empty">—</span>'}</td>
        </tr>`;
      }).join('');
    }
    discountTotal = Number(data.total || 0);
    const pages = Math.max(1, Math.ceil(discountTotal / DISCOUNT_PAGE_SIZE));
    const info = document.querySelector('#productsDiscountPageInfo');
    if (info) info.textContent = `第 ${discountPage} / ${pages} 页 · 共 ${formatNumber(discountTotal)} 个有折扣商品`;
    const prev = document.querySelector('#productsDiscountPrev');
    const next = document.querySelector('#productsDiscountNext');
    if (prev) prev.disabled = discountPage <= 1;
    if (next) next.disabled = discountPage >= pages;
    const notice = document.querySelector('#productsDiscountNotice');
    if (notice) {
      notice.innerHTML = `<p>来源：ERP 商品折扣活动（get_discount_list / get_discount），按商品反查；只列出有折扣记录的商品，不折人民币。活动总览见「店铺活动 → 商品折扣」，单品完整活动与限购见商品详情「营销活动」。</p>`;
      notice.classList.remove('hidden');
    }
    discountLoaded = true;
  }

  async function loadDiscounts() {
    const body = document.querySelector('#productsDiscountBody');
    if (body) body.innerHTML = '<tr><td class="empty">加载中…</td></tr>';
    try {
      const params = readFilters();
      // ★ 折扣页签独立分页，不继承商品明细的页码与每页条数。
      params.delete('limit');
      params.delete('offset');
      params.delete('sort_by');
      params.delete('sort_dir');
      const stateFilter = document.querySelector('#productsDiscountStateFilter');
      const state = stateFilter && stateFilter.value !== 'all' ? stateFilter.value : '';
      if (state) params.set('discount_state', state);
      params.set('limit', String(DISCOUNT_PAGE_SIZE));
      params.set('offset', String((discountPage - 1) * DISCOUNT_PAGE_SIZE));
      const data = await json(`/api/shopee-analytics/product-management/discounts?${params.toString()}`);
      renderDiscounts(data);
    } catch (error) {
      console.error('[product-management] loadDiscounts failed', error);
      if (body) body.innerHTML = '<tr><td class="empty">加载失败</td></tr>';
      toast('折扣活动加载失败', 'error');
    }
  }

  async function loadRisks() {
    const body = document.querySelector('#productsRiskBody');
    if (body) body.innerHTML = '<tr><td class="empty">诊断中…</td></tr>';
    try {
      const stale = document.querySelector('#productsStaleDays');
      const ratio = document.querySelector('#productsPriceRatio');
      const params = new URLSearchParams();
      if (stale && stale.value) params.set('stale_days', stale.value);
      if (ratio && ratio.value) params.set('price_ratio', ratio.value);
      const suffix = params.toString();
      const data = await json(`/api/shopee-analytics/product-management/risks${suffix ? '?' + suffix : ''}`);
      renderRiskSummary(data);
      renderRisks(data);
      risksLoaded = true;
      const notice = document.querySelector('#productsRiskNotice');
      if (notice) {
        notice.innerHTML = `<p>诊断阈值：未同步 ≥ ${escapeHtml(String(data.thresholds.staleDays))} 天 · 价差 ≥ ${escapeHtml(String(data.thresholds.priceRatio))} 倍。数据生成于 ${escapeHtml(String(data.generatedAt || '').slice(0, 19).replace('T', ' '))}。「数据事实」来自平台原始字段，「建议动作」为规则库推测，请人工判断。</p>`;
        notice.classList.remove('hidden');
      }
    } catch (error) {
      if (body) body.innerHTML = `<tr><td class="empty">诊断失败：${escapeHtml((error && error.message) || '未知错误')}</td></tr>`;
      toast(`风险诊断失败：${(error && error.message) || '未知错误'}`, 'error');
    }
  }

  /* ───────────────────────── 商品详情弹窗 ─────────────────────────
   * ★ 点商品标题打开，读 /product-management/item-detail 的已入库数据：
   *   图片/视频/描述/属性/规格价格库存 —— 不再另外调平台接口。
   * ★ 所有文本一律 escapeHtml；图片只取 http(s) 直链。
   */
  let detailSeq = 0;
  let detailImages = [];   // 当前弹窗的图片 URL 列表
  let detailIndex = 0;     // 当前主图下标
  let detailCurrent = null;          // 当前弹窗的商品对象（评论翻页时复用 models 等）
  let detailComments = { page: 1, pageSize: 10, total: 0, comments: [] };
  let detailCommentsSeq = 0;         // 评论翻页请求序号，防止乱序覆盖
  let detailActiveTab = 'overview';  // 详情弹窗当前页签（重开详情时尽量保留上次所选）

  /** 买家名脱敏：保留前两位，其余星号。 */
  function maskBuyerName(name) {
    if (!name) return '匿名买家';
    const s = String(name);
    return s.length <= 2 ? `${s[0] || ''}***` : `${s.slice(0, 2)}***`;
  }

  /**
   * 评论列表 + 翻页条 HTML（服务端分页，每页 10 条）。
   * ★ 评论明细来自官方 get_comment，已同步的条数即 total；评价总数另由 ratings 提供。
   */
  function buildCommentsHtml(item, comments, total, page, pageSize) {
    const list = Array.isArray(comments) ? comments : [];
    const count = Number(total) || 0;
    const size = Math.max(1, Number(pageSize) || 10);
    const pages = Math.max(1, Math.ceil(count / size));
    const current = Math.min(pages, Math.max(1, Number(page) || 1));
    const officialTotal = item && item.ratings && item.ratings.ratingCount !== null && item.ratings.ratingCount !== undefined
      ? Number(item.ratings.ratingCount) : null;
    if (!list.length) {
      return officialTotal && officialTotal > 0
        ? '<p class="content-meta comment-list-head">该商品的评论明细尚未同步（可运行评论同步脚本补拉）。</p>'
        : '';
    }
    const modelNameById = new Map((Array.isArray(item && item.models) ? item.models : [])
      .filter(m => m && m.modelId !== null && m.modelId !== undefined)
      .map(m => [String(m.modelId), m.modelName || '']));
    const itemsHtml = list.map(c => {
      const starNum = c.ratingStar !== null && c.ratingStar !== undefined ? Number(c.ratingStar) : null;
      const filled = starNum !== null ? Math.max(0, Math.min(5, Math.round(starNum))) : 0;
      const stars = starNum !== null
        ? `<span class="comment-stars" aria-label="${escapeHtml(String(starNum))} 星">${'★'.repeat(filled)}${'☆'.repeat(5 - filled)}</span>`
        : '';
      const modelName = c.modelId ? (modelNameById.get(String(c.modelId)) || '') : '';
      const metaParts = [];
      if (starNum !== null) metaParts.push(`${starNum.toFixed(0)} 星`);
      if (modelName) metaParts.push(modelName);
      const extraModelNames = (Array.isArray(c.modelIds) ? c.modelIds : [])
        .filter(id => String(id) !== String(c.modelId))
        .map(id => modelNameById.get(String(id)) || `规格 ${id}`);
      if (extraModelNames.length) metaParts.push(`适用 ${extraModelNames.join(' / ')}`);
      if (c.createdAt) metaParts.push(String(c.createdAt).slice(0, 10));
      if (c.orderSn) metaParts.push(`订单 ${c.orderSn}`);
      if (c.hidden === true) metaParts.push('已隐藏');
      if (c.editable) metaParts.push(c.editable === 'EDITABLE' ? '可编辑' : String(c.editable));
      const imageList = Array.isArray(c.images) ? c.images.filter(url => typeof url === 'string' && url) : [];
      const videoList = Array.isArray(c.videos) ? c.videos.filter(url => typeof url === 'string' && url) : [];
      const imagesHtml = imageList.map(url => `<a href="${escapeHtml(url)}" target="_blank" rel="noopener"><img src="${escapeHtml(url)}" loading="lazy" alt="评论图片"></a>`).join('');
      const videosHtml = videoList.map((url, idx) => `<a class="comment-video comment-video-link" href="${escapeHtml(url)}" target="_blank" rel="noopener">▶ 视频 ${idx + 1}</a>`).join('');
      const media = (imagesHtml || videosHtml) ? `<div class="comment-media">${imagesHtml}${videosHtml}</div>` : '';
      const reply = c.reply && c.reply.text
        ? `<div class="comment-reply">
            <span class="comment-reply-tag">商家回复</span>
            <span class="comment-reply-text">${escapeHtml(c.reply.text)}</span>
            ${c.reply.createdAt ? `<small class="comment-meta">${escapeHtml(formatTime(Date.parse(c.reply.createdAt) / 1000))}</small>` : ''}
            ${c.reply.hidden === true ? '<small class="comment-meta">已隐藏</small>' : ''}
          </div>`
        : '';
      return `<div class="comment-item">
        <div class="comment-head">
          <span class="comment-buyer">${escapeHtml(maskBuyerName(c.buyerUsername))}</span>
          ${stars}
          <span class="comment-meta">${escapeHtml(metaParts.join(' · '))}</span>
        </div>
        ${c.comment && String(c.comment).trim() ? `<div class="comment-text">${escapeHtml(c.comment)}</div>` : '<div class="comment-text comment-empty">买家未填写文字评价</div>'}
        ${media}
        ${reply}
      </div>`;
    }).join('');
    const pager = pages > 1 ? `
      <div class="comment-pager">
        <button type="button" class="comment-page-btn" data-comment-page="${current - 1}"${current <= 1 ? ' disabled' : ''}>‹ 上一页</button>
        <span class="comment-page-info">第 ${current} / ${pages} 页 · 共 ${escapeHtml(formatNumber(count))} 条已同步评论</span>
        <button type="button" class="comment-page-btn" data-comment-page="${current + 1}"${current >= pages ? ' disabled' : ''}>下一页 ›</button>
      </div>` : '';
    return `<div class="comment-list">
      <p class="content-meta comment-list-head">已同步 ${escapeHtml(formatNumber(count))} 条评论${officialTotal && officialTotal > count ? `（评价总数 ${escapeHtml(formatNumber(officialTotal))} 条，展示最近同步的部分）` : ''} · 第 ${current} / ${pages} 页</p>
      ${itemsHtml}
      ${pager}
    </div>`;
  }

  /** 评论翻页：按页请求 /product-management/item-comments，只刷新评论区块。 */
  async function loadCommentPage(targetPage) {
    const modal = document.getElementById('productDetailModal');
    if (!modal || !detailCurrent) return;
    const total = Number(detailComments.total) || 0;
    const pages = Math.max(1, Math.ceil(total / (Number(detailComments.pageSize) || 10)));
    const page = Math.min(pages, Math.max(1, Number(targetPage) || 1));
    if (page === detailComments.page) return;
    const shopId = Number(modal.dataset.shopId || detailCurrent.shopId);
    const itemId = Number(detailCurrent.itemId);
    const seq = ++detailCommentsSeq;
    const block = document.getElementById('productCommentsBlock');
    if (block) block.classList.add('comment-loading');
    try {
      const data = await json(`/api/shopee-analytics/product-management/item-comments?shop_id=${encodeURIComponent(shopId)}&item_id=${encodeURIComponent(itemId)}&page=${page}&page_size=${encodeURIComponent(detailComments.pageSize)}`);
      if (seq !== detailCommentsSeq) return;
      detailComments = {
        page: Number(data.page) || page,
        pageSize: Number(data.pageSize) || detailComments.pageSize,
        total: Number(data.total) || 0,
        comments: Array.isArray(data.comments) ? data.comments : [],
      };
      const target = document.getElementById('productCommentsBlock');
      if (target) {
        target.innerHTML = buildCommentsHtml(detailCurrent, detailComments.comments, detailComments.total, detailComments.page, detailComments.pageSize);
        target.classList.remove('comment-loading');
        target.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    } catch (error) {
      if (seq !== detailCommentsSeq) return;
      if (block) {
        block.classList.remove('comment-loading');
        const pager = block.querySelector('.comment-pager');
        if (pager) pager.insertAdjacentHTML('beforeend', '<span class="comment-page-error">翻页失败，请重试</span>');
      }
    }
  }

  /** 切换详情弹窗主图（idx 为图片下标，循环到头尾不越界）。 */
  function setDetailImage(idx) {
    if (!detailImages.length) return;
    detailIndex = (idx + detailImages.length) % detailImages.length;
    const url = detailImages[detailIndex];
    const hero = document.getElementById('productDetailHeroImg');
    const link = document.getElementById('productDetailHeroLink');
    if (hero) { hero.classList.remove('content-thumb--empty'); hero.src = url; }
    if (link) link.href = url;
    const counter = document.getElementById('productDetailImgCounter');
    if (counter) counter.textContent = `${detailIndex + 1} / ${detailImages.length}`;
    document.querySelectorAll('#productDetailBody .product-detail-thumb').forEach((node, i) => {
      node.classList.toggle('active', i === detailIndex);
    });
  }

  /** ←/→ 翻一张图。 */
  function stepDetailImage(delta) {
    if (detailImages.length > 1) setDetailImage(detailIndex + delta);
  }

  function detailFact(label, html) {
    return `<div class="product-detail-fact"><div class="product-detail-fact-label">${escapeHtml(label)}</div>`
      + `<div class="product-detail-fact-value">${html}</div></div>`;
  }

  /** 三态布尔：true → 是、false → 否、没报 → —。 */
  function triBool(value, yes = '是', no = '否') {
    return value === true ? yes : (value === false ? no : '—');
  }

  /** 尺寸（cm）：宽高长全是 0/缺失显示 —。 */
  function detailDimensionText(dim) {
    if (!dim || typeof dim !== 'object') return '—';
    const parts = [dim.length, dim.width, dim.height].map(v => (isMissing(v) ? 0 : Number(v)));
    return parts.some(v => v > 0) ? `${parts.join(' × ')} cm` : '—';
  }

  function conditionLabel(condition) {
    if (!condition) return '—';
    const key = String(condition).toUpperCase();
    if (key === 'NEW') return '全新';
    if (key === 'USED') return '二手';
    return escapeHtml(condition);
  }

  function renderProductDetail(data) {
    const item = (data && data.item) || {};
    const shop = (data && data.shop) || {};
    detailCurrent = item;
    detailComments = {
      page: 1,
      pageSize: Number(item.commentsPageSize) || 10,
      total: Number(item.commentsTotal) || (Array.isArray(item.comments) ? item.comments.length : 0),
      comments: Array.isArray(item.comments) ? item.comments : [],
    };
    detailCommentsSeq += 1;
    const currency = shop.currency || '';
    const title = document.getElementById('productDetailTitle');
    const sub = document.getElementById('productDetailSub');
    const body = document.getElementById('productDetailBody');
    const name = item.itemName || `商品 ${item.itemId}`;
    if (title) title.textContent = name;
    if (sub) {
      sub.innerHTML = `${escapeHtml(shop.displayName || item.shopId)} · 商品 ID ${escapeHtml(String(item.itemId))}`
        + `${item.itemSku ? ` · SKU ${escapeHtml(item.itemSku)}` : ''} ${statusPill(item.itemStatus)}`;
    }
    if (!body) return;

    // 图片 + 视频
    const images = (Array.isArray(item.images) ? item.images : [])
      .filter(url => typeof url === 'string' && /^https?:\/\//i.test(url));
    detailImages = images;
    detailIndex = 0;
    const main = images[0] || '';
    const video = item.video && item.video.url && /^https?:\/\//i.test(item.video.url) ? item.video : null;
    const imageNav = images.length > 1 ? `
      <div class="product-detail-nav">
        <button type="button" class="product-detail-nav-btn" data-detail-step="-1" title="上一张 (←)">‹</button>
        <span class="product-detail-img-counter" id="productDetailImgCounter">1 / ${images.length}</span>
        <button type="button" class="product-detail-nav-btn" data-detail-step="1" title="下一张 (→)">›</button>
      </div>` : '';
    const gallery = (images.length || video) ? `
      <div class="product-detail-gallery">
        ${main ? `<a class="product-detail-hero" id="productDetailHeroLink" href="${escapeHtml(main)}" target="_blank" rel="noopener">
          <img id="productDetailHeroImg" src="${escapeHtml(main)}" alt="" onerror="this.classList.add('content-thumb--empty');this.removeAttribute('src');">
        </a>` : '<span class="product-detail-hero content-thumb--empty"></span>'}
        ${imageNav}
        ${images.length > 1 ? `<div class="product-detail-thumbs">${images.map((url, idx) =>
          `<button type="button" class="product-detail-thumb${idx === 0 ? ' active' : ''}" data-detail-index="${idx}" title="查看第 ${idx + 1} 张">
            <img src="${escapeHtml(url)}" alt="" loading="lazy" onerror="this.parentElement.classList.add('hidden');this.removeAttribute('src');">
          </button>`).join('')}</div>` : ''}
        ${video ? `<a class="product-detail-video" href="${escapeHtml(video.url)}" target="_blank" rel="noopener" title="在新窗口打开视频">
          ${video.thumbnailUrl && /^https?:\/\//i.test(video.thumbnailUrl)
            ? `<img src="${escapeHtml(video.thumbnailUrl)}" alt="" loading="lazy" onerror="this.removeAttribute('src');">` : ''}
          <span>▶ 商品视频${video.duration ? ` · ${escapeHtml(String(video.duration))} 秒` : ''}</span>
        </a>` : ''}
      </div>` : '';

    // 关键事实（含此前未展示的已入库字段：条码/危险品/限购/划线价/促销 ID/库存细分/品牌 ID/类目路径等）
    const dimensionText = detailDimensionText(item.dimension);
    const brandHtml = item.brandName
      ? `${escapeHtml(item.brandName)}${item.brandId !== null && item.brandId !== undefined ? ` <small class="content-sub">ID ${escapeHtml(String(item.brandId))}</small>` : ''}`
      : (item.brandId !== null && item.brandId !== undefined ? escapeHtml(String(item.brandId)) : '—');
    const categoryPath = Array.isArray(item.categoryPath) ? item.categoryPath : [];
    const categoryPathText = categoryPath.length
      ? categoryPath.map(node => node.categoryName || String(node.categoryId)).join(' > ')
      : (item.categoryName || null);
    const categoryHtml = categoryPathText
      ? `${escapeHtml(categoryPathText)}${item.categoryId ? ` <small class="content-sub">${escapeHtml(String(item.categoryId))}</small>` : ''}`
      : (item.categoryId ? escapeHtml(String(item.categoryId)) : '—');
    const purchaseLimit = item.purchaseLimit;
    const purchaseLimitText = purchaseLimit && (purchaseLimit.minPurchaseLimit !== null || purchaseLimit.maxPurchaseLimit !== null)
      ? `最少 ${escapeHtml(formatNumber(purchaseLimit.minPurchaseLimit))} 件`
        + (purchaseLimit.maxPurchaseLimit !== null && purchaseLimit.maxPurchaseLimit !== undefined
          ? ` · 最多 ${escapeHtml(formatNumber(purchaseLimit.maxPurchaseLimit))} 件` : '')
      : '—';
    const inflated = item.inflatedPrice;
    const inflatedHtml = inflated && inflated.inflatedPrice !== null && inflated.inflatedPrice !== undefined
      ? `${escapeHtml(formatPrice(inflated.inflatedPrice, inflated.currency || currency))}`
        + (inflated.currentPrice !== null && inflated.currentPrice !== undefined
          ? ` <small class="content-sub">现价 ${escapeHtml(formatPrice(inflated.currentPrice, inflated.currency || currency))}</small>` : '')
        + (inflated.inflatedOriginalPrice !== null && inflated.inflatedOriginalPrice !== undefined
          ? ` <small class="content-sub">原价划线 ${escapeHtml(formatPrice(inflated.inflatedOriginalPrice, inflated.currency || currency))}</small>` : '')
        + (inflated.originalPrice !== null && inflated.originalPrice !== undefined
          ? ` <small class="content-sub">原价 ${escapeHtml(formatPrice(inflated.originalPrice, inflated.currency || currency))}</small>` : '')
      : '—';
    const breakdown = item.stockBreakdown;
    const breakdownHtml = breakdown ? [
      `卖家仓 ${escapeHtml(formatNumber(breakdown.sellerStock))}`,
      `Shopee 仓 ${escapeHtml(formatNumber(breakdown.shopeeStock))}`,
      `预留 ${escapeHtml(formatNumber(breakdown.reservedStock))}`,
      `可用 ${escapeHtml(formatNumber(breakdown.availableStock))}`,
      `在途可售 ${escapeHtml(formatNumber(breakdown.advanceSellableStock))}`,
      `在途运输 ${escapeHtml(formatNumber(breakdown.advanceInTransitStock))}`,
    ].join(' · ') : '—';
    const promotionHtml = item.hasPromotion === true
      ? `有${item.promotionId ? ` <small class="content-sub">ID ${escapeHtml(String(item.promotionId))}</small>` : ''}`
      : (item.hasPromotion === false ? '无' : '—');
    const facts = [
      detailFact('价格区间', escapeHtml(priceRange({ priceMin: item.priceMin, priceMax: item.priceMax, currency }))),
      detailFact('划线价（膨胀价）', inflatedHtml),
      detailFact('库存合计', escapeHtml(formatNumber(item.stockTotal))),
      detailFact('库存细分', breakdownHtml),
      detailFact('规格数', escapeHtml(formatNumber((item.models || []).length))),
      detailFact('是否多规格', triBool(item.hasModel)),
      detailFact('品牌', brandHtml),
      detailFact('品牌 ID', isMissing(item.brandId) ? '—' : escapeHtml(String(item.brandId))),
      detailFact('授权品牌 ID', isMissing(item.authorisedBrandId) || Number(item.authorisedBrandId) === 0
        ? '无（0）' : escapeHtml(String(item.authorisedBrandId))),
      detailFact('类目路径', categoryHtml),
      detailFact('成色', conditionLabel(item.condition)),
      detailFact('描述类型', item.descriptionType === 'extended' ? '图文混排（extended）'
        : (item.descriptionType === 'normal' ? '纯文本（normal）' : (item.descriptionType ? escapeHtml(String(item.descriptionType)) : '—'))),
      detailFact('重量', isMissing(item.weight) ? '—' : `${escapeHtml(formatPrice(item.weight, ''))} kg`),
      detailFact('包装尺寸', escapeHtml(dimensionText)),
      detailFact('商品条码（GTIN）', item.gtinCode ? escapeHtml(item.gtinCode) : '—'),
      detailFact('危险品', triBool(item.itemDangerous)),
      detailFact('限购', purchaseLimitText),
      detailFact('预购', item.preOrder ? `是${item.daysToShip ? `（${escapeHtml(String(item.daysToShip))} 天发货）` : ''}` : '否'),
      detailFact('促销', promotionHtml),
      detailFact('创建时间', escapeHtml(formatTime(item.createTime))),
      detailFact('更新时间', escapeHtml(formatTime(item.updateTime))),
      detailFact('Shopee 履约', triBool(item.isFulfillmentByShopee)),
      detailFact('搜索降权（deboost）', triBool(item.deboost)),
      detailFact('标签（tag）', item.tag && typeof item.tag === 'object' ? escapeHtml(JSON.stringify(item.tag)) : '—'),
      detailFact('尺码表 ID', item.sizeChartId ? escapeHtml(item.sizeChartId) : '—'),
      detailFact('默认规格 ID', isMissing(item.defaultModelId) ? '—' : escapeHtml(String(item.defaultModelId))),
    ].join('');

    // 规格价格表（含规格级：状态/促销/预购/划线价/条码/尺寸/重量/库存细分）
    const models = Array.isArray(item.models) ? item.models : [];
    const modelStatusLabel = status => {
      if (!status) return '—';
      const key = String(status).toUpperCase();
      if (key === 'MODEL_NORMAL') return '正常';
      if (key === 'MODEL_UNAVAILABLE') return '不可售';
      return status;
    };
    // 促销活动（get_item_promotion 入库）：模型级或全规格（model_id=0）活动，优先进行中，其次未到期。
    const promotions = Array.isArray(item.promotions) ? item.promotions : [];
    const promoForModel = modelId => {
      const candidates = promotions.filter(p => Number(p.modelId || 0) === 0 || Number(p.modelId) === Number(modelId));
      const nowSec = Date.now() / 1000;
      return candidates.find(p => String(p.staging || '').toLowerCase() === 'ongoing')
        || candidates.find(p => p.endTime !== null && p.endTime !== undefined && Number(p.endTime) > nowSec)
        || null;
    };
    const skuSection = models.length ? `
      <section class="product-detail-section">
        <h3>规格与价格 <span class="content-meta">${models.length} 个规格</span></h3>
        <div class="product-detail-table-wrap">
          <table class="product-detail-sku-table">
            <thead><tr>
              <th>规格</th><th>SKU</th><th>状态</th><th>促销</th><th>预购</th>
              <th class="num">现价</th><th class="num">划线价</th><th class="num">原价划线</th><th class="num">原价</th><th>活动到期</th>
              <th class="num">库存</th><th>条码</th><th>尺寸</th><th class="num">重量</th>
              <th>Shopee履约</th><th>履约计划</th>
            </tr></thead>
            <tbody>${models.map(model => {
              const label = model.modelName || (Number(model.modelId) === 0 ? '默认规格（无多规格）' : `规格 ${model.modelId}`);
              const tier = model.tierIndex ? ` <small class="content-sub">层级 ${escapeHtml(String(model.tierIndex))}</small>` : '';
              const activePromo = promoForModel(model.modelId);
              const promoId = Number(model.promotionId) > 0
                ? model.promotionId
                : (activePromo && Number(activePromo.promotionId) > 0 ? activePromo.promotionId : null);
              const promo = model.hasPromotion === true || activePromo
                ? `有${promoId ? ` <small class="content-sub promo-id" title="促销 ID：${escapeHtml(String(promoId))}">ID ${escapeHtml(String(promoId))}</small>` : ''}`
                : (model.hasPromotion === false ? '无' : '—');
              const promoEnd = activePromo && activePromo.endTime !== null && activePromo.endTime !== undefined
                ? formatTime(activePromo.endTime) : '—';
              const pre = model.preOrder ? `是${model.daysToShip ? `（${escapeHtml(String(model.daysToShip))} 天）` : ''}` : '否';
              const inflated = model.inflatedPrice !== null && model.inflatedPrice !== undefined
                && Number(model.inflatedPrice) !== Number(model.currentPrice)
                ? formatPrice(model.inflatedPrice, currency) : '—';
              const breakdown = model.stockBreakdown;
              const stockHtml = escapeHtml(formatNumber(model.stock))
                + (breakdown
                  ? `<small class="content-sub stock-break">卖 ${escapeHtml(formatNumber(breakdown.sellerStock))}<i>仓 ${escapeHtml(formatNumber(breakdown.shopeeStock))}</i></small>`
                  : '');
              return `<tr>
              <td>${escapeHtml(label)}${tier}</td>
              <td>${escapeHtml(model.modelSku || '—')}</td>
              <td>${escapeHtml(modelStatusLabel(model.modelStatus))}</td>
              <td>${promo}</td>
              <td>${pre}</td>
              <td class="num">${formatPrice(model.currentPrice, currency)}</td>
              <td class="num">${inflated}</td>
              <td class="num">${model.inflatedOriginalPrice !== null && model.inflatedOriginalPrice !== undefined ? formatPrice(model.inflatedOriginalPrice, currency) : '—'}</td>
              <td class="num">${formatPrice(model.originalPrice, currency)}</td>
              <td>${escapeHtml(promoEnd)}</td>
              <td class="num">${stockHtml}</td>
              <td>${model.gtinCode ? escapeHtml(model.gtinCode) : '—'}</td>
              <td>${escapeHtml(detailDimensionText(model.dimension))}</td>
              <td class="num">${isMissing(model.weight) ? '—' : `${escapeHtml(formatNumber(model.weight))} kg`}</td>
              <td>${triBool(model.isFulfillmentByShopee)}</td>
              <td>${model.sspId || model.csspId
                ? escapeHtml(`SSP ${model.sspId || '—'} / CSSP ${model.csspId || '—'}`) : '—'}</td>
            </tr>`;
            }).join('')}</tbody>
          </table>
        </div>
      </section>` : '';

    // 批发阶梯价（有数据才显示）
    const wholesales = Array.isArray(item.wholesales) ? item.wholesales : [];
    const wholesaleSection = wholesales.length ? `
      <section class="product-detail-section">
        <h3>批发阶梯价 <span class="content-meta">${wholesales.length} 档</span></h3>
        <div class="product-detail-table-wrap">
          <table class="product-detail-sku-table">
            <thead><tr><th>起购数量</th><th>上限数量</th><th class="num">单价</th></tr></thead>
            <tbody>${wholesales.map(entry => `<tr>
              <td>${escapeHtml(formatNumber(entry.minCount))} 件</td>
              <td>${escapeHtml(formatNumber(entry.maxCount))}${entry.maxCount !== null && entry.maxCount >= 1000 ? '+' : ''}</td>
              <td class="num">${formatPrice(entry.unitPrice, currency)}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
      </section>` : '';

    // 促销活动（有促销 ID 或促销图才显示）
    const promoImage = typeof item.promotionImage === 'string' && /^https?:\/\//i.test(item.promotionImage)
      ? item.promotionImage : null;
    const promoSection = (item.promotionId || promoImage) ? `
      <section class="product-detail-section">
        <h3>促销活动</h3>
        <div class="product-detail-promo">
          ${promoImage ? `<a class="product-detail-promo-img" href="${escapeHtml(promoImage)}" target="_blank" rel="noopener">
            <img src="${escapeHtml(promoImage)}" alt="促销图片" loading="lazy" onerror="this.parentElement.remove();">
          </a>` : ''}
          <div class="product-detail-promo-meta">
            ${detailFact('促销 ID', item.promotionId ? escapeHtml(String(item.promotionId)) : '—')}
            ${detailFact('参与促销', item.hasPromotion === true ? '是' : (item.hasPromotion === false ? '否' : '—'))}
          </div>
        </div>
      </section>` : '';

    // 促销活动明细（get_item_promotion 同步到库：类型/ID/状态/起止时间/活动价/预留库存）
    // 促销数组在上方「规格与价格」核对活动到期时已取出，这里复用。
    const stagingLabel = staging => {
      const key = String(staging || '').toLowerCase();
      if (key === 'ongoing') return '进行中';
      if (key === 'upcoming' || key === 'not_started') return '未开始';
      if (key === 'ended') return '已结束';
      return staging ? String(staging) : '—';
    };
    const modelLabelFor = modelId => {
      if (!modelId) return '全部规格';
      const found = models.find(model => Number(model.modelId) === Number(modelId));
      return found ? (found.modelName || found.modelSku || `规格 ${modelId}`) : `规格 ${modelId}`;
    };
    const promotionsSection = promotions.length ? `
      <section class="product-detail-section">
        <h3>促销活动明细 <span class="content-meta">${promotions.length} 条活动</span></h3>
        <div class="product-detail-table-wrap">
          <table class="product-detail-sku-table">
            <thead><tr>
              <th>活动类型</th><th>活动 ID</th><th>适用规格</th><th>状态</th><th>开始时间</th><th>结束时间</th>
              <th class="num">活动价</th><th class="num">预留库存</th>
            </tr></thead>
            <tbody>${promotions.map(promo => `<tr>
              <td>${escapeHtml(promo.promotionType || '—')}</td>
              <td>${escapeHtml(String(promo.promotionId))}</td>
              <td>${escapeHtml(modelLabelFor(promo.modelId))}</td>
              <td>${escapeHtml(stagingLabel(promo.staging))}</td>
              <td>${escapeHtml(formatTime(promo.startTime))}</td>
              <td>${escapeHtml(formatTime(promo.endTime))}</td>
              <td class="num">${formatPrice(promo.promotionPrice, currency)}</td>
              <td class="num">${escapeHtml(formatNumber(promo.reservedStock))}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
      </section>` : '';

    // 属性
    const attrs = Array.isArray(item.attributes) ? item.attributes : [];
    const attrSection = attrs.length ? `
      <section class="product-detail-section">
        <h3>商品属性 <span class="content-meta">${attrs.length} 项</span></h3>
        <dl class="product-detail-attrs">${attrs.map(attr =>
          `<div class="product-detail-attr"><dt>${escapeHtml(attr.name)}${attr.attributeId !== null && attr.attributeId !== undefined ? ` <small class="content-sub">ID ${escapeHtml(String(attr.attributeId))}</small>` : ''}${attr.mandatory === true ? ' <small class="content-sub">必填</small>' : ''}</dt><dd>${escapeHtml(attr.value)}</dd></div>`).join('')}</dl>
      </section>` : '';

    // 描述：按原文顺序渲染段落 + 图片（连续图片并排成一组，点击看原图）
    const descBlocks = Array.isArray(item.descriptionBlocks) ? item.descriptionBlocks : [];
    const descImageCount = descBlocks.filter(block => block.type === 'image' && /^https?:\/\//i.test(block.url || '')).length;
    let descHtml = '';
    let pendingImgs = [];
    const flushDescImgs = () => {
      if (!pendingImgs.length) return;
      descHtml += `<div class="product-detail-desc-imgs">${pendingImgs.map(url =>
        `<a href="${escapeHtml(url)}" target="_blank" rel="noopener" title="查看原图">
          <img src="${escapeHtml(url)}" alt="商品描述图片" loading="lazy" onerror="this.parentElement.remove();">
        </a>`).join('')}</div>`;
      pendingImgs = [];
    };
    for (const block of descBlocks) {
      if (block && block.type === 'image' && /^https?:\/\//i.test(block.url || '')) {
        pendingImgs.push(block.url);
        continue;
      }
      flushDescImgs();
      if (block && block.type === 'text' && block.text) {
        descHtml += `<div class="product-detail-desc-text">${escapeHtml(block.text)}</div>`;
      }
    }
    flushDescImgs();
    const descSection = (descHtml || item.description) ? `
      <section class="product-detail-section">
        <h3>商品描述${descImageCount ? ` <span class="content-meta">${descImageCount} 张图</span>` : ''}</h3>
        <div class="product-detail-desc">${descHtml || escapeHtml(item.description || '')}</div>
      </section>` : '';

    // 物流：名称 + 是否启用 / 免运费 / 上门取件 / 预估运费
    const logisticsDetail = Array.isArray(item.logisticsDetail) ? item.logisticsDetail : [];
    const logistics = logisticsDetail.length
      ? logisticsDetail
      : (Array.isArray(item.logistics) ? item.logistics.map(name => ({ name, enabled: null })) : []);
    const enabledLogistics = logistics.filter(entry => entry.enabled === true).length;
    const logisticSection = logistics.length ? `
      <section class="product-detail-section">
        <h3>可用物流 <span class="content-meta">${logistics.length} 种${logisticsDetail.length ? ` · 启用 ${enabledLogistics} 种` : ''}</span></h3>
        <div class="product-detail-logistics">${logistics.map(entry => `
          <div class="product-detail-logistic${entry.enabled === true ? ' is-enabled' : ''}">
            <div class="product-detail-logistic-head">
              <strong>${escapeHtml(entry.name || '—')}</strong>
              ${entry.enabled === true ? '<span class="product-detail-logistic-tag is-on">启用</span>' : ''}
              ${entry.enabled === false ? '<span class="product-detail-logistic-tag is-off">停用</span>' : ''}
              ${entry.isFree === true ? '<span class="product-detail-logistic-tag is-info">免运费</span>' : ''}
              ${entry.includePickup === true ? '<span class="product-detail-logistic-tag is-info">上门取件</span>' : ''}
            </div>
            <div class="content-meta product-detail-logistic-meta">
              ${entry.logisticId !== null && entry.logisticId !== undefined ? `物流 ID ${escapeHtml(String(entry.logisticId))} · ` : ''}${entry.sizeId !== null && entry.sizeId !== undefined ? `尺寸模板 ID ${escapeHtml(String(entry.sizeId))} · ` : ''}预估运费 ${entry.estimatedShippingFee !== null && entry.estimatedShippingFee !== undefined ? escapeHtml(formatPrice(entry.estimatedShippingFee, currency)) : '—'}
            </div>
          </div>`).join('')}</div>
      </section>` : '';

    // 经营表现：订单口径（全渠道近7天）+ AMS 联盟口径 + 卖家中心口径，缺数据就是「—」。
    const perf = item.performance;
    const affiliate = item.affiliate;
    const pct = v => (v !== null && v !== undefined ? `${(Number(v) * 100).toFixed(1)}%` : '—');
    const factNum = v => (v !== null && v !== undefined ? escapeHtml(formatNumber(v)) : '—');
    const factMoney = v => (v !== null && v !== undefined ? formatPrice(v, currency) : '—');
    const perfSection = perf ? `
      <section class="product-detail-section">
        <h3>经营表现 <span class="content-meta">${perf.orderWindowStart ? `订单近7天 ${escapeHtml(perf.orderWindowStart.slice(5))}~${escapeHtml((perf.orderWindowEnd || '').slice(5))}` : ''}${perf.amsDate ? ` · 联盟 ${escapeHtml(perf.amsDate.slice(5))}` : ''}${perf.trafficDate ? ` · 卖家中心 ${escapeHtml(perf.trafficDate.slice(5))}` : ''}</span></h3>
        <div class="product-detail-facts">
          ${detailFact('近7天销量（件）', perf.orderUnits !== null && perf.orderUnits !== undefined ? escapeHtml(formatNumber(perf.orderUnits)) : '—')}
          ${detailFact('近7天订单数', perf.orderCount !== null && perf.orderCount !== undefined ? escapeHtml(formatNumber(perf.orderCount)) : '—')}
          ${detailFact('联盟销量（件）', perf.itemsSold !== null && perf.itemsSold !== undefined ? escapeHtml(formatNumber(perf.itemsSold)) : '—')}
          ${detailFact('联盟订单数', perf.orders !== null && perf.orders !== undefined ? escapeHtml(formatNumber(perf.orders)) : '—')}
          ${detailFact('点击数', perf.amsClicks !== null && perf.amsClicks !== undefined
            ? escapeHtml(formatNumber(perf.amsClicks))
            : (perf.trafficClicks !== null && perf.trafficClicks !== undefined ? escapeHtml(formatNumber(perf.trafficClicks)) : '—'))}
          ${detailFact('浏览量', perf.pageViews !== null && perf.pageViews !== undefined
            ? escapeHtml(formatNumber(perf.pageViews))
            : (perf.visitors !== null && perf.visitors !== undefined
              ? escapeHtml(formatNumber(perf.visitors))
              : (perf.officialViews !== null && perf.officialViews !== undefined ? escapeHtml(formatNumber(perf.officialViews)) : '—')))}
          ${detailFact('累计销量（件）', perf.officialSale !== null && perf.officialSale !== undefined ? escapeHtml(formatNumber(perf.officialSale)) : '—')}
          ${detailFact('点赞数', perf.officialLikes !== null && perf.officialLikes !== undefined ? escapeHtml(formatNumber(perf.officialLikes)) : '—')}
          ${detailFact('官方累计浏览量', factNum(perf.officialViews))}
          ${detailFact('卖家中心点击数', factNum(perf.trafficClicks))}
          ${detailFact('卖家中心点赞数', factNum(perf.likes))}
          ${detailFact('卖家中心销量·确认（件）', factNum(perf.trafficUnitsConfirmed))}
          ${detailFact('卖家中心销售额·确认', factMoney(perf.trafficSalesConfirmed))}
          ${detailFact('卖家中心买家数·确认', factNum(perf.trafficBuyersConfirmed))}
          ${detailFact('曝光量', perf.impressions !== null && perf.impressions !== undefined ? escapeHtml(formatNumber(perf.impressions)) : '—')}
          ${detailFact('加购件数', perf.addToCart !== null && perf.addToCart !== undefined ? escapeHtml(formatNumber(perf.addToCart)) : '—')}
          ${detailFact('加购率', pct(perf.addToCartRate))}
          ${detailFact('加购访客数', factNum(perf.addToCartVisitors))}
          ${detailFact('点击率（CTR）', pct(perf.ctr))}
          ${detailFact('转化率', pct(perf.conversionRate))}
          ${detailFact('访客数', factNum(perf.visitors))}
          ${detailFact('ROI', perf.roi !== null && perf.roi !== undefined ? escapeHtml(String(perf.roi)) : '—')}
          ${detailFact('联盟预估佣金', perf.estCommission !== null && perf.estCommission !== undefined ? escapeHtml(formatPrice(perf.estCommission, currency)) : '—')}
          ${detailFact('联盟买家数', perf.totalBuyers !== null && perf.totalBuyers !== undefined ? escapeHtml(formatNumber(perf.totalBuyers)) : '—')}
          ${detailFact('联盟新买家', perf.newBuyers !== null && perf.newBuyers !== undefined ? escapeHtml(formatNumber(perf.newBuyers)) : '—')}
          ${detailFact('销售额', perf.amsSales !== null && perf.amsSales !== undefined
            ? escapeHtml(formatPrice(perf.amsSales, currency))
            : (perf.trafficSales !== null && perf.trafficSales !== undefined ? escapeHtml(formatPrice(perf.trafficSales, currency)) : '—'))}
          ${detailFact('联盟成交订单（近30天）', affiliate ? escapeHtml(formatNumber(affiliate.orders)) : '—')}
          ${detailFact('联盟成交件数（近30天）', affiliate ? escapeHtml(formatNumber(affiliate.units)) : '—')}
          ${detailFact('联盟品牌佣金（近30天）', affiliate && affiliate.commission !== null ? escapeHtml(formatPrice(affiliate.commission, currency)) : '—')}
          ${detailFact('卖家中心销量（件）', factNum(perf.trafficUnits))}
          ${detailFact('卖家中心销售额', factMoney(perf.trafficSales))}
          ${detailFact('卖家中心订单数', factNum(perf.trafficOrders))}
          ${detailFact('卖家中心买家数', factNum(perf.trafficBuyers))}
          ${detailFact('卖家中心销量·下单（件）', factNum(perf.trafficUnitsPlaced))}
          ${detailFact('卖家中心销售额·下单', factMoney(perf.trafficSalesPlaced))}
          ${detailFact('卖家中心买家数·下单', factNum(perf.trafficBuyersPlaced))}
          ${detailFact('独立曝光量', factNum(perf.uniqueImpressions))}
          ${detailFact('独立点击量', factNum(perf.uniqueClicks))}
          ${detailFact('搜索点击', factNum(perf.searchClicks))}
          ${detailFact('跳失访客', factNum(perf.bounceVisitors))}
          ${detailFact('跳失率', pct(perf.bounceRate))}
        </div>
        ${!perf.amsDate ? '<p class="content-meta product-detail-ams-hint">近期无联盟数据（联盟销量 / 订单 / 点击 / ROI / 预估佣金 / 买家数等暂无来源记录，显示为「—」）。</p>' : ''}
        <p class="content-meta product-detail-perf-note">近7天销量 / 订单数来自官方订单接口（全渠道，不含已取消/未付款订单）；累计销量 / 浏览量 / 点赞数来自官方商品扩展信息（get_item_extra_info，平台累计口径）；联盟销量 / 订单 / 点击 / ROI / 预估佣金 / 买家数 / 新买家来自联盟营销（AMS）官方接口 get_product_performance（预估佣金为估算口径，不是结算金额；金额为店铺币种）；曝光 / 加购 / 转化率 / 访客 / 独立曝光 / 独立点击 / 搜索点击 / 跳失 / 卖家中心销量与销售额来自卖家中心导出（导入后才有数）。各口径独立，缺失显示「—」。</p>
      </section>` : '';

    // ★ 经营表现补充口径：官方订单近7/30天汇总 + 联盟近30天成交补充 +
    //   AMS 滚动窗口与分渠道 + 广告近7天汇总。缺数据就是「—」；与上方各口径独立，不混算。
    const orderPerf = item.orderPerformance;
    const adsForPerf = item.ads;
    const amsPeriod = item.amsPeriod && item.amsPeriod.hasData ? item.amsPeriod : null;
    const amsChannelRows = (win, label) => {
      if (!win || !win.confirmed || !win.confirmed.AllChannel) return '';
      const all = win.confirmed.AllChannel;
      const defs = [
        ['AllChannel', '全渠道合计'],
        ['SocialMedia', '站外社媒'],
        ['ShopeeVideo', 'Shopee 视频'],
        ['LiveStreaming', '直播'],
      ];
      const rows = defs.filter(([key]) => win.confirmed[key]).map(([key, name]) => ({
        name, ...win.confirmed[key],
        share: all.sales > 0 && win.confirmed[key].sales !== null ? win.confirmed[key].sales / all.sales : null,
      }));
      if (win.otherSales !== null && Math.abs(win.otherSales) > 0.01) {
        rows.push({
          name: '其余渠道（差额）', sales: win.otherSales, orders: null, clicks: null, roi: null,
          share: all.sales > 0 ? win.otherSales / all.sales : null,
        });
      }
      return rows.map(r => `<tr>
        <td>${escapeHtml(label)} · ${escapeHtml(r.name)}</td>
        <td class="num">${factMoney(r.sales)}</td>
        <td class="num">${pct(r.share)}</td>
        <td class="num">${factNum(r.orders)}</td>
        <td class="num">${factNum(r.clicks)}</td>
        <td class="num">${r.roi !== null && r.roi !== undefined ? escapeHtml(Number(r.roi).toFixed(2)) : '—'}</td>
      </tr>`).join('');
    };
    const amsPeriodSection = amsPeriod ? `
      <div class="product-detail-subhead">AMS 多周期与渠道 <span class="content-meta">get_product_performance · 平台滚动窗口</span></div>
      ${[
        ['Last7d', '近7天'],
        ['Last30d', '近30天'],
      ].filter(([key]) => amsPeriod.windows[key]).map(([key, title]) => {
        const win = amsPeriod.windows[key];
        const c = win.confirmed.AllChannel;
        const p = win.placed.AllChannel;
        return c || p ? `
          <div class="content-meta" style="margin:8px 0 2px">${escapeHtml(title)}（确认口径${win.dateRange ? ` · 平台区间 ${escapeHtml(win.dateRange)}` : ''}）</div>
          <div class="product-detail-facts">
            ${detailFact('联盟销售额', factMoney(c && c.sales))}
            ${detailFact('联盟订单数', factNum(c && c.orders))}
            ${detailFact('联盟销量（件）', factNum(c && c.itemsSold))}
            ${detailFact('联盟点击', factNum(c && c.clicks))}
            ${detailFact('ROI（倍数）', c && c.roi !== null && c.roi !== undefined ? escapeHtml(Number(c.roi).toFixed(2)) : '—')}
            ${detailFact('预估佣金', factMoney(c && c.commission))}
            ${detailFact('买家数', factNum(c && c.totalBuyers))}
            ${detailFact('新买家', factNum(c && c.newBuyers))}
            ${detailFact('下单订单数', factNum(p && p.orders))}
            ${detailFact('下单→确认率', pct(win.confirmRate))}
          </div>` : '';
      }).join('')}
      ${amsChannelRows(amsPeriod.windows.Last7d, '近7天') || amsChannelRows(amsPeriod.windows.Last30d, '近30天') ? `
        <div class="product-detail-table-wrap"><table class="product-detail-sku-table">
          <thead><tr><th>周期 · 渠道</th><th class="num">销售额</th><th class="num">占全渠道</th><th class="num">订单</th><th class="num">点击</th><th class="num">ROI</th></tr></thead>
          <tbody>${amsChannelRows(amsPeriod.windows.Last7d, '近7天')}${amsChannelRows(amsPeriod.windows.Last30d, '近30天')}</tbody>
        </table></div>` : ''}
    ` : '';
    const perfExtraSection = (orderPerf || (affiliate && affiliate.gmv !== null) || adsForPerf || amsPeriod) ? `
      <section class="product-detail-section">
        <h3>经营表现 · 补充口径 <span class="content-meta">官方订单 / 联盟成交 / AMS 周期 / 广告 · 近7~30天</span></h3>
        ${orderPerf ? `
          <div class="product-detail-subhead">官方订单口径 <span class="content-meta">近30天 ${escapeHtml(orderPerf.window30Start ? orderPerf.window30Start.slice(5) : '')}~${escapeHtml(orderPerf.window30End ? orderPerf.window30End.slice(5) : '')} · 全渠道不含取消/未付款</span></div>
          <div class="product-detail-facts">
            ${detailFact('近7天销售额', factMoney(orderPerf.sales7))}
            ${detailFact('近30天销量（件）', factNum(orderPerf.units30))}
            ${detailFact('近30天订单数', factNum(orderPerf.orders30))}
            ${detailFact('近30天销售额', factMoney(orderPerf.sales30))}
            ${detailFact('近30天客单价', factMoney(orderPerf.aov30))}
            ${detailFact('近30天件单价', factMoney(orderPerf.avgUnitPrice30))}
            ${detailFact('取消件数', factNum(orderPerf.cancelled30))}
            ${detailFact('取消率', pct(orderPerf.cancelRate30))}
            ${detailFact('退货件数', factNum(orderPerf.returned30))}
            ${detailFact('退款金额', factMoney(orderPerf.refund30))}
            ${detailFact('退款率', pct(orderPerf.refundRate30))}
            ${detailFact('促销订单占比', pct(orderPerf.promoRatio30))}
            ${detailFact('折扣率', pct(orderPerf.discountRate30))}
            ${detailFact('同店销售额排名', orderPerf.rank30 !== null && orderPerf.rank30 !== undefined ? `#${escapeHtml(String(orderPerf.rank30))}` : '—')}
            ${detailFact('占店铺销售额', pct(orderPerf.share30))}
          </div>
          ${Array.isArray(orderPerf.daily) && orderPerf.daily.length ? `
            <div class="product-detail-table-wrap"><table class="product-detail-sku-table">
              <thead><tr><th>日期</th><th class="num">销量（件）</th><th class="num">销售额</th><th class="num">订单数</th></tr></thead>
              <tbody>${orderPerf.daily.map(d => `<tr>
                <td>${escapeHtml(d.date || '—')}</td>
                <td class="num">${factNum(d.units)}</td>
                <td class="num">${factMoney(d.sales)}</td>
                <td class="num">${factNum(d.orders)}</td>
              </tr>`).join('')}</tbody>
            </table></div>` : ''}
        ` : ''}
        ${affiliate && affiliate.gmv !== null ? `
          <div class="product-detail-subhead">联盟成交补充 <span class="content-meta">近30天 · 官方联盟转化明细</span></div>
          <div class="product-detail-facts">
            ${detailFact('联盟成交额（近30天）', factMoney(affiliate.gmv))}
            ${detailFact('联盟退款金额（近30天）', factMoney(affiliate.refund))}
            ${detailFact('联盟退款率（近30天）', pct(affiliate.refundRate))}
            ${detailFact('联盟客单价（近30天）', factMoney(affiliate.aov))}
            ${detailFact('联盟件单价（近30天）', factMoney(affiliate.avgUnitPrice))}
            ${detailFact('联盟预估佣金率（近30天）', pct(affiliate.commissionRate))}
            ${detailFact('带货达人数（近30天）', factNum(affiliate.affiliates))}
            ${detailFact('已完成订单', factNum(affiliate.completed))}
            ${detailFact('待结算订单', factNum(affiliate.pending))}
            ${detailFact('取消/退款订单', factNum(affiliate.cancelled))}
          </div>
        ` : ''}
        ${amsPeriodSection}
        ${adsForPerf ? `
          <div class="product-detail-subhead">广告汇总 <span class="content-meta">近7天 · 官方广告接口商品级</span></div>
          <div class="product-detail-facts">
            ${detailFact('广告花费', factMoney(adsForPerf.expense))}
            ${detailFact('广告 GMV', factMoney(adsForPerf.broadGmv))}
            ${detailFact('广告 ROAS', adsForPerf.roas !== null && adsForPerf.roas !== undefined ? escapeHtml(Number(adsForPerf.roas).toFixed(2)) : '—')}
            ${detailFact('广告订单', factNum(adsForPerf.broadOrders))}
            ${detailFact('广告成交件数', factNum(adsForPerf.broadUnits))}
            ${detailFact('广告点击', factNum(adsForPerf.clicks))}
          </div>
        ` : ''}
        <p class="content-meta product-detail-perf-note">订单口径来自官方订单接口（已排除取消/未付款订单），销售额按成交单价×净成交件数（扣取消与退货）计算，退款来自退货单，折扣率=1−实收销售额/原价销售额，同店排名与占比按该店近30天全部商品实收销售额计算；联盟成交补充来自官方联盟转化明细（近30天，预估佣金为估算值，不是结算金额）；AMS 多周期与渠道来自官方联盟商品绩效接口 get_product_performance（平台滚动窗口，AllChannel 为平台合计，SocialMedia 为站外社媒、ShopeeVideo 为 Shopee 视频、LiveStreaming 为直播，分渠道销售额之和与合计的差额列入「其余渠道」，点击可能因归因口径不同而不完全相等；下单→确认率=确认订单数/下单订单数）；广告口径来自官方广告接口商品级近7天汇总。各口径独立，缺失显示「—」。</p>
      </section>` : '';

    // 商品绩效日趋势（AMS get_product_performance 逐日入库，最新在上）
    const perfDaily = Array.isArray(item.performanceDaily) ? item.performanceDaily : [];
    const perfDailySection = perfDaily.length ? `
      <section class="product-detail-section">
        <h3>商品绩效日趋势 <span class="content-meta">AMS 联盟 · 最近 ${perfDaily.length} 天</span></h3>
        <div class="product-detail-table-wrap">
          <table class="product-detail-sku-table">
            <thead><tr><th>日期</th><th class="num">销售额</th><th class="num">件数</th><th class="num">订单</th><th class="num">点击</th><th class="num">预估佣金</th><th class="num">ROI</th><th class="num">买家</th><th class="num">新买家</th></tr></thead>
            <tbody>${perfDaily.map(d => `<tr>
              <td>${escapeHtml(d.date || '—')}</td>
              <td class="num">${factMoney(d.sales)}</td>
              <td class="num">${factNum(d.itemsSold)}</td>
              <td class="num">${factNum(d.orders)}</td>
              <td class="num">${factNum(d.clicks)}</td>
              <td class="num">${factMoney(d.estCommission)}</td>
              <td class="num">${d.roi !== null && d.roi !== undefined ? escapeHtml(String(d.roi)) : '—'}</td>
              <td class="num">${factNum(d.totalBuyers)}</td>
              <td class="num">${factNum(d.newBuyers)}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
        <p class="content-meta product-detail-perf-note">来自 shopee_product_performance_daily（官方 AMS get_product_performance 逐日同步，最近 ${perfDaily.length} 天，最新在上）。</p>
      </section>` : '';

    // 联盟成交明细（官方 Affiliate Conversion 订单级明细，近 30 天最多 20 条）
    const affiliateOrders = Array.isArray(item.affiliateOrders) ? item.affiliateOrders : [];
    const AFFILIATE_STATUS_LABELS = {
      Completed: '已完成', Pending: '待结算', Cancelled: '已取消', Refunded: '已退款',
    };
    const affiliateOrdersSection = affiliateOrders.length ? `
      <section class="product-detail-section">
        <h3>联盟成交明细 <span class="content-meta">近 30 天 · 最近 ${affiliateOrders.length} 条</span></h3>
        <div class="product-detail-table-wrap">
          <table class="product-detail-sku-table">
            <thead><tr>
              <th>订单号 / 时间</th><th>日期</th><th>联盟客</th><th>渠道 / 活动</th>
              <th>订单类型 / 买家</th><th>有效性</th><th>状态</th><th>规格</th><th>类目（L1/L2/L3）</th>
              <th class="num">件数</th><th class="num">成交额</th><th class="num">原价</th><th class="num">退款</th>
              <th class="num">品牌佣金</th><th class="num">达人佣金</th><th class="num">服务费</th>
              <th class="num">订单总佣金</th><th>关联 MCN</th>
            </tr></thead>
            <tbody>${affiliateOrders.map(o => `<tr>
              <td>${escapeHtml(o.orderSn || '—')}<small class="content-sub">下单 ${escapeHtml(o.placeOrderTime || '—')} · 完成 ${escapeHtml(o.orderCompletedTime || '—')} · 转化 ${escapeHtml(o.conversionCompletedTime || '—')}</small></td>
              <td>${escapeHtml(o.eventDate || '—')}</td>
              <td>${escapeHtml(o.affiliateName || o.affiliateUsername || '—')}<small class="content-sub">${escapeHtml(o.affiliateUsername || '')}${o.affiliateId ? ` · ID ${escapeHtml(String(o.affiliateId))}` : ''}</small></td>
              <td>${escapeHtml(o.channel || '—')}<small class="content-sub">${escapeHtml(o.sellerCampaignType || '')}${o.attrCampaignId ? ` · 活动 ${escapeHtml(String(o.attrCampaignId))}` : ''}${o.promotionId ? ` · 促销 ${escapeHtml(String(o.promotionId))}` : ''}${o.campaignPartner ? ` · 合作方 ${escapeHtml(o.campaignPartner)}` : ''}</small></td>
              <td>${escapeHtml(o.orderType || '—')}<small class="content-sub">${escapeHtml(o.buyerStatus || '—')}</small></td>
              <td>${escapeHtml(o.verifiedStatus || '—')}</td>
              <td>${escapeHtml(AFFILIATE_STATUS_LABELS[o.orderStatus] || o.orderStatus || '—')}</td>
              <td>${o.modelId ? `规格 ${escapeHtml(String(o.modelId))}` : '—'}</td>
              <td>${[o.l1CategoryId, o.l2CategoryId, o.l3CategoryId].some(v => v !== null && v !== undefined)
                ? [o.l1CategoryId, o.l2CategoryId, o.l3CategoryId].map(v => (v !== null && v !== undefined ? escapeHtml(String(v)) : '—')).join(' / ')
                : '—'}</td>
              <td class="num">${factNum(o.qty)}</td>
              <td class="num">${factMoney(o.purchaseValue)}</td>
              <td class="num">${factMoney(o.price)}</td>
              <td class="num">${factNum(o.refundAmount)}</td>
              <td class="num">${factMoney(o.brandCommission)}</td>
              <td class="num">${factMoney(o.affiliateCommission)}${o.affiliateCommissionRate ? `<small class="content-sub">${escapeHtml(o.affiliateCommissionRate)}</small>` : ''}${o.mcnCommission ? `<small class="content-sub">MCN ${formatPrice(o.mcnCommission, currency)}${o.mcnCommissionRate ? ` ${escapeHtml(o.mcnCommissionRate)}` : ''}</small>` : ''}</td>
              <td class="num">${factMoney(o.sellerServiceFee)}${o.sellerServiceFeeRate ? `<small class="content-sub">${escapeHtml(o.sellerServiceFeeRate)}</small>` : ''}</td>
              <td class="num">${factMoney(o.orderBrandCommission)}</td>
              <td>${escapeHtml(o.linkedMcn || '—')}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
        <p class="content-meta product-detail-perf-note">来自官方联盟成交明细（shopee_affiliate_conversion，按该商品拆行；仅列近 30 天最近 20 条）。</p>
      </section>` : '';

    // 商品评价（第三方聚合服务）：官方 Seller API 不提供商品级评价数据。
    const rating = item.ratings;
    const ratingSection = rating && (rating.ratingStar !== null || rating.ratingCount !== null)
      ? (() => {
          const b = Array.isArray(rating.breakdown) ? rating.breakdown : [null, null, null, null, null];
          const total = rating.ratingCount !== null && rating.ratingCount !== undefined
            ? Number(rating.ratingCount)
            : b.reduce((s, v) => s + (v || 0), 0);
          const bars = b.map((n, i) => {
            const cnt = n !== null && n !== undefined ? Number(n) : 0;
            const pct = total > 0 ? Math.round((cnt / total) * 100) : 0;
            return `<div class="rating-bar-row"><span class="rating-bar-label">${i + 1}★</span>`
              + `<span class="rating-bar-track"><span class="rating-bar-fill" style="width:${pct}%"></span></span>`
              + `<span class="rating-bar-count">${cnt ? escapeHtml(formatNumber(cnt)) : '—'}</span></div>`;
          }).join('');
          const hasBreakdown = b.some(v => v !== null && v !== undefined);
          // ★ 评论详情（官方 get_comment 同步）：服务端分页，每页 10 条，按页刷新。
          const commentBlock = `<div id="productCommentsBlock">${buildCommentsHtml(item, detailComments.comments, detailComments.total, detailComments.page, detailComments.pageSize)}</div>`;
          return `<section class="product-detail-section">
            <h3>商品评价 <span class="content-meta">${rating.source ? escapeHtml(rating.source === 'shopee_official' ? '官方 get_item_extra_info' : rating.source) : '第三方聚合'}${rating.syncedAt ? ` · ${escapeHtml(String(rating.syncedAt).slice(0, 10))}` : ''}</span></h3>
            <div class="product-detail-facts">
              ${detailFact('平均评分', rating.ratingStar !== null && rating.ratingStar !== undefined
                ? `★ ${escapeHtml(Number(rating.ratingStar).toFixed(1))} / 5` : '—')}
              ${detailFact('评价总数', rating.ratingCount !== null && rating.ratingCount !== undefined
                ? `${escapeHtml(formatNumber(rating.ratingCount))} 条` : '—')}
            </div>
            ${hasBreakdown ? `<div class="rating-breakdown">${bars}</div>` : ''}
            ${commentBlock}
            <p class="content-meta product-detail-perf-note">${rating.source === 'shopee_official'
              ? '平均评分与评价总数来自官方商品扩展信息接口（get_item_extra_info）；评论内容来自官方 get_comment 接口（最近同步的部分）。官方不提供星级分布，故不显示分布条。'
              : '商品级评价数据来自第三方聚合服务（Shopee 官方 Seller API 不提供商品评价）。未配置服务或未拉到数据显示「—」。'}</p>
          </section>`;
        })()
      : '';

    // 广告表现（官方 Ads 接口，商品级近 7 天汇总）
    const ads = item.ads;
    const adsSection = ads && ((ads.impressions || 0) > 0 || (ads.clicks || 0) > 0 || (ads.expense || 0) > 0)
      ? `<section class="product-detail-section">
          <h3>广告表现 <span class="content-meta">近7天${ads.latestDate ? ` · 最近 ${escapeHtml(ads.latestDate.slice(5))}` : ''}</span></h3>
          <div class="product-detail-facts">
            ${detailFact('广告曝光', escapeHtml(formatNumber(ads.impressions)))}
            ${detailFact('广告点击', escapeHtml(formatNumber(ads.clicks)))}
            ${detailFact('广告点击率', pct(ads.ctr))}
            ${detailFact('CPC（单次点击成本）', ads.cpc !== null && ads.cpc !== undefined ? formatPrice(ads.cpc, currency) : '—')}
            ${detailFact('广告花费', escapeHtml(formatPrice(ads.expense, currency)))}
            ${detailFact('广告 GMV', escapeHtml(formatPrice(ads.broadGmv, currency)))}
            ${detailFact('广告订单', escapeHtml(formatNumber(ads.broadOrders)))}
            ${detailFact('广告成交件数', factNum(ads.broadUnits))}
            ${detailFact('广告转化率（CR）', pct(ads.cr))}
            ${detailFact('直接订单', escapeHtml(formatNumber(ads.directOrders)))}
            ${detailFact('直接成交件数', factNum(ads.directUnits))}
            ${detailFact('直接转化率', pct(ads.directCr))}
            ${detailFact('直接单均成本', ads.costPerDirectOrder !== null && ads.costPerDirectOrder !== undefined ? formatPrice(ads.costPerDirectOrder, currency) : '—')}
            ${detailFact('直接 GMV', factMoney(ads.directGmv))}
            ${detailFact('ROAS', ads.roas !== null && ads.roas !== undefined ? escapeHtml(Number(ads.roas).toFixed(2)) : '—')}
            ${detailFact('直接 ROI', ads.directRoi !== null && ads.directRoi !== undefined ? escapeHtml(Number(ads.directRoi).toFixed(2)) : '—')}
          </div>
          <p class="content-meta product-detail-perf-note">来自官方广告接口的商品级近 7 天汇总（广告推广口径，不含自然流量）；曝光/点击/点击率/CPC/花费/转化率（广告订单÷点击）/单均成本/GMV/订单/成交件数/ROAS/直接 ROI 均按近 7 天合计现算；直接数据只统计直接归因。</p>
          ${(() => {
            const daily = Array.isArray(item.adsDaily) ? item.adsDaily : [];
            if (!daily.length) return '';
            return `<div class="product-detail-table-wrap"><table class="product-detail-sku-table">
              <thead><tr><th>日期</th><th class="num">曝光</th><th class="num">点击</th><th class="num">花费</th><th class="num">广告 GMV</th><th class="num">广告件数</th><th class="num">广告订单</th><th class="num">直接 GMV</th><th class="num">直接件数</th><th class="num">直接订单</th></tr></thead>
              <tbody>${daily.map(dp => `<tr>
                <td>${escapeHtml(dp.date || '—')}</td>
                <td class="num">${factNum(dp.impressions)}</td>
                <td class="num">${factNum(dp.clicks)}</td>
                <td class="num">${factMoney(dp.expense)}</td>
                <td class="num">${factMoney(dp.broadGmv)}</td>
                <td class="num">${factNum(dp.broadUnits)}</td>
                <td class="num">${factNum(dp.broadOrders)}</td>
                <td class="num">${factMoney(dp.directGmv)}</td>
                <td class="num">${factNum(dp.directUnits)}</td>
                <td class="num">${factNum(dp.directOrders)}</td>
              </tr>`).join('')}</tbody>
            </table></div>
            <p class="content-meta product-detail-perf-note">广告日趋势来自 shopee_ad_item_daily（逐日汇总，最近 ${daily.length} 天，最新在上）。</p>`;
          })()}
        </section>` : '';

    // 广告系列拆分 + 所属广告系列 + 推荐 ROI（官方广告接口已入库数据）
    const adCampaigns = Array.isArray(item.adsCampaigns) ? item.adsCampaigns : [];
    const adMembership = Array.isArray(item.adCampaignMembership) ? item.adCampaignMembership : [];
    const recRoi = item.recommendedRoi;
    const roiRange = recRoi && (recRoi.lower !== null || recRoi.upper !== null)
      ? `${recRoi.lower !== null && recRoi.lower !== undefined ? Number(recRoi.lower).toFixed(2) : '—'} ~ ${recRoi.upper !== null && recRoi.upper !== undefined ? Number(recRoi.upper).toFixed(2) : '—'}`
      : '—';
    const roiPercentiles = recRoi && (recRoi.lowerPercentile !== null || recRoi.exactPercentile !== null || recRoi.upperPercentile !== null)
      ? `${recRoi.lowerPercentile !== null && recRoi.lowerPercentile !== undefined ? escapeHtml(String(recRoi.lowerPercentile)) : '—'} / ${recRoi.exactPercentile !== null && recRoi.exactPercentile !== undefined ? escapeHtml(String(recRoi.exactPercentile)) : '—'} / ${recRoi.upperPercentile !== null && recRoi.upperPercentile !== undefined ? escapeHtml(String(recRoi.upperPercentile)) : '—'}`
      : '—';
    const adsCampaignSection = (adCampaigns.length || adMembership.length || recRoi) ? `
      <section class="product-detail-section">
        <h3>广告系列与推荐 ROI <span class="content-meta">官方广告接口</span></h3>
        ${recRoi ? `<div class="product-detail-facts">
          ${detailFact('推荐 ROI 目标（exact）', recRoi.exact !== null && recRoi.exact !== undefined ? escapeHtml(Number(recRoi.exact).toFixed(2)) : '—')}
          ${detailFact('推荐 ROI 区间（lower ~ upper）', escapeHtml(roiRange))}
          ${detailFact('分位（lower / exact / upper）', roiPercentiles)}
          ${detailFact('ROI 观测时间', recRoi.observedAt ? escapeHtml(recRoi.observedAt.replace('T', ' ').slice(0, 19)) : '—')}
        </div>` : ''}
        ${adCampaigns.length ? `
        <h4 class="content-meta product-detail-subtitle">按广告系列拆分（近 7 天）</h4>
        <div class="product-detail-table-wrap"><table class="product-detail-sku-table">
          <thead><tr><th>系列 ID</th><th>系列名</th><th>类型 / 版位</th><th class="num">曝光</th><th class="num">点击</th><th class="num">点击率</th><th class="num">CPC</th><th class="num">花费</th><th class="num">广告 GMV</th><th class="num">广告订单</th><th class="num">广告件数</th><th class="num">转化率</th><th class="num">ROAS</th><th class="num">直接 GMV</th><th class="num">直接订单</th><th class="num">直接件数</th><th class="num">直接 ROI</th><th>最近日期</th></tr></thead>
          <tbody>${adCampaigns.map(c => `<tr>
            <td>${escapeHtml(c.campaignId !== null && c.campaignId !== undefined ? String(c.campaignId) : '—')}</td>
            <td>${escapeHtml(c.adName || '—')}</td>
            <td>${escapeHtml(c.adType || '—')}${c.campaignPlacement ? ` <small class="content-sub">${escapeHtml(c.campaignPlacement)}</small>` : ''}</td>
            <td class="num">${factNum(c.impressions)}</td>
            <td class="num">${factNum(c.clicks)}</td>
            <td class="num">${pct(c.ctr)}</td>
            <td class="num">${c.cpc !== null && c.cpc !== undefined ? formatPrice(c.cpc, currency) : '—'}</td>
            <td class="num">${factMoney(c.expense)}</td>
            <td class="num">${factMoney(c.broadGmv)}</td>
            <td class="num">${factNum(c.broadOrders)}</td>
            <td class="num">${factNum(c.broadUnits)}</td>
            <td class="num">${pct(c.cr)}</td>
            <td class="num">${c.roas !== null && c.roas !== undefined ? escapeHtml(Number(c.roas).toFixed(2)) : '—'}</td>
            <td class="num">${factMoney(c.directGmv)}</td>
            <td class="num">${factNum(c.directOrders)}</td>
            <td class="num">${factNum(c.directUnits)}</td>
            <td class="num">${c.directRoi !== null && c.directRoi !== undefined ? escapeHtml(Number(c.directRoi).toFixed(2)) : '—'}</td>
            <td>${escapeHtml(c.latestDate || '—')}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : ''}
        ${adMembership.length ? `
        <h4 class="content-meta product-detail-subtitle">所属广告系列（成员关系最新状态）</h4>
        <div class="product-detail-table-wrap"><table class="product-detail-sku-table">
          <thead><tr><th>系列 ID</th><th>系列名</th><th>类型 / 版位</th><th>成员状态</th><th class="num">系列预算</th><th class="num">目标 ROAS</th><th>出价方式</th><th>系列状态</th><th>投放周期</th><th class="num">系列商品数</th><th>设置观测时间</th><th>最近日期</th></tr></thead>
          <tbody>${adMembership.map(m => `<tr>
            <td>${escapeHtml(m.campaignId !== null && m.campaignId !== undefined ? String(m.campaignId) : '—')}</td>
            <td>${escapeHtml(m.adName || '—')}</td>
            <td>${escapeHtml(m.adType || '—')}${m.campaignPlacement ? ` <small class="content-sub">${escapeHtml(m.campaignPlacement)}</small>` : ''}</td>
            <td>${escapeHtml(m.membershipState || '—')}</td>
            <td class="num">${m.campaignBudget !== null && m.campaignBudget !== undefined ? formatPrice(m.campaignBudget, currency) : '—'}</td>
            <td class="num">${m.targetRoas !== null && m.targetRoas !== undefined ? escapeHtml(String(m.targetRoas)) : '—'}</td>
            <td>${escapeHtml(m.biddingMethod || '—')}</td>
            <td>${escapeHtml(m.settingStatus || '—')}</td>
            <td>${m.durationStart || m.durationEnd ? `${formatTime(m.durationStart)} ~ ${formatTime(m.durationEnd)}` : '—'}</td>
            <td class="num">${factNum(m.settingItemCount)}</td>
            <td>${m.settingObservedAt ? escapeHtml(String(m.settingObservedAt).replace('T', ' ').slice(0, 19)) : '—'}</td>
            <td>${escapeHtml(m.eventDate || '—')}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : ''}
        <p class="content-meta product-detail-perf-note">广告系列拆分来自 shopee_ad_item_daily（按 campaign_id 近 7 天汇总，系列名/类型/版位取广告系列日报最新一条）；所属广告系列来自广告系列成员表（每个系列取最新日期状态），其中预算 / 目标 ROAS / 出价方式 / 系列状态 / 投放周期 / 系列商品数来自广告系列设置历史（shopee_ad_campaign_setting_history，每个系列取最新一条观测）；推荐 ROI 来自官方 adsRecommendedRoi 历史最新观测（lower/exact/upper 及分位）。</p>
      </section>` : '';

    // 全站推广（GMV Max，官方 API 数据）
    const gmv = item.gmvMax;
    const gmvPack = (tag, label, pack) => pack ? `
      ${detailFact(`全站推广${label}曝光`, factNum(pack.impressions))}
      ${detailFact(`全站推广${label}点击`, factNum(pack.clicks))}
      ${detailFact(`全站推广${label}点击率`, pct(pack.ctr))}
      ${detailFact(`全站推广${label}花费`, factMoney(pack.expense))}
      ${detailFact(`全站推广${label}订单`, factNum(pack.orders))}
      ${detailFact(`全站推广${label}转化率`, pct(pack.cvr))}
      ${detailFact(`全站推广${label}GMV`, factMoney(pack.gmv))}
      ${detailFact(`全站推广${label}ROAS`, pack.roas !== null && pack.roas !== undefined ? escapeHtml(Number(pack.roas).toFixed(2)) : '—')}
      ${detailFact(`全站推广${label}加购件数`, factNum(pack.addToCart))}
      ${detailFact(`全站推广${label}直接 GMV`, factMoney(pack.directGmv))}
      ${detailFact(`全站推广${label}直接 ROI`, pack.directRoi !== null && pack.directRoi !== undefined ? escapeHtml(Number(pack.directRoi).toFixed(2)) : '—')}` : '';
    // 全站推广商品表与 CPC 广告商品表逐行同源，仍照常展示（含来源 ROAS），并在说明里标注同源，避免被误当两套口径相加。
    const gmvSection = gmv && gmv.hasData ? `
      <section class="product-detail-section">
        <h3>全站推广（GMV Max） <span class="content-meta">官方 API · 最近 ${escapeHtml(gmv.latestDate || '—')}</span></h3>
        <div class="product-detail-facts">
          ${detailFact('全站推广来源 ROAS（source_roas）', gmv.sourceRoas !== null && gmv.sourceRoas !== undefined ? escapeHtml(Number(gmv.sourceRoas).toFixed(2)) : '—')}
          ${gmvPack('7d', '近7天', gmv.days7)}
          ${gmvPack('30d', '近30天', gmv.days30)}
        </div>
        ${(gmv.daily || []).length ? `<div class="product-detail-table-wrap"><table class="product-detail-sku-table">
          <thead><tr><th>日期</th><th class="num">曝光</th><th class="num">点击</th><th class="num">点击率</th><th class="num">花费</th><th class="num">订单</th><th class="num">转化率</th><th class="num">GMV</th><th class="num">ROAS</th><th class="num">直接 GMV</th><th class="num">直接 ROI</th><th class="num">加购件数</th></tr></thead>
          <tbody>${gmv.daily.map(d => `<tr>
            <td>${escapeHtml(d.date || '—')}</td>
            <td class="num">${factNum(d.impressions)}</td>
            <td class="num">${factNum(d.clicks)}</td>
            <td class="num">${pct(d.ctr)}</td>
            <td class="num">${factMoney(d.expense)}</td>
            <td class="num">${factNum(d.orders)}</td>
            <td class="num">${pct(d.cvr)}</td>
            <td class="num">${factMoney(d.gmv)}</td>
            <td class="num">${d.roas !== null && d.roas !== undefined ? escapeHtml(Number(d.roas).toFixed(2)) : '—'}</td>
            <td class="num">${factMoney(d.directGmv)}</td>
            <td class="num">${d.directRoi !== null && d.directRoi !== undefined ? escapeHtml(Number(d.directRoi).toFixed(2)) : '—'}</td>
            <td class="num">${factNum(d.addToCart)}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : ''}
        <p class="content-meta product-detail-perf-note">来自官方全站推广商品级日报（shopee_ad_promotion_item_daily，仅 SHOP_GMV_MAX 且 API 来源；逐日汇总最近 ${(gmv.daily || []).length} 天）。该表与 CPC 广告商品表（shopee_ad_item_daily）逐行同源，数值与上方「广告表现」一致，请勿相加；来源 ROAS 取自 shopee_ad_promotion_daily.source_roas。</p>
      </section>` : '';

    // 联盟公开计划（amsOpenCampaignAddedProduct 同步入库）
    const affCampaigns = Array.isArray(item.affiliateCampaigns) ? item.affiliateCampaigns : [];
    const affCampaignSection = affCampaigns.length ? `
      <section class="product-detail-section">
        <h3>联盟公开计划 <span class="content-meta">${affCampaigns.length} 个活动</span></h3>
        <div class="product-detail-table-wrap"><table class="product-detail-sku-table">
          <thead><tr><th>活动 ID</th><th>状态</th><th class="num">佣金率</th><th class="num">当日最高佣金率</th><th>开始时间</th><th>结束时间</th><th>待终止时间</th><th class="num">佣金保护期条目</th></tr></thead>
          <tbody>${affCampaigns.map(c => `<tr>
            <td>${escapeHtml(c.campaignId !== null && c.campaignId !== undefined ? String(c.campaignId) : '—')}</td>
            <td>${escapeHtml(c.campaignStatus || '—')}</td>
            <td class="num">${c.commissionRate !== null && c.commissionRate !== undefined ? `${escapeHtml(String(c.commissionRate))}%` : '—'}</td>
            <td class="num">${c.maxCommissionRateToday !== null && c.maxCommissionRateToday !== undefined ? `${escapeHtml(String(c.maxCommissionRateToday))}%` : '—'}</td>
            <td>${escapeHtml(c.periodStartTime || '—')}</td>
            <td>${escapeHtml(c.periodEndTime || '—')}</td>
            <td>${escapeHtml(c.pendingTerminatedTime || '—')}</td>
            <td class="num">${factNum((c.protectionList || []).length)}</td>
          </tr>`).join('')}</tbody>
        </table></div>
        <p class="content-meta product-detail-perf-note">来自官方联盟公开计划接口（amsOpenCampaignAddedProduct，shopee_affiliate_open_campaign_product）。</p>
      </section>` : '';

    // 规格级流量（卖家中心导出 VARIATION 行）
    const trafficVars = Array.isArray(item.trafficVariations) ? item.trafficVariations : [];
    const trafficVarSection = trafficVars.length ? `
      <section class="product-detail-section">
        <h3>规格级流量 <span class="content-meta">卖家中心导出 · ${trafficVars.length} 条规格行</span></h3>
        <div class="product-detail-table-wrap"><table class="product-detail-sku-table">
          <thead><tr><th>日期</th><th>SKU</th><th>父 SKU</th><th>规格 ID / 名称</th><th class="num">销量·确认</th><th class="num">件数·确认</th><th class="num">销量·下单</th><th class="num">件数·下单</th><th class="num">加购件数</th><th class="num">加购访客</th></tr></thead>
          <tbody>${trafficVars.map(v => `<tr>
            <td>${escapeHtml(v.date || '—')}</td>
            <td>${escapeHtml(v.sku || '—')}</td>
            <td>${escapeHtml(v.parentSku || '—')}</td>
            <td>${v.variationId ? `${escapeHtml(String(v.variationId))}` : '—'}${v.variationName ? ` <small class="content-sub">${escapeHtml(v.variationName)}</small>` : ''}</td>
            <td class="num">${factNum(v.salesConfirmed)}</td>
            <td class="num">${factNum(v.unitsConfirmed)}</td>
            <td class="num">${factNum(v.salesPlaced)}</td>
            <td class="num">${factNum(v.unitsPlaced)}</td>
            <td class="num">${factNum(v.addToCartUnits)}</td>
            <td class="num">${factNum(v.addToCartVisitors)}</td>
          </tr>`).join('')}</tbody>
        </table></div>
        <p class="content-meta product-detail-perf-note">来自卖家中心商品表现导出的规格行（row_kind=VARIATION）：界面显示确认口径与下单口径两套销量/销售额。</p>
      </section>` : '';

    // 联盟公开推广商品表现（shopee_affiliate_open_campaign_performance_daily）
    const openPerf = Array.isArray(item.affiliateOpenPerformance) ? item.affiliateOpenPerformance : [];
    const openPerfSection = openPerf.length ? `
      <section class="product-detail-section">
        <h3>联盟公开推广 · 商品表现 <span class="content-meta">最近 ${openPerf.length} 天</span></h3>
        <div class="product-detail-table-wrap"><table class="product-detail-sku-table">
          <thead><tr><th>日期</th><th class="num">达人/联盟客数</th><th class="num">成交件数</th><th class="num">销售额</th><th class="num">预估佣金</th></tr></thead>
          <tbody>${openPerf.map(r => `<tr>
            <td>${escapeHtml(r.date || '—')}</td>
            <td class="num">${factNum(r.affiliates)}</td>
            <td class="num">${factNum(r.itemSold)}</td>
            <td class="num">${factMoney(r.sales)}</td>
            <td class="num">${factMoney(r.estCommission)}</td>
          </tr>`).join('')}</tbody>
        </table></div>
        <p class="content-meta product-detail-perf-note">来自联盟公开推广商品级日报（shopee_affiliate_open_campaign_performance_daily，按商品逐日汇总）。</p>
      </section>` : '';

    // 联盟结算对账明细（shopee_affiliate_validation_report_item）
    const reconcile = Array.isArray(item.affiliateReconciliation) ? item.affiliateReconciliation : [];
    const reconcileSection = reconcile.length ? `
      <section class="product-detail-section">
        <h3>联盟结算对账明细 <span class="content-meta">最近 ${reconcile.length} 条</span></h3>
        <div class="product-detail-table-wrap"><table class="product-detail-sku-table">
          <thead><tr>
            <th>结算月</th><th>订单号 / 行号</th><th>下单 / 完成 / 转化时间</th><th>联盟客</th>
            <th>渠道 / 类型</th><th>订单状态</th><th>审核状态</th><th>买家状态</th><th>合作方</th>
            <th>规格</th><th>类目（L1/L2/L3）</th><th>促销 ID</th>
            <th class="num">单价</th><th class="num">件数</th><th class="num">成交额</th><th class="num">退款</th>
            <th class="num">品牌佣金</th><th class="num">达人佣金</th><th class="num">MCN 佣金</th><th class="num">服务费</th>
          </tr></thead>
          <tbody>${reconcile.map(r => `<tr>
            <td>${escapeHtml(r.validationMonth || '—')}</td>
            <td>${escapeHtml(r.orderSn || '—')}<small class="content-sub">${r.lineNo !== null && r.lineNo !== undefined ? `行 ${escapeHtml(String(r.lineNo))}` : ''}${r.validationId ? ` · 对账单 ${escapeHtml(r.validationId)}` : ''}</small></td>
            <td><small class="content-sub">下单 ${escapeHtml(r.placeOrderTime || '—')}<br>完成 ${escapeHtml(r.orderCompletedTime || '—')}<br>转化 ${escapeHtml(r.conversionCompletedTime || '—')}</small></td>
            <td>${escapeHtml(r.affiliateName || r.affiliateUsername || '—')}${r.affiliateUsername ? `<small class="content-sub">${escapeHtml(r.affiliateUsername)}</small>` : ''}</td>
            <td>${escapeHtml(r.channel || '—')}${r.orderType ? `<small class="content-sub">${escapeHtml(r.orderType)}</small>` : ''}</td>
            <td>${escapeHtml(r.orderStatus || '—')}</td>
            <td>${escapeHtml(r.verifiedStatus || '—')}</td>
            <td>${escapeHtml(r.buyerStatus || '—')}</td>
            <td>${escapeHtml(r.campaignPartner || '—')}</td>
            <td>${r.modelId ? `规格 ${escapeHtml(String(r.modelId))}` : '—'}</td>
            <td>${[r.l1CategoryId, r.l2CategoryId, r.l3CategoryId].some(v => v !== null && v !== undefined)
              ? [r.l1CategoryId, r.l2CategoryId, r.l3CategoryId].map(v => (v !== null && v !== undefined ? escapeHtml(String(v)) : '—')).join(' / ') : '—'}</td>
            <td>${r.promotionId ? escapeHtml(String(r.promotionId)) : '—'}</td>
            <td class="num">${factMoney(r.price)}</td>
            <td class="num">${factNum(r.qty)}</td>
            <td class="num">${factMoney(r.purchaseValue)}</td>
            <td class="num">${factMoney(r.refundAmount)}</td>
            <td class="num">${factMoney(r.brandCommission)}</td>
            <td class="num">${factMoney(r.affiliateCommission)}${r.affiliateCommissionRate ? `<small class="content-sub">${escapeHtml(r.affiliateCommissionRate)}</small>` : ''}</td>
            <td class="num">${factMoney(r.mcnCommission)}${r.mcnCommissionRate ? `<small class="content-sub">${escapeHtml(r.mcnCommissionRate)}</small>` : ''}</td>
            <td class="num">${factMoney(r.sellerServiceFee)}${r.sellerServiceFeeRate ? `<small class="content-sub">${escapeHtml(r.sellerServiceFeeRate)}</small>` : ''}</td>
          </tr>`).join('')}</tbody>
        </table></div>
        <p class="content-meta product-detail-perf-note">来自联盟结算对账报表（shopee_affiliate_validation_report_item，按结算月倒序最近 ${reconcile.length} 条）。</p>
      </section>` : '';

    // 广告分时表现（shopee_ad_campaign_hourly 经系列成员关系关联到本商品）
    const hourly = Array.isArray(item.campaignHourly) ? item.campaignHourly : [];
    const hourlySection = hourly.length ? `
      <section class="product-detail-section">
        <h3>广告分时表现 <span class="content-meta">所属系列 · 近 7 天 · 最近 ${hourly.length} 个小时段</span></h3>
        <div class="product-detail-table-wrap"><table class="product-detail-sku-table">
          <thead><tr><th>日期</th><th class="num">小时</th><th class="num">系列数</th><th class="num">曝光</th><th class="num">点击</th><th class="num">点击率</th><th class="num">花费</th><th class="num">广告 GMV</th><th class="num">广告订单</th><th class="num">广告件数</th><th class="num">转化率</th><th class="num">ROAS</th><th class="num">直接 GMV</th><th class="num">直接 ROI</th></tr></thead>
          <tbody>${hourly.map(h => `<tr>
            <td>${escapeHtml(h.date || '—')}</td>
            <td class="num">${h.hour !== null && h.hour !== undefined ? `${escapeHtml(String(h.hour))}:00` : '—'}</td>
            <td class="num">${factNum(h.campaignCount)}</td>
            <td class="num">${factNum(h.impressions)}</td>
            <td class="num">${factNum(h.clicks)}</td>
            <td class="num">${pct(h.ctr)}</td>
            <td class="num">${factMoney(h.expense)}</td>
            <td class="num">${factMoney(h.broadGmv)}</td>
            <td class="num">${factNum(h.broadOrders)}</td>
            <td class="num">${factNum(h.broadUnits)}</td>
            <td class="num">${pct(h.cr)}</td>
            <td class="num">${h.roas !== null && h.roas !== undefined ? escapeHtml(Number(h.roas).toFixed(2)) : '—'}</td>
            <td class="num">${factMoney(h.directGmv)}</td>
            <td class="num">${h.directRoi !== null && h.directRoi !== undefined ? escapeHtml(Number(h.directRoi).toFixed(2)) : '—'}</td>
          </tr>`).join('')}</tbody>
        </table></div>
        <p class="content-meta product-detail-perf-note">来自广告系列分时表（shopee_ad_campaign_hourly），按该商品所属广告系列（成员表）逐小时汇总；同一系列覆盖多个商品时，该时段指标属于系列整体。</p>
      </section>` : '';

    // 全站推广删除/移出记录（shopee_ad_gms_deleted_items）
    const gmsDeleted = Array.isArray(item.gmsDeleted) ? item.gmsDeleted : [];
    const gmsDeletedSection = gmsDeleted.length ? `
      <section class="product-detail-section">
        <h3>全站推广删除记录 <span class="content-meta">${gmsDeleted.length} 条</span></h3>
        <div class="product-detail-table-wrap"><table class="product-detail-sku-table">
          <thead><tr><th>活动 ID</th><th>首次记录时间</th></tr></thead>
          <tbody>${gmsDeleted.map(r => `<tr>
            <td>${r.campaignId !== null && r.campaignId !== undefined ? escapeHtml(String(r.campaignId)) : '—'}</td>
            <td>${escapeHtml(r.syncedAt ? String(r.syncedAt).replace('T', ' ').slice(0, 19) : '—')}</td>
          </tr>`).join('')}</tbody>
        </table></div>
        <p class="content-meta product-detail-perf-note">来自全站推广被删除商品清单（shopee_ad_gms_deleted_items）：该商品曾被从对应全站推广活动中删除/移出。</p>
      </section>` : '';

    // 折扣活动（官方 Discount 接口，进行中/待开始）
    const discounts = Array.isArray(item.discounts) ? item.discounts : [];
    const discountSection = discounts.length ? `
      <section class="product-detail-section">
        <h3>折扣活动 <span class="content-meta">${discounts.length} 条</span></h3>
        <div class="product-detail-table-wrap">
          <table class="product-detail-sku-table">
            <thead><tr><th>折扣名称</th><th>折扣 ID</th><th>规格</th><th>规格名</th><th>状态</th><th class="num">原价</th><th class="num">膨胀原价</th><th class="num">折后价</th><th class="num">膨胀折后价</th><th class="num">预留库存</th><th class="num">正常库存</th><th class="num">限购</th><th>开始</th><th>结束</th></tr></thead>
            <tbody>${discounts.map(d => `<tr>
              <td>${escapeHtml(d.discountName || '—')}${d.itemName ? `<small class="content-sub">${escapeHtml(d.itemName)}</small>` : ''}</td>
              <td>${escapeHtml(d.discountId || '—')}</td>
              <td>${d.modelId && Number(d.modelId) > 0 ? `规格 ${escapeHtml(String(d.modelId))}` : '默认'}</td>
              <td>${escapeHtml(d.modelName || '—')}</td>
              <td>${escapeHtml(d.status === 'ongoing' ? '进行中' : (d.status === 'upcoming' ? '未开始' : (d.status || '—')))}</td>
              <td class="num">${formatPrice(d.originalPrice, currency)}</td>
              <td class="num">${d.inflatedOriginalPrice !== null && d.inflatedOriginalPrice !== undefined ? formatPrice(d.inflatedOriginalPrice, currency) : '—'}</td>
              <td class="num">${formatPrice(d.promotionPrice, currency)}</td>
              <td class="num">${d.inflatedPromotionPrice !== null && d.inflatedPromotionPrice !== undefined ? formatPrice(d.inflatedPromotionPrice, currency) : '—'}</td>
              <td class="num">${factNum(d.promotionStock)}</td>
              <td class="num">${factNum(d.normalStock)}</td>
              <td class="num">${d.purchaseLimit !== null && d.purchaseLimit !== undefined && Number(d.purchaseLimit) > 0 ? factNum(d.purchaseLimit) : '—'}</td>
              <td>${formatTime(d.startTime)}</td>
              <td>${formatTime(d.endTime)}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
        <p class="content-meta product-detail-perf-note">来自官方折扣接口（get_discount_list / get_discount 的 item 列表）。</p>
      </section>` : '';

    // 可用优惠券（官方 Voucher 接口，商品关联的未过期券）
    const vouchers = Array.isArray(item.vouchers) ? item.vouchers : [];
    const VOUCHER_TYPE_LABELS = { 1: '店铺券', 2: '商品券' };
    const REWARD_TYPE_LABELS = { 1: '固定金额', 2: '百分比折扣', 3: '百分比折扣（带上限）' };
    const voucherSection = vouchers.length ? `
      <section class="product-detail-section">
        <h3>可用优惠券 <span class="content-meta">${vouchers.length} 张</span></h3>
        <div class="product-detail-table-wrap">
          <table class="product-detail-sku-table">
            <thead><tr><th>券 ID</th><th>券名称</th><th>券码</th><th>类型</th><th>优惠</th><th class="num">最高抵扣</th><th class="num">最低消费</th><th>展示渠道</th><th>用途码</th><th>开始时间</th><th>展示开始</th><th>结束时间</th><th>目标券</th><th class="num">适用商品数</th><th class="num">已用 / 总量</th></tr></thead>
            <tbody>${vouchers.map(v => {
              const benefit = v.percentage !== null && v.percentage !== undefined && Number(v.percentage) > 0
                ? `${escapeHtml(String(v.percentage))}%`
                : (v.discountAmount !== null && v.discountAmount !== undefined ? formatPrice(v.discountAmount, currency) : '—');
              const typeLabel = [
                VOUCHER_TYPE_LABELS[v.voucherType] || (v.voucherType ? `券类型 ${v.voucherType}` : '—'),
                REWARD_TYPE_LABELS[v.rewardType] || (v.rewardType ? `奖励 ${v.rewardType}` : '—'),
              ].join(' / ');
              const channels = Array.isArray(v.displayChannels) && v.displayChannels.length ? v.displayChannels.join(', ') : null;
              const purpose = [
                v.usecase !== null && v.usecase !== undefined ? `用途 ${v.usecase}` : null,
                v.voucherPurpose !== null && v.voucherPurpose !== undefined && Number(v.voucherPurpose) > 0 ? `目的 ${v.voucherPurpose}` : null,
              ].filter(Boolean).join(' / ') || '—';
              return `<tr>
              <td>${escapeHtml(v.voucherId || '—')}</td>
              <td>${escapeHtml(v.name || '—')}${v.isAdmin === true ? ' <span class="bound-tag api">平台券</span>' : ''}</td>
              <td>${escapeHtml(v.code || '—')}</td>
              <td>${escapeHtml(typeLabel)}</td>
              <td>${benefit}</td>
              <td class="num">${v.maxPrice !== null && v.maxPrice !== undefined && Number(v.maxPrice) > 0 ? formatPrice(v.maxPrice, currency) : '—'}</td>
              <td class="num">${formatPrice(v.minBasketPrice, currency)}</td>
              <td>${channels ? escapeHtml(channels) : '—'}</td>
              <td>${escapeHtml(purpose)}</td>
              <td>${formatTime(v.startTime)}</td>
              <td>${v.displayStartTime !== null && v.displayStartTime !== undefined && Number(v.displayStartTime) > 0 ? formatTime(v.displayStartTime) : '—'}</td>
              <td>${formatTime(v.endTime)}</td>
              <td>${v.targetVoucher !== null && v.targetVoucher !== undefined && Number(v.targetVoucher) > 0 ? escapeHtml(String(v.targetVoucher)) : '—'}</td>
              <td class="num">${v.itemCount !== null && v.itemCount !== undefined ? escapeHtml(formatNumber(v.itemCount)) : '—'}</td>
              <td class="num">${escapeHtml(formatNumber(v.currentUsage))} / ${escapeHtml(formatNumber(v.usageQuantity))}</td>
            </tr>`;
            }).join('')}</tbody>
          </table>
        </div>
        <p class="content-meta product-detail-perf-note">来自官方优惠券接口（get_voucher_list / get_voucher），仅列出未过期且关联该商品的券；类型 1=店铺券 2=商品券，奖励类型 1=固定金额 2=百分比折扣 3=百分比折扣（带上限）；展示渠道与用途/目的为平台返回的数字码（平台未提供文案映射）。</p>
      </section>` : '';

    // ★ 详情信息按类型分页签呈现：概览 / 经营表现 / 广告投放 / 营销活动 / 联盟推广 / 规格与内容 / 商品评价。
    //   某个页签下没有任何数据（例如该商品没投广告）时整页签隐藏；默认停在「概览」。
    const overviewSection = `
      <section class="product-detail-section">
        <h3>基本信息 <span class="content-meta">商品档案完整字段</span></h3>
        <div class="product-detail-facts product-detail-facts--basic">${facts}</div>
      </section>`;

    // 顶部只放经营决策最关心的指标；完整字段仍保留在概览页签，避免再次出现“信息丢失”。
    const ratingValue = item.ratings && item.ratings.ratingStar;
    const adsRoas = item.ads && item.ads.roas;
    const snapshotFacts = [
      detailFact('价格区间', escapeHtml(priceRange({ priceMin: item.priceMin, priceMax: item.priceMax, currency }))),
      detailFact('库存合计', escapeHtml(formatNumber(item.stockTotal))),
      detailFact('商品评分', isMissing(ratingValue) ? '—' : `★ ${escapeHtml(Number(ratingValue).toFixed(1))}`),
      detailFact('近7天销量', isMissing(item.performance && item.performance.orderUnits) ? '—' : escapeHtml(formatNumber(item.performance.orderUnits))),
      detailFact('广告 ROAS', isMissing(adsRoas) ? '—' : escapeHtml(Number(adsRoas).toFixed(2))),
      detailFact('规格数量', escapeHtml(formatNumber(models.length))),
    ].join('');
    const detailAlerts = [];
    if (Number(item.stockTotal) === 0 || models.some(model => Number(model.stock) === 0)) detailAlerts.push('<span class="pm-badge pm-badge--danger">P0 缺货</span>');
    if (!isMissing(ratingValue) && Number(ratingValue) > 0 && Number(ratingValue) < 4.2) detailAlerts.push('<span class="pm-badge pm-badge--warning">P1 低评分</span>');
    if (!isMissing(adsRoas) && Number(adsRoas) >= 0 && Number(adsRoas) < 1.2) detailAlerts.push('<span class="pm-badge pm-badge--warning">P1 低 ROAS</span>');
    if (item.deboost === true) detailAlerts.push('<span class="pm-badge pm-badge--notice">搜索降权</span>');
    const snapshot = `
      <div class="product-detail-snapshot">
        <div class="product-detail-snapshot-head">
          <div class="product-detail-snapshot-title">关键指标</div>
          <div class="product-detail-snapshot-meta">${statusPill(item.itemStatus)}${item.syncedAt ? ` · 同步于 ${escapeHtml(String(item.syncedAt).slice(0, 16).replace('T', ' '))}` : ''}</div>
        </div>
        <div class="product-detail-facts product-detail-facts--snapshot">${snapshotFacts}</div>
        <div class="product-detail-alerts">${detailAlerts.length ? detailAlerts.join('') : '<span class="pm-badge pm-badge--success">暂无显著异常</span>'}</div>
      </div>`;
    const marketingCount = promotions.length + discounts.length + vouchers.length;
    const specsCount = models.length;
    const reviewsCount = Number(detailComments.total) || 0;
    const detailTabs = [
      { id: 'overview', label: '概览', html: overviewSection },
      { id: 'performance', label: '经营表现', html: perfSection + perfExtraSection + trafficVarSection + perfDailySection },
      { id: 'ads', label: '广告投放', html: adsSection + adsCampaignSection + hourlySection + gmvSection + gmsDeletedSection },
      { id: 'marketing', label: '营销活动', count: marketingCount, html: promoSection + promotionsSection + discountSection + voucherSection },
      { id: 'affiliate', label: '联盟推广', html: affCampaignSection + openPerfSection + affiliateOrdersSection + reconcileSection },
      { id: 'specs', label: '规格与内容', count: specsCount, html: skuSection + wholesaleSection + attrSection + descSection + logisticSection },
      { id: 'reviews', label: '商品评价', count: reviewsCount, html: ratingSection },
    ].filter(tab => tab.html && tab.html.trim());
    // ★ 日文语境下商品详情的「概览」页签用「商品概要」，比泛称「概要」更符合 EC 页面用语。
    if (window.ShopeeI18n && typeof window.ShopeeI18n.locale === 'function' && window.ShopeeI18n.locale() === 'ja'
      && detailTabs[0] && detailTabs[0].id === 'overview') {
      detailTabs[0].label = '商品概要';
    }
    const activeTabId = detailTabs.some(tab => tab.id === detailActiveTab) ? detailActiveTab : detailTabs[0].id;
    detailActiveTab = activeTabId;
    const detailTabsNav = detailTabs.length > 1 ? `
      <div class="content-tabs product-detail-tabs" role="tablist">
        ${detailTabs.map(tab => `<button type="button" role="tab" class="content-tab${tab.id === activeTabId ? ' active' : ''}" aria-selected="${tab.id === activeTabId}" data-detail-tab="${tab.id}">${escapeHtml(tab.label)}${tab.count ? `<span class="product-detail-tab-count">${escapeHtml(formatNumber(tab.count))}</span>` : ''}</button>`).join('')}
      </div>` : '';
    detailTabHtml.clear();
    detailTabs.forEach(tab => detailTabHtml.set(tab.id, tab.html));
    const detailPanels = detailTabs.map(tab => `
      <div class="product-detail-tab-panel" role="tabpanel" data-detail-panel="${tab.id}"${tab.id === activeTabId ? '' : ' hidden'}>${tab.id === activeTabId ? tab.html : ''}</div>`).join('');

    body.innerHTML = `
      <div class="product-detail-overview-shell">
        ${gallery}
        ${snapshot}
      </div>
      ${detailTabsNav}
      <div class="product-detail-tab-panels">${detailPanels}</div>
      <p class="content-meta product-detail-foot">数据来自已入库的商品档案${item.syncedAt ? ` · 同步于 ${escapeHtml(String(item.syncedAt).slice(0, 16).replace('T', ' '))}` : ''} · 不实时调平台接口</p>
    `;
    if (window.ShopeeI18n && typeof window.ShopeeI18n.apply === 'function') window.ShopeeI18n.apply(body);
  }

  /** 取商品详情：内存缓存 + 同请求合并（并发点击只发一次），失败不写入缓存。 */
  function fetchItemDetail(shopId, itemId) {
    const key = `${shopId}:${itemId}`;
    const hit = detailCache.get(key);
    if (hit && Date.now() - hit.at < DETAIL_CACHE_TTL) return Promise.resolve(hit.data);
    if (detailInflight.has(key)) return detailInflight.get(key);
    const request = json(`/api/shopee-analytics/product-management/item-detail?shop_id=${encodeURIComponent(shopId)}&item_id=${encodeURIComponent(itemId)}`)
      .then(data => {
        detailCache.set(key, { at: Date.now(), data });
        if (detailCache.size > DETAIL_CACHE_MAX) detailCache.delete(detailCache.keys().next().value);
        return data;
      })
      .finally(() => { detailInflight.delete(key); });
    detailInflight.set(key, request);
    return request;
  }

  function prefetchItemDetail(shopId, itemId) {
    if (!shopId || !itemId) return;
    fetchItemDetail(shopId, itemId).catch(() => {});
  }

  let detailControlsBound = false;
  function bindDetailControls() {
    if (detailControlsBound) return;
    detailControlsBound = true;
    document.addEventListener('pointerover', event => {
      const trigger = event.target && event.target.closest ? event.target.closest('[data-product-detail]') : null;
      if (!trigger) return;
      const [shopId, itemId] = String(trigger.dataset.productDetail || '').split(':');
      if (shopId && itemId) prefetchItemDetail(shopId, itemId);
    });
    document.addEventListener('focusin', event => {
      const trigger = event.target && event.target.closest ? event.target.closest('[data-product-detail]') : null;
      if (!trigger) return;
      const [shopId, itemId] = String(trigger.dataset.productDetail || '').split(':');
      if (shopId && itemId) prefetchItemDetail(shopId, itemId);
    });
    document.addEventListener('click', event => {
      const detailTab = event.target.closest('[data-detail-tab]');
      if (detailTab) {
        const tabId = detailTab.dataset.detailTab;
        if (!tabId) return;
        detailActiveTab = tabId;
        document.querySelectorAll('[data-detail-tab]').forEach(btn => {
          const on = btn === detailTab;
          btn.classList.toggle('active', on);
          btn.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        document.querySelectorAll('[data-detail-panel]').forEach(panel => {
          const on = panel.dataset.detailPanel === tabId;
          if (on && !panel.childNodes.length && detailTabHtml.has(tabId)) {
            panel.innerHTML = detailTabHtml.get(tabId);
            if (window.ShopeeI18n && typeof window.ShopeeI18n.apply === 'function') window.ShopeeI18n.apply(panel);
          }
          panel.hidden = !on;
        });
        const detailPanels = document.querySelector('.product-detail-tab-panels');
        if (detailPanels) detailPanels.scrollTop = 0;
        return;
      }
      const commentPageBtn = event.target.closest('[data-comment-page]');
      if (commentPageBtn) {
        if (commentPageBtn.disabled) return;
        const targetPage = Number(commentPageBtn.dataset.commentPage);
        if (Number.isInteger(targetPage)) loadCommentPage(targetPage).catch(() => {});
        return;
      }
      const thumb = event.target.closest('[data-detail-index]');
      if (thumb) {
        const idx = Number(thumb.dataset.detailIndex);
        if (Number.isInteger(idx)) setDetailImage(idx);
        return;
      }
      const step = event.target.closest('[data-detail-step]');
      if (step) {
        const delta = Number(step.dataset.detailStep);
        if (Number.isInteger(delta)) stepDetailImage(delta);
      }
    });
    const detailModal = document.getElementById('productDetailModal');
    const detailClose = document.getElementById('productDetailCloseBtn');
    if (detailClose) detailClose.addEventListener('click', closeProductDetail);
    if (detailModal) detailModal.addEventListener('click', event => { if (event.target === detailModal) closeProductDetail(); });
    document.addEventListener('keydown', event => {
      const node = document.getElementById('productDetailModal');
      if (!node || node.classList.contains('hidden')) return;
      if (event.key === 'Escape') { closeProductDetail(); return; }
      if (event.key === 'ArrowLeft') { event.preventDefault(); stepDetailImage(-1); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); stepDetailImage(1); }
    });
  }

  async function openProductDetail(shopId, itemId, initialTab) {
    bindDetailControls();
    // ★ 「展开 SKU」等入口可指定初始页签（如 specs），打开后直接落在该页签；
    //   普通入口（商品标题 / 详情按钮）则回到「概览」，避免沿用上次的页签位置。
    detailActiveTab = initialTab || 'overview';
    const modal = document.getElementById('productDetailModal');
    if (!modal) return;
    const body = document.getElementById('productDetailBody');
    const title = document.getElementById('productDetailTitle');
    const sub = document.getElementById('productDetailSub');
    if (title) title.textContent = '商品详情';
    if (sub) sub.textContent = '';
    if (body) body.innerHTML = '<p class="content-meta">加载中…</p>';
    modal.classList.remove('hidden');
    modal.dataset.shopId = String(shopId);
    modal.dataset.itemId = String(itemId);
    const seq = ++detailSeq;
    try {
      const data = await fetchItemDetail(shopId, itemId);
      if (seq !== detailSeq || modal.classList.contains('hidden')) return;
      renderProductDetail(data);
    } catch (error) {
      if (seq !== detailSeq) return;
      if (body) {
        body.innerHTML = `<p class="content-meta">详情加载失败：${escapeHtml((error && error.message) || '未知错误')}</p>`;
      }
    }
  }

  function closeProductDetail() {
    const modal = document.getElementById('productDetailModal');
    if (modal) modal.classList.add('hidden');
  }

  // 新版四 Tab 工作台复用这里的完整详情渲染器；旧列表代码不再挂载，避免两套产品页逻辑冲突。
  window.ShopeeProductDetail = { open: openProductDetail, close: closeProductDetail };
  return;

  function renderPageInfo() {
    const info = document.querySelector('#productsPageInfo');
    if (!info) return;
    const pages = Math.max(1, Math.ceil((total || 0) / pageSize));
    info.textContent = `第 ${page} / ${pages} 页 · 共 ${formatNumber(total)} 个商品`;
  }

  /** 类目下拉：后端已返回 categories（带商品数），归集同名类目后填充。保留当前选中值。 */
  function renderCategoryOptions(data) {
    const select = document.querySelector('#productsCategoryFilter');
    if (!select) return;
    const categories = Array.isArray(data.categories) ? data.categories : [];
    const byId = new Map();
    for (const cat of categories) {
      const id = cat.categoryId;
      if (id === null || id === undefined) continue;
      const prev = byId.get(String(id));
      const name = cat.categoryName || `类目 ${id}`;
      if (prev) prev.count += Number(cat.itemCount || 0);
      else byId.set(String(id), { id, name, count: Number(cat.itemCount || 0) });
    }
    const kept = select.value;
    const options = ['<option value="">全部类目</option>']
      .concat(Array.from(byId.values())
        .sort((a, b) => b.count - a.count)
        .map(cat => `<option value="${escapeHtml(cat.id)}">${escapeHtml(cat.name)}（${cat.count}）</option>`));
    select.innerHTML = options.join('');
    // 原选中类目若还在列表里就恢复，否则回到「全部」并回第一页重取。
    if (kept && Array.from(byId.keys()).includes(String(kept))) {
      select.value = kept;
    } else if (kept) {
      select.value = '';
      page = 1;
      load().catch(() => {});
    }
  }

  function render(data) {
    current = data || current;
    total = Number((current && current.total) || 0);
    renderSummary((current && current.summary) || {});
    renderNotice(current || {});
    renderCategoryOptions(current || {});
    renderItems(current || {});
    renderShops(current || {});
    renderPageInfo();
  }

  function readFilters() {
    const params = new URLSearchParams();
    const country = document.querySelector('#countryFilter');
    const brand = document.querySelector('#brandFilter');
    const shop = document.querySelector('#shopSelect');
    if (country && country.value) params.set('country', country.value);
    if (brand && brand.value) params.set('brand', brand.value);
    if (shop && shop.value) params.set('shop_id', shop.value);
    const status = document.querySelector('#productsStatusFilter');
    if (status && status.value) params.set('status', status.value);
    const category = document.querySelector('#productsCategoryFilter');
    if (category && category.value) params.set('category_id', category.value);
    const search = document.querySelector('#productsSearch');
    if (search && search.value.trim()) params.set('q', search.value.trim());
    if (sortBy) params.set('sort_by', sortBy);
    if (sortDir) params.set('sort_dir', sortDir);
    params.set('limit', String(pageSize));
    params.set('offset', String((page - 1) * pageSize));
    return params;
  }

  /** 切换筛选时的轻量加载态：把表体盖住，避免用户盯着旧数据以为没生效。 */
  function showLoading(on) {
    const body = document.querySelector('#productsBody');
    if (!body) return;
    if (on) {
      body.dataset.loading = '1';
      body.setAttribute('aria-busy', 'true');
    } else {
      delete body.dataset.loading;
      body.removeAttribute('aria-busy');
    }
  }

  /** CSV 单元格转义：引号翻倍，含逗号/引号/换行的用双引号包起来。 */
  function csvCell(value) {
    const s = String(value == null ? '' : value);
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  }

  /**
   * 导出 CSV：调后端 /export 拿【当前筛选下全量】数据，在浏览器里拼 CSV。
   * ★ 后端有 5000 行上限，截断时明确提示，不假装导全了。
   */
  async function exportCsv() {
    toast('正在导出…');
    try {
      const params = readFilters();
      params.delete('limit');
      params.delete('offset');
      const data = await json(`/api/shopee-analytics/product-management/export?${params.toString()}`);
      const rows = Array.isArray(data.rows) ? data.rows : [];
      if (!rows.length) {
        toast('当前筛选下没有商品可导出', 'error');
        return;
      }
      const header = [
        '国家', '店铺ID', '商品ID', '商品名', 'SKU', '状态', '类目', '规格数', '价格最低', '价格最高', '币种', '库存合计', '缺货SKU数', '同步时间',
        '评分', '评价数', '评价来源',
        '近7天销量（件）', '近7天订单数', '销售额·AMS', '联盟销量（件）', '联盟订单数', '联盟点击', '联盟 ROI', '联盟预估佣金', '联盟买家数', '联盟新买家',
        '联盟多周期', '联盟周期区间', '联盟周期销售额', '联盟周期订单', '联盟周期点击', '联盟周期佣金', '联盟周期 ROI', '联盟周期买家', '联盟周期新买家',
        '官方累计销量', '官方累计浏览量', '官方累计点赞',
        '卖家中心销量（件）', '卖家中心销售额', '卖家中心订单数', '卖家中心买家数',
        '卖家中心销量·下单（件）', '卖家中心销售额·下单', '卖家中心买家数·下单',
        '卖家中心销量·确认（件）', '卖家中心销售额·确认', '卖家中心买家数·确认',
        '曝光量', '卖家中心点击数', 'CTR', '访客数', '浏览量', '加购件数', '加购率', '转化率', '加购访客数',
        '独立曝光量', '独立点击量', '搜索点击', '跳失访客', '跳失率', '卖家中心点赞数',
        '广告曝光', '广告点击', '广告点击率', '广告花费', '广告 GMV', '广告订单', '广告件数', '广告直接 GMV', '广告直接订单', '广告直接件数', '广告 ROAS', '广告直接 ROI', '广告最近日期',
        '规格明细',
      ];
      const plain = v => (v === null || v === undefined ? '' : v);
      const lines = [header.map(csvCell).join(',')];
      for (const row of rows) {
        // 国家口径与页面一致：优先中文国名，退回国家代码；不编造。
        const shop = shopOf(row.shopId);
        const country = (shop && (shop.countryName || shop.countryCode)) || '';
        const perf = row.performance || {};
        const rating = row.ratings || {};
        const ads = row.ads || {};
        const amsPeriod = row.amsPeriod || {};
        const modelText = (Array.isArray(row.models) ? row.models : [])
          .map(model => `${model.modelName || model.modelId || ''} | 价 ${plain(model.currentPrice)} | 库存 ${plain(model.stock)}`)
          .join('; ');
        lines.push([
          country, row.shopId, row.itemId, row.itemName, row.itemSku, row.itemStatus,
          row.categoryName, row.skuCount, row.priceMin, row.priceMax,
          row.currency, row.stockTotal, row.outOfStockSkuCount,
          row.syncedAt ? String(row.syncedAt).slice(0, 19).replace('T', ' ') : '',
          plain(rating.ratingStar), plain(rating.ratingCount), plain(rating.source),
          plain(perf.orderUnits), plain(perf.orderCount), plain(perf.amsSales), plain(perf.itemsSold), plain(perf.orders),
          plain(perf.amsClicks), plain(perf.roi), plain(perf.estCommission), plain(perf.totalBuyers), plain(perf.newBuyers),
          plain(amsPeriod.periodType === 'Last7d' ? '近7天' : (amsPeriod.periodType === 'Last30d' ? '近30天' : '')), plain(amsPeriod.dateRange), plain(amsPeriod.sales), plain(amsPeriod.orders),
          plain(amsPeriod.clicks), plain(amsPeriod.commission), plain(amsPeriod.roi), plain(amsPeriod.totalBuyers), plain(amsPeriod.newBuyers),
          plain(perf.officialSale), plain(perf.officialViews), plain(perf.officialLikes),
          plain(perf.trafficUnits), plain(perf.trafficSales), plain(perf.trafficOrders), plain(perf.trafficBuyers),
          plain(perf.trafficUnitsPlaced), plain(perf.trafficSalesPlaced), plain(perf.trafficBuyersPlaced),
          plain(perf.trafficUnitsConfirmed), plain(perf.trafficSalesConfirmed), plain(perf.trafficBuyersConfirmed),
          plain(perf.impressions), plain(perf.trafficClicks), plain(perf.ctr), plain(perf.visitors), plain(perf.pageViews),
          plain(perf.addToCart), plain(perf.addToCartRate), plain(perf.conversionRate), plain(perf.addToCartVisitors),
          plain(perf.uniqueImpressions), plain(perf.uniqueClicks), plain(perf.searchClicks),
          plain(perf.bounceVisitors), plain(perf.bounceRate), plain(perf.likes),
          plain(ads.impressions), plain(ads.clicks), plain(ads.ctr), plain(ads.expense), plain(ads.broadGmv),
          plain(ads.broadOrders), plain(ads.broadUnits), plain(ads.directGmv), plain(ads.directOrders), plain(ads.directUnits),
          plain(ads.roas), plain(ads.directRoi), plain(ads.latestDate),
          modelText,
        ].map(csvCell).join(','));
      }
      const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `商品清单-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      const truncated = data.truncated ? `（注意：超过 5000 行上限，已截断，共 ${data.total} 条）` : '';
      toast(`已导出 ${rows.length} 条商品${truncated}`);
    } catch (error) {
      toast(`导出失败：${(error && error.message) || '未知错误'}`, 'error');
    }
  }

  async function load() {
    showLoading(true);
    try {
      const params = readFilters();
      const data = await json(`/api/shopee-analytics/product-management?${params.toString()}`);
      render(data);
      showLoading(false);
      // ★ 顶部筛选（国家/品牌/店铺/状态/类目/搜索）变化时，已访问的折扣页签同步刷新。
      if (discountLoaded) {
        discountPage = 1;
        loadDiscounts().catch(() => {});
      }
    } catch (error) {
      showLoading(false);
      toast(`商品加载失败：${(error && error.message) || '未知错误'}`, 'error');
      throw error;
    }
  }

  function bind() {
    const search = document.querySelector('#productsSearch');
    if (search && !search.dataset.bound) {
      search.dataset.bound = '1';
      let timer = 0;
      search.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => { page = 1; load().catch(() => {}); }, 260);
      });
    }
    const status = document.querySelector('#productsStatusFilter');
    if (status && !status.dataset.bound) {
      status.dataset.bound = '1';
      status.addEventListener('change', () => { page = 1; load().catch(() => {}); });
    }
    const refresh = document.querySelector('#productsRefreshBtn');
    if (refresh && !refresh.dataset.bound) {
      refresh.dataset.bound = '1';
      refresh.addEventListener('click', () => { load().catch(() => {}); });
    }
    const prev = document.querySelector('#productsPrevBtn');
    if (prev && !prev.dataset.bound) {
      prev.dataset.bound = '1';
      prev.addEventListener('click', () => {
        if (page <= 1) return;
        page -= 1;
        load().catch(() => {});
      });
    }
    const next = document.querySelector('#productsNextBtn');
    if (next && !next.dataset.bound) {
      next.dataset.bound = '1';
      next.addEventListener('click', () => {
        const pages = Math.max(1, Math.ceil((total || 0) / pageSize));
        if (page >= pages) return;
        page += 1;
        load().catch(() => {});
      });
    }
    // ★ 子 SKU 价格浮层：点页面任何空白处（或按 Esc）就收起 ——
    //   否则浮层会一直挂在表格上挡住下一行。点浮层内部/自己那行「N 个规格价格」不收。
    if (!document.documentElement.dataset.skuPriceDismissBound) {
      document.documentElement.dataset.skuPriceDismissBound = '1';
      document.addEventListener('click', event => {
        document.querySelectorAll('details.sku-prices[open]').forEach(node => {
          if (!node.contains(event.target)) node.removeAttribute('open');
        });
      });
      document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        document.querySelectorAll('details.sku-prices[open]').forEach(node => node.removeAttribute('open'));
      });
    }
    // 商品详情弹窗：点商品标题打开；关闭按钮 / 点遮罩 / Esc 收起；点缩略图换主图。
    if (!detailBound) {
      detailBound = true;
      // ★ 悬停 / 聚焦商品标题即预取详情，点击时直接命中内存缓存；预取失败静默忽略，点击仍会重试。
      const prefetchFromEvent = event => {
        const trigger = event.target && event.target.closest ? event.target.closest('[data-product-detail]') : null;
        if (!trigger) return;
        const [shopId, itemId] = String(trigger.dataset.productDetail || '').split(':');
        if (shopId && itemId) prefetchItemDetail(shopId, itemId);
      };
      document.addEventListener('pointerover', prefetchFromEvent);
      document.addEventListener('focusin', prefetchFromEvent);
      document.addEventListener('click', event => {
        const trigger = event.target.closest('[data-product-detail]');
        if (trigger) {
          event.preventDefault();
          const [shopId, itemId] = String(trigger.dataset.productDetail || '').split(':');
          if (shopId && itemId) openProductDetail(shopId, itemId);
          return;
        }
        const detailTab = event.target.closest('[data-detail-tab]');
        if (detailTab) {
          const tabId = detailTab.dataset.detailTab;
          if (!tabId) return;
          detailActiveTab = tabId;
          document.querySelectorAll('[data-detail-tab]').forEach(btn => {
            const on = btn === detailTab;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-selected', on ? 'true' : 'false');
          });
          document.querySelectorAll('[data-detail-panel]').forEach(panel => {
            const on = panel.dataset.detailPanel === tabId;
            // ★ 懒渲染：首次切到该页签时才把 HTML 注入 DOM。
            if (on && !panel.childNodes.length && detailTabHtml.has(tabId)) {
              panel.innerHTML = detailTabHtml.get(tabId);
            }
            panel.hidden = !on;
          });
          const detailPanels = document.querySelector('.product-detail-tab-panels');
          if (detailPanels) detailPanels.scrollTop = 0;
          return;
        }
        const commentPageBtn = event.target.closest('[data-comment-page]');
        if (commentPageBtn) {
          if (commentPageBtn.disabled) return;
          const targetPage = Number(commentPageBtn.dataset.commentPage);
          if (Number.isInteger(targetPage)) loadCommentPage(targetPage).catch(() => {});
          return;
        }
        const thumb = event.target.closest('[data-detail-index]');
        if (thumb) {
          const idx = Number(thumb.dataset.detailIndex);
          if (Number.isInteger(idx)) setDetailImage(idx);
          return;
        }
        const step = event.target.closest('[data-detail-step]');
        if (step) {
          const delta = Number(step.dataset.detailStep);
          if (Number.isInteger(delta)) stepDetailImage(delta);
        }
      });
      const detailModal = document.getElementById('productDetailModal');
      const detailClose = document.getElementById('productDetailCloseBtn');
      if (detailClose) detailClose.addEventListener('click', closeProductDetail);
      if (detailModal) {
        detailModal.addEventListener('click', event => {
          if (event.target === detailModal) closeProductDetail();
        });
      }
      document.addEventListener('keydown', event => {
        const node = document.getElementById('productDetailModal');
        if (!node || node.classList.contains('hidden')) return;
        if (event.key === 'Escape') { closeProductDetail(); return; }
        if (event.key === 'ArrowLeft') { event.preventDefault(); stepDetailImage(-1); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); stepDetailImage(1); }
      });
    }
    document.querySelectorAll('[data-products-tab]').forEach(button => {
      if (button.dataset.bound) return;
      button.dataset.bound = '1';
      button.addEventListener('click', () => {
        const tab = button.dataset.productsTab;
        document.querySelectorAll('[data-products-tab]').forEach(other => {
          const active = other === button;
          other.classList.toggle('active', active);
          other.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        document.querySelectorAll('[data-products-panel]').forEach(panel => {
          panel.classList.toggle('hidden', panel.dataset.productsPanel !== tab);
        });
        // ★ 切到「风险诊断」时按需拉取（只在首次或显式重诊断时请求，避免每次切页都打接口）。
        if (tab === 'risks' && !risksLoaded) loadRisks();
        // ★ 切到「折扣活动」时按需加载一次；之后随顶部筛选或状态下拉刷新。
        if (tab === 'discounts' && !discountLoaded) loadDiscounts();
      });
    });

    // 折扣活动：状态筛选、刷新、翻页。
    const discountState = document.querySelector('#productsDiscountStateFilter');
    if (discountState && !discountState.dataset.bound) {
      discountState.dataset.bound = '1';
      discountState.addEventListener('change', () => {
        discountPage = 1;
        loadDiscounts().catch(() => {});
      });
    }
    const discountRefresh = document.querySelector('#productsDiscountRefreshBtn');
    if (discountRefresh && !discountRefresh.dataset.bound) {
      discountRefresh.dataset.bound = '1';
      discountRefresh.addEventListener('click', () => loadDiscounts().catch(() => {}));
    }
    const discountPrev = document.querySelector('#productsDiscountPrev');
    if (discountPrev && !discountPrev.dataset.bound) {
      discountPrev.dataset.bound = '1';
      discountPrev.addEventListener('click', () => {
        if (discountPage <= 1) return;
        discountPage -= 1;
        loadDiscounts().catch(() => {});
      });
    }
    const discountNext = document.querySelector('#productsDiscountNext');
    if (discountNext && !discountNext.dataset.bound) {
      discountNext.dataset.bound = '1';
      discountNext.addEventListener('click', () => {
        const pages = Math.max(1, Math.ceil((discountTotal || 0) / DISCOUNT_PAGE_SIZE));
        if (discountPage >= pages) return;
        discountPage += 1;
        loadDiscounts().catch(() => {});
      });
    }

    // 类目筛选：切换后回第一页重取。
    const category = document.querySelector('#productsCategoryFilter');
    if (category && !category.dataset.bound) {
      category.dataset.bound = '1';
      category.addEventListener('change', () => { page = 1; load().catch(() => {}); });
    }

    // 导出 CSV：当前筛选下的全量商品。
    const exportBtn = document.querySelector('#productsExportBtn');
    if (exportBtn && !exportBtn.dataset.bound) {
      exportBtn.dataset.bound = '1';
      exportBtn.addEventListener('click', () => { exportCsv().catch(() => {}); });
    }

    // 表头排序：点击在 升序→降序→取消 之间循环，回第一页重取（服务端全量排序）。
    const head = document.querySelector('#productsHead');
    if (head && !head.dataset.bound) {
      head.dataset.bound = '1';
      head.addEventListener('click', event => {
        const btn = event.target.closest('[data-sort-by]');
        if (!btn) return;
        const col = btn.dataset.sortBy;
        if (sortBy === col) {
          if (sortDir === 'asc') sortDir = 'desc';
          else if (sortDir === 'desc') { sortBy = ''; sortDir = ''; }
          else sortDir = 'asc';
        } else {
          sortBy = col;
          sortDir = 'asc';
        }
        page = 1;
        load().catch(() => {});
      });
    }

    // 每页条数：复用全系统通用的 page-size-ui（10/20/50），切换后回第一页。
    const pageSizeHost = document.querySelector('#productsPageSize');
    if (pageSizeHost && !pageSizeHost.dataset.bound && window.PageSize?.mount) {
      pageSizeHost.dataset.bound = '1';
      window.PageSize.mount('#productsPageSize', pageSize, next => {
        const n = Number(next);
        if (!window.PageSize.isAllowed(n) || n === pageSize) return;
        pageSize = n;
        page = 1;
        load().catch(() => {});
      });
    }

    // 风险诊断：重诊断按钮 + 阈值变更（变更后手动点重诊断，避免改一次打一次接口）。
    const riskRefresh = document.querySelector('#productsRiskRefreshBtn');
    if (riskRefresh && !riskRefresh.dataset.bound) {
      riskRefresh.dataset.bound = '1';
      riskRefresh.addEventListener('click', () => { loadRisks().catch(() => {}); });
    }
  }

  window.ShopeeProductManagement = {
    load,
    render,
    bind,
  };
})();
