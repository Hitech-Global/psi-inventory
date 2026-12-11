'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
test('field order supports keyboard ArrowUp and ArrowDown and reuses the same persistence path',()=>{
 const start=source.indexOf('window.psFieldMoveByKeyboard=function');
 const end=source.indexOf('window.psFieldDragStart=function',start);
 assert.ok(start>=0&&end>start);
 const fn=source.slice(start,end);
 assert.ok(fn.includes("key!=='ArrowUp'&&key!=='ArrowDown'"));
 assert.ok(fn.includes('e.preventDefault()'));
 assert.ok(fn.includes('window.psPersistFieldOrder(next)'));
});
test('field order keeps mouse drag and keyboard interaction on the same focusable handle',()=>{
 const start=source.indexOf('class="ps-drag-handle"');
 const end=source.indexOf('</button>',start);
 const handle=source.slice(start,end);
 assert.ok(handle.includes('draggable='));
 assert.ok(handle.includes('ondragstart="psFieldDragStart'));
 assert.ok(handle.includes('onkeydown="psFieldMoveByKeyboard'));
});
