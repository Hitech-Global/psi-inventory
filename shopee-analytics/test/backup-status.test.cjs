'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createBackupStatusProvider } = require('../src/backup-status');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopee-backup-status-'));
  const file = path.join(dir, 'backup-status.json');
  const provider = createBackupStatusProvider({ statusFile: file });

  assert.strictEqual(await provider(), null);

  fs.writeFileSync(file, JSON.stringify({
    ok: true,
    completedAt: '2026-09-18T03:02:00Z',
    fileName: 'shopee-analytics-20260918.dump',
    sizeBytes: 12345,
    sha256: 'abc',
    nasCopiedAt: '2026-09-18T03:03:00Z',
    restoreVerifiedAt: '2026-09-01T03:30:00Z',
  }));

  const status = await provider();
  assert.strictEqual(status.ok, true);
  assert.strictEqual(status.sizeBytes, 12345);
  assert.strictEqual(status.fileName, 'shopee-analytics-20260918.dump');

  fs.writeFileSync(file, '{bad json');
  const broken = await provider();
  assert.strictEqual(broken.ok, false);
  assert(broken.error);

  // ★ 带 BOM 的状态文件必须照样读得出来。
  //   PowerShell 5.1 的 Set-Content -Encoding UTF8 会写 BOM，
  //   Node 的 readFile(..., 'utf8') 会把它留在字符串开头，
  //   JSON.parse 见到就抛 "Unexpected token" ——
  //   结果是备份明明成功，面板却显示「失败 / 最近成功: 从未」。
  fs.writeFileSync(file, '\uFEFF' + JSON.stringify({
    ok: true,
    completedAt: '2026-12-13T03:30:29Z',
    fileName: 'shopee-analytics-20261213-033002.dump',
    sizeBytes: 282256229,
  }));
  const withBom = await provider();
  assert.strictEqual(withBom.ok, true, '带 BOM 的状态文件不应被判为失败');
  assert.strictEqual(withBom.fileName, 'shopee-analytics-20261213-033002.dump');
  assert.strictEqual(withBom.sizeBytes, 282256229);

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('shopee backup status tests: ok');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
