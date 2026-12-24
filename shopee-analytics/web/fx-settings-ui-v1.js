'use strict';

/**
 * 系统设置 · 汇率换算。
 *
 * ★ 汇率由用户按自己的财务口径录入 —— 系统不抓实时汇率、不猜、不平均。
 * ★ 口径：1 人民币 = X 外币（例如 1 RMB = 2200 IDR）；换算时用外币金额 ÷ 汇率。
 * ★ 币种列表来自订单库里真实出现过的币种，没配汇率的也会列出来（空输入框）。
 * ★ 保存动作需要超管；前端只做校验，权限由后端再判一次。
 * ★ 不在模块顶层读别的脚本的全局（FxUi 在 load() 里延迟取）。
 */

(function () {
  let rows = [];
  let loading = false;

  function $(selector) { return document.querySelector(selector); }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function notice(text, kind = 'info') {
    const host = $('#fxSettingsNotice');
    if (!host) return;
    if (!text) { host.className = 'data-sync-notice hidden'; host.textContent = ''; return; }
    host.className = `data-sync-notice ${kind}`;
    host.textContent = text;
  }

  /** 汇率统一显示 / 保存为 2 位小数；空值保持空，不让 NUMERIC(24,12) 的尾零进输入框。 */
  function formatRate(value) {
    if (value === null || value === undefined || String(value).trim() === '') return '';
    const num = Number(value);
    return Number.isFinite(num) ? num.toFixed(2) : String(value);
  }

  function roundRate(value) {
    return Math.round(value * 100) / 100;
  }

  /** 已保存的 + 订单里出现但没保存的，合成一张表。 */
  function mergeRates(saved, currencies) {
    const index = new Map((saved || []).map(row => [String(row.currency).toUpperCase(), row]));
    const codes = [...index.keys()];
    for (const row of currencies || []) {
      const code = String(row.currency || '').toUpperCase();
      if (code && code !== 'CNY' && !index.has(code)) codes.push(code);
    }
    codes.sort();
    return codes.map(code => {
      const stored = index.get(code) || {};
      return {
        currency: code,
        ratePerCny: formatRate(stored.rate_per_cny ?? stored.ratePerCny),
        updatedAt: stored.updated_at || '',
        orders: (currencies || []).find(row => String(row.currency || '').toUpperCase() === code)?.orders || 0,
      };
    });
  }

  function render(data) {
    rows = mergeRates(data && data.rates, data && data.currencies);
    const host = $('#fxSettingsRatesBody');
    if (!host) return;
    if (!rows.length) {
      host.innerHTML = '<tr><td class="empty" colspan="4">当前订单库里没有外币金额，也没有已配置的汇率。</td></tr>';
    } else {
      host.innerHTML = rows.map(row => (
        `<tr data-fx-currency="${esc(row.currency)}">
           <td><strong>${esc(row.currency)}</strong><div class="fx-sub">订单 ${esc(Number(row.orders).toLocaleString('zh-CN'))} 笔</div></td>
           <td><span class="fx-prefix">1 人民币（RMB） = ? ${esc(row.currency)}</span>
             <input type="number" class="fx-rate-input" min="0.01" step="0.01" inputmode="decimal"
                    value="${esc(row.ratePerCny)}" placeholder="未配置"
                    aria-label="1 人民币兑多少 ${esc(row.currency)}"></td>
           <td class="fx-updated">${esc(row.updatedAt ? row.updatedAt.replace('T', ' ') + ' UTC' : '未配置')}</td>
           <td><button type="button" class="ghost fx-delete" data-fx-currency="${esc(row.currency)}"
                 ${row.updatedAt ? '' : 'disabled'}>删除</button></td>
         </tr>`
      )).join('');
    }
    const count = $('#fxSettingsCount');
    if (count) {
      const configured = rows.filter(row => row.updatedAt).length;
      count.textContent = `${configured} / ${rows.length} 个币种已配置`;
    }
    const basis = $('#fxSettingsBasis');
    if (basis && data && data.basis) basis.textContent = data.basis;
  }

  async function load() {
    if (loading) return;
    loading = true;
    try {
      window.FxUi?.mountSwitcher('#fxSettingsMode');
      const response = await fetch('/api/shopee-analytics/settings/exchange-rates', {
        headers: { accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      render(await response.json());
    } catch (error) {
      notice(`汇率配置未取到：${String((error && error.message) || error)}`, 'warn');
    } finally {
      loading = false;
    }
  }

  /** 从表格里收集输入；返回 {upserts, deletes, error}。 */
  function collect() {
    const upserts = [];
    const deletes = [];
    const host = $('#fxSettingsRatesBody');
    if (!host) return { upserts, deletes };
    for (const tr of host.querySelectorAll('tr[data-fx-currency]')) {
      const currency = tr.dataset.fxCurrency;
      const input = tr.querySelector('.fx-rate-input');
      const raw = input ? String(input.value || '').trim() : '';
      if (raw === '') {
        const stored = rows.find(row => row.currency === currency);
        if (stored && stored.updatedAt) deletes.push(currency);
        continue;
      }
      const parsed = Number(raw);
      const ratePerCny = Number.isFinite(parsed) ? roundRate(parsed) : NaN;
      if (!Number.isFinite(ratePerCny) || !(ratePerCny > 0)) {
        return { upserts: [], deletes: [], error: `${currency} 的汇率必须是大于 0 的数字，保留 2 位小数（1 人民币兑多少 ${currency}）。` };
      }
      upserts.push({ currency, ratePerCny });
    }
    return { upserts, deletes };
  }

  async function save() {
    const collected = collect();
    if (collected.error) { notice(collected.error, 'warn'); return; }
    const root = '/api/shopee-analytics/settings/exchange-rates';
    try {
      for (const currency of collected.deletes) {
        const response = await fetch(`${root}/${encodeURIComponent(currency)}`, { method: 'DELETE' });
        if (!response.ok) throw new Error(`删除 ${currency} 失败（HTTP ${response.status}）`);
      }
      if (collected.upserts.length) {
        const response = await fetch(root, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ rates: collected.upserts }),
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(body.message || `HTTP ${response.status}`);
        }
      }
      notice(`已保存 ${collected.upserts.length} 条汇率${collected.deletes.length ? `，删除 ${collected.deletes.length} 条` : ''}。订单金额可在页面上切换人民币显示。`, 'good');
      await load();
    } catch (error) {
      notice(`保存失败：${String((error && error.message) || error)}`, 'bad');
    }
  }

  function init() {
    $('#fxSettingsSaveBtn')?.addEventListener('click', () => { save(); });
    $('#fxSettingsReloadBtn')?.addEventListener('click', () => { load(); });
    $('#fxSettingsRatesBody')?.addEventListener('click', event => {
      const button = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('.fx-delete') : null;
      if (!button || button.disabled) return;
      const input = button.closest('tr')?.querySelector('.fx-rate-input');
      if (input) input.value = '';  // 置空 = 保存时删除，和保存按钮一起提交
    });
  }

  window.addEventListener('load', init);
  window.FxSettings = { load, render, save, collect, mergeRates, formatRate, roundRate };
})();
