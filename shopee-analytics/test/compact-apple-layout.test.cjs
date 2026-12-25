'use strict';

/**
 * 简洁 / 紧凑 / 苹果风布局收口层的回归约束。
 *
 * 收口层写在 styles.css 末尾，靠层叠顺序覆盖前面的散落规则，
 * 使圆角、控件高度、表格行高、间距与材质全站一致；
 * 同时保留产品管理页有意放大的字阶，以及弹窗/浮层的必要景深。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const styles = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');

const marker = '紧凑苹果风 2.0';
assert(styles.includes(marker), 'compact Apple design layer must exist');
const layer = styles.slice(styles.indexOf(marker));

// 1) 尺度与材质令牌
assert(layer.includes('--ap-radius-card:12px'), 'cards must share a 12px radius');
assert(layer.includes('--ap-radius-ctl:8px'), 'controls must share an 8px radius');
assert(layer.includes('--ap-shadow-card:none'), 'flat cards must not cast shadows');
assert(layer.includes('box-shadow:var(--ap-shadow-pop)'), 'popovers and modals may keep elevation');

// 2) 密度：骨架、控件、表格
assert(layer.includes('.app-layout{grid-template-columns:188px'), 'sidebar must stay narrow');
assert(layer.includes('.filter-card input,.filter-card select'), 'filter controls must be tightened');
assert(layer.includes('height:32px'), 'controls must be 32px high');
assert(layer.includes('thead th{padding:6px 9px'), 'table headers must be compact');
assert(layer.includes('tbody td{padding:5px 9px'), 'table rows must be compact');
assert(layer.includes('tabular-nums'), 'numeric columns must align with tabular figures');

// 3) 不误伤已有特例
assert(layer.includes('#view-products .content-tab{height:34px'), 'product page keeps its larger controls');
assert(layer.includes('.modal-backdrop .ad-group-modal,.admin-modal,.connections-modal-card{border-radius:14px'), 'modals keep elevation and distinct radius');

// 4) 缓存版本号已更新，避免浏览器沿用旧样式
assert(/\/styles\.css\?v=202612\d\d-[a-z0-9-]+/.test(indexHtml), 'index.html must bust the stylesheet cache');

// 5) 主 tab 与子 tab 按钮统一醒目（蓝底白字选中态）
assert(layer.includes('.view-tab.active,.ads-type-tab.active,.content-tab.active,.affiliate-subtab.active,'), 'tab active rule must cover main and sub tabs');
assert(layer.includes('#view-erp .erp-tab.active,#view-health .health-tab.active{'), 'ERP and health tabs must share the highlighted style');
assert(layer.includes('background:var(--tab-accent);color:#fff;font-weight:700;'), 'active tab must be clearly highlighted');

console.log('Compact Apple layout tests: ok');
