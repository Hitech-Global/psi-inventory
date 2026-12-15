'use strict';

/**
 * 广告报告的导入 —— 卖家中心导出的那份。
 *
 * ★ 为什么要有这个 ——
 *   「加入购物车」与「加入购物车车频率」这两个指标，
 *   **开放平台的 Ads 接口里没有**（2026-12-06 用真令牌逐个端点实测过：
 *   get_gms_campaign_performance / get_gms_item_performance /
 *   get_product_campaign_daily_performance /
 *   get_product_campaign_hourly_performance /
 *   get_all_cpc_ads_daily_performance /
 *   get_product_level_campaign_setting_info —— 全都没有 atc 字段）。
 *   ★ 而卖家中心那份广告报告里**有**它们
 *     （2026-06 上线的「加购次数」「加购率」中间指标）。
 *   → 所以要拿加购，只能把卖家中心导出的文件传进来。
 *
 * ★ 后端那三个接口早就在了，只是前端一直没接 ——
 *   /product-ads/seller-centre/import      （商品广告报告）
 *   /product-ads/overview/seller-centre/import （广告总览报告）
 *   /gms/seller-centre/import               （全店推报告）
 *   它们的文件名要求里都带着店号与 campaign 号，
 *   所以**先预览、后写入**，让人核对一遍再确认。
 *
 * ★ 导入是**覆盖**那几天的 ——
 *   盖掉的是上一次导进来的数，所以预览要说清会变哪几天。
 */
