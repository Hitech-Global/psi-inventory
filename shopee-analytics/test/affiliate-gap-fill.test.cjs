'use strict';

/**
 * 联盟营销（AMS）的补洞：平台晚出数的那一天，不该被更早、已有的那天挡住。
 *
 * 现象（2026-12-07 生产实测）：
 *   Redragon Indonesia OS 的 AMS 数据，库里最新只到 12-05，
 *   而 12-05 那行的 synced_at 是 12-07 02:34 —— 也就是**今天**才写进去的。
 *   12-06 至今是空的。
 *
 * 两个原因叠在一起：
 *   1. 平台侧 AMS 的数比日历晚两天左右才落库
 *      （实测问 12-06，平台答「cannot be later than latest data date」）；
 *   2. ★ 同步逻辑原来「窗口里找到第一个有数的日子就收工」——
 *      于是等 12-07 先出数的那天，12-06 就再也不会被试一次，
 *      那一格会**永久空着**。
 *
 * 这里锁住修好的行为：窗口内哪天没有就各自补哪天，互不影响。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const { ShopeeSyncService } = require('../src/sync-service');

const NOT_READY = 'invalid time range, detail:start_date cannot be later than latest data date';

function iso(compact) {
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
}

/**
 * @param {object} options
 * @param {string[]} options.availableDates 平台已经算出数的那几天（YYYY-MM-DD）
 * @param {string[]} options.existingDates  库里已经有的那几天
 * @param {string[]} options.errorDates     端点真出错的那几天
 */
function makeService({ availableDates = [], existingDates = [], errorDates = [] } = {}) {
  const calls = [];
  const upserts = [];
  const snapshots = [];
  const client = {
    shopRequest: async ({ path, query }) => {
      const day = iso(String(query.start_date));
      calls.push(day);
      if (errorDates.includes(day)) throw new Error(`platform exploded for ${day}`);
      if (path.includes('get_shop_performance')) {
        if (!availableDates.includes(day)) throw new Error(NOT_READY);
        return {
          response: {
            sales: '6206404', gross_item_sold: 25, orders: 24, clicks: 560,
            est_commission: '235642.87', roi: '26.3', total_buyers: 24,
            new_buyers: 18, fetched_date_range: `${day.replace(/-/g, '')}-${day.replace(/-/g, '')}`,
          },
        };
      }
      return { response: { list: [] } };
    },
  };
  const service = new ShopeeSyncService({
    shopId: 1520133690,
    roleClients: { MARKETING: { client, getAccessToken: async () => 'token' } },
    rawRepository: {
      async insertRawSnapshot(input) { snapshots.push(input); },
    },
    affiliateRepository: {
      async hasDaily({ eventDate }) { return existingDates.includes(eventDate); },
      async upsertDaily(input) { upserts.push(input); },
    },
  });
  return { service, calls, upserts, snapshots };
}

test('★ 12-07 先出数时，12-06 仍然会被补上（不再被更早的日子挡住）', async () => {
  const { service, calls, upserts } = makeService({
    availableDates: ['2026-12-07', '2026-12-06', '2026-12-05'],
    existingDates: [],
  });
  const result = await service.syncAffiliateDay({ eventDate: '2026-12-07', lookbackDays: 3 });

  // 窗口里的三天都要被各自试一次
  assert.ok(calls.includes('2026-12-07'), '要试 12-07');
  assert.ok(calls.includes('2026-12-06'), '★ 12-07 成功后仍要试 12-06');
  assert.ok(calls.includes('2026-12-05'), '12-05 也要试');
  // 三天都真的写了
  const written = result.written.slice().sort();
  assert.deepEqual(written, ['2026-12-05', '2026-12-06', '2026-12-07']);
  assert.equal(upserts.length, 3, '三天都入库');
  assert.equal(result.notReadyYet, false);
});

test('平台还没出的那一天不算失败，回填游标不能跳过它', async () => {
  const { service, calls, upserts } = makeService({
    availableDates: [],
    existingDates: [],
  });
  const result = await service.syncAffiliateDay({ eventDate: '2026-12-06', lookbackDays: 3 });

  assert.equal(result.notReadyYet, true, '★ 要报「平台还没算」，而不是失败');
  assert.equal(upserts.length, 0);
  assert.ok(result.notReady.includes('2026-12-06'));
  assert.ok(calls.includes('2026-12-06'));
});

test('库里已有的日子不重抓（AMS 真值不会变，重抓只是覆盖同样的数）', async () => {
  const { service, calls, upserts } = makeService({
    availableDates: ['2026-12-06', '2026-12-05'],
    existingDates: ['2026-12-05'],
  });
  const result = await service.syncAffiliateDay({ eventDate: '2026-12-06', lookbackDays: 3 });

  assert.ok(!calls.includes('2026-12-05'), '★ 已有的 12-05 不该再调 API');
  assert.deepEqual(result.written, ['2026-12-06']);
  assert.deepEqual(result.existing, ['2026-12-05']);
  assert.equal(upserts.length, 1);
});

test('回填模式只取指定的那一天，不会把更早日期的数写进来', async () => {
  const { service, calls, upserts } = makeService({
    availableDates: ['2026-12-04'],
    existingDates: [],
  });
  const result = await service.syncAffiliateDay({ eventDate: '2026-12-05', lookbackDays: 1 });

  assert.deepEqual(calls, ['2026-12-05'], '★ 只能问指定的那一天');
  assert.equal(upserts.length, 0, '不能把 12-04 的数写成 12-05');
  assert.equal(result.notReadyYet, true);
});

test('端点真出错要看得见，不能被当成「平台还没算」', async () => {
  const { service } = makeService({
    availableDates: [],
    errorDates: ['2026-12-06'],
  });
  await assert.rejects(
    () => service.syncAffiliateDay({ eventDate: '2026-12-06', lookbackDays: 3 }),
    /AMS 联盟营销取数失败/,
  );
});

test('一天的错误不会挡住同一次里其它日子被补上', async () => {
  const { service, upserts } = makeService({
    availableDates: ['2026-12-05'],
    errorDates: ['2026-12-06'],
  });
  const result = await service.syncAffiliateDay({ eventDate: '2026-12-06', lookbackDays: 3 });

  assert.deepEqual(result.written, ['2026-12-05'], '12-05 照样补上了');
  assert.equal(result.errors.length, 1);
  assert.equal(upserts.length, 1);
});
