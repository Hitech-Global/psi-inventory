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

// ★ 两个执行路径的要求**相反**，所以不能一刀切：
//
//   A) `powershell -File script.ps1` —— 按**文件**读。
//      PowerShell 5.1 读不带 BOM 的 UTF-8 时按 ANSI 码页（cp936）解码，
//      中文注释变乱码，某些字节组合破坏语句结构 →
//      不报语法错，而是 cmdlet 收到 null 参数
//      （"Register-ScheduledTask : 无法对参数 Action 执行参数验证"）。
//      → 这些脚本**必须**带 BOM。
//
//   B) `irm <url> | iex` —— 按**字符串**读。
//      irm 把响应解码成字符串时，前导 BOM 会被 ANSI 码页转成三个 '?'，
//      于是 `<#` 不在行首 → 块注释没有开 → 整份文件被当成代码。
//      实测：带 BOM 时 14 个解析错误，不带 BOM 时 0 个。
//      → 走这条路的脚本**必须不带** BOM。
//
// 所以：BOM 的有无取决于脚本**怎么被调用**，不是脚本本身的美德。
const NO_BOM_SCRIPTS = new Set([
  // 走 `irm | iex`
  'deploy/bootstrap-self-deploy.ps1',
]);

const missing = [];
const unexpectedBom = [];
for (const file of scripts) {
  // ★ 归一化成**正斜杠**再比对白名单 ——
  //   path.relative() 在 Windows 上返回反斜杠（deploy\bootstrap-self-deploy.ps1），
  //   在 Linux/macOS 上返回正斜杠（deploy/bootstrap-self-deploy.ps1）。
  //   白名单写的是正斜杠，所以不归一化的话，**在 Windows 上会误判**
  //   「bootstrap-self-deploy.ps1 缺 BOM」（它其实在 NO_BOM_SCRIPTS 里，是故意不带的）。
  //   CI 在 Ubuntu 上跑，看不出这个问题；但生产机交叉验证时会一直红，
  //   真实的失败就被淹没（2026-12-14 踩过）。
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const bytes = fs.readFileSync(file);
  const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  if (NO_BOM_SCRIPTS.has(rel)) {
    if (hasBom) unexpectedBom.push(rel);
  } else if (!hasBom) {
    missing.push(rel);
  }
}

assert.deepEqual(
  missing,
  [],
  `these PowerShell scripts are missing the UTF-8 BOM — on a Chinese-locale PowerShell 5.1 `
  + `they decode as cp936 mojibake, which silently breaks statement structure and makes `
  + `Register-ScheduledTask fail with a null Action: ${missing.join(', ')}`,
);
assert.deepEqual(
  unexpectedBom,
  [],
  `these scripts are executed through "irm | iex", where a leading BOM becomes three `
  + `'?' characters and the block comment never opens: ${unexpectedBom.join(', ')}`,
);

// ---- 明确点名那几个自部署脚本 ——
//   它们带中文注释，最容易在编辑时被工具重写成无 BOM。
for (const name of [
  'deploy/install-self-deploy.ps1',
  'deploy/deploy-on-push.ps1',
  'deploy/deploy-analytics-windows.ps1',
]) {
  const full = path.join(ROOT, name);
  assert.ok(fs.existsSync(full), `${name} 应该在`);
  const bytes = fs.readFileSync(full);
  assert.ok(
    bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
    `${name} 必须带 UTF-8 BOM（它是通过 -File 执行的）`,
  );
}

// ---- bootstrap 不带 BOM；它现在从**归档**取安装脚本，BOM 由归档自带 ----
// ★ 2026-12-08 架构调整后，bootstrap 不再「下载脚本再补 BOM」：
//   它下载的是 GitHub 的**归档 zip**，里面的 .ps1 就是仓库里那份
//   （git 里的文件内容原样进归档，**BOM 也原样保留**）✅
//   → 装出来的 install-self-deploy.ps1 自带 BOM，`powershell -File` 直接能跑。
//   → 所以这里只需要断言：仓库里那些「走 -File 执行」的脚本都带 BOM
//     （上面的通用扫描已经覆盖了），bootstrap 不带（走 irm | iex）。
{
  const bytes = fs.readFileSync(path.join(ROOT, 'deploy/bootstrap-self-deploy.ps1'));
  assert.ok(
    !(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf),
    'bootstrap 走 irm | iex —— 带 BOM 会被转成三个 ? 导致块注释不开',
  );
  // 归档会原样带走 BOM —— 确认仓库里那几个脚本确实是带 BOM 的
  for (const name of [
    'deploy/install-self-deploy.ps1',
    'deploy/auto-deploy.ps1',
    'deploy/deploy-analytics-windows.ps1',
  ]) {
    const b = fs.readFileSync(path.join(ROOT, name));
    assert.ok(
      b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf,
      `${name} 必须带 UTF-8 BOM —— 它是通过 -File 执行的，而归档会原样带走 BOM`,
    );
  }
}


