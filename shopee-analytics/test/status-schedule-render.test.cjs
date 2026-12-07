'use strict';

/**
 * 「每天两次自动刷新」必须真的能被用户在系统里看到，
 * 而不是只躺在 worker 的配置里。这里跑真实的渲染函数，
 * 再用静态契约把 后端下发 → 页面容器 → 样式 → 调用 这条链锁住。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
const routerSource = fs.readFileSync(path.join(root, 'src/http-router.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const cssSource = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');
const { schedulerConfig, describeSchedule } = require('../src/scheduler-utils');

function extractFunction(source, name) {
  const signature = `function ${name}(`;
  const start = source.indexOf(signature);
  assert.ok(start > 0, `${name} is gone from app.js`);
  let depth = 0;
  let end = start;
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  return source.slice(start, end);
}

function renderWith(payload, existingNode = true) {
  const classes = new Set(['hidden']);
  const host = existingNode
    ? {
      textContent: '',
      classList: {
        add: value => classes.add(value),
        remove: value => classes.delete(value),
        contains: value => classes.has(value),
      },
    }
    : null;
  const sandbox = { $: () => host, console };
  vm.createContext(sandbox);
  vm.runInContext(extractFunction(appSource, 'renderScheduleInfo'), sandbox);
  sandbox.renderScheduleInfo(payload);
  return { host, classes };
}

const plan = describeSchedule(schedulerConfig({}));

test('后端给出计划时，页面显示文案并移除 hidden', () => {
  const { host, classes } = renderWith({ schedule: plan });
  assert.equal(host.textContent, plan.text);
  assert.match(host.textContent, /每天 2 次全量 API 抓取/);
  assert.match(host.textContent, /UTC 02:30 \/ 10:30/);
  assert.equal(classes.has('hidden'), false);
});

test('每天一次时文案如实显示 1 次，不硬编码 2 次', () => {
  const once = describeSchedule(schedulerConfig({ SHOPEE_SYNC_DAILY_TIMES: '1' }));
  const { host } = renderWith({ schedule: once });
  assert.match(host.textContent, /每天 1 次全量 API 抓取/);
  assert.doesNotMatch(host.textContent, /每天 2 次/);
});

test('后端没给计划时，清空文案并保持隐藏', () => {
  const { host, classes } = renderWith({});
  assert.equal(host.textContent, '');
  assert.equal(classes.has('hidden'), true);
});

test('计划文案为空时也隐藏，不留一行空白', () => {
  const { host, classes } = renderWith({ schedule: { text: '' } });
  assert.equal(host.textContent, '');
  assert.equal(classes.has('hidden'), true);
});

test('页面容器不存在时不抛错', () => {
  assert.doesNotThrow(() => renderWith({ schedule: plan }, false));
});

test('静态契约：后端下发、页面有容器与样式、渲染函数被调用', () => {
  const routeStart = routerSource.indexOf("router.get('/status'");
  assert.ok(routeStart > 0, 'the /status route is gone');
  const route = routerSource.slice(routeStart, routeStart + 4000);
  assert.match(route, /describeSchedule\(schedulerConfig\(\)\)/, 'status API no longer builds the plan');
  assert.match(route, /\.\.\.status,\s*schedule,/, 'status API no longer returns schedule');
  assert.match(htmlSource, /id="scheduleInfo"/, 'the page container is gone');
  assert.match(cssSource, /\.schedule-info\{/, 'the banner style is gone');
  const body = extractFunction(appSource, 'renderSystemStatus');
  assert.match(body, /renderScheduleInfo\(data\)/, 'the status renderer no longer calls the schedule renderer');
});
