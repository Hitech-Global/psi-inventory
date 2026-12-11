'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const ui=fs.readFileSync(path.join(root,'wac-notification-ui.js'),'utf8');
const wac=fs.readFileSync(path.join(root,'assets','ci-wac-integration.js'),'utf8');
const m=ui.match(/var WAC_CC_EN=(\{.*?\});\n  var WAC_CC_ID=(\{.*?\});/);
assert.ok(m,'WAC CC EN and ID dictionaries must exist');
const en=JSON.parse(m[1]), id=JSON.parse(m[2]);
const phrases=[
 '补充 CC 只读取已保存的 WAC 历史，不会重新计算或修改成本。','选择需要接收本批次报告的飞书人员，可多选；已有抄送记录的人员也可再次选择。',
 '按群语言发送报告；已配置的群可重复选择。','尚未配置群聊 ID','已有抄送记录，可再次 CC','暂无群组配置','暂无可抄送人员',
 '目前没有抄送记录。','选择抄送对象','物流批次：','人员','飞书群','取消','发送 CC','发送中','群组列表加载失败',
 '抄送对象加载失败','请至少选择一位人员或一个群组','补充 CC 失败','没有创建新的 CC 通知任务，请检查所选对象',
 '已创建','位人员','个群组的 CC 任务，共','条通知','收件对象','中文','待发送','发送失败','重试失败通知',
 '目前没有抄送记录，可以在CI列表对应物流批次行点击 CC 补充发送。'
];
for(const phrase of phrases){
 assert.ok(en[phrase], 'missing English WAC CC phrase: '+phrase);
 assert.ok(id[phrase], 'missing Indonesian WAC CC phrase: '+phrase);
}
assert.ok(ui.includes('function ccLanguage()'));
assert.ok(ui.includes('function ccDictionary()'));
assert.ok(ui.includes("lang==='id'?WAC_CC_ID:null"));
assert.ok(ui.includes('var dict=ccDictionary();'));
assert.ok(ui.includes("ccLabel('没有创建新的 CC 通知任务，请检查所选对象')"));
assert.ok(ui.includes("ccLabel('请至少选择一位人员或一个群组')"));
assert.ok(ui.includes("ccLabel('已创建')"));
assert.ok(ui.includes('localizeWacCc(currentSection)'));
assert.ok(wac.includes('localizeCiWacModal();') && wac.includes("esc(error && error.message || '未知错误')"));
console.log('WAC CC English/Indonesian UI and async states: PASS ('+phrases.length+' phrases)');

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]