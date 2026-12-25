'use strict';

/**
 * 「系统设置 → 平台接入」弹窗的任务中心、消息通知与埋点。
 *
 * 设计原则：
 * - 所有异步操作（读取数据、刷新状态、批量、导出）统一在这里登记为一个
 *   带 id / progress / status 的任务，前端右上角消息铃铛轮询同一个列表；
 * - 既有 /data/sync-jobs 与 /tiktok/data/sync-jobs 仍是真正的抓取执行器，
 *   前端通过 POST /tasks/:id/attach 把它们的 jobId 登记进任务中心，
 *   这样铃铛能看到真实抓取进度，而不是另造一套假同步；
 * - 导出类任务由本模块真实生成 CSV 文件并提供下载链接；
 * - 平台隔离：任务与埋点都按 platform 归属，切换平台不串状态。
 */

const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { randomUUID } = require('crypto');

const PLATFORMS = new Set(['shopee', 'tiktok']);
const TASK_TYPES = new Set([
  'read-data', 'refresh-status', 'sync-status', 'batch-reauth',
  'batch-sync-status', 'batch-export', 'export-ledger', 'export-matrix', 'export-risks',
]);
const TASK_TTL_MS = 30 * 60 * 1000;
const MAX_TASKS = 200;
const MAX_EVENTS = 500;

function nowIso() { return new Date().toISOString(); }

