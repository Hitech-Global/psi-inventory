# PSI Productivity-first layout / 生产力优先布局

## Hard scope boundary (2026-12-17)
**Order Forecast (replenishment) is excluded from the layout and interaction upgrade.** Preserve its navigation location, page structure, filters, table, scrolling, actions, data, import rules and calculations. Shared shell/component changes must be opt-in per page or demonstrate zero visual/behavioral regression on forecast before release. Do not change existing forecast files, styles, handlers, route behavior, formulas or API contracts as part of this project.

Across all other pages, preserve business calculations, import mapping, permissions, write semantics and financial records. No production data changes in layout work.

## Execution order
1. Price System: direct save entry; existing handler, dirty tracking, in-flight guard and save snapshot preserved. Measure one fewer menu click. Check all three languages, narrow viewport, saving/failed save/concurrent edit. Do not change formula popover or field schema.
2. Inventory and Sales Data: review actual browser tasks and filter/bulk-selection semantics. Optimize only their own containers, not global defaults. Preserve filters, selected IDs, API parameters and imports.
3. PO, PI, CI/PL, WAC, payables and approval: compare list/detail/edit tasks, prioritize read-only inspection and preserving list position. Never bypass approval, amount permissions or deletion confirmations.
4. Dashboard and settings: prioritize information hierarchy and role-specific tasks; reuse proven components.

## Acceptance
- Use real task baselines and paired after measurements (clicks, time, scrolling, errors); do not report hypothetical metrics as measurements.
- Test zh/en/id, 1366x768, 1920x1080, 2560x1440, Windows 125%/150% scale, keyboard, permitted and restricted roles.
- Preserve existing API calls, payloads and calculations; run relevant regression tests. Forecast must remain unchanged, including indirect effects of shared CSS/navigation.
- Prefer separate, reviewable changes; no production deployment until browser and business/permission regressions pass.

## Current status
Price toolbar change is isolated in this branch. Syntax and six button-state transitions checked in an isolated JavaScript environment with a mock button. Real browser, full regression and production deployment not yet performed.

## Workspace and selection refinement
- Price table now uses remaining shell space via a selector matching only the price root; toolbar metadata wraps rather than being clipped; header and footer remain outside the table's scrolling surface. Very short windows allow outer scrolling to preserve access to controls.
- Chromium fixture with the proposed CSS and representative shell/table (not authenticated PSI) checked 1920x1080, 1366x768, 1024x576, 860x500 and 800x440. Table viewport heights: 856, 544, 352, 236, 242 CSS px. First four had no outer vertical scroll and visible footer, last used fallback outer scroll. All five supported vertical/horizontal table scrolling without toolbar overflow. A forecast fixture without the price root retained its normal block layout. Actual PSI browser validation and all three languages remain required.
- Inventory initially declared both display:none and display:flex on its batch bar. Removed the conflicting display:flex only; original updateInvBatchBar selection logic is unchanged. Three mocked selection transitions and app.js syntax checked. No forecast source changes: exact reversal of this one inventory-specific string reproduces the original app.js byte-for-byte.

## Procurement list workspaces (PO / PI / CI)
- Exact list-host CSS selectors create a remaining-height workspace with independent two-axis table scroll, sticky headers and pinned document number; CI retains its existing unified-table structure and summary, and historical detail rows are excluded from pinned cell rules.
- Existing title, PI loading/error/retry strip and CI purchase summary cannot shrink. PO/PI keyword input grows with available width; toolbar wraps. No change to document handlers, status calculation, financial data, amount permissions, imports, or modal editing.
- Chromium representative fixture (not the live authenticated application): 12/12 page/viewport combinations passed vertical/horizontal scrolling and sticky header/document number (PO, PI, CI × 1920×1080, 1366×768, 1024×576, 800×440). Normal three heights had no outer vertical scrolling, smallest used outer scroll fallback; fixture CI summary retained 105px in every case. Forecast fixture remained block layout. Actual production DOM, amount-restricted roles, Indonesian/English/Chinese text, CI nested details and action controls still need acceptance. Do not deploy before full verification.

## WAC history and read-only PO detail
- WAC history uses remaining workspace height; a narrow table container (760 CSS px or less) retains the SKU pin while releasing other horizontally pinned visible columns. Existing hidden columns, filters, dates, data values, formulas, import/export, and permissions remain unchanged.
- Only viewPO uses the new modal-lg modal-po-readonly class. The existing modal body scrolls independently, keeping the document title and close button accessible. No changes to edit or create dialogs.
- Isolated Chromium fixture executed for 1920×1080, 1366×768, 1024×576, 800×440: WAC table viewport heights 901/589/353/242 CSS px; all four retained pinned SKU and header and allowed two-axis scrolling. Narrowest viewport released other pinned columns and allowed 25px outer scroll. Four corresponding PO long-document fixtures verified a scrollable body and stationary header. These are representative synthetic fixtures, not actual authenticated production pages. Actual calendar dropdowns, long multilingual labels, unusual WAC data, and full business/permission regression still need verification.

## PI / CI detail and WAC confirmation workspace
- PI detail guards both asynchronous reads with the identity of its loading body. The translated header correction checks eight cells rather than matching Chinese text. View-only detail CSS uses a scoped class; edit modals unchanged.
- CI ops-prep and CC candidates responses are guarded by the original detail body identity and open overlay; closing or switching documents prevents stale section insertion. Compact detail grid scoped to the CI detail class.
- WAC batch list fills remaining space with sticky header; checkbox-driven re-render preserves both scroll offsets and checkbox focus, without modifying selection IDs or batch status.
- JavaScript syntax, 4 WAC selection viewport mocks, 4 PI modal identity mocks, 4 CI modal identity mocks passed, plus PI header static inspection. These are isolated checks, not authenticated browser tests. Browser/three-language and full regression remain pending; no deployment.

## Finance, approval and WAC confirmation refinement
- Approval list reads capture current tab, host identity and sequence; late responses cannot replace another tab. Loading state shown on tab switch; obsolete errors ignored. Existing permission gates and API endpoints preserved.
- WAC preview request token assigned before awaiting the API; guard against a changed page or modal context. CC and notification results additionally check detail body identity and open state. Existing preview calculations and confirmation payload unchanged.
- Payment and approval tables use a scoped remaining-height workspace, sticky headers and first document column; payable ledger retains its native one-table scroll architecture, with available-height and wrapping refinements. WAC detail table uses stable scrolling and tabular numerals.
- Executed JavaScript syntax check, 8 approval identity checks, 10 WAC preview/detail identity checks using isolated mocks; forecast source segment compared identical to main. Real browser, three-language and full business/permission regression not executed in this round. No merge or deployment.
