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

process.stdout.write('auto-deploy git source tests: ok\n');
