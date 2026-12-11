'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {WAC_MARKER,patchWac,enExtra,idMap}=require('../scripts/ci-pl-indonesian-visible-hotfix.cjs');
const source=fs.readFileSync(require('node:path').join(__dirname,'..','assets','ci-wac-integration.js'),'utf8');
const match=source.match(/var CI_WAC_EN = (\{.*?\});\n/);
assert.ok(match,'base WAC English dictionary must exist');
const base=JSON.parse(match[1]);
const en=Object.assign({},base,enExtra);
const required=[
 '清关方式','暂不可计算','物流/PL明细加载失败：','标记无需计算 - ','确定将物流批次',
 '标记为无需计算吗？','确定恢复物流批次','的WAC待确认任务吗？',
 '恢复后需要重新填写或导入原库存，并手动确认，不会自动计算。',
 '恢复中…','恢复失败，请刷新后重试','WAC预览暂不可用 - ',
 '可以在CI列表对应物流批次行点击 CC 补充发送。'
];
for(const phrase of required){
 assert.ok(en[phrase], 'missing English WAC phrase: '+phrase);
 assert.ok(idMap[phrase], 'missing Indonesian WAC phrase: '+phrase);
}
const patched=patchWac(source);
assert.ok(patched.includes(WAC_MARKER));
assert.ok(patched.includes('CI_WAC_ID_TERMS'));
assert.ok(patched.includes("lang!=='en'&&lang!=='id'"));
assert.ok(patched.includes("var terms=lang==='id'?CI_WAC_ID_TERMS:CI_WAC_EN_TERMS"));
assert.equal(patchWac(patched),patched,'WAC locale patch must be idempotent');
console.log('CI/PL WAC modal EN/ID phrase coverage: PASS ('+required.length+' critical phrases)');

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]