'use strict';
// Explicit, read-only grants. Country and warehouse are inseparable pairs.
const ALLOWED_SCOPES = new Set(['sku:read','inventory:read','wac:read','sales:read','sales:order-date:read','procurement:read']);
const isText = (v,max) => typeof v==='string' && v.length>0 && v.length<=max && v===v.trim() && v!=='*';
function normalizeGrant(scopes,brands,locations=[],countries=[]){
 if(!Array.isArray(scopes)||!scopes.length||scopes.length>20||scopes.some(s=>!ALLOWED_SCOPES.has(s)))return null;
 if(!Array.isArray(brands)||!brands.length||brands.length>100||brands.some(b=>typeof b!=='string'||!isText(b.trim(),100)))return null;
 if(!Array.isArray(locations)||locations.length>100||locations.some(l=>!l||typeof l!=='object'||Array.isArray(l)||Object.keys(l).length!==2||!isText(l.country,150)||!isText(l.warehouse,150)))return null;
 if(scopes.some(s=>s==='inventory:read'||s==='wac:read'||s==='procurement:read')&&!locations.length)return null;
 if(!Array.isArray(countries)||countries.length>100||countries.some(c=>!isText(c,150)))return null;
 if(scopes.some(s=>s==='sales:read'||s==='sales:order-date:read')&&!countries.length)return null;
 return {countries:[...new Set(countries)],scopes:[...new Set(scopes)],brands:[...new Set(brands.map(b=>b.trim().toLowerCase()))],locations:[...new Map(locations.map(l=>[JSON.stringify([l.country,l.warehouse]),{country:l.country,warehouse:l.warehouse}])).values()]};
}
module.exports={normalizeGrant};

