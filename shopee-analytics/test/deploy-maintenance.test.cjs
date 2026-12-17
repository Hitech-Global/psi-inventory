'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { maintenanceRequested } = require('../src/deploy-maintenance');

test('workers acknowledge only the current maintenance token and resume when cleared', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopee-maintenance-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const req = path.join(dir, 'deploy-maintenance.request');
  const sync = path.join(dir, 'deploy-maintenance.sync-worker.ack');
  const imports = path.join(dir, 'deploy-maintenance.ad-import-worker.ack');
  assert.equal(maintenanceRequested('sync-worker', dir), false);
  fs.writeFileSync(req, 'a'.repeat(32));
  assert.equal(maintenanceRequested('sync-worker', dir), true);
  assert.equal(fs.readFileSync(sync, 'utf8'), 'a'.repeat(32));
  assert.equal(fs.existsSync(imports), false);
  assert.equal(maintenanceRequested('ad-import-worker', dir), true);
  assert.equal(fs.readFileSync(imports, 'utf8'), 'a'.repeat(32));
  fs.writeFileSync(req, 'b'.repeat(32));
  assert.equal(maintenanceRequested('sync-worker', dir), true);
  assert.equal(fs.readFileSync(sync, 'utf8'), 'b'.repeat(32));
  assert.equal(fs.readFileSync(imports, 'utf8'), 'a'.repeat(32));
  fs.unlinkSync(req);
  assert.equal(maintenanceRequested('sync-worker', dir), false);
  assert.equal(maintenanceRequested('ad-import-worker', dir), false);
  fs.writeFileSync(req, 'invalid');
  assert.equal(maintenanceRequested('sync-worker', dir), true);
  assert.equal(fs.readFileSync(sync, 'utf8'), 'b'.repeat(32));
});

test('deployment gates are present before cutover and pre-cutover failure does not recreate containers', () => {
  const script = fs.readFileSync(path.join(__dirname, '../deploy/deploy-analytics-windows.ps1'), 'utf8');
  const build = script.indexOf('$buildResult = Invoke-DockerCompose');
  const schema = script.indexOf('$oldHashes =', build);
  const maintenance = script.indexOf('    Enter-DeploymentMaintenance', schema);
  const cutover = script.indexOf('$cutoverStarted = $true', maintenance);
  const up = script.indexOf('$upResult = Invoke-DockerCompose', cutover);
  assert.ok(build > 0 && schema > build && maintenance > schema && cutover > maintenance && up > cutover);
  const preCutover = script.indexOf('if (-not $cutoverStarted)', up);
  const restore = script.indexOf('$restored = Restore-RunningServices', preCutover);
  assert.ok(preCutover > up && restore > preCutover);
  assert.match(script.slice(preCutover, restore), /docker tag/);
  assert.doesNotMatch(script.slice(preCutover, restore), /force-recreate/);
  assert.match(script.slice(preCutover, restore), /exit 1/);
});
