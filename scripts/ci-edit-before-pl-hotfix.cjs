'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const APP_PERF = path.join(__dirname, '..', 'app-perf.js');
const INDEX_HTML = path.join(__dirname, '..', 'index.html');
const SERVER_JS = path.join(__dirname, '..', 'server.js');
const UI_MARKER = '// CI-EDIT-BEFORE-PL-UI-V1';
const CSS_MARKER = '/* CI-EDIT-BEFORE-PL-MAC-V1 */';
const SERVER_MARKER = '// CI-EDIT-BEFORE-PL-V1';
const CI_NO_ONLY_MARKER = '// CI-EDIT-PL-CI-NO-ONLY-V1';

function uiPatch() {
  return `\n\n${UI_MARKER}\n(function (global) {\n  'use strict';\n  if (!global) return;\n\n  function piNosText(ci) {\n    var arr=[];\n    try { arr=JSON.parse(ci.related_pi_nos||'[]'); } catch (e) {}\n    if (!Array.isArray(arr) || !arr.length) arr=ci.related_pi_no?[ci.related_pi_no]:[];\n    return arr.join(', ') || '—';\n  }\n  function ro(label, value) {\n    return '<div class="ci-edit-ro"><span>'+esc(label)+'</span><strong>'+esc(value==null||value===''?'—':value)+'</strong></div>';\n  }\n\n  global.editCI = async function (id, backPay, backMode) {\n    try {\n      var ctx=global.__ciDetailCtx;\n      var ci=(ctx && String(ctx.ciId)===String(id) && ctx.ci) ? ctx.ci : null;\n      if (!ci) ci=await api('/api/commercial-invoices/'+id);\n      if ((ci.packing_lists||[]).length>0) { showToast('该 CI 已生成 PL，不能编辑','danger'); return; }\n      var body='<div class="ci-edit-form">'+\n        '<div class="ci-edit-note">仅在未生成 PL 前可编辑。关联 PI、供应商、品牌、国家、币种及金额明细保持锁定，避免破坏 PI → CI → PL 链路。</div>'+\n        '<div class="ci-edit-ro-grid">'+\n          ro('关联 PI',piNosText(ci))+ro('供应商',ci.supplier_name)+ro('品牌',ci.brand)+ro('国家',ci.country)+ro('币种',ci.currency)+\n        '</div>'+\n        '<div class="form-grid">'+\n          '<div class="form-group"><label>CI号</label><input id="eci-ci-no" type="text" value="'+esc(ci.ci_no||'')+'" autocomplete="off"></div>'+\n          '<div class="form-group"><label>CI日期</label><input id="eci-ci-date" type="date" value="'+esc(fmtDate(ci.ci_date)||'')+'"></div>'+\n          '<div class="form-group"><label>实际出货日期</label><input id="eci-ship-date" type="date" value="'+esc(fmtDate(ci.actual_ship_date)||'')+'"></div>'+\n          '<div class="form-group"><label>目标仓库</label><input id="eci-warehouse" type="text" value="'+esc(ci.target_warehouse||'')+'"></div>'+\n          '<div class="form-group"><label>发货批次</label><input id="eci-shipment-batch" type="number" min="1" step="1" value="'+esc(ci.shipment_batch||1)+'"></div>'+\n          '<div class="form-group"><label>清关方式 <span class="required">*</span></label><select id="eci-clearance-type"><option value="">请选择</option><option value="formal" '+(ci.clearance_type==='formal'?'selected':'')+'>正清</option><option value="non_formal" '+(ci.clearance_type==='non_formal'?'selected':'')+'>非正清</option></select></div>'+\n          '<div class="form-group"><label>差异原因</label><input id="eci-diff-reason" type="text" value="'+esc(ci.difference_reason||'')+'"></div>'+\n          '<div class="form-group" style="grid-column:1/-1"><label>备注</label><textarea id="eci-remark" rows="3">'+esc(ci.remark||'')+'</textarea></div>'+\n        '</div>'+\n        '<div class="ci-edit-items-title">CI 明细（只读）</div>'+\n        '<div class="ci-edit-items"><table class="data-table"><thead><tr><th>SKU</th><th>数量</th><th>原单价</th><th>折扣</th><th>折后单价</th><th>金额</th></tr></thead><tbody>'+\n        (ci.items||[]).map(function(it){ var d=Number(it.discount||0), np=Number(it.net_unit_price||0)||(Number(it.unit_price||0)*(1-d)); return '<tr><td>'+esc(it.sku_code||'')+'</td><td>'+esc(it.shipped_qty||0)+'</td><td>'+fmtMoney(it.unit_price||0)+'</td><td>'+(d?(d*100).toFixed(1)+'%':'—')+'</td><td>'+fmtMoney(np)+'</td><td>'+fmtMoney(it.ci_amount||0)+'</td></tr>'; }).join('')+\n        '</tbody></table></div>'+\n      '</div>';\n      var bp=backPay?String(backPay).replace(/'/g,"\\\\'"):'';\n      var bm=String(backMode||'view').replace(/'/g,"\\\\'");\n      var args=backPay?',\\''+bp+'\\',\\''+bm+'\\'':'';\n      var footer='<button class="btn btn-secondary" onclick="viewCI(\\''+id+'\\''+args+')">取消</button>'+\n        '<button class="btn btn-primary" id="eci-save" onclick="saveCIEdit(\\''+id+'\\''+args+')">保存修改</button>';\n      openModal('编辑运营 CI - '+(ci.ci_no||''),body,footer,'modal-ci-create');\n    } catch (e) { showToast(e.message||String(e),'danger'); }\n  };\n\n  global.saveCIEdit = async function (id, backPay, backMode) {\n    var btn=document.getElementById('eci-save');\n    if (btn && btn.disabled) return;\n    var ciNo=(document.getElementById('eci-ci-no')||{}).value||'';\n    var ciDate=(document.getElementById('eci-ci-date')||{}).value||'';\n    var shipDate=(document.getElementById('eci-ship-date')||{}).value||'';\n    var warehouse=(document.getElementById('eci-warehouse')||{}).value||'';\n    if (!ciNo.trim()) { showToast('CI号不能为空','danger'); return; }\n    if (!ciDate) { showToast('CI日期不能为空','danger'); return; }\n    if (!shipDate) { showToast('实际出货日期不能为空','danger'); return; }\n    if (!warehouse.trim()) { showToast('目标仓库不能为空','danger'); return; }\n    var batch=parseInt((document.getElementById('eci-shipment-batch')||{}).value||'1',10);\n    if (!Number.isFinite(batch) || batch<1) { showToast('发货批次必须大于等于 1','danger'); return; }\n    var clearanceType=(document.getElementById('eci-clearance-type')||{}).value||'';\n    if (!['formal','non_formal'].includes(clearanceType)) { showToast('请选择清关方式：正清或非正清','danger'); return; }\n    var payload={\n      ci_no:ciNo.trim(), ci_date:ciDate, actual_ship_date:shipDate, target_warehouse:warehouse.trim(), shipment_batch:batch, clearance_type:clearanceType,\n      difference_reason:((document.getElementById('eci-diff-reason')||{}).value||'').trim(),\n      remark:((document.getElementById('eci-remark')||{}).value||'').trim()\n    };\n    try {\n      if (btn) { btn.disabled=true; btn.textContent='保存中…'; }\n      await api('/api/commercial-invoices/'+id,'PUT',payload);\n      showToast('CI 已更新','success');\n      await viewCI(id,backPay,backMode);\n    } catch (e) {\n      showToast(e.message||String(e),'danger');\n      if (btn) { btn.disabled=false; btn.textContent='保存修改'; }\n    }\n  };\n\n  function install() {\n    var original=global.viewCI;\n    if (typeof original!=='function' || original.__ciEditBeforePlWrapped) return;\n    async function wrappedViewCI(id, backPay, backMode) {\n      var out=await original.apply(this,arguments);\n      try {\n        var ctx=global.__ciDetailCtx, ci=ctx && String(ctx.ciId)===String(id) ? ctx.ci : null;\n        var canEdit=ci && !(ci.packing_lists||[]).length && ci.ci_status!=='cancelled' && typeof hasPermission==='function' && hasPermission('ci_edit');\n        if (canEdit) {\n          var h=document.querySelector('#modal-content .modal-header');\n          var close=h&&h.querySelector('.modal-close');\n          if (h && close && !h.querySelector('.ci-edit-entry')) {\n            var b=document.createElement('button');\n            b.className='btn btn-secondary btn-sm ci-edit-entry'; b.type='button'; b.textContent='编辑';\n            b.onclick=function(){ global.editCI(id,backPay,backMode); };\n            h.insertBefore(b,close);\n          }\n        }\n      } catch (e) {}\n      return out;\n    }\n    wrappedViewCI.__ciEditBeforePlWrapped=true; wrappedViewCI.__original=original; global.viewCI=wrappedViewCI;\n  }\n  if (typeof document!=='undefined' && document.readyState==='loading' && typeof global.addEventListener==='function') global.addEventListener('DOMContentLoaded',install,{once:true}); else install();\n})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));\n`;
}

