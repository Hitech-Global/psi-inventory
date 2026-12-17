'use strict';

/**
 * 类目名称仓库。
 *
 * ★ 类目接口（get_category）拿到的是站点级的一棵树，
 *   商品表里的 category_id 只是个数字，读者看不懂。
 *   这里把这棵树拍平成「category_id → 名称」存起来，
 *   页面查商品时 LEFT JOIN 一下就能显示类目名称。
 *
 * ★ 类目是站点级的公共数据，不按店铺分 ——
 *   同一套 category_id 在同一站点含义一致，
 *   所以主键就是 category_id，重复同步只是覆盖更新。
 */
class CategoryRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  /** 批量写入类目；单条失败不影响其余（逐条 upsert）。 */
  async upsertMany({ categories }) {
    let written = 0;
    for (const cat of categories || []) {
      if (!cat || !Number.isSafeInteger(cat.categoryId) || cat.categoryId <= 0) continue;
      await this.pool.query(
        `INSERT INTO shopee_categories (category_id, category_name, parent_category_id, updated_at)
         VALUES ($1,$2,$3,now())
         ON CONFLICT (category_id) DO UPDATE SET
           category_name=COALESCE(EXCLUDED.category_name, shopee_categories.category_name),
           parent_category_id=COALESCE(EXCLUDED.parent_category_id, shopee_categories.parent_category_id),
           updated_at=now()`,
        [cat.categoryId, cat.categoryName || null, cat.parentCategoryId || null],
      );
      written += 1;
    }
    return { written };
  }

  /** 已缓存的类目条数（给脚本/健康检查看）。 */
  async count() {
    const result = await this.pool.query('SELECT count(*)::int AS n FROM shopee_categories');
    return Number((result.rows[0] || {}).n || 0);
  }
}

module.exports = { CategoryRepository };
