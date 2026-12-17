# PSI Integrations v1 / 系统集成规范

Status: foundation in development; not enabled in production.

## Architecture

PSI is authoritative for SKU, country/warehouse inventory, WAC, procurement, sales and incoming stock. Aftersales owns RMA and service records. Other systems consume PSI through a versioned HTTPS REST API; AI clients use a remote MCP server. Both adapters must call the same scoped read services. No direct database access by consumers, no duplication of business formulas.

## Security gates

- Explicit server-side service identities; per-client credentials, hashed at rest, expiration and revocation. No browser-stored service secret, no X-User-* impersonation and no admin session reuse.
- Explicit nonempty scopes and data allowlists; deny by default. SKU catalog is global and brand-scoped; country/warehouse-scoped data requires separate checks. Cost and monetary fields require separate permission; no raw SELECT * response.
- v1 is read-only. No create, update, delete or arbitrary SQL tools. Do not expose credentials, personal data, customer-level sales or full supplier documents.
- Redacted audit trail, bounded rate/concurrency, request timeout, pagination, stable error codes and request IDs. No sensitive values in logs. Credential management must use existing admin permissions and CSRF protections.
- REST /api/integrations/v1 is a proposed namespace; MCP transport and authentication are to be implemented using a supported SDK and verified client compatibility. No public endpoint before authorization and integration tests pass.
- Existing PSI business computations, routes, import logic and permission semantics stay unchanged.

## Implementation order

1. Scoped catalog service (search_sku, get_sku_detail); first verify real SQLite and PostgreSQL queries and schema.
2. Scoped service identity and REST adapters with authentication, revocation, auditing and cross-scope tests.
3. Inventory, WAC and aggregate sales read services using existing definitions. Inventory uses exact warehouse and SKU; WAC uses authoritative country/warehouse/time keys, currency and confirmed records. Missing cost is null, never zero. No guessed exchange rate or averaging.
4. MCP adapter and protocol/client tests; only approved read tools.
5. Aftersales server-side adapter. Interactive SKU search with stale-response cancellation; existing record remains usable when PSI unavailable. Capture cost snapshot and source date upon confirmed financial posting; never overwrite historical cost.
6. Integrations admin UI, Chinese/English/Indonesian, then production canary and rollback checks.

## Shared Mac-level experience standard

- Efficiency first: primary action visible, no redundant confirmations for safe actions; destructive actions require confirmation and permission.
- Consistent components, typography, spacing, field validation, keyboard focus, search and shortcuts; no unexpected reload or jumping layout.
- Render shell immediately; defer heavy or sensitive data, cache only with correct identity and scope, deduplicate requests, cancel stale searches. Show localized loading, empty, error and retry states; retain user input.
- Proposed acceptance targets (measure under representative warm conditions, not promises): interaction acknowledgement within 100 ms, simple cached navigation within 200 ms, common read endpoints p95 within 500 ms where infrastructure permits. Record baseline and regression metrics, distinguish cold starts.
- Integrations UI: list connected systems, status and last call, scopes, countries, brands, warehouses, token creation/rotation/revocation, redacted call history and test connection. Credentials are displayed only once; cost controls separate. Respect three languages, keyboard and accessibility.
- Release gates: authorization tests, no financial/import formula regressions, browser interaction tests, cold/warm performance, no leaked secrets, verified production commit, rollback path.

## Current status

The feature branch contains credential storage, service authentication, SKU, exact-location inventory, confirmed WAC history, aggregate sales, procurement and the isolated Express router. 46 integration tests passed in a temporary checkout with SQLite and real loopback HTTP. Production is unchanged; no route is mounted in server.js.

### Read-only REST contract (test environment)

Base: /api/integrations/v1. Authorization: Bearer service credential. All routes GET only, private/no-store. Successful responses contain data and request_id; errors contain error.code and error.request_id.

| Path | Required grant | Parameters |
| --- | --- | --- |
| /skus | sku:read | keyword; optional brand, limit, offset |
| /skus/:sku_code | sku:read | optional brand |
| /inventory/:sku_code | inventory:read | brand, country, warehouse |
| /wac/history/:sku_code | wac:read | brand, country, warehouse; optional limit, offset |
| /sales/summary/:sku_code | sales:read | brand, country, start, end; optional tab, platform, platform_store |
| /procurement/pipeline/:sku_code | procurement:read | brand, country, warehouse |
| /procurement/history/:sku_code | procurement:read | brand, country, warehouse, kind (po/pi); optional limit, offset |
| /procurement/shipments/:sku_code | procurement:read | brand, country, warehouse; optional limit, offset |

