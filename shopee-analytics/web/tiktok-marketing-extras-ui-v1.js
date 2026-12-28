'use strict';

/**
 * TikTok Marketing API 全量数据展示（广告诊断页内的扩展面板）。
 * ============================================================================================
 * 只读展示 /tiktok/marketing/extras 返回的数据；不推导经营口径，不编造缺失字段。
 * 每个数据集按广告账户分组，保留平台原始 JSON 供核对。
 */
(function () {
  const API = '/api/shopee-analytics';

  /** 21 项整合报表指标中文名（与后端 INTEGRATED_METRICS 同源）。 */
  const METRIC_LABELS = Object.freeze({
    spend: '花费', impressions: '曝光', clicks: '点击', ctr: 'CTR', cpc: 'CPC', cpm: 'CPM',
    reach: '触达', frequency: '频次', conversion: '转化数', cost_per_conversion: '单次转化成本',
    conversion_rate: '转化率', total_purchase_value: '总购买价值', video_play_actions: '视频播放',
    video_watched_2s: '视频≥2s', video_watched_6s: '视频≥6s', likes: '点赞',
    comments: '评论', shares: '分享', follows: '关注', profile_visits: '主页访问', live_views: '直播观看',
  });

  /** 各元数据分区的优先列（其余字段进「全部字段」折叠）。 */
  const DATASET_FIELDS = Object.freeze({
    stores: ['store_id', 'store_name', 'store_code', 'store_status', 'store_role', 'is_gmv_max_available', 'is_owner_bc', 'store_authorized_bc_id', 'targeting_region_codes'],
    store_products: ['store_id', 'title', 'category', 'currency', 'min_price', 'max_price', 'quantity', 'status', 'historical_sales', 'item_group_id', 'update_time'],
    adgroups: ['adgroup_id', 'adgroup_name', 'campaign_id', 'campaign_name', 'operation_status', 'secondary_status', 'budget', 'bid_type', 'bid_price', 'optimization_goal', 'placements', 'location_ids', 'gender', 'create_time', 'modify_time'],
    ads: ['ad_id', 'ad_name', 'adgroup_id', 'adgroup_name', 'campaign_id', 'campaign_name', 'operation_status', 'secondary_status', 'video_id', 'image_ids', 'ad_text', 'identity_type', 'identity_id', 'tiktok_item_id', 'create_time'],
    identities: ['identity_id', 'identity_type', 'display_name', 'username', 'available_status', 'identity_authorized_bc_id', 'can_pull_video', 'can_use_live_ads', 'can_manage_message', 'ads_only_mode'],
    advertiser_list: ['advertiser_id', 'advertiser_name'],
    assets: ['asset_type', 'video_id', 'image_id', 'title', 'duration', 'create_time', 'status'],
    video_performance: ['stat_time_day', 'video_play_actions', 'video_watched_2s', 'video_watched_6s', 'likes', 'comments', 'shares'],
  });

  const DATASET_LABELS = Object.freeze({
    stores: 'GMV Max 绑定店铺',
    store_products: 'GMV Max 可投商品',
    adgroups: '广告组结构与定向',
    ads: '广告创意明细',
    identities: '身份 / 主页',
    advertiser_list: '授权广告账户清单',
    assets: '素材库',
    video_performance: '视频表现',
    integrated_adgroup_daily: '广告组级整合报表',
    integrated_ad_daily: '广告级整合报表',
    audience_daily: '受众画像报表',
  });

  const REPORT_DATASETS = ['integrated_adgroup_daily', 'integrated_ad_daily', 'audience_daily'];
  const MAX_RENDER_ROWS = 200;

  const TABS = Object.freeze([
    { key: 'overview', label: '同步概览' },
    { key: 'raw_fields', label: '账户/计划原始字段' },
    ...Object.entries(DATASET_LABELS).map(([key, label]) => ({ key, label })),
  ]);

  let currentData = null;
  let currentTab = 'overview';
  let loading = false;

  function esc(value) {
    if (value === null || value === undefined) return '—';
    return String(value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmt(value) {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'boolean') return value ? '是' : '否';
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value.toLocaleString('zh-CN', { maximumFractionDigits: 4 });
    }
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  function jsonPretty(value) {
    try { return JSON.stringify(value, null, 2); }
    catch { return String(value); }
  }

  function rawDetails(value, summary = '原始响应') {
    if (!value) return '';
    return `<details class="tk-mkt-raw"><summary>${esc(summary)}</summary><pre>${esc(jsonPretty(value))}</pre></details>`;
  }

  function notice(kind, title, text) {
    const host = document.querySelector('#tiktokMarketingExtrasNotice');
    if (!host) return;
    if (!title) { host.innerHTML = ''; host.classList.add('hidden'); return; }
    host.innerHTML = `<div class="tiktok-notice ${kind || ''}"><strong>${esc(title)}</strong><span>${esc(text || '')}</span></div>`;
    host.classList.remove('hidden');
  }

  function tableHtml(headers, rows, emptyText) {
    const head = headers.map(label => `<th scope="col">${esc(label)}</th>`).join('');
    const body = rows.length
      ? rows.join('')
      : `<tr><td colspan="${Math.max(headers.length, 1)}" class="empty">${esc(emptyText || '没有数据。')}</td></tr>`;
    return '<div class="tk-mkt-table-wrap" tabindex="0" role="region" aria-label="横向滚动查看表格">'
      + `<table class="tiktok-table tk-mkt-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function groupByAdvertiser(rows) {
    const map = new Map();
    for (const row of rows) {
      const id = String(row.advertiser_id || '未知账户');
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(row);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }

  function advertiserNameOf(id) {
    const data = currentData || {};
    const found = (data.rawFields?.advertisers || []).find(row => String(row.advertiser_id) === String(id));
    return found && found.name ? `${found.name} · ${id}` : String(id);
  }

  function renderTabs() {
    const host = document.querySelector('#tiktokMarketingExtrasTabs');
    if (!host) return;
    const data = currentData || {};
    const extras = data.extras || [];
    const reports = data.reports || [];
    const countOf = (key) => REPORT_DATASETS.includes(key)
      ? reports.filter(row => row.dataset === key).length
      : extras.filter(row => row.dataset === key).length;
    host.innerHTML = TABS.map(tab => {
      const count = tab.key === 'overview' || tab.key === 'raw_fields' ? null : countOf(tab.key);
      const badge = count === null ? '' : `<span class="tk-mkt-tab-count">${count}</span>`;
      return `<button type="button" class="tk-mkt-tab ${tab.key === currentTab ? 'active' : ''}" data-tk-mkt-tab="${esc(tab.key)}">${esc(tab.label)}${badge}</button>`;
    }).join('');
    host.querySelectorAll('[data-tk-mkt-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        currentTab = btn.getAttribute('data-tk-mkt-tab');
        renderTabs();
        renderBody();
      });
    });
  }

  function renderOverview() {
    const data = currentData || {};
    const statusRows = data.status || [];
    const datasets = data.datasets || [];
    const latestByDataset = new Map();
    for (const row of statusRows) {
      const key = `${row.advertiser_id}|${row.dataset}`;
      if (!latestByDataset.has(key)) latestByDataset.set(key, row);
    }
    const cards = datasets.map(dataset => {
      const items = statusRows.filter(row => row.dataset === dataset);
      const okCount = items.filter(row => row.ok).length;
      const totalRows = items.reduce((sum, row) => sum + Number(row.row_count || 0), 0);
      const failures = items.filter(row => !row.ok);
      const tone = !items.length ? 'muted' : (failures.length === items.length ? 'error' : (failures.length ? 'warn' : 'ok'));
      const detail = failures.length
        ? failures.map(row => `${advertiserNameOf(row.advertiser_id)}：${row.code ? `[${row.code}] ` : ''}${row.message || '同步失败'}`).join('；')
        : (items.length ? `${okCount}/${items.length} 个广告账户成功` : '尚未同步');
      return `<article class="tk-mkt-card ${tone}">
        <div class="tk-mkt-card-head"><strong>${esc(DATASET_LABELS[dataset] || dataset)}</strong><span class="tk-oa-chip ${tone === 'ok' ? 'ok' : (tone === 'muted' ? 'muted' : 'warn')}">${totalRows} 行</span></div>
        <p>${esc(detail)}</p>
        <code>${esc(dataset)}</code>
      </article>`;
    }).join('');
    const limitNote = '<div class="tiktok-notice warn"><strong>当前授权下受限的平台能力（不伪造数据）</strong>'
      + '<span>Spark Ads 授权帖子 /tt_video/list/ 返回 40001（广告账户未授予该端点权限，需在 Business Center 补授权）；'
      + 'CATALOG / PLAYABLE_MATERIAL 报表需要特定商品目录/可玩素材维度，当前账户无对应数据。</span></div>';
    return `<div class="tk-mkt-cards">${cards}</div>${limitNote}`;
  }

  function renderRawFields() {
    const data = currentData || {};
    const advertisers = data.rawFields?.advertisers || [];
    const campaigns = data.rawFields?.campaigns || [];
    const collectKeys = (rows) => [...new Set(rows.flatMap(row => Object.keys(row.raw_json || {})))].sort();

    const advKeys = collectKeys(advertisers);
    const advHeaders = ['广告账户 ID', '名称', ...advKeys, '原始响应'];
    const advRows = advertisers.map(row => {
      const raw = row.raw_json || {};
      return '<tr>' + [row.advertiser_id, row.name].map(v => `<td>${esc(fmt(v))}</td>`).join('')
        + advKeys.map(key => `<td>${esc(fmt(raw[key]))}</td>`).join('')
        + `<td>${rawDetails(raw, '原始字段')}</td></tr>`;
    });

    const campKeys = collectKeys(campaigns);
    const campHeaders = ['广告账户 ID', '计划 ID', '计划名称', ...campKeys, '原始响应'];
    const campRows = campaigns.map(row => {
      const raw = row.raw_json || {};
      return '<tr>' + [row.advertiser_id, row.campaign_id, row.campaign_name].map(v => `<td>${esc(fmt(v))}</td>`).join('')
        + campKeys.map(key => `<td>${esc(fmt(raw[key]))}</td>`).join('')
        + `<td>${rawDetails(raw, '原始字段')}</td></tr>`;
    });

    return '<div class="tk-mkt-sub">广告账户全量原始字段（/advertiser/info/）</div>'
      + tableHtml(advHeaders, advRows, '暂无广告账户原始字段，请先同步广告数据。')
      + '<div class="tk-mkt-sub">广告计划全量原始字段（/campaign/get/）</div>'
      + tableHtml(campHeaders, campRows, '暂无计划原始字段，请先同步广告数据。');
  }

  function renderExtrasDataset(key) {
    const rows = (currentData?.extras || []).filter(row => row.dataset === key);
    const groups = groupByAdvertiser(rows);
    if (!groups.length) {
      return `<div class="tiktok-notice warn"><strong>${esc(DATASET_LABELS[key] || key)} 暂无数据。</strong>`
        + '<span>点击右上角「同步扩展数据」从 TikTok Marketing API 拉取；若平台返回权限错误，上方同步概览会显示原因。</span></div>';
    }
    const preferred = DATASET_FIELDS[key] || [];
    return groups.map(([advertiserId, items]) => {
      const keys = [...new Set([...preferred, ...items.flatMap(item => Object.keys(item.payload || {}))])];
      const headers = ['广告账户', ...keys, '原始响应'];
      const body = items.map(item => {
        const payload = item.payload || {};
        return `<tr><td>${esc(advertiserNameOf(advertiserId))}</td>`
          + keys.map(k => `<td>${esc(fmt(payload[k]))}</td>`).join('')
          + `<td>${rawDetails(item.raw_json || payload, '原始字段')}</td></tr>`;
      });
      return `<div class="tk-mkt-sub">${esc(advertiserNameOf(advertiserId))} · ${items.length} 条</div>`
        + tableHtml(headers, body, '无数据');
    }).join('');
  }

  function renderReportDataset(key) {
    const rows = (currentData?.reports || []).filter(row => row.dataset === key);
    const groups = groupByAdvertiser(rows);
    if (!groups.length) {
      return `<div class="tiktok-notice warn"><strong>${esc(DATASET_LABELS[key] || key)} 暂无数据。</strong>`
        + '<span>点击右上角「同步扩展数据」拉取；报表区间与页面日期筛选一致，单次最大 30 天分窗。</span></div>';
    }
    const metricKeys = Object.keys(METRIC_LABELS);
    return groups.map(([advertiserId, items]) => {
      const dimKeys = [...new Set(items.flatMap(item => Object.keys(item.dimensions || {})))].sort();
      const headers = ['日期', '广告账户', ...dimKeys, ...metricKeys.map(k => METRIC_LABELS[k]), '原始响应'];
      const sliced = items.slice(0, MAX_RENDER_ROWS);
      const body = sliced.map(item => {
        const dims = item.dimensions || {};
        const metrics = item.metrics || {};
        return `<tr><td>${esc(fmt(item.event_date))}</td><td>${esc(advertiserNameOf(advertiserId))}</td>`
          + dimKeys.map(k => `<td>${esc(fmt(dims[k]))}</td>`).join('')
          + metricKeys.map(k => `<td>${esc(fmt(metrics[k]))}</td>`).join('')
          + `<td>${rawDetails(item.raw_json, '原始响应')}</td></tr>`;
      });
      const more = items.length > sliced.length
        ? `<div class="tk-mkt-hint">共 ${items.length} 行，当前展示前 ${sliced.length} 行；导出 CSV 可获取全部行。</div>` : '';
      return `<div class="tk-mkt-sub">${esc(advertiserNameOf(advertiserId))} · ${items.length} 行</div>`
        + tableHtml(headers, body, '无数据') + more;
    }).join('');
  }

  function renderBody() {
    const host = document.querySelector('#tiktokMarketingExtrasBody');
    if (!host) return;
    if (loading) { host.innerHTML = '<div class="tiktok-notice">读取 Marketing 扩展数据中…</div>'; return; }
    if (!currentData) { host.innerHTML = '<div class="tiktok-notice warn">尚未加载数据，请点「同步扩展数据」或重新进入页面。</div>'; return; }
    if (currentTab === 'overview') host.innerHTML = renderOverview();
    else if (currentTab === 'raw_fields') host.innerHTML = renderRawFields();
    else if (REPORT_DATASETS.includes(currentTab)) host.innerHTML = renderReportDataset(currentTab);
    else host.innerHTML = renderExtrasDataset(currentTab);
  }

  function renderMeta() {
    const host = document.querySelector('#tiktokMarketingExtrasMeta');
    if (!host || !currentData) return;
    const statusRows = currentData.status || [];
    const ok = statusRows.filter(row => row.ok).length;
    const failed = statusRows.length - ok;
    host.textContent = `最近生成 ${new Date(currentData.generatedAt).toLocaleString('zh-CN', { hour12: false })}`
      + ` · 数据集状态 ${ok} 成功 / ${failed} 失败`
      + ` · 广告账户 ${(currentData.rawFields?.advertisers || []).length}`;
  }

  function currentParams() {
    const params = new URLSearchParams();
    const start = document.querySelector('#globalStartDate')?.value || document.querySelector('#tiktokStartDate')?.value || '';
    const end = document.querySelector('#globalEndDate')?.value || document.querySelector('#tiktokEndDate')?.value || '';
    if (start) params.set('start_date', start);
    if (end) params.set('end_date', end);
    return params;
  }

  async function load() {
    loading = true;
    renderBody();
    try {
      const params = currentParams();
      const response = await fetch(`${API}/tiktok/marketing/extras?${params}`, { credentials: 'same-origin' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || `读取失败（HTTP ${response.status}）`);
      currentData = payload;
      notice('', '', '');
    } catch (error) {
      notice('error', '读取 Marketing 扩展数据失败。', error.message || '请检查超级管理员权限或稍后重试。');
    } finally {
      loading = false;
      renderTabs();
      renderBody();
      renderMeta();
    }
  }

  async function sync() {
    const button = document.querySelector('#tiktokMarketingExtrasSyncBtn');
    if (button) { button.disabled = true; button.textContent = '同步中…'; }
    try {
      const body = {};
      const start = document.querySelector('#globalStartDate')?.value || document.querySelector('#tiktokStartDate')?.value || '';
      const end = document.querySelector('#globalEndDate')?.value || document.querySelector('#tiktokEndDate')?.value || '';
      if (start) body.start_date = start;
      if (end) body.end_date = end;
      const response = await fetch(`${API}/tiktok/marketing/sync`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || `同步失败（HTTP ${response.status}）`);
      const extras = payload.extras || {};
      notice('', 'Marketing 扩展数据同步完成。',
        `写入 ${extras.written || 0} 行扩展数据，${extras.failedCount || 0} 个数据集受限；详细原因见「同步概览」。`);
      await load();
      // 主报表也随同一接口刷新了，顺带更新上方诊断与全量广告数据，避免同页新旧不一致。
      window.loadTikTokAdsDiagnosis?.();
    } catch (error) {
      notice('error', '同步 Marketing 扩展数据失败。', error.message || '请检查超级管理员权限或网络。');
    } finally {
      if (button) { button.disabled = false; button.textContent = '同步扩展数据'; }
    }
  }

  function exportCsv() {
    const data = currentData || {};
    let headers = [];
    let rows = [];
    if (currentTab === 'overview') {
      headers = ['数据集', '广告账户', '成功', '行数', '错误码', '错误原因'];
      rows = (data.status || []).map(row => [DATASET_LABELS[row.dataset] || row.dataset, row.advertiser_id, row.ok ? '是' : '否', row.row_count, row.code || '', row.message || '']);
    } else if (currentTab === 'raw_fields') {
      const advertisers = data.rawFields?.advertisers || [];
      headers = ['广告账户 ID', '账户名称', '原始全字段 JSON'];
      rows = advertisers.map(row => [row.advertiser_id, row.name || '', jsonPretty(row.raw_json || {})]);
    } else if (REPORT_DATASETS.includes(currentTab)) {
      headers = ['广告账户', '日期', '维度', '指标'];
      rows = (data.reports || []).filter(row => row.dataset === currentTab)
        .map(row => [row.advertiser_id, row.event_date, jsonPretty(row.dimensions || {}), jsonPretty(row.metrics || {})]);
    } else {
      headers = ['广告账户', '数据集', '条目 ID', '原始全字段 JSON'];
      rows = (data.extras || []).filter(row => row.dataset === currentTab)
        .map(row => [row.advertiser_id, row.dataset, row.item_id, jsonPretty(row.payload || {})]);
    }
    const cell = v => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`;
    const csv = '\uFEFF' + [headers.map(cell).join(','), ...rows.map(row => row.map(cell).join(','))].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tiktok-marketing-${currentTab}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function init() {
    document.querySelector('#tiktokMarketingExtrasSyncBtn')?.addEventListener('click', sync);
    document.querySelector('#tiktokMarketingExtrasExportBtn')?.addEventListener('click', exportCsv);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.TikTokMarketingExtrasUI = { load, sync, exportCsv, renderTabs, renderBody, getCurrentTab: () => currentTab, setCurrentTab: (tab) => { currentTab = tab; } };
})();
