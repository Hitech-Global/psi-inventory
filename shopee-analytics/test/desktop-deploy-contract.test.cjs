'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const deploy = path.join(root, 'deploy', 'desktop');
const compose = fs.readFileSync(path.join(deploy, 'docker-compose.yml'), 'utf8');
const dockerfile = fs.readFileSync(path.join(deploy, 'Dockerfile'), 'utf8');
const envExample = fs.readFileSync(path.join(deploy, 'runtime.env.example'), 'utf8');
const dockerIgnore = fs.readFileSync(path.join(deploy, 'Dockerfile.dockerignore'), 'utf8');
const preparePs1 = fs.readFileSync(path.join(deploy, 'prepare-desktop.ps1'), 'utf8');
const installPs1 = fs.readFileSync(path.join(deploy, 'install-desktop.ps1'), 'utf8');
const backupTasksPs1 = fs.readFileSync(path.join(deploy, 'install-backup-tasks.ps1'), 'utf8');
const backupPs1 = fs.readFileSync(path.join(deploy, 'backup-postgres.ps1'), 'utf8');
const verifyRestorePs1 = fs.readFileSync(path.join(deploy, 'verify-restore.ps1'), 'utf8');
const preflight = fs.readFileSync(path.join(root, 'scripts', 'deployment-preflight.cjs'), 'utf8');
const gitignore = fs.readFileSync(path.join(root, '..', '.gitignore'), 'utf8');

const postgresSection = compose.slice(
  compose.indexOf('  postgres:'),
  compose.indexOf('\n  app:'),
);
assert(!postgresSection.includes('\n    ports:'), 'PostgreSQL must not expose a host port');

