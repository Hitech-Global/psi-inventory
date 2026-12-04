/* Prevent accidental value changes when scrolling over numeric inputs.
 * Blur the input on wheel so the browser keeps normal page scrolling,
 * while native number-input wheel stepping is disabled.
 */
(function installNumericInputWheelGuard() {
  if (window.__numericInputWheelGuardInstalled) return;
  window.__numericInputWheelGuardInstalled = true;

  document.addEventListener('wheel', function (event) {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.type !== 'number' || target.disabled || target.readOnly) return;
    target.blur();
  }, { capture: true, passive: true });
})();
