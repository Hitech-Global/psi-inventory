'use strict';

/**
 * 增量取码（方案 A）的契约测试。
 *
 * ★ 为什么要有这组测试
 * --------------------
 * 部署链路一旦改坏，症状是「部署莫名变慢」或者「生产机上跑着旧代码」，
 * 现场只看得到一行日志，很难判断是取码方式退化还是网络抖动。
 * 所以把关键约定钉死：
 *
 *   1. auto-deploy.ps1 真的会用 git 增量取码（fetch --depth=1 + checkout）
 *   2. 增量取码失败时会退回归档路径，部署不会因为网络抖动整个停摆
 *   3. git checkout 会覆盖 live 的 docker-compose.yml —— 必须有保护
 *   4. 归档路径仍然是可用的保底（不依赖 .git 存在）
 *   5. 引导脚本存在且做对了关键动作
 *   6. DC 侧能把取码方式传下去
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DEPLOY_DIR = path.join(ROOT, 'deploy');
const PS1 = path.join(DEPLOY_DIR, 'auto-deploy.ps1');
const BOOTSTRAP = path.join(DEPLOY_DIR, 'bootstrap-git-source.ps1');
const SCRIPTS = path.join(ROOT, '..', 'scripts');

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

// ── 隧道连接保鲜 ──────────────────────────────────────────────
//
// ★ 2026-12-14：网站对访客基本打不开（公网 26/30 是 502），
//   而源站同一时刻 20/20 全 200 —— 坏的是 cloudflared 那条老连接。
//
// ★ 2026-12-14 晚：保鲜动作**从部署脚本搬到隧道守护脚本**
//   （deploy/desktop/keep-tunnel.ps1，SYSTEM 账户独占管理）。
//   原因有两条，都是实测出来的：
//   1. 部署脚本读不到守护进程实例的启动时间 —— 那些实例归 SYSTEM，
//      而部署是以 Administrator 触发的，`Get-Process` 的 StartTime
//      要 SeDebugPrivilege，于是每分钟一条 "Tunnel refresh skipped: 拒绝访问"，
//      纯噪声，而且**轮换一次都没真正成功**。
//   2. 两边都轮换就会打架 —— 曾造成双实例、间歇 502。
//   ⇒ 守护脚本自己跑在 SYSTEM 上，读自己的进程没有权限问题；
//     部署脚本则彻底不碰 cloudflared。
//
// ★ 这里锁两件事：
//   1. 部署脚本**不得**再有任何隧道轮换逻辑（防止双实例）；
//   2. 轮换顺序等保护**必须**在守护脚本里（顺序反了就有空窗，空窗对访客就是 502）。
function testTunnelRefresh() {
  const deployScript = fs.readFileSync(path.join(DEPLOY_DIR, 'auto-deploy.ps1'), 'utf8');
  const keeper = fs.readFileSync(path.join(DEPLOY_DIR, 'desktop', 'keep-tunnel.ps1'), 'utf8');

  // ── 1. 部署脚本不得再轮换隧道 ────────────────────────────────
  assert.doesNotMatch(deployScript, /Invoke-TunnelRefresh/,
    'the deployment script must NOT rotate the tunnel — the keeper owns it; '
    + 'two rotators fight each other and produce double instances (intermittent 502)');
  assert.doesNotMatch(deployScript, /cloudflared/i,
    'the deployment script must not touch cloudflared at all — '
    + 'it cannot read the keeper-owned instances (StartTime needs SeDebugPrivilege), '
    + 'so every round used to log a meaningless "Tunnel refresh skipped"');
  assert.doesNotMatch(deployScript, /Tunnel refresh/,
    'the deployment script must not log tunnel refreshes — that noise is gone');

  // ── 2. 轮换的保护必须在守护脚本里 ────────────────────────────
  assert.match(keeper, /function Rotate-Tunnel/,
    'the tunnel keeper must own the rotation');
  const rotate = keeper.match(/function Rotate-Tunnel[\s\S]*?\r?\n\}/);
  assert.ok(rotate, 'Rotate-Tunnel body must be present');
  const body = rotate[0];

  const startIndex = body.indexOf('Start-TunnelInstance');
  const readyIndex = body.indexOf('Wait-TunnelReady');
  const killIndex = body.indexOf('Stop-Process -Id $OldProcess.Id');
  assert.ok(startIndex > 0, 'the new instance must be started');
  assert.ok(readyIndex > startIndex, 'the new instance must be waited for');
  assert.ok(killIndex > readyIndex,
    'the old instance must be stopped only AFTER the new one registered its connections — '
    + 'the other order leaves a window in which visitors get 502');
  assert.match(body, /keeping the old one/,
    'when the new instance does not register, the old one must be kept');

  // ★ 探测必须用 curl.exe，不能用 Invoke-WebRequest。
  //   Invoke-WebRequest 遇到 302 会返回「操作已取消」/0 之类的假失败，
  //   于是每 3 分钟空转轮换一次 —— 而隧道其实一直是好的。
  assert.match(keeper, /curl\.exe/,
    'the keeper must probe with curl.exe');
  // ★ 排除注释行后再查 —— 注释里为了说明坑，会写出那个错误写法。
  const keeperCode = keeper
    .split('\n')
    .map(line => line.replace(/#.*$/, ''))
    .join('\n');
  assert.doesNotMatch(keeperCode, /Invoke-WebRequest/,
    'Invoke-WebRequest reports a false failure on the 302 redirect — use curl.exe');

  // ★ 启动时要收编已有实例、并在巡检时清掉多余的实例 ——
  //   否则机器重启后旧实例还在，新实例又起一个，就成了双实例。
  assert.match(keeper, /adopting the existing instance/,
    'the keeper must adopt the instance that is already running');
  assert.match(keeper, /stopping extra instance/,
    'the keeper must stop the extra instances it finds');

  // ★ PowerShell 5.1 没有三元运算符 —— 那是语法错误。
  assert.doesNotMatch(keeper, /\?\s*\r?\n/,
    'PowerShell 5.1 has no ternary operator — it is a syntax error there');
}

function testGitFetchIsUsed() {
  const ps1 = read(PS1);
  assert.ok(/fetch/.test(ps1), 'auto-deploy.ps1 必须包含 git fetch');
  assert.ok(/--depth=1/.test(ps1), '增量取码必须用 --depth=1 —— 否则会把整个历史拉下来');
  assert.ok(
    /refs\/remotes\/origin/.test(ps1),
    '必须把远端分支写到 refs/remotes/origin/<branch>，不能依赖默认的 FETCH_HEAD 之外的路径',
  );
  assert.ok(
    /checkout/.test(ps1) && /--detach/.test(ps1),
    '必须 checkout 到具体提交（--detach），保证部署的就是校验过 CI 的那一个',
  );
}

function testProxyIsBypassedForGit() {
  const ps1 = read(PS1);
  assert.ok(
    /http\.proxy=/.test(ps1),
    'git 必须绕过系统代理：生产机的 Clash Verge 对 github.com 的 CONNECT 隧道经常 502',
  );
  assert.ok(
    /http\.version=HTTP\/1\.1/.test(ps1),
    'git 必须用 HTTP/1.1：跨境链路上 HTTP/2 多路复用会被中途重置',
  );
  assert.ok(
    /http\.lowSpeedLimit=1/.test(ps1) && /http\.lowSpeedTime=/.test(ps1),
    '必须放宽 git 的低速判定：跨境带宽只有几十 KB/s，默认阈值会把正常传输判成失败',
  );
}

function testFallsBackToArchive() {
  const ps1 = read(PS1);
  assert.ok(
    /falling back to archive/i.test(ps1),
    '增量取码失败时必须退回归档路径，不能让部署因为网络抖动整个停摆',
  );
  // 归档路径必须仍然是完整的可用路径
  assert.ok(/archive\/\$remoteCommit\.zip/.test(ps1), '必须保留不可变归档下载（保底路径）');
  assert.ok(/Expand-Archive/.test(ps1), '归档路径必须继续解包');
  assert.ok(/Sync-Source/.test(ps1), '归档路径必须继续同步到部署目录');
}

function testComposeIsProtected() {
  const ps1 = read(PS1);
  assert.ok(
    /hash-object/.test(ps1),
    '必须用 git blob SHA 比对 live 的 compose —— 文件字节比对会被 CRLF 转换干扰',
  );
  assert.ok(
    /--path=/.test(ps1),
    '比对必须用 hash-object --path（按 .gitattributes 规范化后再算哈希）：' +
      '生产机 core.autocrlf=true，工作树里的 compose 是 CRLF、远程 blob 是 LF，' +
      '不规范化就永远对不上，部署会被误判成「compose 变了」而无限期延后。',
  );
  assert.ok(
    /Compose configuration changed/.test(ps1),
    'compose 变更必须仍然触发「需人工介入」的延后，不能被 checkout 静默覆盖',
  );
}

function testRuntimeFilesAreNotTrackedAway() {
  const ps1 = read(PS1);
  assert.ok(
    /Remove-OrphanedTrackedFiles/.test(ps1),
    '必须清理「远程已删、工作树还留着」的孤儿文件，否则旧代码会进 Docker 构建上下文',
  );
  assert.ok(
    /PathType Leaf/.test(ps1),
    '清理孤儿文件时只许删文件、不许递归删目录 —— 目录里有 runtime/.env 和备份',
  );
}

function testCiGateIsBeforeSourceFetch() {
  const ps1 = read(PS1);
  const ciAt = ps1.indexOf('actions/workflows/shopee-analytics-ci.yml/runs');
  // ★ 找的是**调用点**，不是函数定义里那句 'fetch' ——
  //   Invoke-GitFetch 定义在主流程之前，按字符串找第一个 'fetch' 会命中定义，
  //   断言就成了「CI 检查在函数定义之后」，跟真实顺序无关。
  const fetchAt = ps1.indexOf('Invoke-GitFetch -Root');
  assert.ok(ciAt > 0, '找不到 CI 检查');
  assert.ok(fetchAt > 0, '找不到增量取码的调用点');
  assert.ok(
    ciAt < fetchAt,
    'CI 检查必须排在取码之前 —— 绝不能部署没过测试的提交',
  );
}

function testBootstrapScriptExists() {
  assert.ok(fs.existsSync(BOOTSTRAP), '缺少 deploy/bootstrap-git-source.ps1');
  const text = read(BOOTSTRAP);
  assert.ok(/'init'/.test(text), '引导脚本必须初始化 git 仓库');
  assert.ok(/'remote', 'add'/.test(text), '引导脚本必须配置 origin remote');
  assert.ok(/'fetch', '--depth=1'/.test(text), '引导脚本必须浅拉取目标分支');
  assert.ok(/'checkout', '--force', '--detach'/.test(text), '引导脚本必须 checkout 到具体提交');
  assert.ok(
    /Copy-Item -LiteralPath \$liveComposeBackup -Destination \$liveCompose/.test(text),
    '引导脚本必须能还原生产机上被改过的 compose',
  );
}

function testDcScriptsPlumbSourceMode() {
  const deploy = read(path.join(SCRIPTS, 'dc-deploy.py'));
  assert.ok(/-SourceMode/.test(deploy), 'dc-deploy.py 必须把取码方式传给 auto-deploy.ps1');
  assert.ok(
    /--source-mode/.test(deploy),
    'dc-deploy.py 必须暴露 --source-mode 参数',
  );
  const bootstrap = read(path.join(SCRIPTS, 'dc-bootstrap-git.py'));
  assert.ok(
    /bootstrap-git-source\.ps1/.test(bootstrap),
    'dc-bootstrap-git.py 必须调用引导脚本',
  );
  assert.ok(
    /dc-push-files/.test(bootstrap),
    'dc-bootstrap-git.py 必须复用 dc-push-files 的分块传输',
  );
  // ★ 分块传输是必须的：Windows 命令行有 8191 字符上限，
  //   整文件 base64（一个 7 KB 脚本就 10 KB）根本传不过去。
  const push = read(path.join(SCRIPTS, 'dc-push-files.py'));
  assert.ok(
    /FromBase64String/.test(push),
    '文件传输必须用 base64 —— 否则 PowerShell 的编码会把中文注释搞乱',
  );
  assert.ok(
    /chunk_size/.test(push),
    '文件传输必须分块 —— 整段 base64 会超过 Windows 命令行长度上限',
  );
  assert.ok(
    /sha256/i.test(push),
    '文件传输必须校验 SHA256 —— 分块传输最怕中间丢一块',
  );
}

function testGithubDnsOverrideIsUsed() {
  // ★ 生产机的系统 DNS 把 github.com 解析到连不通的节点，
  //   git fetch 因此一直「Failed to connect to github.com port 443」。
  //   必须换掉解析结果（http.curloptResolve），又不能硬编码 IP。
  const helper = path.join(DEPLOY_DIR, 'github-dns.ps1');
  assert.ok(fs.existsSync(helper), '缺少 deploy/github-dns.ps1');
  const helperText = read(helper);
  assert.ok(
    /Get-GitHubResolveOverrides/.test(helperText),
    'github-dns.ps1 必须提供可达地址的解析函数',
  );
  assert.ok(
    /119\.29\.29\.29/.test(helperText) && /223\.5\.5\.5/.test(helperText),
    '必须同时用备用 DNS 查询 —— 系统 DNS 给的地址在这台机器上连不通',
  );
  assert.ok(
    /curloptResolve|curl\.exe/.test(helperText),
    '必须实际探测候选地址的可达性，不能只靠 DNS 结果',
  );
  assert.ok(
    /Get-Command\s+\$candidate/.test(helperText) &&
      /curl\.exe/.test(helperText) && /'curl'/.test(helperText),
    '探测前必须确认 curl 存在（Windows 是 curl.exe，Linux/macOS 是 curl）—— ' +
      '「命令不存在」在 PowerShell 里是 terminating error，会直接打断整个 fetch：' +
      'Windows 生产机一路绿灯，Ubuntu CI 却必失败。',
  );
  assert.ok(
    /catch/.test(helperText),
    '单个地址探测失败必须被捕获，不能让整个解析函数崩掉',
  );
  assert.ok(
    !/-join\s*','/.test(helperText),
    "不能把多个地址用逗号拼起来 —— git 的 http.curloptResolve 只接受单个 " +
      "host:port:addr（curl 命令行才支持逗号分隔），给多个会报 " +
      "\"Couldn't parse CURLOPT_RESOLVE entry\" 直接拒绝执行。",
  );

  for (const file of [PS1, BOOTSTRAP]) {
    const text = read(file);
    assert.ok(
      /github-dns\.ps1/.test(text),
      `${path.basename(file)} 必须引用 github-dns.ps1`,
    );
    assert.ok(
      /http\.curloptResolve/.test(text),
      `${path.basename(file)} 必须把可达地址交给 git 的 http.curloptResolve`,
    );
  }
}

function testHasBom() {
  for (const file of [PS1, BOOTSTRAP, path.join(DEPLOY_DIR, 'github-dns.ps1')]) {
    const raw = fs.readFileSync(file);
    assert.ok(
      raw.slice(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])),
      `${path.basename(file)} 必须带 UTF-8 BOM —— PS 5.1 读不带 BOM 的 UTF-8 会按 ANSI 码页解码`,
    );
  }
}

// ── 2026-12-14：轮询间隔改成 1 分钟后的配套约束 ────────────────────
// 计划任务每 1 分钟跑一轮，未认证的 GitHub API 是 60 次/小时/IP ——
// 光查分支 tip 就要 60 次/小时，再加 CI 查询必然超限（超了会 403，
// 部署被无限期推迟）。靠三件事把它压回额度内：
//   ① ETag 条件请求（304 不消耗额度，生产机实测）
//   ② CI 查询最小间隔 120 秒
//   ③ 常态走心跳，不逐条写日志
function testEtagCachingAvoidsRateLimit() {
  const ps1 = read(PS1);
  assert.ok(
    /CacheKey/.test(ps1),
    'Invoke-DirectRest 必须支持 ETag 缓存键 —— 否则 1 分钟轮询会撞 60 次/小时的未认证限流',
  );
  assert.ok(
    /If-None-Match/.test(ps1),
    '必须发 If-None-Match 请求头 —— GitHub 对未变更的响应返回 304，且 304 不消耗限流额度',
  );
  assert.ok(
    /304/.test(ps1),
    '必须处理 304（PS 5.1 里它表现为 WebException，不是正常响应）',
  );
  assert.ok(
    /return \$cache\.\$CacheKey\.body/.test(ps1),
    '★ 304 分支必须**直接返回**缓存里的对象，不能再 ConvertFrom-Json —— '
    + '缓存文件读出来时已经解析过了，body 本身就是 PSCustomObject，'
    + '再解析一次会报「无效的 JSON 基元」。'
    + '这个 bug 只在真的拿到 304 时才暴露，而 1 分钟轮询每分钟都会走到那里；'
    + '后果是每轮失败重试 3 次 = 180 次/小时 API 调用，必然撞限流'
    + '（2026-12-14 生产实测踩到）。',
  );
  assert.ok(
    /github-api-cache\.json/.test(ps1),
    'ETag 缓存必须落盘 —— 进程每轮都是新的，缓存在内存里没用',
  );
  assert.ok(
    /UTF8Encoding/.test(ps1),
    '缓存文件必须用 UTF8 无 BOM 写 —— BOM 会让 ConvertFrom-Json 失败',
  );
  // ★ 2026-12-14 生产实测踩到的坑：GitHub 的 commit 响应里带着
  //   `files[].patch`（该提交改动的完整 diff，动辄几万字符），嵌套又深。
  //   整份缓存下来 ConvertTo-Json 会截断 → 写出**语法无效的 JSON** →
  //   下次 ConvertFrom-Json 抛 ArgumentException → 缓存彻底失效 →
  //   每分钟都变成 200 → 撞限流。
  assert.ok(
    /ConvertTo-Json -Depth 10/.test(ps1),
    '缓存序列化的深度必须 ≥10 —— Depth 6 会把 GitHub 的 commit 响应截断成无效 JSON',
  );
  assert.ok(
    /\$slim = \[pscustomobject\]@\{ sha = /.test(ps1),
    'commits 缓存只存 sha —— 不能整份存响应（files[].patch 会撑爆并截断 JSON）',
  );
  assert.ok(
    /\$slimRuns = @\(\)/.test(ps1) && /body = \[pscustomobject\]@\{ workflow_runs = \$slimRuns \}/.test(ps1),
    'CI 缓存也必须只存精简字段 —— 整份 CI 响应嵌套极深（actor/repository/head_commit 全文），'
    + '存下来 ConvertTo-Json 会截断成无效 JSON，缓存彻底失效。'
    + '（与 commits 缓存同一个坑，2026-12-14 生产实测。）',
  );
  assert.ok(
    /\$merged = Get-ApiCache/.test(ps1),
    'CI 缓存存盘前必须重新读缓存再合并 —— 否则会把 commits 键丢掉，'
    + 'commits 缓存随之失效，每轮都变 200 → 撞限流',
  );
  assert.ok(
    /\$newCache = \[pscustomobject\]@\{\}/.test(ps1),
    '必须用「重建缓存对象」来避免 ci-<sha> 键无限累积 —— '
    + '★ 绝不要试图「删除成员」：PowerShell 里删 PSCustomObject 成员的写法太容易踩坑 —— '
    + '`$cache | PSObject.Properties.Remove($x)` 会被当成命令名（报「识别为 cmdlet 名称不正确」），'
    + '`$cache.PSObject.Properties.Remove($x)` 在生产机 PS 5.1 上会因重载解析报「名为 name 的参数无效」；'
    + '两者都会让整个部署被误判成网络失败、连重试三轮（2026-12-14 CI 与生产机同时挂在这行）。',
  );
  assert.ok(
    /\$slimRuns = @\(\)/.test(ps1) && /body = \[pscustomobject\]@\{ workflow_runs = \$slimRuns \}/.test(ps1),
    'CI 缓存也必须只存精简字段 —— 整份 CI 响应嵌套极深（actor/repository/head_commit 全文），'
    + '存下来 ConvertTo-Json 会截断成无效 JSON，缓存彻底失效。'
    + '（与 commits 缓存同一个坑，2026-12-14 生产实测。）',
  );
  // 排除注释行后再查「带管道」的写法 —— 注释里为了说明坑会写出那个错误写法。
  const codeOnly = ps1
    .split('\n')
    .map(line => line.replace(/#.*$/, ''))
    .join('\n');
  assert.ok(
    !/\|\s*PSObject\.Properties\.Remove/.test(codeOnly),
    '★ 代码里绝不能出现 `| PSObject.Properties.Remove(...)` —— 带管道会被当成 cmdlet 名解析而报错',
  );
  assert.ok(
    !/\.PSObject\.Properties\.Remove\(/.test(codeOnly),
    '★ 代码里绝不能出现 `.PSObject.Properties.Remove(...)` —— 生产机 PS 5.1 上重载解析会报「名为 name 的参数无效」',
  );
  assert.ok(
    !/Remove-Member/.test(codeOnly),
    '★ PowerShell 没有 Remove-Member 这个 cmdlet（只有 Add-Member），别用',
  );
  // ★ PS 5.1 兼容性：生产机是 Windows PowerShell 5.1，
  //   `? :` 三元运算符、`??` 空合并、`?.` 空链都是 **PowerShell 7+** 才有的语法，
  //   在生产机会直接报语法错误（2026-12-14 实战踩到 `? :`）。
  assert.ok(
    !/[^?]\?\s*[^?:\n]+\s*:\s*[^:\n]/.test(codeOnly),
    '★ 代码里不能用 `? :` 三元运算符 —— 生产机是 PowerShell 5.1，只有 PS 7+ 才支持',
  );
  assert.ok(
    !/\?\?/.test(codeOnly),
    '★ 代码里不能用 `??` 空合并运算符 —— 生产机是 PowerShell 5.1，只有 PS 7+ 才支持',
  );
  assert.ok(
    !/\?\./.test(codeOnly),
    '★ 代码里不能用 `?.` 空链 —— 生产机是 PowerShell 5.1，只有 PS 7+ 才支持',
  );
}

// ★★ 自更新：让部署脚本能通过部署流程更新**它自己**
//   实测（2026-12-14 生产）：robocopy 同步源码时覆盖不了 auto-deploy.ps1 ——
//   PowerShell 5.1 执行 .ps1 时一直持有文件句柄，而当前进程正是这个文件。
//   结果每次改部署脚本，线上永远落后一版，只能人工推文件 —— 与「全自动」冲突。
function testSelfUpdateMechanism() {
  const ps1 = read(PS1);
  assert.ok(
    /function Invoke-SelfUpdate/.test(ps1),
    '必须有自更新函数 —— 否则部署脚本永远落后一版，只能人工推',
  );
  assert.ok(
    /\$selfPath = \$PSCommandPath/.test(ps1),
    '★ 必须用 $PSCommandPath 取脚本自身路径 —— '
    + '$MyInvocation.MyCommand.Path 在函数内部指向函数自己，且 -File 方式下可能为空'
    + '（生产机 PS 5.1 实测两者差异）',
  );
  assert.ok(
    /auto-deploy\.ps1\.next/.test(ps1),
    '自更新必须走 .next 中转 —— 直接覆盖会被自己的文件句柄挡住',
  );
  assert.ok(
    /Start-Process -FilePath 'powershell\.exe'/.test(ps1),
    '自更新必须用独立后台进程 —— 它要等当前进程退出、句柄释放后才能替换',
  );
  assert.ok(
    /Invoke-SelfUpdate \$srcRoot/.test(ps1),
    '部署成功后必须调用自更新',
  );
}

function testCiLookupHasMinimumInterval() {
  const ps1 = read(PS1);
  assert.ok(
    /TotalSeconds -lt 120/.test(ps1),
    'CI 查询必须有最小间隔（120 秒）—— CI 跑一轮要 4~4.5 分钟，每分钟查一次会打满限流',
  );
  assert.ok(
    /ciVerdict/.test(ps1),
    '必须记住上次的 CI 结论 —— 最小间隔要靠它判断「结论有没有变」',
  );
}

function testHeartbeatKeepsLogReadable() {
  const ps1 = read(PS1);
  assert.ok(
    /function Write-Heartbeat/.test(ps1),
    '必须有心跳日志函数 —— 1 分钟轮询下「无需部署」是九成以上的轮次，逐条写会刷爆日志',
  );
  assert.ok(
    /Already deployed at \$remoteCommit/.test(ps1),
    '「无需部署」必须走心跳，不能逐条写日志',
  );
  // 「Deployment started」只能在真要部署时记 —— 每分钟一轮会写 1440 条/天。
  const startedAt = ps1.indexOf('Deployment started (account=');
  const ciGateAt = ps1.indexOf('workflow_runs | Where-Object');
  assert.ok(startedAt > 0 && ciGateAt > 0, '找不到「Deployment started」或 CI 门槛');
  assert.ok(
    startedAt > ciGateAt,
    '「Deployment started」必须排在 CI 门槛**之后** —— 否则每分钟的常态轮次也会写一条',
  );
}

function testDefaultTaskIntervalIsOneMinute() {
  const install = read(path.join(DEPLOY_DIR, 'install-self-deploy.ps1'));
  assert.ok(
    /\[int\]\$TaskIntervalMinutes = 1/.test(install),
    '计划任务默认间隔必须是 1 分钟 —— 5 分钟是纯等待（CI 本身就要 4~4.5 分钟）',
  );
}

testGitFetchIsUsed();
testProxyIsBypassedForGit();
testFallsBackToArchive();
testComposeIsProtected();
testRuntimeFilesAreNotTrackedAway();
testCiGateIsBeforeSourceFetch();
testBootstrapScriptExists();
testDcScriptsPlumbSourceMode();
testGithubDnsOverrideIsUsed();
testHasBom();
testEtagCachingAvoidsRateLimit();
testCiLookupHasMinimumInterval();
testHeartbeatKeepsLogReadable();
testDefaultTaskIntervalIsOneMinute();
testSelfUpdateMechanism();
testTunnelRefresh();

process.stdout.write('auto-deploy git source tests: ok\n');
