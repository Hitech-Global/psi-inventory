'use strict';

/**
 * The window can be made big.
 *
 * The table has twelve columns. In a small window they do not all fit,
 * and the reader has to drag sideways to see what a row says. A button
 * that gives the whole screen to the window solves that.
 *
 * It is the window that grows, not the browser — the browser's own
 * buttons stay, so the reader can still get to another tab.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const source = read('web/platform-connections-ui-v1.js');
const styles = read('web/styles.css');

const test = () => {
  // ── 按钮在窗口头上 ────────────────────────────────────────────
  assert(source.includes('id="platformConnectionsExpand"'), 'there is no button to make the window big');
  assert(source.includes('connections-head-actions'), 'the button has no home');
  assert(source.includes('放大'), 'the button has no name a reader recognises');

  // ── 按下去会切换 ──────────────────────────────────────────────
  assert(source.includes("classList.toggle('is-expanded', expanded)"), 'the button does not change the window');

  // ── 变大之后是什么样 ──────────────────────────────────────────
  assert(styles.includes('.connections-backdrop.is-expanded'), 'there is no rule for the big window');
  assert(styles.includes('height:100%'), 'the big window does not take the whole height');
  assert(styles.includes('width:100%'), 'the big window does not take the whole width');
  // 浏览器自己的全屏不用 —— 那些按钮留着，读者切标签页方便。
  assert(!source.includes('requestFullscreen'), 'the browser is being put into full screen instead');

  // ── 按钮的样子 ────────────────────────────────────────────────
  assert(styles.includes('.connections-expand{'), 'the button has no appearance');
  assert(styles.includes('.connections-backdrop.is-embedded.is-expanded > .connections-modal > .connections-head > .connections-close{display:block}'), 'the close button is hidden in the expanded view');

  console.log('Connections expand tests: ok');
};

test();