Country/warehouse grants are exact pairs, not independent lists. Each scope is explicit; inventory does not imply cost. Credential issuance uses a trusted admin callback, hashes the token, and requires nonempty locations for inventory or WAC. The location column is included in the proposed initial schema; no production migration has run. WAC history returns source records and decimal strings, not a newly calculated cost or an assertion of applicable latest WAC. Missing rows or currency remain missing; SKU aliases and latest WAC selection still require authoritative resolution. No history or inventory quantity is changed.

Sales summary is country-level only (sales_records has no warehouse field). Explicit country grant required independently of warehouse access. Valid-order signed quantity, inclusive raw order_date range (maximum 366 days), and existing online/offline platform filtering semantics. Requires matching master and row brand; inconsistent or missing row-brand records are excluded. Does not expose order-level fields or revenue. This is not a guarantee of parity with all existing reports, some of which normalize legacy date formats or use a different SKU population. Reconcile representative production data before release.

Procurement scope requires exact country/warehouse pairs and master brand. Pipeline reads stored inventory quantities without recalculation; missing inventory row is null. PO/PI history returns source lines and statuses without prices or supplier documents; PI destination fallback follows existing PO linkage. Shipment query returns linked PL quantities per batch, including completed batches, excludes cancelled CI, and preserves recorded ETA separately from actual arrival and warehouse completion. Incomplete or inconsistent CI/PL links and domestic CI-only shipments are not covered by this batch query; do not infer net in-transit quantity from batch quantities. REST and official MCP SDK loopback tests passed. Eight MCP tools are registered when all corresponding services and grants are supplied; end-to-end testing of each individual tool and production OAuth/client compatibility remain pending.

Still required: PostgreSQL execution, production admin permission binding, schema migration and audit/rate/timeout controls, sales and procurement reconciliation, canonical WAC resolution, MCP, Aftersales integration, trilingual UI, regression/performance testing and controlled deployment.

### Integration settings UI

Standalone frontend component: assets/integration-settings.js and assets/integration-settings.css. The host must supply a trusted admin adapter (list, issue, revoke) plus authorized reference choices. No production navigation, admin API, or credentials are wired by this component. Language is supplied at mount time (zh/en/id). Local search applies to loaded records only; pagination is explicit. Refresh preserves displayed rows and ignores stale replies, create strips unnecessary access boundaries, mutation uncertainty blocks retries until refresh, and an unconfirmed non-secret draft is restored. Secret is displayed once in the component, requires explicit acknowledgement, and is removed on close/destroy. Native dialog focus, keyboard access, responsive styling and reduced motion are supported.

Tested in jsdom (5 tests) and real local Chrome via playwright-core (1 test, narrow viewport and keyboard/modal flow). All 46 integration tests passed in the temporary checkout. UI adapters in those tests use fixtures; no live credentials were created. Host admin API/CSRF binding, reference authorization, integration with actual PSI navigation/language lifecycle, real data, desktop/mobile visual review and measured performance targets still require verification.

### Admin API and independent reference loading

Standalone admin router at the proposed /api/integrations/admin/v1 namespace uses trusted session request fields, requires role_admin and system_config, and additionally requires cost_view for WAC grants. Mutations require an explicitly allowed Origin, and grants are revalidated against source reference data. The browser adapter uses same-origin credentials, no-store, abortable reads and a 10-second request deadline, without mutation retries. Reference choices load separately from the credential list and can be retried independently; native Enter submission verified in real Chrome. The complete integration suite passed 46/46 in the temporary environment. The session middleware in admin HTTP tests is a fixture, not the production PSI session stack. No routes, migration, live credentials or navigation are enabled in production. Production identity binding, durable audit, PostgreSQL and actual browser navigation lifecycle still require verification.

### Fine-grained interaction and issuance safety

The proposed credential schema includes a nullable UNIQUE issue_request_id. Admin HTTP creation requires a cryptographic request ID; insert-on-conflict and post-insert verification ensure the same request cannot issue a second credential, including after revocation. A duplicate returns ISSUE_ALREADY_PROCESSED without any secret replay. The browser component retains the same ID during an uncertain submission within its mount lifetime; separate new requests remain intentional operations. Existing test schema is recreated, no production migration has run. UI retains non-secret incomplete drafts during the component lifetime, exposes getViewState and canLeave hooks for future host navigation, and hides grant options withheld by the admin API. Stale reference selections are removed on draft recovery. Confirmed actual role permission identifiers system_config and cost_view in repository. All 46 integration tests passed, including independent stores sharing SQLite and real Chrome; PostgreSQL concurrency and true multi-tab/browser-reload recovery still need verification. Host hooks are not yet connected to production navigation; no claim of persistence after browser reload.

### PostgreSQL engine and host lifecycle validation

