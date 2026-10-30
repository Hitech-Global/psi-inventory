'use strict';
// 可移植性守卫：源码 / 脚本 / 测试中禁止出现写死的开发机绝对路径。
//
// 背景：test/app-perf.test.cjs 曾硬编码某台开发机的家目录绝对路径，
// 导致该文件 35 个用例在其它机器上全部因 MODULE_NOT_FOUND 失败，
// 而本地开发机因为路径恰好存在所以看不出来。
//
// 本守卫扫描仓库内受版本控制的脚本类文件，发现下列绝对路径即失败：
//   - /Users/<某人>/...   （macOS 开发者家目录）
//   - /home/<某人>/...    （Linux 开发者家目录）
//   - C:\Users\<某人>\... （Windows 开发者家目录）
//
// 允许的例外：
//   - 仓库根目录之外的历史归档文档（docs/reports/ 等纯记录性文档）
//   - 明确标注为「示例/占位」的注释行（用 @portable-path-ignore 标注）
//
// 统一做法：一律用 path.join(__dirname, '..', ...) 相对定位仓库根目录。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..');

// 只扫描「会被执行到」的脚本类文件；纯文档（*.md）不纳入，避免历史报告被误判
const SCAN_EXT = new Set(['.js', '.cjs', '.mjs', '.sh']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.pgtest', 'data', 'backups', 'logs', '.workbuddy']);

// 匹配开发机家目录绝对路径；行内出现 @portable-path-ignore 视为有意豁免
const ABS_HOME_RE = /(^|[^\w])\/(?:Users|home)\/[A-Za-z0-9._-]+\//;
const ABS_WIN_RE = /[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\/;

function collectFiles(dir, acc) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && entry.name !== '.github') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collectFiles(full, acc);
      continue;
    }
    if (SCAN_EXT.has(path.extname(entry.name))) acc.push(full);
  }
  return acc;
}

test('脚本与测试中不得写死开发机绝对路径', () => {
  const files = collectFiles(REPO, []);
  assert.ok(files.length > 0, '未扫描到任何脚本文件，扫描范围可能失效');

  const violations = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (line.includes('@portable-path-ignore')) return;
      if (!ABS_HOME_RE.test(line) && !ABS_WIN_RE.test(line)) return;
      violations.push(`${path.relative(REPO, file)}:${i + 1}: ${line.trim()}`);
    });
  }

  assert.deepEqual(
    violations,
    [],
    '检测到写死的开发机绝对路径，请改用 path.join(__dirname, "..", ...)：\n' + violations.join('\n')
  );
});

test('app-perf 测试通过仓库相对路径定位 app.js / app-perf.js', () => {
  const src = fs.readFileSync(path.join(__dirname, 'app-perf.test.cjs'), 'utf8');
  assert.match(src, /path\.resolve\(__dirname, '\.\.'\)/, 'app-perf.test.cjs 应基于 __dirname 解析仓库根目录');
  assert.match(src, /APP_PERF_JS = path\.join\(REPO_ROOT, 'app-perf\.js'\)/, '缺少 APP_PERF_JS 常量');
  assert.match(src, /APP_JS = path\.join\(REPO_ROOT, 'app\.js'\)/, '缺少 APP_JS 常量');
});
