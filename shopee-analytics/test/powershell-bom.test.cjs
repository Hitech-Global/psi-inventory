'use strict';

/**
 * PowerShell 脚本必须带 UTF-8 BOM。
 * ============================================================================================
 * ★ 这是 2026-11-02 踩过的坑，也是**最隐蔽**的一个 ——
 *   症状：`Register-ScheduledTask : 无法对参数"Action"执行参数验证。参数为 Null 或空`
 *   而 `New-ScheduledTaskAction` 单独测**完全正常**。
 *
 * ★ 根因：PowerShell 5.1 读**不带 BOM 的 UTF-8** 时，
 *   按系统 ANSI 码页（中文系统是 cp936）解码 →
 *   中文注释变成乱码 → 某些字节组合破坏语句结构 →
 *   **不报语法错**，而是让 cmdlet 收到 null 参数。
 *
 * ★ 为什么值得单独写一个测试 ——
 *   CI 里已经有这个检查（.github/workflows/shopee-analytics-ci.yml），
 *   但它要 push 到 GitHub 才跑得到。
 *   而「写脚本 → 本地跑 → 部署」这条路上，
 *   缺 BOM 的脚本在生产机上会**静默失败**：
 *   计划任务注册不上去，功能看着像装好了，其实没装。
 *   → 所以本地也要挡一道。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function listPowerShellScripts(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listPowerShellScripts(full, acc);
    else if (entry.name.endsWith('.ps1')) acc.push(full);
  }
  return acc;
}

const scripts = listPowerShellScripts(ROOT);
assert.ok(scripts.length > 0, '应该能找到 PowerShell 脚本');

const missing = [];
for (const file of scripts) {
  const bytes = fs.readFileSync(file);
  const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  if (!hasBom) missing.push(path.relative(ROOT, file));
}

assert.deepEqual(
  missing,
  [],
  `these PowerShell scripts are missing the UTF-8 BOM — on a Chinese-locale PowerShell 5.1 `
  + `they decode as cp936 mojibake, which silently breaks statement structure and makes `
  + `Register-ScheduledTask fail with a null Action: ${missing.join(', ')}`,
);

// ---- 明确点名那几个自部署脚本 ——
//   它们带中文注释，最容易在编辑时被工具重写成无 BOM。
for (const name of [
  'deploy/bootstrap-self-deploy.ps1',
  'deploy/install-self-deploy.ps1',
  'deploy/deploy-on-push.ps1',
]) {
  const full = path.join(ROOT, name);
  assert.ok(fs.existsSync(full), `${name} 应该在`);
  const bytes = fs.readFileSync(full);
  assert.ok(
    bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
    `${name} 必须带 UTF-8 BOM`,
  );
}

console.log(`PowerShell BOM tests: ok (${scripts.length} scripts checked)`);
