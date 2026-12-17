'use strict';

const path = require('path');
const { maintenanceRequested } = require('../src/deploy-maintenance');
const { PARTIAL_FAILURE_EXIT } = require('../src/sync-outcome');
const { spawn } = require('child_process');
const {
  schedulerConfig,
  dueJobs,
  utcKeys,
  markDailySlot,
  hhmm,
} = require('../src/scheduler-utils');
const { createAnalyticsPool } = require('../src/pg');
const { isOfflineBaseline, isPilotGmvMax, isPilotOAuthBootstrap } = require('../src/deployment-mode');
const { planTiktokScheduledSync, MAPPING_SOURCE } = require('../src/tiktok-scheduled-sync');

function runNodeScript(scriptName, args = [], envExtra = {}) {
  const script = path.join(__dirname, scriptName);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      env: {
        ...process.env,
        ...envExtra,
      },
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', code => {
      // ★ 3 = 部分失败：有店失败，其余店都成了，数据也写进去了。
      //   这一轮**不算成功**，但也不算整轮失败 —— 它是「部分成功」。
      //   以前只有 0 与非 0 两档，于是一家店出问题整轮就被记成失败，
      //   而其余店的数据明明是好好的。
      if (code === 0) resolve({ partialFailure: false });
      else if (code === PARTIAL_FAILURE_EXIT) resolve({ partialFailure: true });
      else reject(new Error(`${scriptName} exited with code ${code}`));
    });
  });
}

function runSync(mode, { fullProductSync = false } = {}) {
  const envExtra = { SHOPEE_ANALYTICS_ENABLE_SYNC_ALL_SHOPS: 'YES' };
  // ★ 每天一次的全量商品兜底：仅在被判定为该日首次 daily 时置位。
  //   sync-all-shops 把它传给 runner 的 fullProductSync 开关（不设时间窗口拉全量）。
  if (fullProductSync) envExtra.SHOPEE_PRODUCT_FULL_SYNC = 'YES';
  return runNodeScript('sync-all-shops.cjs', [mode], envExtra);
}

async function processProductCardInbox() {
  if (process.env.SHOPEE_PRODUCT_CARD_INBOX_ENABLE !== 'YES') return;
  try {
    await runNodeScript('process-product-card-inbox.cjs', [], {
      SHOPEE_PRODUCT_CARD_INBOX_ENABLE: 'YES',
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: 'product-card-inbox-failure',
      failedAt: new Date().toISOString(),
      error: error && error.message ? error.message : String(error),
    }));
  }
}

async function runDailySkillAnalysis() {
  try {
    await runNodeScript('run-daily-skill-reports.cjs');
  } catch (error) {
    console.error(JSON.stringify({
      event: 'skill-daily-failure',
      failedAt: new Date().toISOString(),
      error: error && error.message ? error.message : String(error),
    }));
  }
}

/**
 * TikTok 周期同步：只在 daily 全量窗口触发。
 *
 * ★ 失败隔离是硬要求
 *   TikTok 是后续接入的平台，它的凭据没配、授权没做、API 抖动都不该
 *   影响 Shopee 主同步的成败标记、Product Card inbox 或 Skill 报告。
 *   所以这里每个子任务单独 try/catch，整个函数也不向外抛异常。
 *
 * ★ 默认关闭
 *   planTiktokScheduledSync() 在没有显式 YES 开关时返回空 jobs，
 *   行为与改动前完全一致 —— 不会擅自触发任何真实 API 抓取或写库。
 *
 * ★ 缺映射显式告警
 *   Marketing 报表需要 advertiserId → (shopId, shopCipher) 真实映射，
 *   系统授权时只存了 advertiser_id，无法自动推导。缺失时 plan 会产出
 *   带原因的 skip，这里如实输出「未同步 · ...」，绝不臆造数据。
 */