// ---- ★★ 纯 ASCII 约束：为了 `irm | iex` 那条路 ----
// 2026-12-08 实测踩到的坑：
//   一行安装命令 `irm <url> | iex` 在生产机上直接报了一堆
//   「表达式或语句中包含意外的标记」—— 看着像语法错误，实际是编码问题：
//
//   1. `irm` 下载字节并解码成 string，**前导 UTF-8 BOM 在这一步被消费掉**；
//   2. `iex` 解析这个 string 时，PowerShell 5.1 会按**当前 ANSI 码页**
//      （中文系统是 cp936）重新编码；
//   3. UTF-8 的中文字节被当 cp936 读 → 乱码 → 某些字节组合破坏语句结构
//      → 报出来的是「unexpected token」而不是语法错误。
//
// ★ 用真实 PowerShell 复现过：把中文版本按 cp936 解码后
//   解析错误数 = 1（"The Try statement is missing its Catch or Finally block"），
//   而纯 ASCII 版本 = 0。
//
// → 所以凡是要经由 `irm | iex` 执行的脚本，正文必须是纯 ASCII。
//   （文件仍保留 BOM —— 直接 `& file.ps1` 执行时需要它 ——
//     但对 `irm | iex` 这条路，BOM 已不再承重。）
//
// ★ 例外：路径里如果有中文，不能直接写出来。
//   用 [char]0xNNNN 拼 —— 注意 PowerShell **不认 C 风格的 \uXXXX**
//   （单双引号都不认，那是 C# 的规则），只有 [char]0xNNNN 在所有版本都对。
const ASCII_ONLY_SCRIPTS = [
  'deploy/bootstrap-self-deploy.ps1',
];

for (const name of ASCII_ONLY_SCRIPTS) {
  const full = path.join(ROOT, name);
  assert.ok(fs.existsSync(full), `${name} 应该在`);
  // 读的时候去掉 BOM —— 它本身是 U+FEFF，属于非 ASCII，
  // 但它是编码标记而不是正文，不算「中文注释」。
  const text = fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, '');
  const offending = text
    .split('\n')
    .map((line, index) => ({ line: index + 1, text: line }))
    .filter(row => [...row.text].some(ch => ch.codePointAt(0) > 0x7f));
  assert.deepEqual(
    offending.map(row => row.line),
    [],
    `${name} must be pure ASCII — it runs through "irm | iex", where PowerShell 5.1 `
    + `re-encodes the string with the ANSI code page and Chinese bytes turn into `
    + `mojibake that breaks the parser: ${offending.map(r => `${r.line}: ${r.text.trim()}`).join(' | ')}`,
  );
}

// ---- 路径用 [char]0xNNNN 构造，而不是 \uXXXX ----
// ★ PowerShell 不认 \uXXXX —— 实测 Invoke-Expression '"D:\u7535..."'
//   得到的是字面量 "D:\u7535..."，路径全错。
assert.match(
  fs.readFileSync(path.join(ROOT, 'deploy/bootstrap-self-deploy.ps1'), 'utf8'),
  /\[char\]0x7535/,
  'the Chinese path must be built from [char]0xNNNN codes',
);
assert.doesNotMatch(
  fs.readFileSync(path.join(ROOT, 'deploy/bootstrap-self-deploy.ps1'), 'utf8'),
  /\\u[0-9a-fA-F]{4}/,
  '★ PowerShell does not understand \\uXXXX escapes - [char]0xNNNN is the portable form',
);

console.log(`PowerShell BOM tests: ok (${scripts.length} scripts checked)`);
