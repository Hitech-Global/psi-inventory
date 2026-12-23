'use strict';

// Shared, transport-independent catalog service for REST and MCP.
// No writes, no raw row serialization, no implicit unrestricted grants.
// read(sql, params) must return an array (existing bounded async PG read adapter).
const FIELDS = 'id, sku_code, product_name, model, barcode, brand, category, status, lifecycle_status';
class IntegrationError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}
function textInput(value, max, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string') throw new IntegrationError('INVALID_INPUT', 400);
  const text = value.trim();
  if (text.length > max || (required && !text)) throw new IntegrationError('INVALID_INPUT', 400);
  return text;
}
function permittedBrands(grant) {
  if (!grant || !Array.isArray(grant.scopes) || !grant.scopes.includes('sku:read') ||
      !Array.isArray(grant.brands) || !grant.brands.length || grant.brands.length > 100 ||
      grant.brands.some(b => typeof b !== 'string' || !b.trim() || b.trim().length > 100)) {
    throw new IntegrationError('FORBIDDEN', 403);
  }
  return [...new Set(grant.brands.map(b => b.trim().toLowerCase()))];
}
function scopeFilter(grant, brand) {
  const brands = permittedBrands(grant);
  const requested = textInput(brand, 100).toLowerCase();
  if (requested && !brands.includes(requested)) throw new IntegrationError('FORBIDDEN', 403);
  const allowed = requested ? [requested] : brands;
  return { sql: 'LOWER(TRIM(brand)) IN (' + allowed.map(() => '?').join(',') + ')', params: allowed };
}
function project(row) {
  const {id, sku_code, product_name, model, barcode, brand, category, status, lifecycle_status} = row;
  return {id, sku_code, product_name, model, barcode, brand, category, status, lifecycle_status};
}
function literalLike(s) { return '%' + s.replace(/[!%_]/g, ch => '!' + ch) + '%'; }
function createCatalogService({read}) {
  if (typeof read !== 'function') throw new TypeError('read adapter required');
  return Object.freeze({
    async searchSku(grant, args = {}) {
      const filter = scopeFilter(grant, args.brand);
      const q = textInput(args.keyword, 100, true).toLowerCase();
      const limit = args.limit === undefined ? 20 : args.limit;
      const offset = args.offset === undefined ? 0 : args.offset;
      if (!Number.isInteger(limit) || limit < 1 || limit > 50 ||
          !Number.isInteger(offset) || offset < 0 || offset > 5000) {
        throw new IntegrationError('INVALID_INPUT', 400);
      }
      const match = literalLike(q);
      const sql = 'SELECT ' + FIELDS + ' FROM skus WHERE ' + filter.sql +
        " AND (LOWER(sku_code) LIKE ? ESCAPE '!' OR LOWER(product_name) LIKE ? ESCAPE '!' OR LOWER(model) LIKE ? ESCAPE '!' OR LOWER(barcode) LIKE ? ESCAPE '!')" +
        ' ORDER BY CASE WHEN LOWER(sku_code) = ? THEN 0 ELSE 1 END, sku_code, id LIMIT ? OFFSET ?';
      const rows = await read(sql, [...filter.params, match, match, match, match, q, limit + 1, offset]);
      return {items: rows.slice(0, limit).map(project), has_more: rows.length > limit, next_offset: rows.length > limit && offset + limit <= 5000 ? offset + limit : null};
    },
    // Dedicated catalog enumeration. Keyset cursor is a primary key, never a search wildcard.
    async listSkuSnapshot(grant, args = {}) {
      const brand = textInput(args.brand, 100, true);
      const filter = scopeFilter(grant, brand);
      const after = textInput(args.after, 128);
      const limit = args.limit === undefined ? 100 : args.limit;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new IntegrationError('INVALID_INPUT', 400);
      const key = 'CAST(id AS TEXT) COLLATE "C"';
      const rows = await read('SELECT ' + FIELDS + ' FROM skus WHERE ' + filter.sql +
        (after ? ' AND ' + key + ' > ?' : '') + ' ORDER BY ' + key + ' LIMIT ?',
        [...filter.params, ...(after ? [after] : []), limit + 1]);
      const items = rows.slice(0, limit).map(project);
      return {items, has_more: rows.length > limit, next_cursor: rows.length > limit ? String(items.at(-1).id) : null};
    },
    async getSkuDetail(grant, args = {}) {
      const filter = scopeFilter(grant, args.brand);
      const sku = textInput(args.sku_code, 100, true);
      const rows = await read('SELECT ' + FIELDS + ' FROM skus WHERE ' + filter.sql +
        ' AND sku_code = ? LIMIT 2', [...filter.params, sku]);
      if (rows.length !== 1) throw new IntegrationError(rows.length ? 'AMBIGUOUS_SKU' : 'NOT_FOUND', rows.length ? 409 : 404);
      return project(rows[0]);
    }
  });
}
module.exports = {createCatalogService, IntegrationError};

