'use strict';

/**
 * 类目树同步。
 *
 * get_category 是 Shopee 的站点级公开接口（只需 partner 签名），
 * 一次拿回整棵类目树：category_id / category_name / parent_category_id。
 * 拍平后落进 shopee_categories，商品明细页用它把类目 ID 显示成名称。
 */

const { ENDPOINTS } = require('./catalog');

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

function toId(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** 取一个节点的类目名称：Shopee 实际返回 display/original_category_name，兼容其它常见形状。 */
function categoryNameOf(node) {
  return node.display_category_name
    || node.original_category_name
    || node.category_name
    || node.categoryName
    || node.category_name_local
    || null;
}

/**
 * 拍平类目。
 * ★ Shopee 的 get_category 实际返回的是**扁平列表**（每条自带 parent_category_id），
 *   不是嵌套树；但老版本的其它站点可能给嵌套结构，两种都认。
 */
function flattenCategories(nodes, out = [], parentId = null) {
  if (!Array.isArray(nodes)) return out;
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const id = toId(node.category_id ?? node.categoryId);
    if (!id) continue;
    // 扁平结构里 parent 写在节点自己身上（0 表示根）；嵌套结构里由上层传入。
    const ownParent = toId(node.parent_category_id ?? node.parentCategoryId);
    const resolvedParent = ownParent && ownParent !== id ? ownParent : parentId;
    out.push({ categoryId: id, categoryName: categoryNameOf(node), parentCategoryId: resolvedParent });
    const children = node.category_list || node.children || node.sub_category || node.sub_category_list || node.child_category_list;
    if (Array.isArray(children) && children.length) flattenCategories(children, out, id);
  }
  return out;
}

/** 拉类目树并落库。返回写入条数。 */
async function syncCategories({ client, shopId, accessToken, categoryRepository, language = 'en' }) {
  if (!client || typeof client.shopRequest !== 'function') {
    throw new Error('a Shopee client with shopRequest is required');
  }
  if (!categoryRepository || typeof categoryRepository.upsertMany !== 'function') {
    throw new Error('categoryRepository with upsertMany is required');
  }
  const endpoint = ENDPOINTS.productCategory;
  const payload = await client.shopRequest({
    path: endpoint.path,
    shopId,
    accessToken,
    method: endpoint.method,
    query: { language },
  });
  const response = unwrap(payload);
  const roots = response.category_list || response.categories || response.category || [];
  const flat = flattenCategories(roots);
  const result = await categoryRepository.upsertMany({ categories: flat });
  return { categoryCount: flat.length, written: result.written };
}

module.exports = { syncCategories, flattenCategories };