assert(
  compose.includes('"127.0.0.1:${SHOPEE_ANALYTICS_HOST_PORT:-3090}:3090"'),
  'analytics app must bind host port to loopback by default',
);
const oauthSection = compose.slice(
  compose.indexOf('  oauth:'),
  compose.indexOf('\n  worker:'),
);
assert(oauthSection.includes('command: ["node", "shopee-analytics/src/oauth-server.js"]'), 'desktop stack must expose a dedicated OAuth server');
assert(
  oauthSection.includes('"127.0.0.1:${SHOPEE_OAUTH_HOST_PORT:-3091}:3091"'),
  'OAuth server must bind its host port to loopback',
);
assert(oauthSection.includes('SHOPEE_OAUTH_HOST: 0.0.0.0'), 'OAuth server must listen on the container interface only');
assert(oauthSection.includes('SHOPEE_OAUTH_ALLOW_REMOTE: "YES"'), 'OAuth container must explicitly permit its isolated container bind');
assert(oauthSection.includes("fetch('http://127.0.0.1:3091/health')"), 'OAuth server must have a localhost healthcheck');
assert(
  compose.includes('SHOPEE_BACKUP_STATUS_FILE: /runtime/backup-status.json'),
  'backup status file must be visible to the app',
);
assert(
  compose.includes('command: ["node", "shopee-analytics/scripts/sync-scheduler.cjs"]'),
  'worker must use the recurring sync scheduler',
);
for (const service of ['app', 'oauth', 'worker', 'ad-group-import-worker']) {
  const start = compose.indexOf(`\n  ${service}:`);
  const rest = compose.slice(start + 1);
  const nextMatch = rest.match(/\n  [a-z0-9-]+:\n/);
  const section = nextMatch ? rest.slice(0, nextMatch.index) : rest;
  assert.match(section, /schema:\s*\n\s*condition: service_completed_successfully/, `${service} must wait for schema migration`);
}
const schemaSection = compose.slice(compose.indexOf('\n  schema:'), compose.indexOf('\n  preflight:'));
assert(!schemaSection.includes('profiles:'), 'schema migration must run as a normal dependency, not only in tools profile');
assert(
  compose.includes('command: ["node", "shopee-analytics/scripts/deployment-preflight.cjs"]'),
  'desktop stack must expose the explicit deployment preflight gate',
);
assert(
  dockerfile.includes('FROM node:22.22.2-bookworm-slim'),
  'desktop image should match the repository Node runtime',
);
assert(
  dockerfile.includes('npm ci --omit=dev --ignore-scripts'),
  'analytics image must not execute PSI repository postinstall scripts',
);
assert(
  dockerfile.includes('COPY skills/shopee-gmv-max ./skills/shopee-gmv-max'),
  'desktop image must copy the versioned GMV Max Skill artifact',
);
for (const rule of ['!skills/', '!skills/shopee-gmv-max/', '!skills/shopee-gmv-max/**']) {
  assert(
    dockerIgnore.split(/\r?\n/).includes(rule),
    `Docker build context must allow ${rule} required by the Dockerfile COPY instruction`,
  );
}
assert(
  gitignore.includes('shopee-analytics/deploy/desktop/runtime/'),
  'desktop runtime secrets must be gitignored',
);
assert(
  envExample.includes('POSTGRES_PASSWORD=CHANGE_TO_A_LONG_RANDOM_PASSWORD'),
  'runtime env example must not contain a real database password',
);
assert(envExample.includes('SHOPEE_OAUTH_ENABLE=NO'), 'OAuth must default disabled');
assert(envExample.includes('SHOPEE_OAUTH_LIVE_REDIRECT_URL='), 'OAuth live redirect config must be documented');
assert(
  dockerIgnore.includes('shopee-analytics/deploy/desktop/runtime/'),
  'Docker build context must exclude desktop runtime secrets',
);
assert(
  dockerIgnore.startsWith('*\n'),
  'Docker build context should deny everything by default and opt in only required files',
);
// ★ 手工备份副本不能进构建上下文。
//   deploy.bak-* 里装的是整份 deploy 目录（含 runtime 里每天一份的 pg_dump 备份），
//   单个目录就 2.5 GB；而上面的 !shopee-analytics/** 会把它放行，
//   于是每次构建白传 2.5 GB。
for (const rule of ['shopee-analytics/deploy.bak-*/', 'shopee-analytics/deploy.bak-*/**']) {
  assert(
    dockerIgnore.split(/\r?\n/).includes(rule),
    `Docker build context must exclude ${rule}`,
  );
}
// ★ 构建上下文的「估算」必须与 .dockerignore 口径一致。
//   估算逻辑是硬编码的排除规则，漏一条就会比 Docker 实际收到的上下文大一大截，
//   于是「构建上下文异常大」一直误报 —— 让人以为构建真在传 2.5 GB。
const deployPs1 = fs.readFileSync(path.join(root, 'deploy', 'deploy-analytics-windows.ps1'), 'utf8');
assert(
  /deploy\\\.bak-/.test(deployPs1),
  'build-context estimate must exclude deploy.bak-* directories, matching .dockerignore',
);
assert(preparePs1.includes('prepare-desktop-runtime.cjs'), 'Windows preparation must use safe runtime initializer');
assert(installPs1.includes('--profile tools run --rm preflight'), 'Windows installer must run deployment preflight');
assert(preflight.includes('selectConfiguredRuntimeRoles'), 'production preflight must share the runtime configured-role contract');
assert(preflight.includes('readyForProduction'), 'production preflight must expose an explicit production readiness result');
assert(preflight.includes("requiredTokenRoles = deploymentMode === PRODUCTION ? ['ADS']"), 'production readiness must require ADS tokens only');
assert(preflight.includes("role === 'BRAND_PORTAL' ? Number(shop.brandPortalPrincipalId || 0)"), 'Brand Portal token checks must use principal mapping');
assert(preflight.includes("'optional_encrypted_shop_tokens'"), 'optional ERP/Brand Portal token coverage must not block production readiness');
assert(preflight.includes("'PRODUCTION_READY'"), 'production preflight must finish with a production-ready gate');
assert(installPs1.includes('Historical backfill remains disabled'), 'Windows installer must keep backfill gated');
assert(backupTasksPs1.includes('Shopee Analytics PostgreSQL Backup'), 'Windows task installer must schedule the daily PostgreSQL backup');
assert(backupTasksPs1.includes('Shopee Analytics Restore Verification'), 'Windows task installer must schedule restore verification');
assert(backupTasksPs1.includes('-StartWhenAvailable'), 'Scheduled backups must recover from missed runs');
// 共享盘是可选的：备份先落在本地，共享盘只是多一份副本。
// 装完任务后应当立刻跑一次，确认备份真的能干活。
assert(backupTasksPs1.includes('Running the backup once to confirm it works'), 'Installing the tasks must run one backup straight away');

// 备份脚本：共享盘可选，本地目录按脚本位置解析成绝对路径
assert(backupPs1.includes('$nasAvailable'), 'backup script must treat the shared folder as optional');
assert(!backupPs1.includes('SHOPEE_NAS_BACKUP_DIR missing'), 'backup script must not fail when the shared folder is absent');
assert(backupPs1.includes('[IO.Path]::IsPathRooted($localDir)'), 'backup script must resolve the local directory to an absolute path');
assert(verifyRestorePs1.includes('[IO.Path]::IsPathRooted($localDir)'), 'restore check must resolve the local directory the same way the backup does');
// ★ 状态文件不能带 BOM。
//   PowerShell 5.1 的 Set-Content -Encoding UTF8 会写 BOM，
//   而 Node 的 JSON.parse 见到 BOM 直接抛 "Unexpected token" ——
//   备份明明成功（dump 也在、restore 验证也过了），面板却显示「失败 / 最近成功: 从未」。
//   读端已经剥了 BOM，写端也不该再产生它。
assert(
  !/Set-Content -Encoding UTF8\s+\$statusPath/.test(backupPs1),
  'backup status must be written without a BOM',
);
assert(
  backupPs1.includes('New-Object Text.UTF8Encoding($false)'),
  'backup status must be written as UTF-8 without BOM',
);

console.log('shopee desktop deployment contract tests: ok');
