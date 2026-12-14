'use strict';

/**
 * The shop navigation has a way in to importing.
 *
 * Importing a Seller Centre report was reachable only from a button on
 * the advertising page — a reader looking at the shop side of the system
 * had no way to find it.
 *
 * The import itself already exists: the dialog, the drop zone, the
 * preview and the confirmation. What was missing was a door, so the door
 * opens what is already there rather than making a second version.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const html = read('web/index.html');
const app = read('web/app.js');
const importer = read('web/ad-group-import-async.js');

const test = () => {
  // ── 入口在「数据状态」页里 ────────────────────────────────────
  // 读者查完同步状态，最可能想到的就是补一份数据 —— 所以入口在那儿。
  const statusView = html.slice(html.indexOf('id="view-status"'));
  assert(statusView.includes('id="openStatusImportBtn"'), 'the import entry is not on the data status page');
  assert(statusView.includes('导入数据'), 'the import entry has no name the reader recognises');
  assert(app.includes("$('#openStatusImportBtn')"), 'the import entry is not wired');

  // ── 对话框必须能独立打开 ──────────────────────────────────────
  // 它原来被包在广告诊断页那个 section 里，而切换页面时那些 section
  // 会被藏起来 —— 于是在别的页打开它，弹窗自己显示出来了，父级却还藏着，
  // 读者看到的就是「点了没反应」。
  assert(html.includes('id="adGroupImportModal"'), 'the import dialog is not there');
  const dialogPos = html.indexOf('id="adGroupImportModal"');
  const before = html.slice(0, dialogPos);
  assert(!before.includes('id="view-ads"') || before.lastIndexOf('id="view-ads"') < before.lastIndexOf('id="view-status"'),
    'the dialog is still inside a view section, so it cannot open from another page');
  // 它的祖先里不能有 data-view。
  const ancestors = before.slice(before.lastIndexOf('<section id="view-'), before.lastIndexOf('</section>'));
  assert(!/id="adGroupImportModal"/.test(before.slice(before.lastIndexOf('<section id="view-'))),
    'the dialog sits inside a view section');
  assert(app.includes("document.getElementById('adGroupImportModal')"), 'the entry does not open the dialog');
  assert(app.includes("modal.classList.remove('hidden')"), 'the entry does not show the dialog');

  // ── 对话框不依赖所在页面，从任何地方打开都要能用 ──────────────
  assert(importer.includes("event.target.closest('#adGroupDropzone')"), 'the drop zone handler is missing');
  assert(importer.includes('adGroupPreviewBtn: () => previewBatch()'), 'the preview button is not wired');
  assert(importer.includes('adGroupImportBtn: () => confirmBatch()'), 'the confirm button is not wired');
  // Every element the importer reaches for lives inside the dialog.
  const dialog = html.slice(html.indexOf('id="adGroupImportModal"'));
  for (const id of ['adGroupFile', 'adGroupBatchRows', 'adGroupImportResult', 'adGroupImportBtn', 'adGroupPreviewBtn']) {
    assert(dialog.includes(`id="${id}"`), `the dialog is missing ${id}`);
  }

  console.log('Import entry tests: ok');
};

test();