async function runTiktokScheduledJobs(job, startedAt) {
  const plan = planTiktokScheduledSync(process.env, { mode: job.mode });

  for (const skip of plan.skips) {
    // 「未同步」缺口要可见：不能留一个容易被误读成 0 的静默跳过。
    console.log(JSON.stringify({
      event: 'tiktok-scheduled-skip',
      scheduledKey: job.key,
      deploymentMode: plan.deploymentMode,
      name: skip.name,
      reason: skip.reason,
      skippedAt: startedAt.toISOString(),
    }));
  }
  if (!plan.jobs.length) return;

  for (const task of plan.jobs) {
    const taskStartedAt = new Date();
    // sync-tiktok.cjs 自己要求 TIKTOK_ANALYTICS_ENABLE_SYNC=YES 才肯跑；
    // 这里是调度器显式授权的周期调用，透传该开关。
    const envExtra = task.name === 'shop-data'
      ? { TIKTOK_ANALYTICS_ENABLE_SYNC: 'YES' }
      : {};
    try {
      console.log(JSON.stringify({
        event: 'tiktok-scheduled-start',
        scheduledKey: job.key,
        name: task.name,
        script: task.script,
        startedAt: taskStartedAt.toISOString(),
      }));
      await runNodeScript(task.script, [], envExtra);
      console.log(JSON.stringify({
        event: 'tiktok-scheduled-success',
        scheduledKey: job.key,
        name: task.name,
        completedAt: new Date().toISOString(),
      }));
    } catch (error) {
      // 单个子任务失败不中断后面的任务，也不污染 Shopee 主流程。
      console.error(JSON.stringify({
        event: 'tiktok-scheduled-failure',
        scheduledKey: job.key,
        name: task.name,
        failedAt: new Date().toISOString(),
        error: error && error.message ? error.message : String(error),
      }));
    }
  }

  if (Object.keys(plan.advertiserStoreMap).length) {
    // 人工映射必须标注来源，避免被误读成 API 抓取结果。
    console.log(JSON.stringify({
      event: 'tiktok-scheduled-mapping-source',
      mappingSource: MAPPING_SOURCE,
      mappedAdvertiserCount: Object.keys(plan.advertiserStoreMap).length,
    }));
  }
}

