'use strict';

/**
 * mergeShopContent 的增量合并不能抹掉已加载的分片。
 *
 * 联盟营销页按页签/子页签分片取数（近 10MB 整包会压垮隧道）。
 * 每个分片的响应里，未请求的字段也是空数组（例如 affiliate:bills 分片的
 * affiliateDaily=[]）。如果 mergeShopContent 先用 Object.assign({}, base, patch)
 * 把 patch 的所有键盖上去，后台补齐轻量分片时就会把已加载的 affiliateDaily
 * （联盟 GMV / 订单 / 销量）抹成空 —— 页面于是显示「GMV 全空、结算账单却有数」。
 *
 * 这里只按实现特征断言：函数体不能把 patch 的未知字段直接整体覆盖到 base，
 * 而必须先从 includedFields（旧后端退回 Object.keys(patch)）挑出要合并的键。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');

const test = () => {
  // 函数必须存在。
  assert(appSource.includes('function mergeShopContent'), 'mergeShopContent is missing');

  // 抽出函数体。
  const match = appSource.match(/function mergeShopContent\(base, patch\)\s*\{[\s\S]*?\n\}/);
  assert(match, 'mergeShopContent body not found');
  const body = match[0];

  // ★ 关键：不能出现「先整体覆盖 base」的 Object.assign({}, base, patch)。
  //   那是旧实现，会把分片里值为空数组的未请求字段盖到已加载的数据上。
  //   精确匹配 base 与 patch 之间只有「, 」的字面调用（注释里描述旧实现的字样不算）。
  assert(
    !/Object\.assign\(\{\}\s*,\s*base\s*,\s*patch\s*\)/.test(body),
    'mergeShopContent must not blanket-copy patch over base (this erases already-loaded slices)',
  );

  // ★ 必须按 includedFields 挑字段；旧后端无此字段时退回 Object.keys(patch)。
  assert(
    body.includes('includedFields') && body.includes('Object.keys(patch)'),
    'mergeShopContent must merge only fields declared in includedFields',
  );

  // ★ 最终合并仍以 base 为底，逐个字段覆盖。
  assert(
    /Object\.assign\(\{\}\s*,\s*base\s*\|\|\s*\{\}\)/.test(body),
    'mergeShopContent must start from base, not from patch',
  );
};

test();
console.log('merge-shop-content-incremental.test.cjs: ok');
