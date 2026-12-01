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
  // ── 侧栏上有这个入口，且在 Shopee 区块里 ──────────────────────
  assert(html.includes('data-side-action="ad-group-import"'), 'the import entry is not in the navigation');
  const shopeeGroup = html.slice(
    html.indexOf('<div class="side-group-title">Shopee</div>'),
    html.indexOf('<div class="side-group-title">TikTok</div>'),
  );
  assert(shopeeGroup.includes('data-side-action="ad-group-import"'), 'the import entry is not in the Shopee group');
  assert(shopeeGroup.includes('导入数据'), 'the import entry has no name the reader recognises');

  // ── 它打开的是已经存在的那个对话框 ────────────────────────────
  assert(html.includes('id="adGroupImportModal"'), 'the import dialog is not there');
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