(function () {
  const modal = document.querySelector('#sellerCentreAdImportModal');
  if (!modal) return;

  const fileInput = document.querySelector('#sellerCentreAdFile');
  const shopSelect = document.querySelector('#sellerCentreAdShop');
  const campaignInput = document.querySelector('#sellerCentreAdCampaign');
  const reportSelect = document.querySelector('#sellerCentreAdReport');
  const previewHost = document.querySelector('#sellerCentreAdPreview');
  const resultHost = document.querySelector('#sellerCentreAdResult');
  const previewButton = document.querySelector('#sellerCentreAdPreviewBtn');
  const importButton = document.querySelector('#sellerCentreAdImportBtn');
  const closeButton = document.querySelector('#closeSellerCentreAdImportBtn');
  const openButton = document.querySelector('#openSellerCentreAdImportBtn');
  if (!fileInput || !shopSelect || !previewButton || !importButton) return;

  let shopOptions = [];

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function num(value) {
    if (value === null || value === undefined || value === '') return '—';
    return Number(value).toLocaleString('zh-CN');
  }

  function fillShops(shops) {
    shopOptions = (shops || []).map(shop => {
      const tags = window.ShopTags;
      const main = shop.displayName || shop.operatorLabel || `Shop ${shop.shopId}`;
      const meta = tags ? tags.metaText(shop) : '';
      return {
        shopId: shop.shopId,
        label: main,
        // ★ 国家 / 店铺类型（本土店 / 跨境店-3PF）画成小字标记，悬停可看完整说明。
        tags: tags ? tags.dataAttrs(shop) : '',
        tip: meta ? ` title="${escapeHtml([meta, shop.brandName || shop.brandCode].filter(Boolean).join(' · '))}"` : '',
      };
    });
    shopSelect.innerHTML = shopOptions
      .map(shop => `<option value="${escapeHtml(shop.shopId)}"${shop.tags}${shop.tip}>${escapeHtml(shop.label)}</option>`)
      .join('');
  }

  /** The report type decides which door the file goes through. */
  function endpointFor(reportType) {
    if (reportType === 'overview') return '/api/shopee-analytics/product-ads/overview/seller-centre/import';
    if (reportType === 'product') return '/api/shopee-analytics/product-ads/seller-centre/import';
    return '/api/shopee-analytics/gms/seller-centre/import';
  }

  /** ★ 只有后两种要 campaign 号 —— 总览那份不要。 */
  function needsCampaign(reportType) {
    return reportType !== 'overview';
  }

  function queryFor(reportType) {
    const params = new URLSearchParams({ target_shop_id: shopSelect.value || '' });
    if (needsCampaign(reportType)) params.set('target_campaign_id', (campaignInput.value || '').trim());
    return params;
  }

  function setResult(message, kind) {
    resultHost.textContent = message;
    resultHost.className = 'seller-centre-ad-result' + (kind ? ' is-' + kind : '');
  }

  async function send(file, confirm) {
    const reportType = reportSelect.value;
    const params = queryFor(reportType);
    if (confirm) params.set('confirm', 'YES');
    const response = await fetch(endpointFor(reportType) + '?' + params.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'text/csv',
        'x-filename': file.name,
      },
      body: file,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.message || body.error || `HTTP ${response.status}`);
      error.code = body.code || body.error || '';
      throw error;
    }
    return body;
  }

  previewButton.addEventListener('click', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) { setResult('先选一个文件。', 'warn'); return; }
    if (!shopSelect.value) { setResult('先选要导入给哪家店。', 'warn'); return; }
    const reportType = reportSelect.value;
    if (needsCampaign(reportType) && !(campaignInput.value || '').trim()) {
      setResult('这种报告要填 campaign 号 —— 文件名里也有。', 'warn');
      return;
    }
    previewButton.disabled = true;
    setResult('正在读…', '');
    try {
      const body = await send(file, false);
      const rows = [
        ['店铺', body.targetShopId === body.sourceShopId ? '一致' : `不一致（文件是 ${body.sourceShopId}）`],
        ['核对', body.reconciliation || '—'],
        body.campaignId ? ['Campaign', body.campaignId] : null,
        body.campaignScope ? ['Campaign 核对', body.campaignScope] : null,
        body.eventDate ? ['日期', body.eventDate] : null,
        body.itemCount !== undefined ? ['商品数', num(body.itemCount)] : null,
        body.addToCart !== undefined ? ['加入购物车', num(body.addToCart)] : null,
        body.addToCartRate !== undefined ? ['加入购物车频率', body.addToCartRate] : null,
        body.voucherAmount !== undefined ? ['优惠券金额', num(body.voucherAmount)] : null,
        body.voucheredSales !== undefined ? ['优惠券带来的销售额', num(body.voucheredSales)] : null,
      ].filter(Boolean);
      previewHost.innerHTML = `<table class="seller-centre-ad-preview"><tbody>${rows
        .map(([k, v]) => `<tr><th scope="row">${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`)
        .join('')}</tbody></table>`;
      setResult('读出来了。核对无误再点「确认导入」。', 'ok');
    } catch (error) {
      previewHost.innerHTML = '';
      setResult(error.message || String(error), 'warn');
    } finally {
      previewButton.disabled = false;
    }
  });

  importButton.addEventListener('click', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) { setResult('先选一个文件。', 'warn'); return; }
    importButton.disabled = true;
    setResult('正在导入…', '');
    try {
      const body = await send(file, true);
      setResult('导入完成。', 'ok');
      previewHost.innerHTML = '';
      // 导进来的数要能看见 —— 刷新当前视图。
      const event = new CustomEvent('shopee:seller-centre-ad-imported', { detail: body });
      window.dispatchEvent(event);
    } catch (error) {
      setResult(error.message || String(error), 'warn');
    } finally {
      importButton.disabled = false;
    }
  });

  closeButton?.addEventListener('click', () => modal.classList.add('hidden'));
  openButton?.addEventListener('click', () => {
    modal.classList.remove('hidden');
    setResult('', '');
    previewHost.innerHTML = '';
  });

  window.ShopeeSellerCentreAdImport = {
    open(shops) {
      fillShops(shops || []);
      modal.classList.remove('hidden');
      setResult('', '');
      previewHost.innerHTML = '';
    },
  };
})();
