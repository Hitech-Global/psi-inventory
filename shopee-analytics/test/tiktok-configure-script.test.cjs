'use strict';

/**
 * TikTok 一键配置脚本的结构性测试。
 *
 * ★ 为什么要有这个
 *   这个脚本要在**生产机**上、**手动**执行，用户看得见的是它的输出。
 *   它有几处一旦写错就会直接害到生产：
 *     1. 路径写死 —— 主机迁移过，写死绝对路径会让脚本在新机器上直接罢工；
 *     2. 凭据进 Git —— 脚本本身必须不含任何真实凭据；
 *     3. 覆盖已有配置 —— 只能替换/追加 TikTok 变量，其余原样保留；
 *     4. 写坏 .env 编码 —— 带 BOM 会让第一行变量名带不可见前缀，读不出来。
 *
 *   它无法在 CI 里真跑（要交互输入 + 要 Docker），所以用静态断言把边界锁住。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const scriptPath = path.join(__dirname, '..', 'deploy', 'desktop', 'configure-tiktok.ps1');
const script = fs.readFileSync(scriptPath, 'utf8');

// ---- 1. 编码：必须 UTF-8 BOM + CRLF ---------------------------------------

const bytes = fs.readFileSync(scriptPath);
assert.ok(
  bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
  'PowerShell 脚本必须带 UTF-8 BOM，否则中文系统上的 PS 5.1 会按 cp936 解码成乱码',
);
assert.ok(bytes.includes(Buffer.from('\r\n')), '脚本应为 CRLF 换行');

// ---- 2. 不得含任何真实凭据 ------------------------------------------------

// 脚本里只能出现「变量名 = 从交互输入取值」的形态，不能有写死的值。
assert.doesNotMatch(
  script,
  /TIKTOK_(APP_KEY|APP_SECRET|SERVICE_ID|MARKETING_APP_ID|MARKETING_APP_SECRET)\s*=\s*[^\s'$][^\r\n]*/,
  '脚本里不能出现写死的凭据值',
);
// 所有凭据都必须来自 Read-Secret（不回显输入）。
assert.match(script, /function Read-Secret/, '必须用 Read-Secret 读取凭据');
assert.match(script, /-AsSecureString/, '凭据必须以 SecureString 读取，屏幕不回显');
const secretReads = (script.match(/Read-Secret '/g) || []).length;
assert.strictEqual(secretReads, 5, '应当交互式询问 5 个凭据');
// 不得把凭据打印到输出或日志。
assert.doesNotMatch(
  script,
  /Write-(Host|Output|Log)[^\r\n]*\$\(values\[/,
  '不得把凭据值写进输出',
);
assert.doesNotMatch(
  script,
  /Out-File|Add-Content|Set-Content[^\r\n]*\$\(values\[/,
  '不得把凭据值写进日志文件',
);

// ---- 3. 路径不能写死，必须能向上逐级查找 ----------------------------------

// 旧主机路径已失效，脚本不得再依赖任何绝对路径。
assert.doesNotMatch(
  script,
  /[A-Za-z]:\\[^'"\r\n]*电商数据分析系统/,
  '不得写死旧主机的绝对路径',
);
assert.match(script, /while \(\$null -ne \$dir\)/, '必须从当前目录向上逐级查找仓库');
assert.match(script, /Get-Item -LiteralPath \$here/, '向上查找必须基于当前目录');
// -RepoRoot 必须支持三种指向。
for (const suffix of [
  'shopee-analytics\\deploy\\desktop\\runtime\\.env',
  'deploy\\desktop\\runtime\\.env',
  'runtime\\.env',
]) {
  assert.ok(
    script.includes(`Join-Path $RepoRoot '${suffix}'`),
    `-RepoRoot 应支持指向 ${suffix}`,
  );
}

// ---- 4. 只能替换/追加 TikTok 变量，其余原样保留 ------------------------------

assert.ok(
  script.includes('$remaining[$i] = "$key=$($values[$key])"'),
  '已有行应原地替换',
);
assert.match(script, /\$toAppend/, '不存在的变量应追加');
assert.match(script, /if \(\$line -match '\^\\s\*#'\) \{ continue \}/, '注释行必须原样保留');
assert.ok(
  script.includes("if ($line -notmatch '^\\s*([A-Z0-9_]+)\\s*=') { continue }"),
  '非变量行必须原样保留',
);

// ---- 5. .env 必须无 BOM（与脚本本身的 BOM 相反）---------------------------

assert.match(
  script,
  /WriteAllText\(\$envPath, \$text, \(New-Object System\.Text\.UTF8Encoding\(\$false\)\)\)/,
  '.env 必须以无 BOM 的 UTF-8 写出，否则首行变量名会带不可见前缀',
);

// ---- 6. 写入前必须备份 ----------------------------------------------------

assert.match(script, /\$bak = "\$envPath\.bak\.\$stamp"/, '备份文件名必须带时间戳');
assert.match(script, /Copy-Item -LiteralPath \$envPath -Destination \$bak -Force/, '写入前必须备份');

// ---- 7. 生效方式：必须重建容器 --------------------------------------------

assert.match(
  script,
  /'--env-file', 'runtime\/\.env', 'up', '-d', '--force-recreate', 'app', 'oauth', 'worker'/,
  '必须重建 app/oauth/worker —— 环境变量是容器启动时读的',
);

// ---- 8. Compose 探测要兼容生产已知问题 ------------------------------------

// PS 5.1 下 $ErrorActionPreference='Stop' 会把 native command 的 stderr 当 terminating error。
assert.match(script, /\$ErrorActionPreference = 'Continue'/, '调用 native 命令时必须临时切到 Continue');
// 必须先试插件、再回退独立 docker-compose.exe。
assert.match(script, /docker compose version/, '必须探测 docker compose 插件');
assert.match(script, /docker-compose\.exe/, '插件不可用时必须回退到独立的 docker-compose.exe');
// 调用必须用数组展开，不能拼字符串。
assert.match(script, /& \$composeExecutable @composePrefix @composeArgs/, 'compose 调用必须用数组展开');

// ---- 9. 自检只回「配没配」，不回值 -----------------------------------------

assert.match(script, /配置自检（不显示值）/, '自检要标明不显示值');
assert.match(script, /if \(\$present\) \{ '已配置' \} else \{ '★ 未配置' \}/, '自检只输出布尔状态');

// ---- 10. 不得破坏自动部署对 .env 的保护 ------------------------------------

const autoDeploy = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'auto-deploy.ps1'), 'utf8');
assert.match(autoDeploy, /\/XD \.git node_modules runtime/, '自动部署必须排除 runtime 目录');
assert.match(autoDeploy, /\/XF \.env/, '自动部署必须排除 .env 文件');

console.log('tiktok configure script tests: ok');
