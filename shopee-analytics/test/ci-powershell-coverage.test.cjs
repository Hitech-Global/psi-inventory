'use strict';

/**
 * CI 的 Windows 语法检查覆盖范围测试。
 *
 * ★ 为什么要有这个
 *   configure-tiktok.ps1 是要**在生产机上用 Windows PowerShell 5.1 手动执行**的脚本。
 *   它解析不过就等于没法用 —— 而 Mac 本地没有 pwsh/powershell，
 *   语法只能在 CI 的 windows runner 上验。
 *
 *   所以这里做两件事：
 *     1. 确认 CI 确实检查了它（workflow 文件里写了，CI 就一定会跑）；
 *     2. 把 CI 里那条「不得含字面量凭据」的判定逻辑在本地复刻一遍，
 *        并做正反验证 —— 防止有人改坏那条正则，它却一直"通过"。
 *        ★ 之前就踩过：正则要求键必须带引号，而脚本里是带引号的形态，
 *          改一下引号就能绕过；再早一版更是匹配 0 条、形同虚设。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const ciPath = path.join(root, '.github', 'workflows', 'shopee-analytics-ci.yml');
const safetyPath = path.join(root, '.github', 'workflows', 'shopee-desktop-deploy-safety.yml');
const ci = fs.readFileSync(ciPath, 'utf8');
const safety = fs.readFileSync(safetyPath, 'utf8');
const scriptPath = path.join(root, 'shopee-analytics', 'deploy', 'desktop', 'configure-tiktok.ps1');
const script = fs.readFileSync(scriptPath, 'utf8');

const SCRIPT_REL = 'shopee-analytics/deploy/desktop/configure-tiktok.ps1';

// ---- 1. 两条 CI 路径都要检查这个脚本 --------------------------------------

assert.ok(
  ci.includes(`'${SCRIPT_REL}'`),
  'shopee-analytics-ci.yml 的解析清单里必须包含 configure-tiktok.ps1',
);
assert.ok(
  safety.includes(`'${SCRIPT_REL}'`),
  'shopee-desktop-deploy-safety.yml 的解析清单里必须包含 configure-tiktok.ps1',
);

// ---- 2. 必须按 5.1 的规矩再解析一次（不只是 pwsh）------------------------

// 上面的 job 跑在 pwsh(PowerShell 7) 上；5.1 的语法规则更严。
assert.match(
  ci,
  /shell: powershell[\s\S]{0,400}configure-tiktok\.ps1/,
  '必须有一个用 Windows PowerShell 5.1 解析该脚本的步骤',
);
assert.match(
  ci,
  /\[System\.Management\.Automation\.Language\.Parser\]::ParseFile/,
  '必须真正调用 PowerShell 解析器，而不是靠正则猜语法',
);

// ---- 3. 凭据安全检查必须存在，且逻辑要真的有效 ----------------------------

assert.match(
  ci,
  /Ensure the TikTok config script carries no literal credentials/,
  'CI 里必须有凭据安全检查步骤',
);
assert.match(
  ci,
  /Read-Secret/,
  'CI 的凭据检查必须认识 Read-Secret 这种合法形态',
);

// 复刻 CI 里的判定逻辑（与 workflow 里的正则同构）。
const credentialNames = 'TIKTOK_APP_KEY|TIKTOK_APP_SECRET|TIKTOK_SERVICE_ID|TIKTOK_MARKETING_APP_ID|TIKTOK_MARKETING_APP_SECRET';
// ★ 与 CI workflow 里的正则同构。
//   键的形态有四种：'TIKTOK_APP_KEY' = / TIKTOK_APP_KEY = /
//   $values['TIKTOK_APP_KEY'] = / $values.TIKTOK_APP_KEY =
//   —— 少覆盖一种，就会留下「改个写法就能绕过凭据检查」的口子。
//   （$values[...] 这个形态曾经就是个真实缺口：原正则匹配不上。）
// ★ 与 CI workflow 里的正则**语义等价**（CI 那条放在 PowerShell 单引号字符串里，
//   用 [$] 表示字面 $；这里用 \\$ 转义，含义相同）。
//   键的形态有四种：'TIKTOK_APP_KEY' = / TIKTOK_APP_KEY = /
//   $values['TIKTOK_APP_KEY'] = / $values.TIKTOK_APP_KEY =
//   —— 少覆盖一种，就会留下「改个写法就能绕过凭据检查」的口子。
//   （$values[...] 这个形态曾经就是个真实缺口：原正则匹配不上。)
const assignment = new RegExp(
  `(?<key>[$]values(?:\\[['"\`]?|\\.)?(?:${credentialNames})['"\`]?\\]|['"\`]?(?:${credentialNames})['"\`]?)\\s*=\\s*(?<value>.+)$`,
  'gm',
);
function scanForLiteralCredentials(text) {
  const bad = [];
  for (const m of text.matchAll(assignment)) {
    const value = m.groups.value.trim();
    if (value.startsWith('Read-Secret')) continue;
    bad.push(m.groups.key);
  }
  return bad;
}

// 当前脚本必须干净。
assert.deepStrictEqual(
  scanForLiteralCredentials(script),
  [],
  '仓库里的 configure-tiktok.ps1 不得含任何字面量凭据',
);

// ★ 正反验证：注入字面量必须被抓到，否则这条检查形同虚设。
const injections = [
  ["'TIKTOK_APP_KEY'              = Read-Secret '① Shop 应用 App Key'",
   "'TIKTOK_APP_KEY'              = 'sk_live_abcdef123456789'"],
  ["'TIKTOK_APP_SECRET'           = Read-Secret '② Shop 应用 App Secret'",
   'TIKTOK_APP_SECRET=hunter2secret'],
  ["'TIKTOK_SERVICE_ID'           = Read-Secret '③ Shop 应用 Service ID（应用详情 → 授权的 API 服务）'",
   '"TIKTOK_SERVICE_ID" = "svc-abc-123"'],
  // ★ $values[...] 形态 —— 曾经是个真实缺口：
  //   原正则匹配不上这种写法，于是「往 $values['TIKTOK_APP_KEY'] 里塞字面量」
  //   就能绕过凭据检查。现在必须也能抓到。
  //   （脚本里 Shop 三项是裸引号形态、Marketing 两项是 $values[...] 形态，
  //     这里两种都要覆盖到。）
  ["$values['TIKTOK_MARKETING_APP_ID']     = Read-Secret '④ Marketing 应用 App ID（TikTok for Business 门户）'",
   "$values['TIKTOK_MARKETING_APP_ID'] = '1234567890'"],
  ["$values['TIKTOK_MARKETING_APP_SECRET'] = Read-Secret '⑤ Marketing 应用 App Secret'",
   "$values['TIKTOK_MARKETING_APP_SECRET'] = 'sk_live_mkt_9876543210'"],
];
for (const [original, poisoned] of injections) {
  assert.ok(script.includes(original), `测试用的注入锚点不在脚本里：${original.slice(0, 40)}`);
  const mutated = script.replace(original, poisoned);
  assert.ok(
    scanForLiteralCredentials(mutated).length > 0,
    `注入字面量后必须被抓到（锚点：${poisoned.slice(0, 40)}）—— 检查逻辑失效了`,
  );
}

// Read-Secret 次数必须是 5（五个凭据）。
const reads = (script.match(/Read-Secret '/g) || []).length;
assert.strictEqual(reads, 5, '应当恰好交互式询问 5 个凭据');

// ---- 4. CI 里那条计数检查也要与本地一致 ----------------------------------

assert.match(
  ci,
  /expected 5 Read-Secret prompts/,
  'CI 里也要核对 Read-Secret 的次数',
);

// ---- 5. workflow 的触发条件要覆盖生产分支 --------------------------------

assert.match(ci, /push:/, 'CI 必须在 push 时触发');
assert.match(ci, /fix\/\*\*/, 'CI 必须覆盖生产所在的 fix/** 分支');
assert.match(
  ci,
  /shopee-analytics\/\*\*/,
  'CI 的 paths 必须覆盖 shopee-analytics 下的脚本改动',
);
// ★ main 也必须在触发范围内（2026-12-14 加）。
//   Shopee Analytics 同步回 main 之后就在主线上了；只认 feat/** 与 fix/**
//   的话，主线上的改动**一次都不会触发校验** ——
//   改坏了没人拦，auto-deploy 的 CI 门槛也查不到「该 SHA 有没有成功的运行」。
//   这条断言就是为了防止触发范围被静默收窄。
assert.match(
  ci,
  /branches:[\s\S]*?"main"/,
  'CI 必须覆盖 main —— Shopee Analytics 已经在主线上了，主线改动同样要过校验',
);

console.log('ci powershell coverage tests: ok');
