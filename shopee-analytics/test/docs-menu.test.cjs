'use strict';

/**
 * 右上角「显示说明」下拉的回归测试。
 *
 * ★ 这个下拉要解决什么
 *   Privacy Policy 的固定地址是 /Privacy（匿名可访问）。
 *   页面右上角给它一个入口 —— 藏在「显示说明」下拉里，
 *   和数据源状态、语言切换并排。
 *
 * ★ 锁住的点
 *   1. 入口在**右上角工具区**里（#appTopTools），不是侧边栏、不是页脚；
 *   2. 触发器文案是「显示说明」，菜单项文案是 Privacy Policy，链接指向 /Privacy；
 *   3. 菜单项用 <a> —— 它要能直接跳转、能被键盘聚焦；
 *   4. visibility 的两段 transition：收起时延后隐藏（淡出走得完），
 *      展开时立即可见 —— 否则 visibility 跟着过渡延后生效，
 *      点下去看着像"没反应"（这正是 2026-12-10 那次踩的坑）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const webDir = path.join(__dirname, '..', 'web');
const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
const styles = fs.readFileSync(path.join(webDir, 'styles.css'), 'utf8');
const menuScript = fs.readFileSync(path.join(webDir, 'docs-menu-v1.js'), 'utf8');

// ---- 1. 入口在右上角工具区 ------------------------------------------------

const topTools = indexHtml.slice(
  indexHtml.indexOf('<div class="app-topbar-tools" id="appTopTools">'),
  indexHtml.indexOf('</div>\n      </div>', indexHtml.indexOf('<div class="app-topbar-tools" id="appTopTools">')),
);
assert.ok(topTools.length > 100, '找不到右上角工具区');
assert.match(topTools, /class="docs-menu-wrap"/, '「显示说明」下拉应当在右上角工具区里');
assert.match(topTools, /id="docsMenuTrigger"/, '右上角工具区里要有触发按钮');

// 不在侧边栏里（侧边栏是 .side-nav）
const sideNav = indexHtml.slice(indexHtml.indexOf('<nav'), indexHtml.indexOf('</nav>'));
assert.doesNotMatch(sideNav, /docs-menu-wrap/, '下拉不应放在侧边栏里');

// ---- 2. 文案与链接 --------------------------------------------------------

assert.match(
  indexHtml,
  /class="docs-trigger"[^>]*>显示说明/,
  '触发器文案应为「显示说明」',
);
assert.match(
  indexHtml,
  /class="docs-item"[^>]*href="\/Privacy"[^>]*>Privacy Policy</,
  '菜单项应为指向 /Privacy 的 Privacy Policy',
);
// 链接必须是绝对路径 /Privacy（不是相对路径），否则在子路径下会 404。
assert.doesNotMatch(indexHtml, /href="privacy\.html"/, 'Privacy Policy 应指向固定地址 /Privacy');

// ---- 3. 可访问性 ----------------------------------------------------------

assert.match(indexHtml, /aria-haspopup="true"/, '触发器要声明 aria-haspopup');
assert.match(indexHtml, /aria-expanded="false"/, '触发器要有 aria-expanded 初始状态');
assert.match(indexHtml, /role="menu"/, '弹出层要有 role=menu');
assert.match(indexHtml, /role="menuitem"/, '菜单项要有 role=menuitem');
assert.match(indexHtml, /aria-labelledby="docsMenuTrigger"/, '弹出层要关联到触发器');

// ---- 4. 脚本挂载 ----------------------------------------------------------

assert.match(
  indexHtml,
  /<script src="\/docs-menu-v1\.js" defer><\/script>/,
  'docs-menu-v1.js 必须被 index.html 加载',
);

// ---- 5. ★ visibility 的两段 transition -------------------------------------
//   这是本轮真正踩到的坑：visibility 写在 transition 里会被延后生效，
//   点「显示说明」看着像没反应（headless 下甚至一直 hidden）。

const popoverRule = styles.slice(styles.indexOf('.docs-popover{'), styles.indexOf('.docs-menu-wrap:hover'));
assert.ok(popoverRule.length > 100, '找不到 .docs-popover 样式');
assert.match(
  popoverRule,
  /transition:[^;]*visibility 0s linear \.14s/,
  '收起时 visibility 必须延后 0.14s 变 hidden（让淡出走完）',
);

const openRules = styles.slice(styles.indexOf('.docs-menu-wrap:hover .docs-popover'));
assert.match(
  openRules,
  /transition:[^;]*visibility 0s linear 0s/,
  '展开时 visibility 必须立即生效（延迟清零），否则点了像没反应',
);
assert.match(openRules, /\.docs-menu-wrap\.is-open \.docs-popover/, '要点开状态（由脚本切换）的规则');

// ---- 6. 脚本行为 ----------------------------------------------------------

assert.match(menuScript, /docsMenuTrigger/, '脚本要找到触发器');
assert.match(menuScript, /aria-expanded/, '脚本要维护 aria-expanded');
assert.match(menuScript, /is-open/, '脚本要切换 is-open 类');
assert.match(menuScript, /Escape/, 'Esc 要能收起菜单');
assert.match(menuScript, /addEventListener\('click'/, '点击要能开关菜单');
// 菜单项是链接 —— 脚本不能拦掉它的默认跳转。
assert.doesNotMatch(
  menuScript,
  /preventDefault\(\)[\s\S]{0,200}docs-item/,
  '不得拦掉菜单项的默认跳转（它要能直接打开 /Privacy）',
);

console.log('docs menu tests: ok');
