'use strict';

/**
 * 翻页控件的「每页条数」选择。
 *
 * ★ 全系统只有一套选项：10 / 20 / 50 条每页 ——
 *   页面不自己写死数字，后端也不接受别的口径冒充分页大小。
 * ★ 宿主只负责渲染 + 回调；改完条数后「回到第 1 页重新取」由各页面自己做，
 *   否则会把用户留在第 8 页，而新条数下根本没有第 8 页。
 * ★ 不在模块顶层读别的脚本的全局（全局探测测试要求延迟读取）。
 */
(function () {
  const OPTIONS = Object.freeze([10, 20, 50]);

  function isAllowed(value) {
    const n = Number(value);
    return OPTIONS.includes(n);
  }

  /**
   * @param {string} selector 宿主元素（渲染成 label + select）
   * @param {number} current 当前每页条数
   * @param {Function} onChange 切换后回调，收到 10 / 20 / 50
   */
  function mount(selector, current, onChange) {
    const host = document.querySelector(selector);
    if (!host) return;
    const value = isAllowed(current) ? Number(current) : OPTIONS[1];
    host.innerHTML = '<label class="page-size-label">每页条数</label>'
      + '<select class="page-size-select" aria-label="每页条数">'
      + OPTIONS.map(n => `<option value="${n}"${n === value ? ' selected' : ''}>${n} 条/页</option>`).join('')
      + '</select>';
    const select = host.querySelector('select');
    if (!select) return;
    // 用 onchange 而不是 addEventListener：mount 被重复调用时不会绑定多次。
    select.onchange = () => {
      const next = Number(select.value);
      if (!isAllowed(next) || next === value) return;
      if (typeof onChange === 'function') onChange(next);
    };
  }

  window.PageSize = { OPTIONS, isAllowed, mount };
})();