function cssPatch() {
  return `\n${CSS_MARKER}\n.modal-overlay.ci-mode:has(#eci-ci-no){background:rgba(242,242,247,.86)}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no){background:#f5f5f7;border:1px solid rgba(0,0,0,.08);border-radius:18px;box-shadow:0 18px 48px rgba(0,0,0,.14);color:#1d1d1f}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .modal-header{padding:14px 20px;background:rgba(255,255,255,.96);border-bottom:.5px solid #d2d2d7;min-height:52px}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .modal-title{font-size:19px;font-weight:650;letter-spacing:-.2px;color:#1d1d1f}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .modal-body{padding:18px 20px 22px;background:#f5f5f7}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .form-grid{gap:12px 16px}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .form-group{margin-bottom:12px}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .form-group>label{display:block;margin-bottom:6px;font-size:12px;font-weight:600;color:#6e6e73}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .form-group input,.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .form-group textarea{min-height:38px;background:#fff;border:1px solid #d2d2d7;border-radius:10px;color:#1d1d1f;font-size:14px;padding:8px 11px;box-shadow:0 1px 1px rgba(0,0,0,.02)}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .form-group input:focus,.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .form-group textarea:focus{outline:none;border-color:#007aff;box-shadow:0 0 0 3px rgba(0,122,255,.12)}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .ci-edit-note{padding:10px 12px;margin-bottom:12px;background:#fff;border:1px solid #e1e1e6;border-radius:10px;color:#6e6e73;font-size:12px;line-height:1.55}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .ci-edit-ro-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-bottom:14px}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .ci-edit-ro{padding:10px 12px;background:#ededf0;border-radius:10px;min-width:0}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .ci-edit-ro span{display:block;font-size:11px;color:#86868b;margin-bottom:3px}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .ci-edit-ro strong{display:block;font-size:13px;color:#3a3a3c;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .ci-edit-items-title{font-size:14px;font-weight:650;color:#1d1d1f;margin:6px 0 8px}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .ci-edit-items{max-height:min(300px,34vh);overflow:auto;background:#fff;border:1px solid #e1e1e6;border-radius:12px}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .ci-edit-items .data-table{width:100%;border-collapse:separate;border-spacing:0;margin:0;font-size:12px}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .ci-edit-items th{position:sticky;top:0;background:#f2f2f4;color:#6e6e73;padding:8px 10px;text-align:left!important;border-bottom:1px solid #dcdce1}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .ci-edit-items td{padding:8px 10px;text-align:left!important;border-bottom:1px solid #ededf0;white-space:nowrap}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .modal-footer{padding:11px 20px;background:rgba(255,255,255,.97);border-top:.5px solid #d2d2d7;gap:8px}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .modal-footer .btn{min-height:36px;border-radius:9px;padding:7px 15px;font-size:13px;font-weight:600;box-shadow:none;transform:none}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .modal-footer .btn-secondary{background:#fff;border-color:#d2d2d7;color:#1d1d1f}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .modal-footer .btn-primary{background:#1d1d1f;border-color:#1d1d1f;color:#fff}\n.modal-overlay.ci-mode .modal-ci-create:has(#eci-ci-no) .modal-footer .btn-primary:hover{background:#000;border-color:#000}\n.modal-overlay.ci-mode .modal-ci-create .modal-header .ci-edit-entry{margin-left:auto;border-radius:8px;background:#fff;border-color:#d2d2d7;color:#1d1d1f}\n`;
}

