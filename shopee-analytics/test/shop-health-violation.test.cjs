'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { fetchHealthEvents } = require('../src/sync-account-health-events');
const { violationLabel, punishmentLabel } = require('../src/shop-health-violation-types');

const srcDir = path.join(__dirname, '..', 'src');
const webDir = path.join(__dirname, '..', 'web');

function fakeClient(responses) {
  const calls = [];
  return {
    calls,
    async shopRequest({ path, query }) {
      calls.push({ path, query: query || {} });
      const key = Object.keys(responses).find(k => path.endsWith(k));
      if (!key) return { response: {} };
      const value = responses[key];
      return typeof value === 'function' ? value(query) : { response: value };
    },
  };
}

test('the punishments are asked for with the status the platform wants', async () => {
  // ★ 这个端点必须带 punishment_status（数字）——
  //   不带就报 "'punishment_status' is a required property"；
  //   传字符串会报 "strconv.ParseInt: parsing \"ACTIVE\": invalid syntax"。
  const client = fakeClient({
    'get_penalty_point_history': { total_count: 0, penalty_point_list: [] },
    'get_punishment_history': { total_count: 0, punishment_list: [] },
  });
  const result = await fetchHealthEvents({
    client, shopId: 1200242732, accessToken: 'token', metricKeys: [],
  });
  const punishmentCalls = client.calls.filter(call => call.path.endsWith('get_punishment_history'));
  assert.equal(punishmentCalls.length, 2, 'both states must be asked for');
  const statuses = punishmentCalls.map(call => call.query.punishment_status).sort();
  assert.deepEqual(statuses, [1, 2], '1 = 进行中, 2 = 已结束');
});

test('the platform says how many points were deducted, and that is kept', async () => {
  const client = fakeClient({
    'get_penalty_point_history': {
      total_count: 3,
      penalty_point_list: [{
        issue_time: 1796617550,
        reference_id: '6526867949187243000',
        violation_type: 6,
        latest_point_num: 1,
        original_point_num: 1,
      }],
    },
    'get_punishment_history': { total_count: 0, punishment_list: [] },
  });
  const result = await fetchHealthEvents({
    client, shopId: 1200242732, accessToken: 'token', metricKeys: [],
  });
  assert.equal(result.violation.penaltyPointCount, 3, 'the platform count must be kept as it is');
  assert.equal(result.violation.punishmentCount, 0, 'zero is a real answer, not missing data');
  assert.ok(result.violation.snapshots.length >= 2, 'the raw responses must be kept for the archive');
});

test('an endpoint that refuses leaves the count unknown rather than zero', async () => {
  const client = {
    async shopRequest({ path }) {
      if (path.endsWith('get_penalty_point_history')) throw new Error('Invalid access_token');
      return { response: { total_count: 0, penalty_point_list: [], punishment_list: [] } };
    },
  };
  const result = await fetchHealthEvents({
    client, shopId: 1200242732, accessToken: 'token', metricKeys: [],
  });
  assert.equal(result.violation.penaltyPointCount, null, 'a refusal must not become zero');
  assert.ok(result.errors.length >= 1, 'the refusal must be reported');
});

test('the violation types the platform uses are said in words', () => {
  assert.equal(violationLabel(6), '未履约率过高');
  assert.equal(violationLabel(5), '迟发率过高');
  assert.equal(violationLabel(3054), '刷单');
  // ★ 表里没有的码就显示原始码 —— 猜一个意思比不猜更糟。
  assert.equal(violationLabel(4135), '违规类型 4135');
  assert.equal(punishmentLabel(107), '店铺权限处罚');
});

test('the same record synced twice is one record', async () => {
  const repository = fs.readFileSync(path.join(srcDir, 'shop-health-repository.js'), 'utf8');
  // ★ 罚分是「本季度累计」，平台每次都把整份清单给回来，
  //   我们每次都存一遍 —— 靠 event_id 认出「还是那一笔」。
  assert.match(repository, /seen\.has\(key\)/, 'the same record must not be counted twice');
  assert.match(repository, /latestViolationSnapshots/, 'the platform count must be readable');
});

test('the violation column says what the platform last said', () => {
  const ui = fs.readFileSync(path.join(webDir, 'shop-health-ui-v1.js'), 'utf8');
  // ★ 用平台自己报的扣分/处罚条数，
  //   不用 get_shop_performance 里那几个恒为 null 的违规计数。
  assert.match(ui, /扣分 \$\{Number\(violation\.penaltyPointCount\)\} 条/, 'the points must be shown');
  assert.match(ui, /处罚 \$\{Number\(violation\.punishmentCount\)\} 条/, 'the punishments must be shown');
  assert.match(ui, /function renderViolationCell\(/, 'the cell must have its own builder');
  // ★ 要匹配**函数体里读 row.violation** ——
  //   只查「扣分 … 条」这段文字是不够的：
  //   把 const violation = row.violation 换成 null，那段文字照样在。
  assert.match(
    ui,
    /function renderViolationCell\(row[\s\S]{0,400}?row\.violation/,
    'the cell must read what the platform said',
  );
  // 「平台没说过」和「平台说 0 条」不能混。
  assert.match(ui, /平台还没有报过这家店的扣分或处罚数据/, 'a missing count must say why');
});

test('the detail of a violation opens from the violation cell', () => {
  const ui = fs.readFileSync(path.join(webDir, 'shop-health-ui-v1.js'), 'utf8');
  assert.match(ui, /data-metric=""/, 'the violation cell must open the group without a measure');
  assert.match(ui, /punishment: '店铺处罚'/, 'the punishments must be named in the detail');
  assert.match(ui, /'违规与处罚'/, 'the group must be named');
});
