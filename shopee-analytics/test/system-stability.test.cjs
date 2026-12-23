'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const guard = fs.readFileSync(path.join(root, 'deploy/desktop/healthguard.sh'), 'utf8');
const executable = guard.split('\n').filter(line => !line.trim().startsWith('#')).join('\n');
assert(!/"\$RUNTIME\/deploy-gate\.sh"|git fetch|docker compose.*build|origin\//.test(executable), 'health guard must never deploy or change code');
assert(guard.includes('FAILS_NEEDED=2'), 'recovery must require sustained failure');
assert(guard.includes('attempts>=2') || guard.includes('"$attempts" -ge 2'), 'recovery must be rate limited');
assert(guard.includes('current image'), 'recovery must preserve the current image');
assert(guard.includes('postgres') && guard.includes('edge') && guard.includes('oauth') && guard.includes('worker'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shopee-healthguard-'));
try {
  const runtime = path.join(tmp, 'runtime');
  const bin = path.join(tmp, '.docker/bin');
  fs.mkdirSync(runtime, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  fs.copyFileSync(path.join(root, 'deploy/desktop/healthguard.sh'), path.join(tmp, 'healthguard.sh'));
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/bash
printf '%s\\n' "$*" >> "$HOME/docker-calls"
case "$1" in
  info) exit 0 ;;
  inspect)
    case "$*" in
      *postgres*) echo true; exit 0 ;;
      *app*) echo false; exit 0 ;;
      *oauth*) echo true; exit 0 ;;
      *worker*) echo true; exit 0 ;;
      *edge*) echo true; exit 0 ;;
    esac ;;
  restart) exit 0 ;;
esac
exit 0
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'curl'), '#!/bin/bash\nexit 0\n', { mode: 0o755 });
  const env = { ...process.env, HOME: tmp };
  execFileSync('/bin/bash', [path.join(tmp, 'healthguard.sh')], { env });
  assert(!fs.readFileSync(path.join(tmp, 'docker-calls'), 'utf8').includes('restart '), 'one failed check must not restart anything');
  execFileSync('/bin/bash', [path.join(tmp, 'healthguard.sh')], { env });
  const log = fs.readFileSync(path.join(runtime, 'healthguard.log'), 'utf8');
  assert(fs.existsSync(path.join(tmp, 'docker-calls')), `mock docker was not called: ${log}`);
  const calls = fs.readFileSync(path.join(tmp, 'docker-calls'), 'utf8');
  assert(calls.includes('restart shopee-analytics-app-1'), `sustained app failure must restart only the app: ${log}`);
  assert(!calls.includes('compose') && !calls.includes('build'), 'recovery must not build or deploy');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('System stability guard: ok');
