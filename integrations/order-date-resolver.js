'use strict';
// The database function must be installed and reviewed separately.
// The ordinary gateway role continues to lack SELECT on raw order numbers.
function createRestrictedOrderDateResolver({read}={}){
 if(typeof read!=='function')throw new TypeError('read adapter required');
 return async function resolve(a){
  const rows=await read('SELECT status, order_date FROM psi_private.lookup_original_order_date(?, ?, ?, ?, ?, ?)',[a.order_no,a.sku_code,a.brand,a.country,a.platform,a.platform_store]);
  if(!Array.isArray(rows)||rows.length!==1)throw Error('INVALID_ORDER_DATE_RESULT');
  return rows[0];
 };
}
module.exports={createRestrictedOrderDateResolver};
