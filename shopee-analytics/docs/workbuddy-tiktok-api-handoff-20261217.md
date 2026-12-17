# TikTok Marketing / Accounts API — WorkBuddy production handoff
Date: 2026-12-17

## Current state
- TikTok for Business application Hitechasia E-commerce Analytics, app ID 7720109255189102610: approved and online, per developer portal screenshot.
- Accounts API Access Application Form submitted; actual granted endpoint access still needs verification.
- Production e-commerce system runs on the new Windows desktop (previously identified as 192.168.1.44). Do not deploy to the old desktop. Confirm actual hostname, installation location, branch/commit, service and database before changing anything.
- Production health at https://analytics.hitechanalysis.top/api/shopee-analytics/health returned HTTP 200, scriptRevision mxqzdlpn.
- Both registered callback URLs returned HTTP 404 from old desktop:
  - https://auth.hitechanalysis.top/api/shopee-analytics/tiktok/marketing/oauth/callback
  - https://auth.hitechanalysis.top/api/shopee-analytics/tiktok/account/oauth/callback
- No production changes performed in ChatGPT's last session. New desktop's Desktop Commander connection was offline, hence handoff to local WorkBuddy.

## Repository
Hitech-Global/psi-inventory
Working branch: feat/tiktok-marketing-v2-auth-20261217
Base: fix/shopee-brand-portal-modern-oauth-20261027 (base SHA 1ed87429b658f6ff7c2dab95ac4f736810ca6615)
Commits: 14743da3535f717cfec3895270076e78bcb71bf4 (OAuth contract change), 30f090557f417577566044aee2ff742b3ccb66b8 (tests).
Changed files: shopee-analytics/src/tiktok-marketing-oauth-service.js and shopee-analytics/test/tiktok-marketing-v2-contract.test.cjs.
Four mock contract tests passed with Node v22.22.2 on old desktop; no live platform calls were made by tests. Recheck actual official v2.0 token exchange/refresh parameters, endpoints, expiration semantics and response schema before deployment; mocks are not proof of provider compatibility. The change deliberately requests short-term tokens for compatibility with existing encrypted storage. Verify multi-advertiser shared-token refresh atomically updates all affected rows, and do not overwrite still-valid credentials on failure.

## Execution sequence
1. Inventory current production installation and deployment mechanism; inspect git status, service configuration and tunnel/reverse proxy mappings without exposing secret values. Do not reset or overwrite local changes. Compare deployed commit with branch above and reconcile any newer work. Verify backups, health checks and rollback plan.
2. Verify public callback routing on auth.hitechanalysis.top (both paths). Marketing backend already exists in the development branch; the Accounts callback is not yet implemented. Ensure callback state is generated only by authorized superadmins, persisted with TTL, single-use consumption, matched to the browser/session or securely bound authorization request, and checked before token exchange. Do not relax existing auth globally. Ensure authorization start and callback domains/cookies work across the actual public host topology.
3. Verify approved scopes in original developer app, distinguish advertiser OAuth from Accounts API OAuth and TikTok Shop Partner Center. Implement Accounts authorization with official current docs and isolated credentials/tokens. No generic scope assumptions. Keep approved usage restrictions: owned account insights only, no third-party creator discovery/ranking via Accounts API, no publishing/moderation/media downloads.
4. Configure Marketing App ID and App Secret securely on the new computer using the existing gitignored runtime secret mechanism (likely TIKTOK_MARKETING_APP_ID, TIKTOK_MARKETING_APP_SECRET, TIKTOK_MARKETING_REDIRECT_URL; confirm names in source). The secret is available in the logged-in TikTok developer portal; never paste secrets into chat, terminal output, GitHub, screenshots or logs. Use secure local configuration input; do not reset the secret or existing Shop credentials. If a user login or verification/consent is required, clearly indicate the precise action.
5. Test with mocks and production-like staging before deployment; deploy only the isolated e-commerce changes after verification. Check both callback paths fail safely with no code/state (not 404 or auth bypass); existing Shopee and TikTok Shop flows unchanged. Confirm encrypted token storage, role restrictions, safe error handling and no sensitive URL/query logging.
6. Authorize company-owned advertiser accounts (ID/TH/MY as applicable); verify authorized advertiser list, advertiser info and store mapping. Keep account identifiers as strings. Make read-only live endpoint probes, record HTTP status/provider code/request ID/row counts/date ranges, no tokens. Start with GMV Max report, campaign metadata, product/video performance, then TikTok One/creator and owned Accounts insights where approved. Shop Affiliate data remains a separate Shop API authorization. Explicitly distinguish permission denied, empty data, unsupported metric and missing mapping.
7. Reconcile live reports against Ads Manager/Seller Center for identical account, time zone, date range, attribution and currency. Never combine platform-attributed GMV with paid-only spend indiscriminately; avoid double counting across APIs. Do not infer missing metrics as zero. Link actual advertiser/store IDs only after verification.
8. Improve connection UI once live data validated: macOS-quality simplicity, responsive status, last successful sync, clear failure/retry and per-account availability; no invented connected state. Preserve existing calculations, data, permissions and unrelated PSI/after-sales functionality.

## Definition of done
Report actual deployed revision, callback test results, authorized account count, live endpoint checks and real data reconciliation, regression tests, and unresolved blockers. Do not claim integration complete merely because app approval or mock tests passed. No live ad creation, modification, publishing, deletion, or unrelated system changes. Continue independently through safe steps; ask user only for indispensable login/verification/consent.
