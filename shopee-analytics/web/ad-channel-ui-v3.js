'use strict';

(() => {
  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));
  const esc = value => String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');

  const CHANNELS = [
    { key: 'product-card', label: 'Product Card', note: '商品广告总览与下钻', icon: '<rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M8 8h8M8 12h8M8 16h5"/>' },
    { key: 'shop-plus', label: 'Shop+ Ads', note: '店铺级广告合计', icon: '<path d="M4 9.5 12 4l8 5.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z"/><path d="M9 20.5v-7h6v7"/>' },
    { key: 'brand', label: 'Brand Ads', note: '品牌广告接口状态', icon: '<path d="m12 3 2.6 5.7 6.2.7-4.6 4.2 1.3 6.1L12 16.8 6.5 19.7l1.3-6.1-4.6-4.2 6.2-.7z"/>' },
    { key: 'live', label: 'Live Ads', note: '直播广告接口状态', icon: '<rect x="3.5" y="6" width="12" height="12" rx="2.5"/><path d="m15.5 10 5-3v10l-5-3"/>' },
  ];

  // ★ 四个页签各自的接口状态 ——
  //   后端给的是**确定状态**（2026-12-05 用真令牌问过平台），
  //   而「哪个应用已经授权了」是当下的事，每次现查。
  // ★ 徽章上以前写的是一句「待确认」——
  //   「待确认」是最没用的三个字：读者不知道下一步该做什么。
  let channelStatus = new Map();
  // ★ 店铺目录 —— 金额要带上币种，
  //   而币种是按店铺的国家定的，
  //   下拉框里没有这个信息。
  let shopDirectory = [];

  let activeChannel = 'product-card';

  function injectStyles() {
    if ($('#adChannelUiV3Styles')) return;
    const style = document.createElement('style');
    style.id = 'adChannelUiV3Styles';
    style.textContent = `
      .ad-channel-tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;padding:5px;margin:0 0 16px;border:1px solid rgba(0,0,0,.035);border-radius:14px;background:rgba(0,0,0,.05)}
      .ad-channel-tab{display:flex;align-items:center;gap:10px;min-width:0;height:auto;min-height:54px;padding:9px 11px;border:0;border-radius:10px;background:transparent;color:#6e6e73;text-align:left;cursor:pointer;transition:background-color .16s ease,color .16s ease,box-shadow .16s ease}
      .ad-channel-tab:hover{background:rgba(255,255,255,.58);color:#1d1d1f}
      .ad-channel-tab.active{background:#fff;color:#1d1d1f;box-shadow:0 1px 3px rgba(0,0,0,.11),0 0 0 .5px rgba(0,0,0,.04)}
      .ad-channel-tab:focus-visible{outline:2px solid #0071e3;outline-offset:2px}
      .ad-channel-tab-icon{display:grid;place-items:center;flex:0 0 32px;width:32px;height:32px;border-radius:10px;background:rgba(0,0,0,.045);color:#6e6e73;transition:background-color .16s ease,color .16s ease}
      .ad-channel-tab-icon svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
      .ad-channel-tab.active .ad-channel-tab-icon{background:#eaf3ff;color:#0878e8}
      .ad-channel-tab[data-ad-channel="brand"].active .ad-channel-tab-icon,.ad-channel-tab[data-ad-channel="live"].active .ad-channel-tab-icon{background:#fff4df;color:#a96500}
      .ad-channel-tab-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
      .ad-channel-tab-label{display:block;color:inherit;font-size:13px;font-weight:650;line-height:1.3;letter-spacing:-.012em}
      .ad-channel-tab-note{display:block;overflow:hidden;color:#86868b;font-size:10.5px;font-weight:500;line-height:1.3;text-overflow:ellipsis;white-space:nowrap}
      .ad-channel-tab.active .ad-channel-tab-note{color:#6e6e73}
      .ad-channel-placeholder{background:#fff;border:1px solid var(--line);border-radius:var(--radius);overflow:hidden}
      .ad-channel-placeholder-head{padding:20px;border-bottom:1px solid #ececef;display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
      .ad-channel-placeholder-head h2{margin:3px 0 6px;font-size:20px}.ad-channel-placeholder-head p{margin:0;color:#6e6e73;font-size:12px;line-height:1.6}
      .ad-channel-placeholder-body{padding:18px 20px 22px;display:grid;gap:12px}
      .ad-channel-placeholder-grid{display:grid;grid-template-columns:repeat(4,minmax(140px,1fr));gap:10px}
      .ad-channel-placeholder-card{border:1px solid var(--line-soft);border-radius:var(--radius);padding:13px;background:var(--surface-sunk);min-height:92px}
      .ad-channel-placeholder-card span{display:block;font-size:10px;color:#86868b;margin-bottom:6px}.ad-channel-placeholder-card strong{font-size:15px}.ad-channel-placeholder-card p{font-size:10px;line-height:1.55;color:#86868b;margin:7px 0 0}
      .ad-channel-interface-note{border:1px dashed #c9c9ce;border-radius:12px;padding:13px 14px;color:#6e6e73;font-size:11px;line-height:1.65;background:#fafafa}
      /* 「为什么拿不到」的小字备注 —— 贴着那四格「—」放，读者一眼能看到原因 */
      .ad-channel-why-note{border-left:2px solid #e0b34d;border-radius:0 9px 9px 0;background:#fffdf7;padding:8px 11px;color:#7a5a12;font-size:10.5px;line-height:1.7}
      .ad-channel-why-note strong{font-weight:750;color:#6f4e00}
      .ad-channel-split{display:grid;gap:6px}
      .ad-channel-split-row{display:grid;grid-template-columns:1fr auto auto;gap:12px;align-items:baseline;padding:9px 12px;border:1px solid var(--line-soft);border-radius:10px;background:var(--surface-sunk)}
      .ad-channel-split-label{font-size:12px;color:#101828}
      .ad-channel-split-value{font-size:13px;font-weight:600;color:#101828}
      .ad-channel-split-sub{font-size:11px;color:#86868b}
      .ad-channel-split-row.is-unattributed{border-color:#e0c48c;background:#fffaf0}
      .ad-channel-split-row.is-unattributed .ad-channel-split-value{color:#8a5a00}
      .ad-channel-data-status{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px}
      .ad-channel-status-card{border:1px solid var(--line-soft);border-radius:10px;padding:10px 12px;background:var(--surface-sunk);font-size:11px;color:#6e6e73;line-height:1.65}
      .ad-channel-status-card strong{display:block;color:#1d1d1f;font-size:12px;margin-bottom:2px;word-break:break-word}
      .ad-channel-status-card code{font-size:10px;word-break:break-all}
      .ad-channel-full-details{margin-top:12px;border:1px solid var(--line-soft);border-radius:10px;background:#fff;overflow:hidden}
      .ad-channel-full-details>summary{cursor:pointer;padding:11px 13px;font-size:12px;font-weight:650;color:#1d1d1f;background:#fafafa}
      .ad-channel-full-details[open]>summary{border-bottom:1px solid var(--line-soft)}
      .ad-channel-full-details .apps-table-wrap{max-height:520px}
      @media(max-width:900px){.ad-channel-tabs{display:flex;overflow-x:auto;scroll-snap-type:x mandatory}.ad-channel-tab{flex:0 0 205px;scroll-snap-align:start}.ad-channel-placeholder-grid{grid-template-columns:repeat(2,1fr)}}
      @media(max-width:620px){.ad-channel-tab{flex-basis:188px}.ad-channel-placeholder-grid{grid-template-columns:1fr}.ad-channel-placeholder-head{flex-direction:column}}
    `;
    document.head.appendChild(style);
  }

  function productCardElements() {
    return [
      $('#productCardParent'),
      $('.ads-filter-toolbar') || $('.ads-type-tabs'),
      $('#adsGmsPanel'),
      $('#adsManualPanel'),
      $('#adsAutoPanel'),
      $('#adsGroupImportPanel'),
    ].filter(Boolean);
  }

  function placeholderMeta(channel) {
    if (channel === 'shop-plus') return {
      title: 'Shop+ Ads',
      description: '店铺级广告分析入口。平台给的是这家店的广告合计：花费、曝光、点击、订单、GMV、ROAS 按天一行 —— 数据已经在同步。',
      cards: [
        ['花费', '—', 'get_all_cpc_ads_daily_performance'],
        ['转化 / 销售金额', '—', '直接订单与直接 GMV（另有宽口径）'],
        ['广告支出回报率', '—', '直接 ROAS 与宽口径 ROAS'],
        ['趋势', '—', '按天，415 天 × 3 店已在库里'],
      ],
    };
    if (channel === 'brand') return {
      title: 'Brand Ads',
      // ★ 这一段要回答一个具体的疑问：
      //   「卖家中心后台明明有 Brand Ads 页签，为啥 Ads 应用拿不到？」
      // ★ 答案是：后台页签是**投放界面**，不是开放平台接口 ——
      //   而且 Search Brand Ads 只对白名单 Mall 卖家开放，
      //   普通卖家能看见页签但没有投放，指标恒为 0。
      description: '品牌广告分析入口。卖家中心后台有 Brand Ads 页签，但那是投放界面、不是开放平台接口：'
        + '平台没有开放品牌广告的投放数据（花费、曝光、点击）给任何应用 —— 2026-12-07 用 ADS 真令牌实测 21 条候选路径全部返回「路径不存在」。'
        + '另外 Search Brand Ads 仅对白名单 Mall 卖家开放，普通卖家看得见页签但没有投放。',
      cards: [
        ['花费', '—', '投放数据平台无此接口，只能卖家中心导出'],
        ['展示次数 / 点击数', '—', '不从 Product Card 推算'],
        ['销售金额 / 转化', '—', '品牌级表现在 Brand Portal（与广告投放数据不同）'],
        ['广告支出回报率', '—', '投放数据平台无此接口'],
      ],
      why: '为什么拿不到：Shopee Ads 应用没有品牌广告投放端点 —— 官方 Ads 权限清单（2026-05-27）的 24 个端点全是商品级与店铺级；'
        + '2026-12-07 用生产令牌实测 21 条品牌广告候选路径，全部返回 error_not_found（路径不存在，不是没勾权限）。'
        + '卖家中心后台的 Brand Ads 页签只是投放界面，Search Brand Ads 只对白名单 Mall 卖家开放。'
        + 'Brand Portal 能给的是品牌主体的销售、访客、直播与视频表现，仍没有花费/曝光/点击 —— 投放数据只能从卖家中心导出。',
    };
    return {
      title: 'Live Ads',
      description: '直播广告分析入口。与 Product Card、Shop+ Ads、Brand Ads 分开管理，避免把直播投流结果混入商品广告。直播表现数据在 Livestream 应用里（已授权）。',
      cards: [
        ['花费', '—', '投放数据没有端点，只能卖家中心导出'],
        ['直播观看', '—', '授权 Livestream 后可接直播表现'],
        ['转化 / 销售金额', '—', '仅展示直播广告归因数据'],
        ['广告支出回报率', '—', '投放数据没有端点'],
      ],
      why: '为什么拿不到：直播广告的花费、曝光、点击没有开放端点 —— 2026-12-05/06 用 Livestream 真令牌把 10 条「列出店铺场次」的候选路径逐个问过，全部返回 error_not_found（路径不存在，不是没勾权限）。'
        + 'Livestream 应用只能按已知 session_id 查单场的观看与互动，拿不到店铺场次列表；店铺直播总览要走 Brand Portal 的 get_shop_livestream_performance，而那是直播表现，不是直播广告的投放数据。'
        + '投放数据只能从卖家中心导出。',
    };
  }

  function ensureShell() {
    const adsView = $('#view-ads');
    const productCardParent = $('#productCardParent');
    if (!adsView || !productCardParent) return;

    if (!$('#adChannelTabsV3')) {
      const tabs = document.createElement('div');
      tabs.id = 'adChannelTabsV3';
      tabs.className = 'ad-channel-tabs';
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', '广告一级类型');
      tabs.innerHTML = CHANNELS.map(channel => `
        <button type="button" class="ad-channel-tab${channel.key === activeChannel ? ' active' : ''}" data-ad-channel="${channel.key}" role="tab" aria-selected="${channel.key === activeChannel ? 'true' : 'false'}" tabindex="${channel.key === activeChannel ? '0' : '-1'}">
          <span class="ad-channel-tab-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${channel.icon}</svg></span>
          <span class="ad-channel-tab-copy"><span class="ad-channel-tab-label">${channel.label}</span><span class="ad-channel-tab-note">${channel.note}</span></span>
        </button>
      `).join('');
      const anchor = $('#adsGmsPanel') || $('.ads-filter-toolbar') || productCardParent;
      adsView.insertBefore(tabs, anchor);
    }

    const channelTabs = $('#adChannelTabsV3');
    const overviewPanel = $('#adsGmsPanel');
    if (channelTabs && overviewPanel && channelTabs.parentNode === adsView) {
      if (overviewPanel.parentNode !== adsView || channelTabs.nextElementSibling !== overviewPanel) {
        adsView.insertBefore(overviewPanel, channelTabs.nextSibling);
      }
    }

    if (!$('#adChannelPlaceholderV3')) {
      const placeholder = document.createElement('section');
      placeholder.id = 'adChannelPlaceholderV3';
      placeholder.className = 'ad-channel-placeholder hidden';
      const anchor = overviewPanel?.nextSibling || channelTabs?.nextSibling || productCardParent;
      adsView.insertBefore(placeholder, anchor);
    }

    // ★ Shop+ Ads 这一页不是占位 ——
    //   店铺级的广告合计平台是给了的
    //   （get_all_cpc_ads_daily_performance），而且早就在同步。
    if (!$('#adChannelShopPlusV3')) {
      const panel = document.createElement('section');
      panel.id = 'adChannelShopPlusV3';
      panel.className = 'ad-channel-placeholder hidden';
      const anchor = $('#adChannelPlaceholderV3')?.nextSibling
        || overviewPanel?.nextSibling || channelTabs?.nextSibling || productCardParent;
      adsView.insertBefore(panel, anchor);
    }

    const channelButtons = $$('[data-ad-channel]');
    channelButtons.forEach((button, index) => {
      if (button.dataset.bound === '1') return;
      button.dataset.bound = '1';
      button.addEventListener('click', () => selectChannel(button.dataset.adChannel));
      button.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const nextIndex = event.key === 'Home' ? 0
          : event.key === 'End' ? channelButtons.length - 1
            : (index + (event.key === 'ArrowRight' ? 1 : -1) + channelButtons.length) % channelButtons.length;
        channelButtons[nextIndex]?.click();
        channelButtons[nextIndex]?.focus();
      });
    });
  }

  /**
   * Shop+ Ads —— 店铺级的广告合计。
   *
   * ★ 这一页不是占位：平台给了店铺级的广告合计
   *   （/api/v2/ads/get_all_cpc_ads_daily_performance），
   *   而它早就在同步 —— 所以这里直接读，不用再等一轮同步。
   * ★ 口径要写清楚：这是**这家店所有商品广告的合计**，
   *   平台不按广告格式拆分（活动的类型只有 PRODUCT_AD 与 GMS）。
   */
  async function loadShopPlus() {
    const box = $('#adChannelShopPlusV3');
    if (!box) return;
    const shopId = Number($('#shopSelect')?.value || 0);
    const country = $('#countryFilter')?.value || '';
    const brand = $('#brandFilter')?.value || '';
    const shopIds = shopId ? [shopId] : shopDirectory
      .filter(row => row.active !== false && (!country || row.countryCode === country) && (!brand || row.brandCode === brand))
      .map(row => Number(row.shopId))
      .filter(Number.isSafeInteger);
    const startDate = $('#startDate')?.value || '';
    const endDate = $('#endDate')?.value || '';
    const status = channelStatus.get('shop-plus');
    const badge = status
      ? `<span class="pill ${status.tone === 'good' ? 'good' : 'warn'}">${status.badge}</span>`
      : '<span class="pill warn">读取状态中</span>';
    if (!shopIds.length || !startDate || !endDate) {
      box.innerHTML = `
        <div class="ad-channel-placeholder-head">
          <div><div class="section-label">AD CHANNEL</div><h2>Shop+ Ads</h2>
          <p>店铺级广告分析入口。平台给的是这家店的广告合计 —— 花费、曝光、点击、订单、GMV、ROAS 按天一行。</p></div>
          ${badge}
        </div>
        <div class="ad-channel-placeholder-body">
          <div class="ad-channel-placeholder-grid">
            <div class="ad-channel-placeholder-card"><span>花费</span><strong>—</strong><p>请选择店铺与日期范围</p></div>
            <div class="ad-channel-placeholder-card"><span>转化 / 销售金额</span><strong>—</strong><p>请选择店铺与日期范围</p></div>
            <div class="ad-channel-placeholder-card"><span>广告支出回报率</span><strong>—</strong><p>请选择店铺与日期范围</p></div>
            <div class="ad-channel-placeholder-card"><span>曝光 / 点击</span><strong>—</strong><p>请选择店铺与日期范围</p></div>
          </div>
        </div>`;
      return;
    }
    const params = new URLSearchParams({
      ...(shopId ? { shop_id: String(shopId) } : { shop_ids: shopIds.join(',') }),
      start_date: startDate,
      end_date: endDate,
    });
    let payload = null;
    let failed = false;
    try {
      const response = await fetch(`/api/shopee-analytics/product-ads/overview?${params}`, {
        headers: { accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      payload = await response.json();
    } catch (error) {
      failed = true;
    }
    if (failed || !payload) {
      box.innerHTML = `
        <div class="ad-channel-placeholder-head">
          <div><div class="section-label">AD CHANNEL</div><h2>Shop+ Ads</h2>
          <p>店铺级广告分析入口。</p></div>
          ${badge}
        </div>
        <div class="ad-channel-placeholder-body">
          <div class="ad-channel-placeholder-note">这一段数据读取失败 —— 稍后重试。</div>
        </div>`;
      return;
    }
    const summary = payload.summary || {};
    const daily = payload.daily || [];
    const attribution = payload.attribution || null;
    const shop = shopDirectory.find(row => Number(row.shopId) === shopId) || { currency: payload.displayCurrency };
    const money = value => (value === null || value === undefined)
      ? '—'
      : (window.ShopeeCurrency?.format(value, shop) || Number(value).toLocaleString('zh-CN'));
    const int = value => (value === null || value === undefined)
      ? '—'
      : Number(value).toLocaleString('zh-CN');
    const pct = value => (value === null || value === undefined) ? '—' : `${(Number(value) * 100).toFixed(2)}%`;
    const ratio = value => (value === null || value === undefined) ? '—' : Number(value).toFixed(2);
    const metrics = [
      ['曝光', 'impressions', int], ['点击', 'clicks', int], ['点击率 CTR', 'ctr', pct],
      ['直接订单', 'directOrders', int], ['宽口径订单', 'broadOrders', int],
      ['直接售出件数', 'directUnits', int], ['宽口径售出件数', 'broadUnits', int],
      ['直接 CVR', 'directCvr', pct], ['宽口径 CVR', 'broadCvr', pct],
      ['直接 GMV', 'directGmv', money], ['宽口径 GMV', 'broadGmv', money], ['花费', 'expense', money],
      ['CPC', 'cpc', money], ['单次转化成本', 'costPerConversion', money], ['单次直接转化成本', 'costPerDirectConversion', money],
      ['直接 ROAS', 'directRoas', ratio], ['宽口径 ROAS', 'broadRoas', ratio],
      ['直接 ACOS', 'directAcos', pct], ['宽口径 ACOS', 'broadAcos', pct],
    ];
    const metricHeader = metrics.map(([label]) => `<th scope="col">${label}</th>`).join('');
    const metricCells = row => metrics.map(([, key, formatter]) => `<td class="num">${formatter(row[key])}</td>`).join('');
    const cards = [
      ['花费', money(summary.expense), `点击 ${int(summary.clicks)} 次 · 每次 ${money(summary.cpc)}`],
      ['转化 / 销售金额', money(summary.directGmv), `直接订单 ${int(summary.directOrders)} 笔 · 宽口径 ${int(summary.broadOrders)} 笔`],
      ['广告支出回报率', ratio(summary.directRoas), `直接 ROAS · 宽口径 ${ratio(summary.broadRoas)}`],
      ['曝光 / 点击', int(summary.impressions), `点击率 ${pct(summary.ctr)}`],
    ];
    // ★ 这笔钱去了哪里 ——
    //   店铺级那一行是这家店广告的**总账**，
    //   而能一份份列出来的只有商品级活动与 GMV Max；
    //   剩下的就是店里其它格式的广告（店铺广告、直播广告、品牌广告…），
    //   平台把它们算进总账，却不给格式维度。
    // ★ 把这一块单独摆出来，读者才知道有多少是「看不见明细的」。
    const split = attribution
      ? `<div class="ad-channel-split">
           <div class="ad-channel-split-row">
             <span class="ad-channel-split-label">商品级活动</span>
             <span class="ad-channel-split-value">${money(attribution.productAds.expense)}</span>
             <span class="ad-channel-split-sub">曝光 ${int(attribution.productAds.impressions)}</span>
           </div>
           <div class="ad-channel-split-row">
             <span class="ad-channel-split-label">GMV Max（GMS）</span>
             <span class="ad-channel-split-value">${money(attribution.gms.expense)}</span>
             <span class="ad-channel-split-sub">曝光 ${int(attribution.gms.impressions)}</span>
           </div>
           <div class="ad-channel-split-row is-unattributed">
             <span class="ad-channel-split-label">归不了因的店内广告</span>
             <span class="ad-channel-split-value">${money(attribution.unattributed.expense)}</span>
             <span class="ad-channel-split-sub">曝光 ${int(attribution.unattributed.impressions)} · 平台没有格式维度，拆不出是店铺广告、品牌广告还是直播广告</span>
           </div>
         </div>`
      : '';
    const rows = [...daily].reverse().map(row => `
      <tr>
        <td class="mono">${row.eventDate || ''}</td>
        ${metricCells(row)}
      </tr>`).join('');
    const hourly = Array.isArray(payload.hourly) ? payload.hourly : [];
    const hourlyRows = hourly.map(row => `<tr><td class="mono">${String(row.hour).padStart(2, '0')}:00</td>${metricCells(row)}</tr>`).join('');
    const coverage = payload.coverage || {};
    const dataStatus = payload.dataStatus || {};
    const latestSnapshot = dataStatus.latestSnapshot || null;
    const snapshotCards = (dataStatus.snapshots || []).map(row => `
      <div class="ad-channel-status-card"><strong>${esc(row.endpointKey)}</strong>
        最近同步：${esc(row.lastSyncedAt ? String(row.lastSyncedAt).slice(0, 19).replace('T', ' ') : '—')}<br>
        最新数据日：${esc(row.latestDataDate || '—')} · 快照 ${int(row.snapshotCount)} 份
      </div>`).join('');
    const tableCount = dataStatus.tables || {};
    const aggregate = payload.scope === 'ALL_SELECTED_SHOPS';
    const scopeLabel = aggregate ? `全部 ${int(payload.shopCount)} 店汇总` : '当前店铺';
    const currencyNote = aggregate ? '金额已按系统汇率折算为人民币（CNY）后汇总。' : '';
    const summaryRows = metrics.map(([label, key, formatter]) => `<tr><td>${label}</td><td class="num">${formatter(summary[key])}</td></tr>`).join('');
    box.innerHTML = `
      <div class="ad-channel-placeholder-head">
        <div>
          <div class="section-label">AD CHANNEL</div>
          <h2>Shop+ Ads</h2>
          <p>${scopeLabel} · 平台店铺级广告合计：花费、曝光、点击、订单、GMV、ROAS 按天汇总。</p>
        </div>
        ${badge}
      </div>
      <div class="ad-channel-placeholder-body">
        <div class="ad-channel-placeholder-grid">
          ${cards.map(([label, value, sub]) => `
            <div class="ad-channel-placeholder-card">
              <span>${label}</span><strong>${value}</strong><p>${sub}</p>
            </div>`).join('')}
        </div>
        <div class="ad-channel-interface-note">
          口径：<code>${payload.sourceEndpoint || ''}</code>（${payload.sourceScope || 'SHOP_LEVEL_CPC_ADS'}）——
          这是${scopeLabel}的广告<strong>总账</strong>：商品广告、GMV Max，还有店里其它格式的广告（店铺广告、直播广告、品牌广告…）
          平台把它们<strong>算在一起</strong>，却<strong>不给格式维度</strong> ——
          所以下面第三块是「看得见总额、看不见明细」的那部分。${currencyNote}
          ${payload.dataAvailable ? '' : '<br>这个区间还没有数据 —— 可能是这一段还没同步。'}
        </div>
        ${split}
        <details class="ad-channel-full-details">
          <summary>完整周期汇总（API 可得指标）</summary>
          <div class="apps-table-wrap"><table class="apps-table"><thead><tr><th>指标</th><th>周期汇总</th></tr></thead><tbody>${summaryRows}</tbody></table></div>
        </details>
        <details class="ad-channel-full-details" open>
          <summary>每日明细（${int(daily.length)} 天）</summary>
          <div class="apps-table-wrap">
            <table class="apps-table">
              <thead><tr><th scope="col">日期</th>${metricHeader}</tr></thead>
              <tbody>${rows || `<tr><td class="empty" colspan="${metrics.length + 1}">这个区间没有数据。</td></tr>`}</tbody>
            </table>
          </div>
        </details>
        <details class="ad-channel-full-details">
          <summary>分时表现（${int(hourly.length)} 个时段）</summary>
          <div class="apps-table-wrap">
            <table class="apps-table">
              <thead><tr><th scope="col">小时</th>${metricHeader}</tr></thead>
              <tbody>${hourlyRows || `<tr><td class="empty" colspan="${metrics.length + 1}">当前区间暂无小时级数据。</td></tr>`}</tbody>
            </table>
          </div>
        </details>
        <details class="ad-channel-full-details">
          <summary>数据覆盖与同步状态</summary>
          <div class="ad-channel-placeholder-body">
            <div class="ad-channel-interface-note">
              日期覆盖：${int(coverage.availableDays)} / ${int(coverage.expectedDays)} 天；
              缺失 ${int(coverage.missingDays)} 天${coverage.missingDates?.length ? `（${esc(coverage.missingDates.join('、'))}）` : ''}。
              ${aggregate ? `<br>店铺覆盖：${int(payload.shopCoverage?.shopsWithDataCount)} / ${int(payload.shopCount)} 店有数据${payload.shopCoverage?.shopsWithoutData?.length ? `；无数据店铺 ID：${esc(payload.shopCoverage.shopsWithoutData.join('、'))}` : ''}。` : ''}
            </div>
            <div class="ad-channel-data-status">
              <div class="ad-channel-status-card"><strong>店铺日数据</strong>${int(tableCount.shop_daily_rows)} 行</div>
              <div class="ad-channel-status-card"><strong>活动日数据</strong>${int(tableCount.campaign_daily_rows)} 行</div>
              <div class="ad-channel-status-card"><strong>活动小时数据</strong>${int(tableCount.campaign_hourly_rows)} 行</div>
              <div class="ad-channel-status-card"><strong>商品日数据</strong>${int(tableCount.item_daily_rows)} 行</div>
              <div class="ad-channel-status-card"><strong>设置快照</strong>${int(tableCount.setting_snapshots)} 份</div>
              ${latestSnapshot ? `<div class="ad-channel-status-card"><strong>最近店铺级请求</strong>
                同步：${esc(String(latestSnapshot.syncedAt || '').slice(0, 19).replace('T', ' '))}<br>
                ${aggregate ? `店铺 ID：<code>${esc(latestSnapshot.shopId || '—')}</code><br>` : ''}
                request_id：<code>${esc(latestSnapshot.requestId || '—')}</code><br>
                warning：<code>${esc(latestSnapshot.warning || '无')}</code>
              </div>` : ''}
              ${snapshotCards}
            </div>
          </div>
        </details>
      </div>`;
  }

  function renderPlaceholder(channel) {
    const box = $('#adChannelPlaceholderV3');
    if (!box) return;
    const meta = placeholderMeta(channel);
    const status = channelStatus.get(channel);
    // ★ 徽章照后端给的确定状态说 ——
    //   没拿到状态时只说「读取中」，不假装「待确认」。
    const badge = status
      ? `<span class="pill ${status.tone === 'good' ? 'good' : (status.tone === 'bad' ? 'bad' : 'warn')}">${status.badge}</span>`
      : '<span class="pill warn">读取状态中</span>';
    const confirmed = status
      ? `<div class="ad-channel-interface-note">
           <strong>接口状态已确认（${status.confirmedAt}）</strong> —— ${status.detail}
           ${status.source ? `<br>数据来源：<code>${status.source}</code>` : ''}
           ${status.caveat ? `<br>口径说明：${status.caveat}` : ''}
           ${status.nextStep ? `<br>下一步：${status.nextStep}` : ''}
         </div>`
      : '';
    box.innerHTML = `
      <div class="ad-channel-placeholder-head">
        <div>
          <div class="section-label">AD CHANNEL</div>
          <h2>${meta.title}</h2>
          <p>${meta.description}</p>
        </div>
        ${badge}
      </div>
      <div class="ad-channel-placeholder-body">
        <div class="ad-channel-placeholder-grid">
          ${meta.cards.map(([label, value, sub]) => `
            <div class="ad-channel-placeholder-card">
              <span>${label}</span><strong>${value}</strong><p>${sub}</p>
            </div>`).join('')}
        </div>
        ${meta.why ? `<div class="ad-channel-why-note"><strong>${meta.why.split('：')[0]}：</strong>${meta.why.split('：').slice(1).join('：')}</div>` : ''}
        ${confirmed}
        <div class="ad-channel-interface-note">
          当前页面只建立业务结构，不伪造数据。后续确认 Shopee 官方接口或 Seller Centre 可稳定导出的数据源后，再接入同步、存储和诊断逻辑。
        </div>
      </div>`;
  }

  /**
   * 读四个页签的接口状态。
   *
   * ★ 读不到就安静待着 ——
   *   徽章会显示「读取状态中」，
   *   而不是一个假的「待确认」。
   */
  async function loadChannelStatus() {
    try {
      const response = await fetch('/api/shopee-analytics/ads/channel-status', {
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return;
      const payload = await response.json();
      const next = new Map();
      for (const row of (payload && payload.channels) || []) next.set(row.key, row);
      channelStatus = next;
      if (activeChannel === 'shop-plus') loadShopPlus();
      else if (activeChannel && activeChannel !== 'product-card') renderPlaceholder(activeChannel);
    } catch (error) {
      // 状态读不到不是这一页的错 —— 徽章会说明正在读。
    }
  }

  /** 读店铺目录 —— 为了金额带上币种。 */
  async function loadShopDirectory() {
    try {
      const response = await fetch('/api/shopee-analytics/shops', { headers: { accept: 'application/json' } });
      if (!response.ok) return;
      const payload = await response.json();
      shopDirectory = payload.shops || [];
    } catch (error) {
      // 没有币种也不影响显示数字 —— 只是少了符号。
      shopDirectory = [];
    }
  }

  function selectChannel(channel) {
    if (!CHANNELS.some(row => row.key === channel)) return;
    activeChannel = channel;
    $$('[data-ad-channel]').forEach(button => {
      const selected = button.dataset.adChannel === channel;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-selected', selected ? 'true' : 'false');
      button.tabIndex = selected ? 0 : -1;
    });

    const showProductCard = channel === 'product-card';
    productCardElements().forEach(el => {
      if (showProductCard) {
        // V2 owns which Product Card child panel is active; only release the
        // top-level shell here and let its sub-tab logic decide the rest.
        if (el.id === 'productCardParent' || el.classList.contains('ads-filter-toolbar') || el.classList.contains('ads-type-tabs')) el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    });

    const placeholder = $('#adChannelPlaceholderV3');
    if (placeholder) placeholder.classList.toggle('hidden', showProductCard || channel === 'shop-plus');
    // ★ Shop+ Ads 有真数据 —— 它不是占位。
    const shopPlus = $('#adChannelShopPlusV3');
    if (shopPlus) shopPlus.classList.toggle('hidden', channel !== 'shop-plus');

    if (showProductCard) {
      const activeSub = $('.ads-type-tab.active');
      if (activeSub) activeSub.click();
    } else if (channel === 'shop-plus') {
      loadShopPlus();
    } else {
      renderPlaceholder(channel);
    }
  }

  function init() {
    injectStyles();
    ensureShell();
    selectChannel('product-card');
    loadChannelStatus();
    loadShopDirectory();
    ['shopSelect', 'countryFilter', 'brandFilter'].forEach(id => {
      document.getElementById(id)?.addEventListener('change', () => {
        if (activeChannel === 'shop-plus') loadShopPlus();
      });
    });
    window.addEventListener('shopee-date-range-changed', () => {
      if (activeChannel === 'shop-plus') loadShopPlus();
    });

    // V2 builds Product Card after DOMContentLoaded. If scripts execute in the
    // same tick and its container is not ready yet, retry briefly without
    // introducing a permanent observer or render loop.
    if (!$('#adChannelTabsV3')) {
      window.setTimeout(() => {
        ensureShell();
        selectChannel(activeChannel);
      }, 120);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