function serverPatch() {
  return `\n${SERVER_MARKER}\n// 基础信息编辑：仅在从未生成 PL 时允许；关联 PI / 金额明细不在此接口修改。\napp.put('/api/commercial-invoices/:id', requireApiPermission('ci_edit'), asyncHandler(async (req, res) => {\n  try {\n    const d = req.body || {};\n    const id = req.params.id;\n    const ci = queryOne('SELECT * FROM commercial_invoices WHERE id = ?', [id]);\n    if (!ci) return res.status(404).json({ error: 'CI不存在' });\n    const generatedPl = queryOne('SELECT id, pl_no FROM packing_lists WHERE related_ci_id = ? LIMIT 1', [id]);\n    if (generatedPl) return res.status(409).json({ error: '该CI已生成PL，不能编辑', locked: true, lock_reason: 'pl_generated', pl_no: generatedPl.pl_no || '' });\n\n    const fields = [], values = [];\n    let newCiNo = ci.ci_no;\n    if (d.ci_no !== undefined) {\n      const v = String(d.ci_no || '').trim();\n      if (!v) return res.status(400).json({ error: 'CI号不能为空' });\n      if (v !== ci.ci_no) {\n        const dup = queryOne('SELECT id FROM commercial_invoices WHERE ci_no = ? AND id != ?', [v, id]);\n        if (dup) return res.status(409).json({ error: '该 CI 编号已存在，请检查后重试', dup: true, field: 'ci_no' });\n      }\n      newCiNo = v; fields.push('ci_no = ?'); values.push(v);\n    }\n    if (d.ci_date !== undefined) {\n      let v; try { v = historicalCIDate(d.ci_date, 'CI日期', true); } catch (e) { return res.status(e.status || 400).json({ error: e.message }); }\n      fields.push('ci_date = ?'); values.push(v);\n    }\n    if (d.actual_ship_date !== undefined) {\n      let v; try { v = historicalCIDate(d.actual_ship_date, '实际出货日期', true); } catch (e) { return res.status(e.status || 400).json({ error: e.message }); }\n      fields.push('actual_ship_date = ?'); values.push(v);\n    }\n    if (d.target_warehouse !== undefined) {\n      const v = String(d.target_warehouse || '').trim(); if (!v) return res.status(400).json({ error: '目标仓库不能为空' });\n      fields.push('target_warehouse = ?'); values.push(v);\n    }\n    if (d.shipment_batch !== undefined) {\n      const v = parseInt(d.shipment_batch, 10); if (!Number.isFinite(v) || v < 1) return res.status(400).json({ error: '发货批次必须大于等于1' });\n      fields.push('shipment_batch = ?'); values.push(v);\n    }\n    if (d.difference_reason !== undefined) { fields.push('difference_reason = ?'); values.push(String(d.difference_reason || '').trim()); }\n    if (d.remark !== undefined) { fields.push('remark = ?'); values.push(String(d.remark || '').trim()); }\n    if (!fields.length) return res.json({ success: true, id: ci.id, ci_no: ci.ci_no });\n\n    transaction(() => {\n      fields.push("updated_at = datetime('now')");\n      run('UPDATE commercial_invoices SET ' + fields.join(', ') + ' WHERE id = ?', values.concat(id));\n      if (newCiNo !== ci.ci_no) {\n        run('UPDATE commercial_invoice_items SET ci_no = ? WHERE ci_id = ?', [newCiNo, id]);\n        run('UPDATE logistics_batches SET related_ci_no = ? WHERE related_ci_id = ?', [newCiNo, id]);\n        run("UPDATE payable_items SET source_no = ? WHERE source_type = 'ci' AND source_id = ? AND lifecycle_status = 'active'", [newCiNo, id]);\n      }\n    });\n    const updated = queryOne('SELECT * FROM commercial_invoices WHERE id = ?', [id]);\n    res.json({ success: true, id: updated.id, ci_no: updated.ci_no });\n  } catch (e) {\n    console.error('CI edit failed:', e);\n    res.status(500).json({ error: e.message });\n  }\n}));\n\n`;
}

