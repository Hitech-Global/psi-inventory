'use strict';

/**
 * 生产机现在跑的是哪个提交 —— 从外面一眼就能看见。
 * ============================================================================================
 * 背景：这一轮部署卡在「远程通道不可用」上 ——
 *   Desktop Commander 配额用尽，生产机上装了什么、跑的是哪版，全都不知道，
 *   只能反复试探。
 *
 * ★ 而这件事本来是可以自己回答的 ——
 *   部署脚本每次成功都会把 commit 记在 runtime 目录里，
 *   那个目录是**挂进容器**的（./runtime → /runtime，只读）。
 *   → 所以容器里读得到「最后部署到哪个提交」。
 *
 * ★ 为什么要对外暴露 ——
 *   部署通道坏了的时候，人在 Mac 前就能判断：
 *     · 生产跑的是哪版（跟本地比，一眼看出新功能上没上线）
 *     · 上次部署是什么时候、成功没成功
 *   不用非得有远程通道才能问一句「线上到哪了」。
 *
 * ★ 只读、只暴露**状态**，不提供任何执行能力 ——
 *   「从公网触发部署」这种接口一旦存在，
 *   它就是一个能被猜到的远程执行入口。这里刻意不做。
 */

const fs = require('fs');

const DEFAULT_STATE_FILE = '/runtime/.last-deployed-commit';
const DEFAULT_LOG_FILE = '/runtime/auto-deploy.log';

/**
 * 读部署状态文件。
 *
 * @param {object} options
 * @param {string} [options.stateFile] 最后部署的 commit 记在哪
 * @param {string} [options.logFile] 部署日志
 * @param {number} [options.logLines] 取日志末尾多少行
 * @returns {object}
 */
function readDeployStatus({
  stateFile = process.env.SHOPEE_DEPLOY_STATE_FILE || DEFAULT_STATE_FILE,
  logFile = process.env.SHOPEE_DEPLOY_LOG_FILE || DEFAULT_LOG_FILE,
  logLines = 30,
  runningCommit = process.env.SHOPEE_SOURCE_COMMIT,
} = {}) {
  const result = {
    available: false,
    lastDeployedCommit: null,
    runningCommit: /^[0-9a-f]{40}$/i.test(runningCommit || '') ? runningCommit : null,
    stateFile,
    logFile,
    logTail: [],
    lastLogAt: null,
  };

  // ---- 最后部署的 commit ----
  try {
    if (fs.existsSync(stateFile)) {
      const raw = fs.readFileSync(stateFile, 'utf8').trim();
      if (/^[0-9a-f]{40}$/i.test(raw)) {
        result.lastDeployedCommit = raw;
        result.available = true;
      }
    }
  } catch {
    // 读不到就说读不到 —— 不能猜。
  }

  // ---- 日志末尾 ----
  try {
    if (fs.existsSync(logFile)) {
      const raw = fs.readFileSync(logFile, 'utf8');
      const lines = raw.split('\n').filter(line => line.trim());
      result.logTail = lines.slice(-Math.max(1, Number(logLines) || 30));
      result.available = true;
      // 日志第一行带时间戳 —— 那是最近一次部署的时间
      const stamp = /^\[?(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\]?/.exec(result.logTail[result.logTail.length - 1] || '');
      if (stamp) result.lastLogAt = stamp[1];
      // An attempted or downloaded commit in logs is not proof of a deployment.
    }
  } catch {
    // 同上。
  }

  return result;
}

module.exports = {
  readDeployStatus,
  DEFAULT_STATE_FILE,
  DEFAULT_LOG_FILE,
};
