'use strict';

(() => {
  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));

  const CHANNELS = [
    { key: 'product-card', label: 'Product Card', note: '商品广告总览与下钻' },
    { key: 'shop-plus', label: 'Shop+ Ads', note: '店铺级广告' },
    { key: 'brand', label: 'Brand Ads', note: '品牌广告' },
    { key: 'live', label: 'Live Ads', note: '直播广告' },
  ];

  // ★ 四个页签各自的接口状态 ——
  //   后端给的是**确定状态**（2026-12-05 用真令牌问过平台），
  //   而「哪个应用已经授权了」是当下的事，每次现查。
  // ★ 徽章上以前写的是一句「待确认」——
  //   「待确认」是最没用的三个字：读者不知道下一步该做什么。
  let channelStatus = new Map();

  let activeChannel = 'product-card';

  function injectStyles() {
    if ($('#adChannelUiV3Styles')) return;
    const style = document.createElement('style');
    style.id = 'adChannelUiV3Styles';
    style.textContent = `
      .ad-channel-tabs{display:flex;gap:6px;padding:4px;margin:0 0 12px;background:#eaeaed;border-radius:12px;width:max-content;max-width:100%;overflow:auto}
      .ad-channel-tab{height:36px;padding:0 15px;border:0;border-radius:9px;background:transparent;color:#6e6e73;font-weight:750;cursor:pointer;white-space:nowrap}
      .ad-channel-tab.active{background:#fff;color:#1d1d1f;box-shadow:0 1px 4px rgba(0,0,0,.08)}
      .ad-channel-placeholder{background:#fff;border:1px solid var(--line);border-radius:var(--radius);overflow:hidden}
      .ad-channel-placeholder-head{padding:20px;border-bottom:1px solid #ececef;display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
      .ad-channel-placeholder-head h2{margin:3px 0 6px;font-size:20px}.ad-channel-placeholder-head p{margin:0;color:#6e6e73;font-size:12px;line-height:1.6}
      .ad-channel-placeholder-body{padding:18px 20px 22px;display:grid;gap:12px}
      .ad-channel-placeholder-grid{display:grid;grid-template-columns:repeat(4,minmax(140px,1fr));gap:10px}
      .ad-channel-placeholder-card{border:1px solid var(--line-soft);border-radius:var(--radius);padding:13px;background:var(--surface-sunk);min-height:92px}
      .ad-channel-placeholder-card span{display:block;font-size:10px;color:#86868b;margin-bottom:6px}.ad-channel-placeholder-card strong{font-size:15px}.ad-channel-placeholder-card p{font-size:10px;line-height:1.55;color:#86868b;margin:7px 0 0}
      .ad-channel-interface-note{border:1px dashed #c9c9ce;border-radius:12px;padding:13px 14px;color:#6e6e73;font-size:11px;line-height:1.65;background:#fafafa}
      @media(max-width:900px){.ad-channel-placeholder-grid{grid-template-columns:repeat(2,1fr)}}
      @media(max-width:620px){.ad-channel-tabs{width:100%}.ad-channel-placeholder-grid{grid-template-columns:1fr}.ad-channel-placeholder-head{flex-direction:column}}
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
      description: '店铺级广告分析入口。平台 Ads 模块没有店铺级广告端点（2026-12-05 用真令牌逐个问过），数据只能从卖家中心导出后导入。',
      cards: [
        ['花费', '—', '平台无此接口，只能卖家中心导出'],
        ['转化 / 销售金额', '—', '不使用其他广告类型数据代填'],
        ['广告支出回报率', '—', '保持与 Seller Centre 口径一致'],
        ['趋势', '—', '导入后按日期范围展示'],
      ],
    };
    if (channel === 'brand') return {
      title: 'Brand Ads',
      description: '品牌广告分析入口。广告投放数据平台同样没有端点；品牌级**表现**在 Brand Portal 应用里，尚未授权。',
      cards: [
        ['花费', '—', '平台无此接口，只能卖家中心导出'],
        ['展示次数 / 点击数', '—', '不从 Product Card 推算'],
        ['销售金额 / 转化', '—', '授权 Brand Portal 后可接品牌级表现'],
        ['广告支出回报率', '—', '接入后保留 Shopee 原始精度'],
      ],
    };
    return {
      title: 'Live Ads',
      description: '直播广告分析入口。与 Product Card、Shop+ Ads、Brand Ads 分开管理，避免把直播投流结果混入商品广告。直播表现数据在 Livestream 应用里，尚未授权。',
      cards: [
        ['花费', '—', '平台无此接口，只能卖家中心导出'],
        ['直播观看', '—', '授权 Livestream 后可接直播表现'],
        ['转化 / 销售金额', '—', '仅展示直播广告归因数据'],
        ['广告支出回报率', '—', '接入后与后台精度对齐'],
      ],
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
      tabs.setAttribute('aria-label', '广告一级类型');
      tabs.innerHTML = CHANNELS.map(channel => `
        <button type="button" class="ad-channel-tab${channel.key === activeChannel ? ' active' : ''}" data-ad-channel="${channel.key}">${channel.label}</button>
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

    $$('[data-ad-channel]').forEach(button => {
      if (button.dataset.bound === '1') return;
      button.dataset.bound = '1';
      button.addEventListener('click', () => selectChannel(button.dataset.adChannel));
    });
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
           ${status.availability === 'needs_authorization' && !status.ownerAuthorized
             ? `<br>下一步：到「平台接入」里给 <strong>${status.ownerLabel}</strong> 点一次「连接」，授权后这一页才能取到数。`
             : ''}
           ${status.availability === 'no_endpoint'
             ? '<br>下一步：这一类只能从卖家中心导出后导入，平台没有可调的端点。'
             : ''}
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
      if (activeChannel && activeChannel !== 'product-card') renderPlaceholder(activeChannel);
    } catch (error) {
      // 状态读不到不是这一页的错 —— 徽章会说明正在读。
    }
  }

  function selectChannel(channel) {
    if (!CHANNELS.some(row => row.key === channel)) return;
    activeChannel = channel;
    $$('[data-ad-channel]').forEach(button => button.classList.toggle('active', button.dataset.adChannel === channel));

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
    if (placeholder) placeholder.classList.toggle('hidden', showProductCard);

    if (showProductCard) {
      const activeSub = $('.ads-type-tab.active');
      if (activeSub) activeSub.click();
    } else {
      renderPlaceholder(channel);
    }
  }

  function init() {
    injectStyles();
    ensureShell();
    selectChannel('product-card');
    loadChannelStatus();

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