function csvCell(value) {
  const text = value === null || value === undefined || value === '' ? '—' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function toCsv(rows) {
  if (!Array.isArray(rows) || !rows.length) return '';
  const keys = Object.keys(rows[0]);
  const head = keys.map(csvCell).join(',');
  const body = rows.map(row => keys.map(key => csvCell(row[key])).join(',')).join('\n');
  // BOM：Excel 打开中文不乱码
  return `\uFEFF${head}\n${body}\n`;
}

function safePayload(value) {
  try { return JSON.parse(JSON.stringify(value ?? null)); } catch (error) { return null; }
}

function createPlatformConnectionsConsoleRouter({ pool } = {}) {
  const router = express.Router();
  const tasks = new Map();
  const events = [];
  const exportDir = path.join(os.tmpdir(), 'platform-connections-console-exports');
  try { fs.mkdirSync(exportDir, { recursive: true, mode: 0o700 }); } catch (error) { /* read-only tmp */ }

  function platformOf(value) { return PLATFORMS.has(value) ? value : 'shopee'; }

  function authOf(req) {
    return {
      userId: req.auth?.userId ?? req.auth?.id ?? null,
      role: req.auth?.role ?? null,
    };
  }

  function recordEvent(req, event, extra = {}) {
    const { userId, role } = authOf(req);
    const entry = {
      id: randomUUID(),
      event: String(event || 'unknown').slice(0, 80),
      platform: platformOf(extra.platform ?? (req.body && req.body.platform)),
      tab: extra.tab ?? (req.body && req.body.tab) ?? null,
      subTab: extra.subTab ?? null,
      role,
      userId,
      meta: safePayload(extra.meta ?? (req.body && req.body.meta) ?? null),
      at: nowIso(),
    };
    events.push(entry);
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
    return entry;
  }

  function publicTask(task) {
    return {
      id: task.id,
      requestId: task.requestId,
      platform: task.platform,
      type: task.type,
      label: task.label,
      status: task.status,
      progress: task.progress,
      steps: task.steps,
      result: task.result,
      error: task.error,
      downloadUrl: task.downloadUrl,
      externalJob: task.externalJob,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    };
  }

  function step(task, percent, label, detail) {
    if (task.status === 'CANCELLED' || task.status === 'FAILED') return;
    task.progress = { percent, label, detail: detail || '' };
    task.steps.push({ at: nowIso(), percent, label });
    task.updatedAt = nowIso();
  }

  /** 真实工作：按任务类型产出结果；导出类写文件，其它类查库汇总。 */
  async function execute(task) {
    const yieldLoop = () => new Promise(resolve => setImmediate(resolve));
    step(task, 10, '已受理', '后台任务已创建');
    await yieldLoop();

    const payload = task.payload || {};
    const rows = Array.isArray(payload.rows) ? payload.rows : null;
    const isExport = task.type.startsWith('export-') || task.type === 'batch-export';
    const filenameByType = {
      'export-ledger': '授权台账',
      'export-matrix': '数据健康矩阵',
      'export-risks': '风险报告',
      'batch-export': '批量导出台账',
    };

    if (isExport) {
      step(task, 35, '整理导出数据', `${rows ? rows.length : 0} 行`);
      await yieldLoop();
      let content;
      if (rows && rows.length) {
        content = toCsv(rows);
      } else {
        // 前端未带数据时，仍从库中取真实的店铺清单作为兜底，不写死造数。
        const fallback = await shopRows(task.platform);
        content = toCsv(fallback);
      }
      step(task, 70, '生成文件', filenameByType[task.type] || '导出');
      await yieldLoop();
      const filename = `${task.platform}-${task.type}-${task.id.slice(0, 8)}.csv`;
      const filePath = path.join(exportDir, filename);
      try {
        await fs.promises.writeFile(filePath, content, { encoding: 'utf8', mode: 0o600 });
      } catch (error) {
        throw new Error(`导出文件写入失败：${error.message}`);
      }
      task.downloadUrl = `/api/shopee-analytics/platform-connections/tasks/${task.id}/download`;
      task.result = { filename: `${(filenameByType[task.type] || '导出')}-${task.id.slice(0, 8)}.csv`, rows: content.trim() ? content.trim().split('\n').length - 1 : 0 };
      step(task, 95, '文件已生成', '等待通知');
      await yieldLoop();
      return;
    }

    if (task.type === 'refresh-status' || task.type === 'sync-status' || task.type === 'batch-sync-status') {
      step(task, 45, '读取授权与连接状态', '数据库一手统计');
      const shops = await shopRows(task.platform);
      await yieldLoop();
      task.result = { shopCount: shops.length, checkedAt: nowIso() };
      return;
    }

    if (task.type === 'batch-reauth') {
      const count = Array.isArray(payload.shopIds) ? payload.shopIds.length : 0;
      step(task, 50, '生成重新授权清单', `${count} 家店铺`);
      await yieldLoop();
      // 重新授权必须逐个店铺走开放平台 OAuth，后台任务只负责生成待办清单，
      // 不代替用户在平台侧发起授权（危险操作需人工确认）。
      task.result = {
        queued: count,
        note: '已生成待授权清单；OAuth 需在授权台逐个店铺确认后发起',
        shopIds: Array.isArray(payload.shopIds) ? payload.shopIds.slice(0, 100) : [],
      };
      return;
    }

    if (task.type === 'read-data') {
      step(task, 40, '等待抓取任务', payload.externalJobId ? '已关联同步作业' : '');
      await yieldLoop();
      task.result = { note: '抓取由 data/sync-jobs 执行，进度见关联作业' };
      return;
    }

    task.result = { note: '任务已完成' };
  }

  /** 从店铺档案读真实数据；平台切换时 TikTok 侧不混用 Shopee 档案。 */
  async function shopRows(platform) {
    if (!pool || typeof pool.query !== 'function') return [];
    if (platform !== 'shopee') {
      try {
        const result = await pool.query(
          'SELECT shop_id, shop_cipher, shop_name, region FROM tiktok_shop_profiles ORDER BY shop_id LIMIT 500',
        );
        return (result.rows || []).map(row => ({
          店铺ID: row.shop_id, cipher: row.shop_cipher, 店铺名: row.shop_name, 国家: row.region,
        }));
      } catch (error) { return []; }
    }
    try {
      const result = await pool.query(
        `SELECT shop_id, country_code, brand_code, brand_name, display_name, timezone, currency, active
         FROM shopee_shop_profiles ORDER BY sort_order NULLS LAST, shop_id`,
      );
      return (result.rows || []).map(row => ({
        店铺ID: row.shop_id, 国家: row.country_code, 品牌: row.brand_code || row.brand_name || '—',
        店铺名: row.display_name || '—', 时区: row.timezone || '—', 币种: row.currency || '—',
        启用: row.active ? '是' : '否',
      }));
    } catch (error) { return []; }
  }

  function prune() {
    const cutoff = Date.now() - TASK_TTL_MS;
    for (const [id, task] of tasks) {
      if (Date.parse(task.updatedAt) < cutoff) tasks.delete(id);
    }
    while (tasks.size > MAX_TASKS) tasks.delete(tasks.keys().next().value);
  }

  router.post('/tasks', express.json({ limit: '3mb' }), async (req, res, next) => {
    try {
      const type = String(req.body?.type || '');
      if (!TASK_TYPES.has(type)) {
        res.status(400).json({ error: 'INVALID_TASK_TYPE', message: '不支持的任务类型', request_id: randomUUID() });
        return;
      }
      const platform = platformOf(req.body?.platform);
      const idempotencyKey = String(req.body?.requestId || '').trim();
      if (idempotencyKey) {
        const existing = [...tasks.values()].find(t => t.requestId === idempotencyKey && t.platform === platform);
        if (existing) { res.status(202).json(publicTask(existing)); return; }
      }
      prune();
      const id = randomUUID();
      const task = {
        id,
        requestId: idempotencyKey || id,
        platform,
        type,
        label: String(req.body?.label || type).slice(0, 120),
        status: 'QUEUED',
        progress: { percent: 0, label: '排队中', detail: '' },
        steps: [],
        payload: safePayload(req.body?.payload),
        result: null,
        error: null,
        downloadUrl: null,
        externalJob: null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      tasks.set(id, task);
      recordEvent(req, 'task.created', { platform, meta: { taskId: id, type } });
      res.status(202).json(publicTask(task));

      // 真正的后台执行：不阻塞请求。
      setImmediate(async () => {
        if (task.status === 'CANCELLED') return;
        task.status = 'RUNNING';
        task.updatedAt = nowIso();
        try {
          await execute(task);
          if (task.status === 'CANCELLED') return;
          task.status = 'SUCCEEDED';
          step(task, 100, '已完成', task.result?.note || '任务完成');
        } catch (error) {
          task.status = 'FAILED';
          task.error = error?.message || String(error);
          task.progress = { ...task.progress, label: '任务失败', detail: task.error };
          task.updatedAt = nowIso();
        }
      });
    } catch (error) { next(error); }
  });

  /** 关联既有同步作业（data/sync-jobs），让消息铃铛跟踪真实抓取进度。 */
  router.post('/tasks/:id/attach', express.json({ limit: '32kb' }), (req, res, next) => {
    try {
      const task = tasks.get(String(req.params.id || ''));
      if (!task) { res.status(404).json({ error: 'TASK_NOT_FOUND', message: '任务不存在或已过期' }); return; }
      const jobId = String(req.body?.jobId || '').trim();
      const endpoint = String(req.body?.endpoint || '/api/shopee-analytics/data/sync-jobs').slice(0, 200);
      if (!jobId) { res.status(400).json({ error: 'JOB_ID_REQUIRED', message: 'jobId 必填' }); return; }
      task.externalJob = { jobId, endpoint };
      task.updatedAt = nowIso();
      res.json(publicTask(task));
    } catch (error) { next(error); }
  });

  router.get('/tasks', (req, res, next) => {
    try {
      prune();
      const platform = req.query.platform ? platformOf(req.query.platform) : null;
      const list = [...tasks.values()]
        .filter(task => !platform || task.platform === platform)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        .slice(0, 60)
        .map(publicTask);
      res.json({ tasks: list, unread: list.filter(task => task.status === 'SUCCEEDED' || task.status === 'FAILED').length });
    } catch (error) { next(error); }
  });

  router.get('/tasks/:id', (req, res, next) => {
    try {
      const task = tasks.get(String(req.params.id || ''));
      if (!task) { res.status(404).json({ error: 'TASK_NOT_FOUND', message: '任务不存在或已过期' }); return; }
      res.json(publicTask(task));
    } catch (error) { next(error); }
  });

  router.post('/tasks/:id/cancel', (req, res, next) => {
    try {
      const task = tasks.get(String(req.params.id || ''));
      if (!task) { res.status(404).json({ error: 'TASK_NOT_FOUND', message: '任务不存在或已过期' }); return; }
      if (['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(task.status)) { res.json(publicTask(task)); return; }
      task.status = 'CANCELLED';
      task.progress = { ...task.progress, label: '已取消' };
      task.updatedAt = nowIso();
      res.json(publicTask(task));
    } catch (error) { next(error); }
  });

  router.get('/tasks/:id/download', (req, res, next) => {
    try {
      const task = tasks.get(String(req.params.id || ''));
      if (!task || !task.downloadUrl || task.status !== 'SUCCEEDED') {
        res.status(404).json({ error: 'EXPORT_NOT_READY', message: '导出文件不存在或任务未完成' });
        return;
      }
      const filePath = path.join(exportDir, `${task.platform}-${task.type}-${task.id.slice(0, 8)}.csv`);
      if (!fs.existsSync(filePath)) { res.status(404).json({ error: 'EXPORT_NOT_FOUND', message: '导出文件已过期' }); return; }
      res.set('Cache-Control', 'no-store');
      res.download(filePath, task.result?.filename || 'export.csv');
    } catch (error) { next(error); }
  });

  router.post('/events', express.json({ limit: '32kb' }), (req, res, next) => {
    try { res.status(202).json(recordEvent(req, req.body?.event, req.body || {})); } catch (error) { next(error); }
  });

  router.get('/events', (req, res, next) => {
    try {
      const platform = req.query.platform ? platformOf(req.query.platform) : null;
      res.json({ events: events.filter(e => !platform || e.platform === platform).slice(-100) });
    } catch (error) { next(error); }
  });

  return router;
}

module.exports = { createPlatformConnectionsConsoleRouter, PLATFORMS, TASK_TYPES, toCsv };
