'use strict';

const fs = require('fs');

function createBackupStatusProvider({
  statusFile = process.env.SHOPEE_BACKUP_STATUS_FILE,
} = {}) {
  return async function readBackupStatus() {
    if (!statusFile) return null;
    try {
      const raw = await fs.promises.readFile(statusFile, 'utf8');
      // ★ 必须剥掉 BOM 再解析。
      //   备份脚本在 Windows 上用 PowerShell 5.1 的
      //   Set-Content -Encoding UTF8 写状态文件 —— 那个编码会带 BOM。
      //   Node 的 readFile(..., 'utf8') 会把 BOM 原样留在字符串开头，
      //   JSON.parse 遇到它就抛 "Unexpected token"，
      //   于是**明明备份成功了**，面板却显示「失败 / 最近成功: 从未」。
      //   读端剥 BOM 是防御性的：不管状态文件是谁写的、带不带 BOM，都能读出来。
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      return {
        ok: parsed.ok === true,
        lastAttemptAt: parsed.lastAttemptAt || null,
        completedAt: parsed.completedAt || null,
        fileName: parsed.fileName || null,
        sizeBytes: Number(parsed.sizeBytes || 0),
        sha256: parsed.sha256 || null,
        nasCopiedAt: parsed.nasCopiedAt || null,
        restoreVerifiedAt: parsed.restoreVerifiedAt || null,
        error: parsed.error || null,
      };
    } catch (error) {
      if (error && error.code === 'ENOENT') return null;
      return {
        ok: false,
        lastAttemptAt: null,
        completedAt: null,
        fileName: null,
        sizeBytes: 0,
        sha256: null,
        nasCopiedAt: null,
        restoreVerifiedAt: null,
        error: error && error.message ? error.message : String(error),
      };
    }
  };
}

module.exports = { createBackupStatusProvider };
