/* eslint-disable no-undef */
/**
 * 高德 Web 端 Key 的运行时注入位。
 *
 * 默认是空字符串 —— 地图区会显示「地图未启用」，排名表照常可用。
 * 部署时容器启动脚本按环境变量覆盖这个文件（见 docs/amap-key-setup.md）：
 *   AMAP_WEB_KEY            → window.__AMAP_KEY__
 *   AMAP_WEB_SECURITY_CODE  → window.__AMAP_SECURITY_CODE__（JS API 2.0 必备）
 *
 * ★ 不要把真实 Key 提交到仓库 —— 这个文件在部署时生成，或本地调试后改回空串。
 */
window.__AMAP_KEY__ = '';
window.__AMAP_SECURITY_CODE__ = '';