PGlite (embedded PostgreSQL engine) now executes the integration read services and credential uniqueness/revocation against schema definitions extracted from db-pg.js plus the relevant existing additive migrations. This uncovered a missing effective_end_date migration in the PostgreSQL WAC schema; db-pg.js now adds this existing SQLite field with IF NOT EXISTS and the same empty-string default. No financial formulas, quantities, or history rows are rewritten. This is engine-level compatibility, not a test against production PostgreSQL or its network connection pool; the test adapter translates positional placeholders independently.

assets/integration-page-host.js provides a host bridge for an explicitly enabled active role_admin with system_config. It restores only search/status and scroll within the same account, waits for list loading, cancels delayed restoration when users scroll, guards unsafe page changes and destroys pending UI resources. Account switch/logout reset the in-memory view. It does not persist credentials or secrets. The bridge is tested with simulated host transitions, not yet mounted into app.js navigation or connected to a production capability flag. Full suite: 46 passed including Chrome, embedded PostgreSQL and lifecycle tests. Remaining: opt-in runtime configuration, actual authenticated navigation, approved migration, isolated network database testing and deployment.

### Opt-in PSI host wiring

The feature branch now wires the admin runtime after existing session middleware in server.js and adds integration_admin_enabled capability to local login and /api/me. The system navigation entry requires this explicit capability plus active role_admin/system_config. Only the small navigation bridge loads with the shell; settings, CSS, adapter and host resources load on entry and stale asynchronous mounts are suppressed. Existing navigation checks remain in place. Logout resets view state. PSI_INTEGRATIONS_ADMIN_ENABLED defaults off; enabling requires PSI_INTEGRATIONS_ADMIN_ORIGINS with explicit trusted origins. No automatic credential schema migration or external REST/MCP route exposure is performed by this runtime. A bounded dedicated lazy PostgreSQL pool is implemented, but real network pool testing is pending. The admin runtime HTTP test uses SQLite and fixture session middleware; Chrome lazy loading uses an isolated fixture host. Source wiring and syntax checks passed; full production session and application end-to-end acceptance remain pending. Full integration suite: 49 passed, zero failures/skips. No production environment changes.

### Warm return and conservative revalidation

The integration settings component now projects credential metadata to an explicit allowlist before display or memory reuse. A verified first-page snapshot (up to 50 rows, maximum 30 seconds old) can be reused within the same account and identical permission set only; reference choices are freshly retrieved. A warm list is shown while a new request is pending, but creation/revocation and pagination remain disabled until the list is verified. Identical list signatures preserve DOM nodes. Transport errors retain visible data but prevent mutations; 401/403 clears metadata, drafts and secret dialogs. No token/hash or arbitrary response fields are cached; no persistent browser storage. Snapshots are discarded after unsuccessful verification or mutation until freshly confirmed. Real Chrome fixture measured one cached component mount at 0.60 ms before its delayed response; this is not production page-paint latency, an SLA or a large-list benchmark. All 52 integration tests passed, zero failures/skips, including warm return, expiry, account separation, access loss and real Chrome. Production remains unchanged; actual navigation/session and network database performance still require acceptance.

### Keyed partial updates

Credential list rendering now reconciles visible rows by credential ID and record/status signature. Unchanged rows retain their DOM identity even if another credential changes or ordering changes; removed rows and listener references are released. The test verifies changed/reordered/removed records without touching business data. Full integration suite passed 53/53, zero failures or skips, including Chrome and embedded PostgreSQL. Latest fixture warm mount was 0.50 ms; no production performance claim. Next: real browser large-list profiling, actual session/runtime acceptance and isolated network PostgreSQL. No production changes.

### Exact-date WAC and isolated gateway

New optional REST `GET /api/integrations/v1/wac/applicable/:sku_code?brand&country&warehouse&as_of_date` and MCP `get_applicable_wac` use the existing exact-location WAC grant and confirmed history. Input date is YYYY-MM-DD, no default inferred. An implicit end is exclusive of the next distinct confirmation date, as in the existing history-import period rule; explicit end is inclusive. Multiple applicable rows, malformed periods, missing/invalid decimal or currency, or >500 history rows require review. No applicable row yields missing, not zero. Exact canonical SKU/country/warehouse only; aliases, price-system cross-warehouse latest-cost selection and financial posting remain out of scope. Return includes stored decimal text and source ID. No business formula or stored WAC changes.

`integrations/service-gateway.js` runs a separate HTTP application with /mcp, /api/integrations/v1 and /healthz; no browser session, admin endpoint or stock mutation routes. Explicit host allowlist and no Origin accepted. Credentials are looked up on each call using the same credential table; gateway credential store has no write capability. Separate PostgreSQL pool (max 2, max 8 outstanding, connection/statement/query timeout, default transaction read-only) requires dedicated PSI_INTEGRATIONS_DATABASE_URL, never falls back to the PSI primary URL. TLS certificate verification is enabled; optional PSI_INTEGRATIONS_DATABASE_CA. Deployment still requires a DB role with audited SELECT-only grants, prepared schema, actual network database verification and host configuration. Do not substitute an owner or service-role connection. No production credentials, database migrations or new Render service have been created.

