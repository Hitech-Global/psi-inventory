'use strict';
(function (global) {
  'use strict';
  if (!global || !global.document) return;
  var originalEditCI = global.editCI;
  var originalSaveCIEdit = global.saveCIEdit;
  if (typeof originalEditCI !== 'function' || typeof originalSaveCIEdit !== 'function') return;
  if (originalEditCI.__ciNumberOnlyAfterPl) return;

  function tr(key, fallback) { return typeof global.t === 'function' ? global.t(key, fallback) : fallback; }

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
        if (typeof global.showToast === 'function') global.showToast(tr('ci.edit.cancelled','Voided or reversed CIs cannot be edited.'), 'danger');
        return;
      }
      global.__ciDetailCtx = { ciId: id, ci: ci };
      if ((ci.packing_lists || []).length > 0) {
        var body = '<div class="ci-edit-form">'
          + '<div class="ci-edit-note">' + tr('ci.edit.post_pl_note','This CI already has a PL. To protect existing business records, only the CI number can be changed here. The linked PL and logistics batches will be updated; CI amounts, quantities, payment records, inbound records, and WAC records will remain unchanged.') + '</div>'
          + '<div class="form-grid"><div class="form-group"><label>' + tr('ci.edit.ci_no','CI No.') + '</label>'
          + '<input id="eci-ci-no" type="text" value="' + global.esc(ci.ci_no || '') + '" autocomplete="off"></div></div>'
          + '</div>';
        var footer = '<button class="btn btn-secondary" id="eci-cancel">' + tr('common.cancel','Cancel') + '</button>'
          + '<button class="btn btn-primary" id="eci-save">' + tr('ci.edit.save','Save Changes') + '</button>';
        global.openModal(tr('ci.edit.title','Edit CI Number') + ' - ' + (ci.ci_no || ''), body, footer, 'modal-ci-create');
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
        if (typeof global.showToast === 'function') global.showToast(tr('ci.edit.empty_no','CI number is required.'), 'danger');
        return;
      }
      try {
        if (btn) { btn.disabled = true; btn.textContent = tr('ci.edit.saving','Saving…'); }
        await global.api('/api/commercial-invoices/' + id, 'PUT', { ci_no: ciNo.trim() });
        if (typeof global.showToast === 'function') global.showToast(tr('ci.edit.updated','CI number updated successfully.'), 'success');
        await global.viewCI(id, backPay, backMode);
        try {
          if (global.document.getElementById('ci-table') && typeof global.loadCI === 'function') await global.loadCI();
        } catch (e) {}
      } catch (e) {
        if (typeof global.showToast === 'function') global.showToast(e.message || String(e), 'danger');
        if (btn) { btn.disabled = false; btn.textContent = tr('ci.edit.save','Save Changes'); }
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

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]