function patchAppPerfSource(src) {
  return src.includes(UI_MARKER) ? src : src.replace(/\s*$/, '') + uiPatch();
}
function patchIndexSource(src) {
  if (src.includes(CSS_MARKER)) return src;
  if (!src.includes('</style>')) throw new Error('[CI-EDIT] index style anchor missing');
  return src.replace('</style>', cssPatch() + '\n</style>');
}
function replaceOnce(src, needle, replacement, label) {
  const count = src.split(needle).length - 1;
  if (count !== 1) throw new Error('[CI-EDIT] ' + label + ' anchor count: ' + count);
  return src.replace(needle, replacement);
}

function patchServerSource(src) {
  let out = src;
  if (!out.includes(SERVER_MARKER)) {
    const anchor = "// CI-SHIP-DATE-01：仅补充/更正运营 CI 的实际出货日期（不触发 payable_date、不动 due_date、不创建/修改 payment_request）";
    if (!out.includes(anchor)) throw new Error('[CI-EDIT] server anchor missing');
    out = out.replace(anchor, serverPatch() + anchor);
  }
  if (out.includes(CI_NO_ONLY_MARKER)) return out;

  const detailOld = "const pls = query('SELECT * FROM packing_lists WHERE related_ci_id = ? ORDER BY created_at', [req.params.id]).rows;";
  const detailNew = `const pls = query(
    "SELECT * FROM packing_lists WHERE related_ci_id = ? OR (COALESCE(related_ci_id, '') = '' AND related_ci_no = ?) ORDER BY created_at",
    [req.params.id, ci.ci_no]
  ).rows;`;
  out = replaceOnce(out, detailOld, detailNew, 'CI detail PL lookup');

  const guardOld = `    const generatedPl = queryOne('SELECT id, pl_no FROM packing_lists WHERE related_ci_id = ? LIMIT 1', [id]);
    if (generatedPl) return res.status(409).json({ error: '该CI已生成PL，不能编辑', locked: true, lock_reason: 'pl_generated', pl_no: generatedPl.pl_no || '' });`;
  const guardNew = `    ${CI_NO_ONLY_MARKER}
    const generatedPl = queryOne(
      "SELECT id, pl_no FROM packing_lists WHERE related_ci_id = ? OR (COALESCE(related_ci_id, '') = '' AND related_ci_no = ?) ORDER BY created_at LIMIT 1",
      [id, ci.ci_no]
    );
    if (generatedPl) {
      const requestedKeys = Object.keys(d).filter(key => d[key] !== undefined);
      if (requestedKeys.length !== 1 || !['ci_no', 'clearance_type'].includes(requestedKeys[0])) {
        return res.status(409).json({
          error: '该 CI 已生成 PL，仅允许单独修改 CI 编号或清关方式',
          locked: true,
          lock_reason: 'pl_generated_restricted_fields',
          pl_no: generatedPl.pl_no || '',
          allowed_fields: ['ci_no', 'clearance_type']
        });
      }
      if (requestedKeys[0] === 'ci_no') {
        const newCiNo = String(d.ci_no || '').trim();
        if (!newCiNo) return res.status(400).json({ error: 'CI号不能为空' });
        if (newCiNo !== ci.ci_no) {
          const dup = queryOne('SELECT id FROM commercial_invoices WHERE ci_no = ? AND id != ?', [newCiNo, id]);
          if (dup) return res.status(409).json({ error: '该 CI 编号已存在，请检查后重试', dup: true, field: 'ci_no' });
          transaction(() => {
            run("UPDATE commercial_invoices SET ci_no = ?, updated_at = datetime('now') WHERE id = ?", [newCiNo, id]);
            run('UPDATE commercial_invoice_items SET ci_no = ? WHERE ci_id = ?', [newCiNo, id]);
            run("UPDATE packing_list_items SET ci_no = ? WHERE pl_id IN (SELECT id FROM packing_lists WHERE related_ci_id = ? OR (COALESCE(related_ci_id, '') = '' AND related_ci_no = ?))", [newCiNo, id, ci.ci_no]);
            run("UPDATE packing_lists SET related_ci_no = ?, updated_at = datetime('now') WHERE related_ci_id = ? OR (COALESCE(related_ci_id, '') = '' AND related_ci_no = ?)", [newCiNo, id, ci.ci_no]);
            run("UPDATE logistics_batches SET related_ci_no = ? WHERE related_ci_id = ? OR (COALESCE(related_ci_id, '') = '' AND related_ci_no = ?)", [newCiNo, id, ci.ci_no]);
          });
        }
        const updated = queryOne('SELECT * FROM commercial_invoices WHERE id = ?', [id]);
        return res.json({ success: true, id: updated.id, ci_no: updated.ci_no, ci_no_only: true });
      }
      // clearance_type-only edits intentionally continue through the existing validation and update path below.
    }`;
  out = replaceOnce(out, guardOld, guardNew, 'generated PL CI-number-only guard');

  const plStart = out.indexOf("app.post('/api/packing-lists',");
  const plEnd = out.indexOf("app.post('/api/packing-lists/batch-import'", plStart);
  if (plStart < 0 || plEnd < 0) throw new Error('[CI-EDIT] PL create route missing');
  let plRoute = out.slice(plStart, plEnd);
  plRoute = replaceOnce(plRoute, "d.related_ci_id || '', d.related_ci_no || '',", "d.related_ci_id || '', ci.ci_no || '',", 'PL header CI number');
  plRoute = replaceOnce(plRoute, "plNo, d.related_ci_no || '', item.sku_code", "plNo, ci.ci_no || '', item.sku_code", 'PL item CI number');
  plRoute = replaceOnce(plRoute, "res.json({ id: plId, pl_no: plNo, ...d, total_qty:", "res.json({ id: plId, pl_no: plNo, ...d, related_ci_no: ci.ci_no || '', total_qty:", 'PL response CI number');
  out = out.slice(0, plStart) + plRoute + out.slice(plEnd);

  const bareStart = out.indexOf("app.post('/api/logistics-batches',");
  const bareEnd = out.indexOf("app.post('/api/logistics-batches/create-with-pl'", bareStart);
  if (bareStart < 0 || bareEnd < 0) throw new Error('[CI-EDIT] bare logistics route missing');
  let bare = out.slice(bareStart, bareEnd);
  bare = replaceOnce(bare, "    const d = req.body;\n    const bId = genId('log');",
    "    const d = req.body;\n    const relatedCi = d.related_ci_id ? queryOne('SELECT id, ci_no FROM commercial_invoices WHERE id = ?', [d.related_ci_id]) : null;\n    const relatedCiNo = relatedCi ? (relatedCi.ci_no || '') : (d.related_ci_no || '');\n    const bId = genId('log');", 'bare logistics CI lookup');
  bare = replaceOnce(bare, "[bId, bNo, d.related_ci_id || '', d.related_ci_no || '',", "[bId, bNo, d.related_ci_id || '', relatedCiNo,", 'bare logistics insert CI number');
  bare = replaceOnce(bare, "res.json({ id: bId, batch_no: bNo, ...d, total_freight: totalFreight });",
    "res.json({ id: bId, batch_no: bNo, ...d, related_ci_no: relatedCiNo, total_freight: totalFreight });", 'bare logistics response CI number');
  out = out.slice(0, bareStart) + bare + out.slice(bareEnd);

  const combinedStart = out.indexOf("app.post('/api/logistics-batches/create-with-pl'");
  const combinedEnd = out.indexOf("\napp.", combinedStart + 5);
  if (combinedStart < 0 || combinedEnd < 0) throw new Error('[CI-EDIT] create-with-pl route missing');
  let combined = out.slice(combinedStart, combinedEnd);
  const staleCount = combined.split("d.related_ci_no || ci.ci_no || ''").length - 1;
  if (staleCount !== 3) throw new Error('[CI-EDIT] expected 3 stale create-with-pl CI numbers, got ' + staleCount);
  combined = combined.replaceAll("d.related_ci_no || ci.ci_no || ''", "ci.ci_no || ''");
  out = out.slice(0, combinedStart) + combined + out.slice(combinedEnd);
  return out;
}

function apply() {
  const perfSrc=fs.readFileSync(APP_PERF,'utf8'), perfOut=patchAppPerfSource(perfSrc); if(perfOut!==perfSrc) fs.writeFileSync(APP_PERF,perfOut,'utf8');
  const indexSrc=fs.readFileSync(INDEX_HTML,'utf8'), indexOut=patchIndexSource(indexSrc); if(indexOut!==indexSrc) fs.writeFileSync(INDEX_HTML,indexOut,'utf8');
  const serverSrc=fs.readFileSync(SERVER_JS,'utf8'), serverOut=patchServerSource(serverSrc); if(serverOut!==serverSrc) fs.writeFileSync(SERVER_JS,serverOut,'utf8');
  execFileSync(process.execPath,['--check',APP_PERF],{stdio:'inherit'});
  execFileSync(process.execPath,['--check',SERVER_JS],{stdio:'inherit'});
  console.log('[CI-EDIT] pre-PL editor + post-PL CI-number-only editor applied');
}

if (require.main === module) apply();
module.exports={UI_MARKER,CSS_MARKER,SERVER_MARKER,patchAppPerfSource,patchIndexSource,patchServerSource};
