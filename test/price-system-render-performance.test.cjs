'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
const start=source.indexOf('const _psFieldCategoriesCache=new WeakMap();');
const end=source.indexOf('function currency(){',start);
assert.ok(start>=0&&end>start);
const helpers=vm.runInNewContext(source.slice(start,end)+';({cats,applies})');
test('field category JSON is parsed once per field object and reused across SKU cells',()=>{
 const field={applicable_categories:'["Keyboard","Mouse"]'};
 const first=helpers.cats(field);
 const second=helpers.cats(field);
 assert.deepEqual(Array.from(first),['Keyboard','Mouse']);
 assert.equal(first,second);
 assert.equal(helpers.applies(field,{category:'Keyboard'}),true);
 assert.equal(helpers.applies(field,{category:'Other'}),false);
});
test('changing a field category source invalidates its cached parsed categories',()=>{
 const field={applicable_categories:'["Keyboard"]'};
 assert.deepEqual(Array.from(helpers.cats(field)),['Keyboard']);
 field.applicable_categories='["Mouse"]';
 assert.deepEqual(Array.from(helpers.cats(field)),['Mouse']);
 assert.equal(helpers.applies(field,{category:'Mouse'}),true);
 assert.equal(helpers.applies(field,{category:'Keyboard'}),false);
});
test('array category definitions and empty all-category behavior remain unchanged',()=>{
 const categories=['Keyboard'];
 const field={applicable_categories:categories};
 assert.equal(helpers.cats(field),categories);
 assert.equal(helpers.applies(field,{category:'Keyboard'}),true);
 assert.equal(helpers.applies({applicable_categories:'[]'},{category:'Any'}),true);
});
