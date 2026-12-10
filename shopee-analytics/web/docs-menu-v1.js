'use strict';

/**
 * 右上角「显示说明」下拉菜单。
 * ============================================================================================
 * 这个菜单挂在页面右上角（.app-topbar-tools）里，「Privacy Policy」是它的一项，
 * 指向 /Privacy —— 那份政策的固定公开地址。
 *
 * ★ 为什么已经有 CSS 的 hover 展开，还要这一段脚本
 *   纯 CSS 的 :hover 展开对**键盘用户**不友好：Tab 走进菜单项时，
 *   鼠标并不在按钮上，菜单会立刻收起来，菜单项就永远点不到。
 *   所以这里补三件事：
 *     1. 点击也能开/关（触屏与「点一下看看里面有什么」的直觉）；
 *     2. aria-expanded 跟着实际状态走，读屏软件才知道开没开；
 *     3. 点外面、按 Esc 都收起 —— 不然菜单会一直挂在页面上。
 *
 * ★ 不做的
 *   不引入框架、不改全局样式。样式在 styles.css 的 .docs-menu-wrap 一节。
 */

(() => {
  const wrap = document.querySelector('.docs-menu-wrap');
  const trigger = document.getElementById('docsMenuTrigger');
  if (!wrap || !trigger) return;
  const popover = wrap.querySelector('.docs-popover');
  if (!popover) return;

  const setOpen = open => {
    wrap.classList.toggle('is-open', open);
    trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
  };

  const isOpen = () => wrap.classList.contains('is-open');

  trigger.addEventListener('click', event => {
    // 点按钮本身时不要连带触发 document 上的「点外面收起」。
    event.stopPropagation();
    setOpen(!isOpen());
  });

  // 点菜单外面 → 收起
  document.addEventListener('click', event => {
    if (isOpen() && !wrap.contains(event.target)) setOpen(false);
  });

  // Esc → 收起，并把焦点还给按钮
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !isOpen()) return;
    setOpen(false);
    trigger.focus();
  });

  // 菜单里用键盘上下键移动
  popover.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = Array.from(popover.querySelectorAll('a[href], button:not([disabled])'));
    if (!items.length) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown'
      ? (current + 1) % items.length
      : (current - 1 + items.length) % items.length;
    items[next].focus();
  });
})();