Independent dependency manifest and lock in integrations/; install with npm ci --omit=dev in the isolated integration service root, start with node service-gateway.js. Required config: PSI_INTEGRATIONS_GATEWAY_ENABLED=1, PSI_INTEGRATIONS_GATEWAY_HOSTS, PSI_INTEGRATIONS_DATABASE_URL, PORT (default 3001). The admin credential table SCHEMA must be created through an approved additive migration first, with effective_end_date field parity verified. Production startup checks credential schema only, not all business tables; validate every tool against authorized representative records before enabling the consumer. Use a dedicated least-privilege aftersales credential; no secrets in logs or repository. Confirm gateway health, no unauthorized tool discovery/access, immediate revocation, and actual WAC reconciliation; then configure the aftersales server-side client. Stop the gateway to roll back exposure, without rewriting business data.

Full integration regression passed 58/58, no skips/failures, including real local MCP/REST, Chrome and earlier embedded PostgreSQL tests. Newly added date selection and gateway tests use SQLite/fixtures; network PostgreSQL and real financial reconciliation are pending. Clean standalone npm ci and gateway import passed from an isolated directory after correcting npm's first lockfile generation that unintentionally linked the parent application. Parent package.json and dependencies unchanged. Production not deployed.

### Production database preparation and connection guard

Production PSI data is hosted in Supabase PostgreSQL, with the PSI web application on Render. Verified the live column inventory for all 12 business tables used by the gateway; WAC already has effective_end_date in the live database. Applied the additive Supabase migration `prepare_psi_mcp_read_only_gateway`: public.integration_credentials (RLS enabled, no grants to PUBLIC/anon/authenticated/service_role), and dedicated `psi_mcp_reader` NOLOGIN, NOINHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS. Granted SELECT only on the 100 required columns across 13 tables, with targeted SELECT policies exclusively for this role, default read-only transaction mode and statement timeout. No existing business row or formula was changed. Live metadata confirms zero writable public tables, no SKU purchase-price or individual sales order-number access, WAC access permitted, credential table unavailable to anonymous/authenticated/service roles. The creator postgres has admin_option only (inherit_option and set_option false); direct SET ROLE validation was denied, so actual reader login remains unverified. Do not grant broad impersonation permissions to bypass that check.

Read-only live WAC data sample using the database administration connection: 100 recent eligible Redragon source records, all 100 have a numeric amount and currency format, 27 explicit end dates, no nonstandard starting date prefix. This is a limited format check, not per-transaction WAC reconciliation or an MCP call.

Gateway startup now fails closed unless its authenticated database role is exactly psi_mcp_reader, LOGIN is enabled, transaction mode is read-only, no dangerous role flags/parent roles/write privileges or prohibited column access are present, and the credential schema can be queried. 59/59 integration tests passed including mock startup rejection checks. Next: securely configure reader login and TLS-verified connection, verify actual role session and all tool queries, deploy isolated gateway on Render, issue scoped service credentials, verify actual aftersales WAC retrieval. Do not use the production owner connection, expose secrets in code/logs, or automatically activate gateway while these checks are pending. Existing PSI Render deployment unchanged.

### Release smoke verification and remaining credential gate

Added integrations/release-smoke.js for a configured HTTPS gateway and an aftersales-specific credential restricted to sku:read and wac:read. Set PSI_SMOKE_BASE_URL, PSI_SMOKE_TOKEN, PSI_SMOKE_SKU, PSI_SMOKE_BRAND, PSI_SMOKE_COUNTRY, PSI_SMOKE_WAREHOUSE, PSI_SMOKE_DATE via trusted server environment (never in source or logs), then run node release-smoke.js in the independent integrations runtime. It checks health, unauthenticated and browser-origin denial, rejection of a mutation method using a nonexistent identifier, no admin route, exact read-only tool discovery, actual SKU and dated WAC match, and REST/MCP parity. Output only ok/check count or failing stage; no amounts, source IDs, credentials, raw exceptions or response bodies. Missing/ambiguous WAC fails the smoke test; choose a verified representative SKU/date rather than weakening checks. Fixture regression passed 62/62 before the nonexistent-probe refinement; live smoke cannot run without the dedicated database login, deployed gateway and scoped client token. After-sales branch synchronized with main, 7/7 tests passed including real local MCP, no original business files modified.

Credential provisioning attempt was blocked by tool safety checks; verified the database role remains NOLOGIN and no gateway service has been created. Do not try to bypass the restriction, reuse the PSI owner credential, or claim a live deployment. A trusted administrator must provision the dedicated role's login and connection secret via authorized secure configuration, then the gateway and scoped aftersales credential can be configured and verified. No additional production change in this round.
