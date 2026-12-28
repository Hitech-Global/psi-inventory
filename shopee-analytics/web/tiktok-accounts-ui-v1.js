'use strict';

/**
 * TikTok Accounts API（自有账号）全量数据面板。
 *
 * 展示：
 *  1. 账号档案 + 粉丝/流量日趋势（/business/get/ 40 字段，按已授权 scope 裁剪请求）
 *  2. 作品明细（/business/video/list/ 34 字段，游标自动翻页、指定作品、仅广告帖）
 *  3. 评论与回复（/business/comment/list/、/business/comment/reply/list/，需 comment.list）
 *  4. 字段与权限对照（9 个 scope、40 + 34 字段与评论端点的授权状态）
 *
 * 只请求当前 token 已授权的字段，缺失权限在界面上如实标注，不伪造数据。
 */
(() => {
  const BASE = '/api/shopee-analytics';
  const MAX_VIDEO_PAGES = 5;
  const WRAP_KEYS = ['data', 'comments', 'replies', 'comment_list', 'videos', 'items'];

  const state = {
    status: null,
    catalog: null,
    openId: '',
    tab: 'profile',
    startDate: '',
    endDate: '',
    profile: { data: null, loading: false, error: '', loaded: false },
    videos: { rows: [], loading: false, error: '', truncated: false, loaded: false, videoIds: '', adPostOnly: false },
    comments: { videoId: '', rows: [], loading: false, error: '', loaded: false, hasMore: false, cursor: null, includeReplies: true, sortField: '' },
    replies: { commentId: '', rows: [], loading: false, error: '' },
  };

  const COMMENT_LABELS = {
    comment_id: '评论ID', id: '评论ID', video_id: '作品ID', item_id: '作品ID',
    user_id: '用户ID', username: '用户名', unique_id: '用户名', display_name: '昵称',
    text: '评论内容', create_time: '时间', likes: '点赞', reply_count: '回复数',
    replies: '回复', parent_comment_id: '父评论ID', owner: '作者本人', status: '状态',
    is_author_liked: '作者点赞', pinned: '置顶', hidden: '已隐藏',
  };

  function $(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
  }
  async function json(url) {
    const res = await fetch(url);
    if (!res.ok) {
      let detail = `${res.status} ${res.statusText}`;
      try { const body = await res.json(); detail = body.message || body.error || detail; } catch { /* keep status text */ }
      throw new Error(detail);
    }
    return res.json();
  }
  function numText(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return String(value ?? '-');
    return n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  }
  function ts(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return value == null || value === '' ? '-' : String(value);
    const ms = n > 1e12 ? n : n * 1000;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toISOString().replace('T', ' ').slice(0, 16);
  }
  function dateStr(date) {
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }
  function defaultRange(days) {
    const end = new Date();
    const start = new Date(end.getTime() - (days - 1) * 86400000);
    return { start: dateStr(start), end: dateStr(end) };
  }
  function pickList(payload) {
    if (Array.isArray(payload)) return payload;
    if (!payload || typeof payload !== 'object') return [];
    for (const key of WRAP_KEYS) {
      if (Array.isArray(payload[key])) return payload[key];
      if (payload[key] && typeof payload[key] === 'object') {
        for (const inner of WRAP_KEYS) {
          if (Array.isArray(payload[key][inner])) return payload[key][inner];
        }
      }
    }
    return [];
  }
  function isScopeError(message) {
    return /40130|scope required|did not authorize the scope/i.test(String(message || ''));
  }
  function isAdminBlocked(message) {
    return /SUPER_ADMIN_REQUIRED|Super admin required/i.test(String(message || ''));
  }

  function accountOf(openId) {
    return (state.status && state.status.accounts || []).find(item => item.openId === openId) || null;
  }
  function infoOf(openId) {
    if (state.catalog && Array.isArray(state.catalog.accounts)) {
      const found = state.catalog.accounts.find(item => item.openId === openId);
      if (found) return found;
    }
    return null;
  }
  function fieldMeta(kind) {
    if (!state.catalog) return [];
    return kind === 'business' ? state.catalog.businessFields || [] : state.catalog.videoFields || [];
  }
  function fieldLabel(kind, key) {
    const found = fieldMeta(kind).find(item => item.key === key);
    return found ? found.label : key;
  }
  function scopeLabel(key) {
    const found = ((state.catalog && state.catalog.scopes) || []).find(item => item.key === key);
    return found ? found.label : key;
  }
  function missingFieldChips(kind, keys) {
    if (!keys || !keys.length) return '';
    const meta = fieldMeta(kind);
    return keys.map(key => {
      const field = meta.find(item => item.key === key);
      const scope = field ? field.scope : '';
      return `<span class="tk-acct-chip is-missing" title="需补 scope：${esc(scope)}">${esc(field ? field.label : key)}</span>`;
    }).join('');
  }
  function goAuthorize() {
    const conn = window.ShopeePlatformConnections;
    if (conn && typeof conn.open === 'function') {
      conn.open();
      try { if (typeof conn.showTab === 'function') conn.showTab('tiktok'); } catch { /* ignore */ }
      return;
    }
    window.location.href = '/?panel=connections';
  }

  function buildQuery(params) {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value === undefined || value === null || value === '') return;
      qs.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
    });
    return qs.toString();
  }

  // ---------- 账号 / 目录加载 ----------

  async function render(payload) {
    const el = $('tiktokOpenApiAccounts');
    if (!el) return;
    if (payload !== undefined) state.status = payload;
    if (!state.status) {
      try { state.status = await json(`${BASE}/tiktok/account/status`); }
      catch (error) { state.status = { accounts: [], error: error.message }; }
    }
    const accounts = (state.status && state.status.accounts) || [];
    const head = '<h3>Accounts API · 自有账号全量数据</h3>';
    if (!accounts.length) {
      el.innerHTML = head + '<p class="tk-oa-hint">尚未授权自有账号，或账号列表为空（可在「平台接入 › TikTok」新增授权）。</p>';
      return;
    }
    if (!state.openId || !accounts.some(item => item.openId === state.openId)) state.openId = accounts[0].openId;
    if (!state.startDate) {
      const range = defaultRange(30);
      state.startDate = range.start;
      state.endDate = range.end;
    }
    try {
      if (!state.catalog) state.catalog = await json(`${BASE}/tiktok/account/catalog`);
    } catch (error) {
      state.catalog = state.catalog || null;
    }
    el.innerHTML = shellHtml(accounts) + '<div id="tiktokAccountsBody" class="tk-acct-body"></div>';
    bindShell();
    updateScopeSummary();
    await renderTab();
  }

  function shellHtml(accounts) {
    const options = accounts.map(account => {
      const label = account.displayName || account.openId;
      return `<option value="${esc(account.openId)}"${account.openId === state.openId ? ' selected' : ''}>${esc(label)}</option>`;
    }).join('');
    const tabs = [
      { key: 'profile', label: '账号档案与日趋势' },
      { key: 'videos', label: '作品明细' },
      { key: 'comments', label: '评论明细' },
      { key: 'catalog', label: '字段与权限对照' },
    ].map(tab => `<button type="button" class="tk-acct-tab${state.tab === tab.key ? ' is-active' : ''}" data-acct-tab="${tab.key}">${esc(tab.label)}</button>`).join('');
    return `<div class="tk-acct-head">
        <div>
          <h3>Accounts API · 自有账号全量数据</h3>
          <p class="tk-oa-hint">只读取已授权自有账号的公开数据；字段按当前 token 的 scope 裁剪请求，缺失权限逐项标注。</p>
        </div>
        <div class="tk-acct-head-actions">
          <label class="tk-acct-select">账号 <select id="tiktokAccountsSelect">${options}</select></label>
          <button type="button" class="tk-mini-btn is-primary" id="tiktokAccountsAuthBtn">去补授权 / 重新授权</button>
        </div>
      </div>
      <div id="tiktokAccountsScopeLine" class="tk-acct-scope-line"></div>
      <div class="tk-acct-tabs" role="tablist">${tabs}</div>`;
  }

  function bindShell() {
    $('tiktokAccountsSelect')?.addEventListener('change', (event) => {
      state.openId = event.target.value;
      resetAccountData();
      updateScopeSummary();
      renderTab();
    });
    $('tiktokAccountsAuthBtn')?.addEventListener('click', goAuthorize);
    document.querySelectorAll('#tiktokOpenApiAccounts [data-acct-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.acctTab;
        document.querySelectorAll('#tiktokOpenApiAccounts [data-acct-tab]').forEach(other => {
          other.classList.toggle('is-active', other.dataset.acctTab === state.tab);
        });
        renderTab();
      });
    });
  }

  function resetAccountData() {
    state.profile = { data: null, loading: false, error: '', loaded: false };
    state.videos = { rows: [], loading: false, error: '', truncated: false, loaded: false, videoIds: '', adPostOnly: false };
    state.comments = { videoId: '', rows: [], loading: false, error: '', loaded: false, hasMore: false, cursor: null, includeReplies: true, sortField: '' };
    state.replies = { commentId: '', rows: [], loading: false, error: '' };
  }

  function updateScopeSummary() {
    const el = $('tiktokAccountsScopeLine');
    if (!el) return;
    const info = infoOf(state.openId);
    const account = accountOf(state.openId) || {};
    const scopes = (info && info.grantedScopes) || account.scopes || [];
    const missing = (info && info.missingScopes) || [];
    const chips = ((state.catalog && state.catalog.scopes) || []).map(def => {
      const granted = scopes.includes(def.key);
      return `<span class="tk-acct-chip ${granted ? 'is-granted' : 'is-missing'}" title="${esc(def.key)} · ${esc(def.impact)}">${granted ? '✓' : '✕'} ${esc(def.label)}</span>`;
    }).join('');
    el.innerHTML = chips
      + (missing.length ? `<span class="tk-acct-scope-tip">缺失 ${esc(missing.join(', '))}：对应字段暂不可取，补授权后自动出现</span>` : '<span class="tk-acct-scope-tip is-ok">权限完整</span>');
  }

  function noticeHtml(kind, text) {
    return `<div class="tk-acct-notice ${esc(kind)}">${text}</div>`;
  }
  function scopeErrorHtml(message, scopeHint) {
    return noticeHtml('warn',
      `<strong>平台返回 40130：当前授权缺少所需权限。</strong>${scopeHint ? `<span>需补 scope：<code>${esc(scopeHint)}</code>；在 TikTok 开发者门户勾选后重新授权即可。</span>` : ''}`
      + `<span class="tk-acct-err-msg">${esc(String(message).slice(0, 220))}</span>`);
  }

  // ---------- Tab 分发 ----------

  async function renderTab() {
    const body = $('tiktokAccountsBody');
    if (!body) return;
    if (state.tab === 'profile') await renderProfile();
    else if (state.tab === 'videos') await renderVideos();
    else if (state.tab === 'comments') await renderComments();
    else renderCatalogTab();
  }

  // ---------- 1. 账号档案与日趋势 ----------

  async function loadProfile() {
    state.profile.loading = true;
    state.profile.error = '';
    renderProfile();
    try {
      const info = infoOf(state.openId);
      const fields = info && info.grantedBusinessFields && info.grantedBusinessFields.length
        ? info.grantedBusinessFields : undefined;
      const hasTrend = !info || (info.grantedBusinessFields || []).some(key => {
        const meta = fieldMeta('business').find(item => item.key === key);
        return meta && meta.scope === 'user.insights';
      });
      const qs = buildQuery({
        open_id: state.openId,
        fields,
        start_date: hasTrend ? state.startDate : undefined,
        end_date: hasTrend ? state.endDate : undefined,
      });
      const data = await json(`${BASE}/tiktok/account/insights?${qs}`);
      state.profile.data = data;
      state.profile.loaded = true;
    } catch (error) {
      state.profile.error = error.message;
    } finally {
      state.profile.loading = false;
    }
    renderProfile();
  }

  async function renderProfile() {
    const body = $('tiktokAccountsBody');
    if (!body || state.tab !== 'profile') return;
    const info = infoOf(state.openId);
    const toolbar = `<div class="tk-acct-toolbar">
        <label>开始日期 <input type="date" id="tiktokAcctStart" value="${esc(state.startDate)}"></label>
        <label>结束日期 <input type="date" id="tiktokAcctEnd" value="${esc(state.endDate)}"></label>
        <button type="button" class="tk-mini-btn is-primary" id="tiktokAcctQueryBtn">${state.profile.loading ? '读取中…' : '查询'}</button>
        <button type="button" class="tk-mini-btn" id="tiktokAcctExportBtn">导出 CSV</button>
        <span class="tk-oa-hint">日趋势最多可查近 60 天；缺少 user.insights 时仅返回档案字段。</span>
      </div>`;
    if (!state.profile.loaded && !state.profile.loading && !state.profile.error) {
      body.innerHTML = toolbar + '<div class="tk-acct-empty">读取中…</div>';
      // 首次进入自动拉取
      setTimeout(() => { if (!state.profile.loading && !state.profile.loaded) loadProfile(); }, 0);
      return;
    }
    const parts = [toolbar];
    if (state.profile.error) {
      parts.push(isScopeError(state.profile.error)
        ? scopeErrorHtml(state.profile.error, 'user.info.stats / user.insights')
        : isAdminBlocked(state.profile.error)
          ? noticeHtml('warn', '仅超级管理员可读取 Accounts API 数据，请使用超管账号登录。')
          : noticeHtml('error', esc(state.profile.error)));
    }
    const data = state.profile.data || {};
    if (state.profile.loaded) {
      const meta = fieldMeta('business');
      const byGroup = (group) => meta.filter(item => item.group === group);
      const profileFields = byGroup('profile');
      const statFields = byGroup('stats');
      parts.push('<div class="tk-acct-section-title">账号档案</div>');
      parts.push('<div class="tk-acct-cards">' + profileFields.map(field => {
        const granted = !info || info.grantedBusinessFields.includes(field.key);
        const value = data[field.key];
        if (!granted || value === undefined || value === null || value === '') {
          return `<div class="tk-acct-card is-muted"><em>${esc(field.label)}</em><strong>—</strong><span class="tk-acct-card-scope">${granted ? '平台未返回' : '需补 ' + esc(field.scope)}</span></div>`;
        }
        let display;
        if (field.key === 'profile_image') {
          display = `<a href="${esc(value)}" target="_blank" rel="noopener"><img src="${esc(value)}" alt="头像" class="tk-acct-avatar"></a>`;
        } else if (field.key === 'profile_deep_link' || field.key === 'username') {
          display = `<a href="${esc(field.key === 'username' ? 'https://www.tiktok.com/@' + value : value)}" target="_blank" rel="noopener">${esc(String(value).slice(0, 40))}</a>`;
        } else if (field.key === 'is_verified' || field.key === 'is_business_account' || field.key === 'has_advanced_access') {
          display = value ? '是' : '否';
        } else {
          display = esc(String(value).slice(0, 160));
        }
        return `<div class="tk-acct-card"><em>${esc(field.label)}</em><strong>${display}</strong><span class="tk-acct-card-scope">${esc(field.key)}</span></div>`;
      }).join('') + '</div>');

      parts.push('<div class="tk-acct-section-title">粉丝与作品统计</div>');
      parts.push('<div class="tk-acct-cards">' + statFields.map(field => {
        const granted = !info || info.grantedBusinessFields.includes(field.key);
        const value = data[field.key];
        return `<div class="tk-acct-card${granted && value !== undefined ? '' : ' is-muted'}"><em>${esc(field.label)}</em><strong>${granted && value !== undefined && value !== null ? esc(numText(value)) : '—'}</strong><span class="tk-acct-card-scope">${granted ? esc(field.key) : '需补 ' + esc(field.scope)}</span></div>`;
      }).join('') + '</div>');

      const metrics = Array.isArray(data.metrics) ? data.metrics : [];
      const trendKeys = [...new Set(metrics.flatMap(row => Object.keys(row || {})))].filter(key => key !== 'date');
      const scalarTrend = byGroup('trend').concat(byGroup('audience')).filter(field => data[field.key] !== undefined && typeof data[field.key] !== 'object');
      parts.push('<div class="tk-acct-section-title">粉丝与流量日趋势 / 互动</div>');
      if (scalarTrend.length) {
        parts.push('<div class="tk-acct-cards">' + scalarTrend.map(field =>
          `<div class="tk-acct-card"><em>${esc(field.label)}</em><strong>${esc(numText(data[field.key]))}</strong><span class="tk-acct-card-scope">${esc(field.key)}</span></div>`
        ).join('') + '</div>');
      }
      if (metrics.length) {
        const cols = ['date', ...trendKeys];
        parts.push('<div class="tk-acct-table-wrap"><table class="tiktok-table tk-acct-table" id="tiktokAcctProfileTable"><thead><tr>'
          + cols.map(key => `<th>${esc(key === 'date' ? '日期' : fieldLabel('business', key))}</th>`).join('')
          + '</tr></thead><tbody>'
          + metrics.slice().reverse().map(row => '<tr>' + cols.map(key => {
            const val = row[key];
            const text = key === 'date' ? String(val ?? '') : (val === undefined || val === null ? '-' : numText(val));
            return `<td>${esc(text)}</td>`;
          }).join('') + '</tr>').join('')
          + '</tbody></table></div>');
      } else {
        parts.push(`<div class="tk-acct-empty">${(info && info.grantedBusinessFields.some(k => k.startsWith('daily_') || k === 'profile_views' || k === 'engagement_rate')) ? '所选区间暂无日趋势数据。' : '缺少 user.insights 权限，暂无日趋势；补授权后可查看近 60 天粉丝增减、主页访问与互动指标。'}</div>`);
      }
      const missing = info ? info.missingBusinessFields : [];
      if (missing.length) {
        parts.push(`<div class="tk-acct-section-title">需补 scope 后可见的账号字段（${missing.length}）</div><div class="tk-acct-chip-row">${missingFieldChips('business', missing)}</div>`);
      }
    }
    body.innerHTML = parts.join('');
    bindProfileEvents();
  }

  function bindProfileEvents() {
    $('tiktokAcctQueryBtn')?.addEventListener('click', () => {
      const start = $('tiktokAcctStart')?.value || '';
      const end = $('tiktokAcctEnd')?.value || '';
      if (start && end && start > end) { $('tiktokAcctStart')?.focus(); return; }
      if (start && end) {
        const diff = (new Date(end) - new Date(start)) / 86400000;
        if (diff > 60) { window.alert('日趋势最多查询近 60 天，请缩短区间。'); return; }
      }
      state.startDate = start || state.startDate;
      state.endDate = end || state.endDate;
      loadProfile();
    });
    $('tiktokAcctExportBtn')?.addEventListener('click', exportProfileCsv);
  }

  function exportProfileCsv() {
    const data = state.profile.data || {};
    const metrics = Array.isArray(data.metrics) ? data.metrics : [];
    const lines = [['字段', '值'].map(csvCell).join(',')];
    Object.entries(data).forEach(([key, value]) => {
      if (key === 'metrics' || value === null || typeof value === 'object') return;
      lines.push([fieldLabel('business', key), String(value)].map(csvCell).join(','));
    });
    if (metrics.length) {
      lines.push('');
      const keys = [...new Set(metrics.flatMap(row => Object.keys(row || {})))];
      lines.push(keys.map(key => csvCell(fieldLabel('business', key))).join(','));
      metrics.forEach(row => lines.push(keys.map(key => csvCell(row[key] ?? '')).join(',')));
    }
    downloadCsv(`tiktok-account-profile-${state.openId.slice(-6)}-${state.endDate}.csv`, lines);
  }

  // ---------- 2. 作品明细 ----------

  async function loadVideos() {
    state.videos.loading = true;
    state.videos.error = '';
    renderVideos();
    try {
      const info = infoOf(state.openId);
      let fields = info && info.grantedVideoFields && info.grantedVideoFields.length ? info.grantedVideoFields.slice() : undefined;
      if (fields && !fields.includes('item_id')) fields.unshift('item_id');
      const rows = [];
      let cursor;
      let truncated = false;
      for (let page = 0; page < MAX_VIDEO_PAGES; page += 1) {
        const qs = buildQuery({
          open_id: state.openId,
          fields,
          max_count: 20,
          cursor: state.videos.videoIds ? undefined : cursor,
          video_ids: state.videos.videoIds || undefined,
          ad_post_only: state.videos.adPostOnly ? 1 : undefined,
        });
        const res = await json(`${BASE}/tiktok/account/videos?${qs}`);
        const list = pickList(res);
        rows.push(...list);
        if (state.videos.videoIds) break; // 指定作品不需要翻页
        if (!res || !res.has_more || !list.length) break;
        cursor = res.cursor;
        if (page === MAX_VIDEO_PAGES - 1) truncated = true;
      }
      const seen = new Set();
      state.videos.rows = rows.filter(row => {
        const key = String(row.item_id || row.id || JSON.stringify(row).slice(0, 80));
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      state.videos.truncated = truncated;
      state.videos.loaded = true;
    } catch (error) {
      state.videos.error = error.message;
    } finally {
      state.videos.loading = false;
    }
    if (state.tab === 'videos') renderVideos();
    else renderTab();
  }

  async function renderVideos() {
    const body = $('tiktokAccountsBody');
    if (!body || state.tab !== 'videos') return;
    const info = infoOf(state.openId);
    const toolbar = `<div class="tk-acct-toolbar">
        <label>指定作品ID <input type="text" id="tiktokAcctVideoIds" value="${esc(state.videos.videoIds)}" placeholder="逗号分隔，留空=全部公开作品"></label>
        <label class="tk-acct-check"><input type="checkbox" id="tiktokAcctAdOnly"${state.videos.adPostOnly ? ' checked' : ''}> 仅广告投放帖</label>
        <button type="button" class="tk-mini-btn is-primary" id="tiktokAcctVideosBtn">${state.videos.loading ? '读取中…' : '加载作品'}</button>
        <button type="button" class="tk-mini-btn" id="tiktokAcctVideosExport">导出 CSV</button>
        <span class="tk-oa-hint">每页 20 条、自动游标翻页（最多 ${MAX_VIDEO_PAGES} 页）。</span>
      </div>`;
    if (!state.videos.loaded && !state.videos.loading && !state.videos.error) {
      body.innerHTML = toolbar + '<div class="tk-acct-empty">读取中…</div>';
      setTimeout(() => { if (!state.videos.loading && !state.videos.loaded) loadVideos(); }, 0);
      return;
    }
    const parts = [toolbar];
    if (state.videos.error) {
      parts.push(isScopeError(state.videos.error)
        ? scopeErrorHtml(state.videos.error, 'video.list')
        : noticeHtml('error', esc(state.videos.error)));
    }
    if (state.videos.loaded) {
      const rows = state.videos.rows;
      const fieldsMeta = fieldMeta('video');
      const grantedKeys = info && info.grantedVideoFields ? info.grantedVideoFields : null;
      const cols = (grantedKeys && grantedKeys.length ? fieldsMeta.filter(f => grantedKeys.includes(f.key)) : fieldsMeta.filter(f => ['item_id', 'create_time', 'media_type', 'is_ad', 'caption', 'share_url', 'thumbnail_url', 'video_duration', 'video_views', 'likes', 'comments', 'shares'].includes(f.key))).map(f => f.key);
      if (!cols.includes('item_id')) cols.unshift('item_id');
      const summary = `<div class="tk-acct-summary">共加载 <strong>${rows.length}</strong> 条作品${state.videos.truncated ? `（已达 ${MAX_VIDEO_PAGES} 页上限，可用「指定作品ID」精确定位更早作品）` : ''}${info && info.missingVideoFields.length ? ` · 未授权字段 ${info.missingVideoFields.length} 个` : ''}</div>`;
      if (!rows.length) {
        parts.push(summary + '<div class="tk-acct-empty">未返回作品：该账号暂无公开作品，或传入的作品 ID 不存在。</div>');
      } else {
        parts.push(summary + '<div class="tk-acct-table-wrap"><table class="tiktok-table tk-acct-table" id="tiktokAcctVideosTable"><thead><tr>'
          + cols.map(key => `<th>${esc(fieldLabel('video', key))}</th>`).join('') + '<th>原始</th></tr></thead><tbody>'
          + rows.map((row, index) => '<tr>' + cols.map(key => `<td>${videoCellHtml(row, key)}</td>`).join('')
            + `<td><button type="button" class="ghost tk-oa-raw-btn" data-video-raw="${index}">查看</button></td></tr>`).join('')
          + '</tbody></table></div>'
          + `<pre id="tiktokAcctVideoRaw" class="tk-openapi-raw hidden"></pre>`);
      }
      if (info && info.missingVideoFields.length) {
        parts.push(`<div class="tk-acct-section-title">需补 scope 后可见的作品字段（${info.missingVideoFields.length}）</div><div class="tk-acct-chip-row">${missingFieldChips('video', info.missingVideoFields)}</div>`);
      }
    }
    body.innerHTML = parts.join('');
    bindVideosEvents();
  }

  function videoCellHtml(row, key) {
    const value = row[key];
    if (value === undefined || value === null || value === '') return '-';
    if (key === 'create_time') return esc(ts(value));
    if (key === 'share_url' || key === 'embed_url') return `<a href="${esc(value)}" target="_blank" rel="noopener">打开</a>`;
    if (key === 'thumbnail_url') return `<a href="${esc(value)}" target="_blank" rel="noopener">封面</a>`;
    if (key === 'caption') {
      const text = String(value);
      return `<span title="${esc(text)}">${esc(text.length > 48 ? text.slice(0, 48) + '…' : text)}</span>`;
    }
    if (key === 'media_type' || key === 'is_ad' || key === 'is_ai_generated') {
      if (typeof value === 'boolean') return value ? '是' : '否';
      return esc(String(value));
    }
    if (typeof value === 'object') {
      const text = Array.isArray(value) ? JSON.stringify(value) : Object.entries(value).map(([k, v]) => `${k}:${v}`).join(' · ');
      return `<span title="${esc(text)}">${esc(text.length > 36 ? text.slice(0, 36) + '…' : text)}</span>`;
    }
    if (typeof value === 'number' && Math.abs(value) >= 1) return esc(numText(value));
    return esc(String(value).slice(0, 60));
  }

  function bindVideosEvents() {
    $('tiktokAcctVideosBtn')?.addEventListener('click', () => {
      state.videos.videoIds = ($('tiktokAcctVideoIds')?.value || '').trim();
      state.videos.adPostOnly = Boolean($('tiktokAcctAdOnly')?.checked);
      loadVideos();
    });
    $('tiktokAcctVideosExport')?.addEventListener('click', exportVideosCsv);
    document.querySelectorAll('#tiktokOpenApiAccounts [data-video-raw]').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = state.videos.rows[Number(btn.dataset.videoRaw)];
        const pre = $('tiktokAcctVideoRaw');
        if (row && pre) {
          pre.textContent = JSON.stringify(row, null, 2);
          pre.classList.remove('hidden');
        }
      });
    });
  }

  function exportVideosCsv() {
    const rows = state.videos.rows;
    if (!rows.length) return;
    const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
    const lines = [keys.map(key => csvCell(fieldLabel('video', key))).join(',')];
    rows.forEach(row => lines.push(keys.map(key => {
      const val = row[key];
      return csvCell(val == null ? '' : (typeof val === 'object' ? JSON.stringify(val) : val));
    }).join(',')));
    downloadCsv(`tiktok-account-videos-${state.openId.slice(-6)}-${state.endDate}.csv`, lines);
  }

  // ---------- 3. 评论明细 ----------

  async function loadComments() {
    state.comments.loading = true;
    state.comments.error = '';
    state.replies = { commentId: '', rows: [], loading: false, error: '' };
    renderComments();
    try {
      const qs = buildQuery({
        open_id: state.openId,
        video_id: state.comments.videoId,
        max_count: 30,
        include_replies: state.comments.includeReplies ? 1 : undefined,
        sort_field: state.comments.sortField || undefined,
      });
      const res = await json(`${BASE}/tiktok/account/comments?${qs}`);
      state.comments.rows = pickList(res);
      state.comments.hasMore = Boolean(res && res.has_more);
      state.comments.cursor = res && res.cursor;
      state.comments.loaded = true;
    } catch (error) {
      state.comments.error = error.message;
      state.comments.loaded = true;
    } finally {
      state.comments.loading = false;
    }
    renderComments();
  }

  async function loadReplies(commentId) {
    state.replies = { commentId, rows: [], loading: true, error: '' };
    renderComments();
    try {
      const qs = buildQuery({
        open_id: state.openId,
        video_id: state.comments.videoId,
        comment_id: commentId,
        max_count: 30,
      });
      const res = await json(`${BASE}/tiktok/account/comment/replies?${qs}`);
      state.replies.rows = pickList(res);
    } catch (error) {
      state.replies.error = error.message;
    } finally {
      state.replies.loading = false;
    }
    renderComments();
  }

  function renderComments() {
    const body = $('tiktokAccountsBody');
    if (!body || state.tab !== 'comments') return;
    const info = infoOf(state.openId);
    const commentReady = !info || info.commentScopeGranted;
    const videoOptions = state.videos.rows.map(row => {
      const id = String(row.item_id || '');
      const caption = String(row.caption || '').slice(0, 36);
      return `<option value="${esc(id)}"${id === state.comments.videoId ? ' selected' : ''}>${esc(id)}${caption ? ' · ' + esc(caption) : ''}</option>`;
    }).join('');
    const toolbar = `<div class="tk-acct-toolbar">
        <label>作品 <select id="tiktokAcctCommentVideoSelect">${videoOptions || '<option value="">先加载作品明细</option>'}</select></label>
        <label>或输入作品ID <input type="text" id="tiktokAcctCommentVideoInput" value="${esc(state.comments.videoId)}" placeholder="item_id"></label>
        <label class="tk-acct-check"><input type="checkbox" id="tiktokAcctIncludeReplies"${state.comments.includeReplies ? ' checked' : ''}> 内嵌最多 3 条回复</label>
        <label>排序 <select id="tiktokAcctCommentSort">
          <option value="">默认</option>
          <option value="likes"${state.comments.sortField === 'likes' ? ' selected' : ''}>按点赞</option>
          <option value="replies"${state.comments.sortField === 'replies' ? ' selected' : ''}>按回复数</option>
          <option value="create_time"${state.comments.sortField === 'create_time' ? ' selected' : ''}>按时间</option>
        </select></label>
        <button type="button" class="tk-mini-btn is-primary" id="tiktokAcctCommentsBtn">${state.comments.loading ? '读取中…' : '读取评论'}</button>
        <button type="button" class="tk-mini-btn" id="tiktokAcctCommentsExport">导出 CSV</button>
        <button type="button" class="tk-mini-btn" id="tiktokAcctCommentsLoadVideos">${state.videos.loading ? '加载作品中…' : '加载作品列表'}</button>
      </div>`;
    const parts = [toolbar];
    if (!commentReady) {
      parts.push(noticeHtml('warn',
        '<strong>当前 token 缺少 <code>comment.list</code> 权限</strong>，评论与回复接口会返回 40130。'
        + '<button type="button" class="tk-acct-link-btn" id="tiktokAcctCommentAuthBtn">去补授权</button> 勾选「评论读取」后重新授权即可读取。'));
    }
    if (state.comments.error) {
      parts.push(isScopeError(state.comments.error)
        ? scopeErrorHtml(state.comments.error, 'comment.list')
        : noticeHtml('error', esc(state.comments.error)));
    }
    if (state.comments.loaded && !state.comments.error) {
      const rows = state.comments.rows;
      if (!rows.length) {
        parts.push('<div class="tk-acct-empty">该作品暂无评论' + (state.comments.hasMore ? '（平台仍有更多）' : '') + '。</div>');
      } else {
        const keys = orderCommentKeys([...new Set(rows.flatMap(row => Object.keys(row || {})))]);
        parts.push(`<div class="tk-acct-summary">共读取 <strong>${rows.length}</strong> 条评论${state.comments.hasMore ? '（平台返回 has_more=true，可继续翻页）' : ''}</div>`
          + '<div class="tk-acct-table-wrap"><table class="tiktok-table tk-acct-table" id="tiktokAcctCommentsTable"><thead><tr>'
          + keys.map(key => `<th>${esc(COMMENT_LABELS[key] || key)}</th>`).join('') + '<th>操作</th></tr></thead><tbody>'
          + rows.map((row, index) => '<tr>' + keys.map(key => `<td>${commentCellHtml(row, key)}</td>`).join('')
            + `<td><button type="button" class="ghost tk-oa-raw-btn" data-comment-replies="${index}">回复</button></td></tr>`).join('')
          + '</tbody></table></div>');
      }
    }
    if (state.replies.commentId) {
      parts.push(`<div class="tk-acct-section-title">回复明细 · 评论 ${esc(state.replies.commentId)}</div>`);
      if (state.replies.loading) parts.push('<div class="tk-acct-empty">读取回复中…</div>');
      else if (state.replies.error) {
        parts.push(isScopeError(state.replies.error)
          ? scopeErrorHtml(state.replies.error, 'comment.list')
          : noticeHtml('error', esc(state.replies.error)));
      } else if (!state.replies.rows.length) {
        parts.push('<div class="tk-acct-empty">该评论暂无回复。</div>');
      } else {
        const rkeys = orderCommentKeys([...new Set(state.replies.rows.flatMap(row => Object.keys(row || {})))]);
        parts.push('<div class="tk-acct-table-wrap"><table class="tiktok-table tk-acct-table"><thead><tr>'
          + rkeys.map(key => `<th>${esc(COMMENT_LABELS[key] || key)}</th>`).join('') + '</tr></thead><tbody>'
          + state.replies.rows.map(row => '<tr>' + rkeys.map(key => `<td>${commentCellHtml(row, key)}</td>`).join('') + '</tr>').join('')
          + '</tbody></table></div>');
      }
    }
    body.innerHTML = parts.join('');
    bindCommentsEvents();
  }

  function orderCommentKeys(keys) {
    const priority = ['comment_id', 'id', 'text', 'create_time', 'likes', 'reply_count', 'owner', 'user_id', 'username', 'status'];
    return keys.slice().sort((a, b) => {
      const ia = priority.indexOf(a); const ib = priority.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }
  function commentCellHtml(row, key) {
    const value = row[key];
    if (value === undefined || value === null || value === '') return '-';
    if (key === 'create_time') return esc(ts(value));
    if (key === 'owner' || key === 'pinned' || key === 'hidden') return value ? '是' : '否';
    if (typeof value === 'object') {
      const text = Array.isArray(value) ? JSON.stringify(value) : Object.entries(value).map(([k, v]) => `${k}:${v}`).join(' · ');
      return `<span title="${esc(text)}">${esc(text.length > 40 ? text.slice(0, 40) + '…' : text)}</span>`;
    }
    const text = String(value);
    return `<span title="${esc(text)}">${esc(text.length > 50 ? text.slice(0, 50) + '…' : text)}</span>`;
  }

  function bindCommentsEvents() {
    $('tiktokAcctCommentAuthBtn')?.addEventListener('click', goAuthorize);
    $('tiktokAcctCommentsLoadVideos')?.addEventListener('click', () => { loadVideos(); });
    $('tiktokAcctCommentVideoSelect')?.addEventListener('change', (event) => {
      if (event.target.value) state.comments.videoId = event.target.value;
    });
    $('tiktokAcctCommentsBtn')?.addEventListener('click', () => {
      const manual = ($('tiktokAcctCommentVideoInput')?.value || '').trim();
      const selected = $('tiktokAcctCommentVideoSelect')?.value || '';
      state.comments.videoId = manual || selected || state.comments.videoId;
      state.comments.includeReplies = Boolean($('tiktokAcctIncludeReplies')?.checked);
      state.comments.sortField = $('tiktokAcctCommentSort')?.value || '';
      if (!state.comments.videoId) { window.alert('请先加载作品明细并选择作品，或直接输入作品 ID。'); return; }
      loadComments();
    });
    $('tiktokAcctCommentsExport')?.addEventListener('click', () => {
      const rows = state.comments.rows;
      if (!rows.length) return;
      const keys = orderCommentKeys([...new Set(rows.flatMap(row => Object.keys(row || {})))]);
      const lines = [keys.map(key => csvCell(COMMENT_LABELS[key] || key)).join(',')];
      rows.forEach(row => lines.push(keys.map(key => {
        const val = row[key];
        return csvCell(val == null ? '' : (typeof val === 'object' ? JSON.stringify(val) : val));
      }).join(',')));
      downloadCsv(`tiktok-account-comments-${state.openId.slice(-6)}-${state.comments.videoId}.csv`, lines);
    });
    document.querySelectorAll('#tiktokOpenApiAccounts [data-comment-replies]').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = state.comments.rows[Number(btn.dataset.commentReplies)];
        const commentId = row && (row.comment_id || row.id);
        if (commentId) loadReplies(String(commentId));
      });
    });
  }

  // ---------- 4. 字段与权限对照 ----------

  function renderCatalogTab() {
    const body = $('tiktokAccountsBody');
    if (!body || state.tab !== 'catalog') return;
    if (!state.catalog) {
      body.innerHTML = noticeHtml('warn', '字段目录暂不可用，请刷新页面重试。');
      return;
    }
    const info = infoOf(state.openId);
    const grantedScopes = info ? info.grantedScopes : [];
    const grantedBusiness = info ? info.grantedBusinessFields : [];
    const grantedVideo = info ? info.grantedVideoFields : [];
    const scopeRows = (state.catalog.scopes || []).map(def => {
      const on = grantedScopes.includes(def.key);
      return `<tr><td><code>${esc(def.key)}</code></td><td>${esc(def.label)}</td><td>${esc(def.impact)}</td>`
        + `<td>${on ? '<span class="tk-acct-state is-ok">✓ 已授权</span>' : '<span class="tk-acct-state is-missing">✕ 需补授权</span>'}</td></tr>`;
    }).join('');
    const fieldRows = (fields, granted) => fields.map(field => {
      const on = granted.includes(field.key);
      return `<tr><td>${esc(field.label)}</td><td><code>${esc(field.key)}</code></td><td><code>${esc(field.scope)}</code></td>`
        + `<td>${on ? '<span class="tk-acct-state is-ok">✓ 可读取</span>' : '<span class="tk-acct-state is-missing">✕ 需补 ' + esc(field.scope) + '</span>'}</td></tr>`;
    }).join('');
    const bizFields = state.catalog.businessFields || [];
    const videoFields = state.catalog.videoFields || [];
    const commentRows = (state.catalog.commentEndpoints || []).map(ep =>
      `<tr><td>${esc(ep.label)}</td><td><code>${esc(ep.path)}</code></td><td><code>${esc(ep.scope)}</code></td>`
      + `<td>${info && info.commentScopeGranted ? '<span class="tk-acct-state is-ok">✓ 可读取</span>' : '<span class="tk-acct-state is-missing">✕ 需补 ' + esc(ep.scope) + '</span>'}</td></tr>`
    ).join('');
    body.innerHTML = `
      <div class="tk-acct-summary">账号档案字段 <strong>${grantedBusiness.length}/${bizFields.length}</strong> 可读取；作品字段 <strong>${grantedVideo.length}/${videoFields.length}</strong> 可读取；评论权限 ${info && info.commentScopeGranted ? '已授权' : '未授权'}。</div>
      <div class="tk-acct-section-title">Scope 授权状态</div>
      <div class="tk-acct-table-wrap"><table class="tiktok-table tk-acct-table"><thead><tr><th>Scope</th><th>能力</th><th>可获取内容</th><th>当前状态</th></tr></thead><tbody>${scopeRows}</tbody></table></div>
      <div class="tk-acct-section-title">账号档案字段（/business/get/，${bizFields.length} 个）</div>
      <div class="tk-acct-table-wrap"><table class="tiktok-table tk-acct-table"><thead><tr><th>字段</th><th>Key</th><th>所需 scope</th><th>当前状态</th></tr></thead><tbody>${fieldRows(bizFields, grantedBusiness)}</tbody></table></div>
      <div class="tk-acct-section-title">作品字段（/business/video/list/，${videoFields.length} 个）</div>
      <div class="tk-acct-table-wrap"><table class="tiktok-table tk-acct-table"><thead><tr><th>字段</th><th>Key</th><th>所需 scope</th><th>当前状态</th></tr></thead><tbody>${fieldRows(videoFields, grantedVideo)}</tbody></table></div>
      <div class="tk-acct-section-title">评论端点</div>
      <div class="tk-acct-table-wrap"><table class="tiktok-table tk-acct-table"><thead><tr><th>能力</th><th>端点</th><th>所需 scope</th><th>当前状态</th></tr></thead><tbody>${commentRows}</tbody></table></div>`;
  }

  // ---------- 工具 ----------

  function csvCell(value) {
    return `"${String(value ?? '').replaceAll('"', '""')}"`;
  }
  function downloadCsv(filename, lines) {
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  window.TikTokAccountsUI = { render, state, loadProfile, loadVideos, loadComments, renderTab };
})();
