/* eslint-disable no-undef */
/**
 * 高德 Web 端 Key 的运行时注入位。
 *
 * 默认是空字符串 —— 地图区会显示「地图未启用」，排名表照常可用。
 * 部署时按 docs/amap-key-setup.md 用环境变量 AMAP_WEB_KEY 覆盖这个文件：
 *   window.__AMAP_KEY__ = '<你的 Key>';
 *
 * ★ 不要把真实 Key 提交到仓库 —— 这个文件在部署时生成，或本地调试后改回空串。
 */
window.__AMAP_KEY__ = '';