async function runIdleWorker({
  poolFactory = createAnalyticsPool,
  keepAlive = true,
  event,
  deploymentMode,
  detail,
} = {}) {
  const pool = poolFactory();
  try {
    await pool.query('SELECT 1');
  } finally {
    await pool.end();
  }

  console.log(JSON.stringify({ event, deploymentMode, detail }));
  if (!keepAlive) return;

  const timer = setInterval(() => {}, 60_000);
  const stop = signal => {
    console.log(JSON.stringify({ event: `${event}-stop`, signal }));
    clearInterval(timer);
    process.exit(0);
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

async function runOfflineBaselineWorker(options = {}) {
  return runIdleWorker({
    ...options,
    event: 'offline-baseline-worker-idle',
    deploymentMode: 'OFFLINE_BASELINE',
    detail: 'PostgreSQL reachable; sync scheduler, Product Card import, and Skill reports are disabled.',
  });
}

async function runPilotOAuthBootstrapWorker(options = {}) {
  return runIdleWorker({
    ...options,
    event: 'pilot-oauth-bootstrap-worker-idle',
    deploymentMode: 'PILOT_GMV_MAX',
    detail: 'OAuth bootstrap enabled; recurring Shopee sync, Product Card import, and Skill reports remain disabled until a GMV Max campaign allowlist is configured.',
  });
}

async function main() {
  if (isOfflineBaseline()) {
    await runOfflineBaselineWorker();
    return;
  }
  if (isPilotOAuthBootstrap()) {
    await runPilotOAuthBootstrapWorker();
    return;
  }
  if (isPilotGmvMax()) {
    await runIdleWorker({
      event: 'pilot-gmv-max-worker-idle',
      deploymentMode: 'PILOT_GMV_MAX',
      detail: 'Recurring sync remains disabled; run the explicitly scoped formal GMS command for a controlled sync.',
    });
    return;
  }

  const config = schedulerConfig();
  const state = {
    lastHourlyKey: null,
    // 每个 daily 时段各记一次，格式 `${date}#${slotIndex}`。
    lastDailySlots: [],
    lastDailyDate: null,
    // Skill 报告每天只出一份，跟当天第一次跑完的 daily。
    skillReportDate: null,
    // 全量商品兜底每天只做一次，跟当天第一次跑完的 daily（复用 reportDate 判定）。
    productFullSyncDate: null,
    running: false,
  };

  console.log(JSON.stringify({
    event: 'scheduler-start',
    hourlyMinuteUtc: config.hourlyMinute,
    dailyUtc: hhmm(config.dailyUtcHour, config.dailyUtcMinute),
    dailyUtcSlots: config.dailySlots.map(slot => hhmm(slot.hour, slot.minute)),
    dailyRunsPerDay: config.dailySlots.length,
    runOnStart: config.runOnStart,
  }));

  const execute = async job => {
    if (state.running || maintenanceRequested('sync-worker')) return;
    state.running = true;
    const startedAt = new Date();
    try {
      console.log(JSON.stringify({
        event: 'sync-start',
        mode: job.mode,
        scheduledKey: job.key,
        slotIndex: job.slotIndex === undefined ? null : job.slotIndex,
        startedAt: startedAt.toISOString(),
      }));
      // ★ 全量商品兜底：每天第一次成功跑完的 daily 做一次全量拉取。
      //   失败或部分失败不标记日期，当天第二个 daily 时段可以重试；
      //   成功后由 productFullSyncDate 去重。状态仍在内存中，worker 重启后可能重跑一次。
      const todayKey = utcKeys(startedAt).date;
      const doFullProductSync = job.mode === 'daily' && !isPilotGmvMax()
        && state.productFullSyncDate !== todayKey;
      console.log(JSON.stringify({
        event: 'product-full-sync-decision',
        mode: job.mode,
        primary: job.primary === true,
        doFullProductSync,
        date: todayKey,
      }));
      const outcome = await runSync(job.mode, { fullProductSync: doFullProductSync });
      if (doFullProductSync && !(outcome && outcome.partialFailure)) {
        state.productFullSyncDate = todayKey;
      }
      if (job.mode === 'daily') {
        markDailySlot(state, job.key, startedAt);
        state.lastHourlyKey = utcKeys(startedAt).hourKey;
      } else {
        state.lastHourlyKey = job.key;
      }
      // ★ 部分失败要单独说，别混进 sync-success，也别当成整轮失败。
      //   时段照样标记（避免在同一窗口里反复重试打爆 API）——
      //   「打爆 API」的代价比「晚一轮才重试」大得多。
      if (outcome && outcome.partialFailure) {
        console.error(JSON.stringify({
          event: 'sync-partial-failure',
          mode: job.mode,
          completedAt: new Date().toISOString(),
          detail: 'Some shops failed while the rest were synced; the successful shops are already in the database. Which shops and which steps failed is listed in the sync-all-shops output.',
        }));
      } else {
        console.log(JSON.stringify({
          event: 'sync-success',
          mode: job.mode,
          completedAt: new Date().toISOString(),
        }));
      }
      await processProductCardInbox();
      const reportDate = utcKeys(startedAt).date;
      if (job.mode === 'daily' && !isPilotGmvMax() && state.skillReportDate !== reportDate) {
        await runDailySkillAnalysis();
        state.skillReportDate = reportDate;
      }
      // TikTok 周期同步挂在 daily 成功路径的末尾。两层隔离保证它绝不影响
      // Shopee 主同步的成败标记：每个子任务单独 try/catch，这里再兜一层。
      //
      // ★ 为什么只在主同步成功时叠加：主同步失败往往意味着数据库/网络整体不可用，
      //   此时不额外打新平台 API 更稳妥。TikTok 报表按 stat_time_day 可按日期回溯
      //   （见 sync-tiktok.cjs），漏一轮不会永久丢数据，且当天还有第二次 daily 窗口。
      if (job.mode === 'daily') {
        try {
          await runTiktokScheduledJobs(job, startedAt);
        } catch (error) {
          console.error(JSON.stringify({
            event: 'tiktok-scheduled-plan-failure',
            scheduledKey: job.key,
            failedAt: new Date().toISOString(),
            error: error && error.message ? error.message : String(error),
          }));
        }
      }
    } catch (error) {
      // 失败也标记该时段，避免同一天在同一个窗口里反复重试打爆 API。
      if (job.mode === 'daily') markDailySlot(state, job.key, startedAt);
      else state.lastHourlyKey = job.key;
      console.error(JSON.stringify({
        event: 'sync-failure',
        mode: job.mode,
        failedAt: new Date().toISOString(),
        error: error && error.message ? error.message : String(error),
      }));
    } finally {
      state.running = false;
    }
  };

  if (config.runOnStart) {
    await execute({
      mode: 'hourly',
      key: utcKeys(new Date()).hourKey,
    });
  }

  const tick = () => {
    if (state.running || maintenanceRequested('sync-worker')) return;
    const jobs = dueJobs(new Date(), config, state);
    if (jobs.length) execute(jobs[0]);
  };

  tick();
  const timer = setInterval(tick, 30000);

  const stop = signal => {
    console.log(JSON.stringify({ event: 'scheduler-stop', signal }));
    clearInterval(timer);
    process.exit(0);
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = { main, runOfflineBaselineWorker, runPilotOAuthBootstrapWorker };
