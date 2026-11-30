'use strict';
(function (global) {
  'use strict';
  if (!global || !global.document) return;
  var originalEditCI = global.editCI;
  var originalSaveCIEdit = global.saveCIEdit;
  if (typeof originalEditCI !== 'function' || typeof originalSaveCIEdit !== 'function') return;
  if (originalEditCI.__ciNumberOnlyAfterPl) return;

  function bindFooterActions(id, backPay, backMode) {
    var save = global.document.getElementById('eci-save');
    if (!save) return;
    var footer = typeof save.closest === 'function' ? save.closest('.modal-footer') : save.parentNode;
    var cancel = footer && footer.querySelector ? footer.querySelector('button:not(#eci-save)') : null;
    save.removeAttribute('onclick');
    save.type = 'button';
    save.onclick = function (event) {
      if (event) { event.preventDefault(); event.stopPropagation(); }
      if (typeof global.saveCIEdit === 'function') return global.saveCIEdit(id, backPay, backMode);
    };
    if (cancel) {
      cancel.removeAttribute('onclick');
      cancel.type = 'button';
      cancel.onclick = function (event) {
        if (event) { event.preventDefault(); event.stopPropagation(); }
        if (typeof global.viewCI === 'function') return global.viewCI(id, backPay, backMode);
      };
    }
  }

  async function editCIWithPostPlNumberOnly(id, backPay, backMode) {
    try {
      var ctx = global.__ciDetailCtx;
      var ci = ctx && String(ctx.ciId) === String(id) && ctx.ci ? ctx.ci : null;
      if (!ci && typeof global.api !== 'function') {
        var fallbackResult = await originalEditCI.apply(this, arguments);
        bindFooterActions(id, backPay, backMode);
        return fallbackResult;
      }
      if (!ci) ci = await global.api('/api/commercial-invoices/' + id);
      if (ci.ci_status === 'cancelled' || ci.ci_status === 'reversed') {
        if (typeof global.showToast === 'function') global.showToast('已作废或冲销的 CI 不能编辑', 'danger');
        return;
      }
      global.__ciDetailCtx = { ciId: id, ci: ci };
      if ((ci.packing_lists || []).length > 0) {
        var body = '<div class="ci-edit-form">'
          + '<div class="ci-edit-note">该 CI 已生成 PL。为保护已形成的业务记录，此处仅允许修改 CI 编号；系统会同步更新关联 PL 和物流批次中的 CI 编号，不会修改 CI 金额、数量、付款记录、入库记录或 WAC 记录。</div>'
          + '<div class="form-grid"><div class="form-group"><label>CI号</label>'
          + '<input id="eci-ci-no" type="text" value="' + global.esc(ci.ci_no || '') + '" autocomplete="off"></div></div>'
          + '</div>';
        var footer = '<button class="btn btn-secondary" id="eci-cancel">取消</button>'
          + '<button class="btn btn-primary" id="eci-save">保存修改</button>';
        global.openModal('修改 CI 编号 - ' + (ci.ci_no || ''), body, footer, 'modal-ci-create');
        bindFooterActions(id, backPay, backMode);
        return;
      }
      var result = await originalEditCI.apply(this, arguments);
      bindFooterActions(id, backPay, backMode);
      return result;
    } catch (e) {
      if (typeof global.showToast === 'function') global.showToast(e.message || String(e), 'danger');
    }
  }

  async function saveCIEditWithPostPlNumberOnly(id, backPay, backMode) {
    var ci = global.__ciDetailCtx && String(global.__ciDetailCtx.ciId) === String(id)
      ? global.__ciDetailCtx.ci : null;
    if (ci && Array.isArray(ci.packing_lists) && ci.packing_lists.length > 0) {
      var btn = global.document.getElementById('eci-save');
      if (btn && btn.disabled) return;
      var ciNo = (global.document.getElementById('eci-ci-no') || {}).value || '';
      if (!ciNo.trim()) {
        if (typeof global.showToast === 'function') global.showToast('CI号不能为空', 'danger');
        return;
      }
      try {
        if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
        await global.api('/api/commercial-invoices/' + id, 'PUT', { ci_no: ciNo.trim() });
        if (typeof global.showToast === 'function') global.showToast('CI 编号已更新', 'success');
        await global.viewCI(id, backPay, backMode);
        try {
          if (global.document.getElementById('ci-table') && typeof global.loadCI === 'function') await global.loadCI();
        } catch (e) {}
      } catch (e) {
        if (typeof global.showToast === 'function') global.showToast(e.message || String(e), 'danger');
        if (btn) { btn.disabled = false; btn.textContent = '保存修改'; }
      }
      return;
    }
    return originalSaveCIEdit.apply(this, arguments);
  }

  editCIWithPostPlNumberOnly.__ciNumberOnlyAfterPl = true;
  editCIWithPostPlNumberOnly.__original = originalEditCI;
  saveCIEditWithPostPlNumberOnly.__ciNumberOnlyAfterPl = true;
  saveCIEditWithPostPlNumberOnly.__original = originalSaveCIEdit;
  global.editCI = editCIWithPostPlNumberOnly;
  global.saveCIEdit = saveCIEditWithPostPlNumberOnly;
})(typeof window !== 'undefined' ? window : this);
