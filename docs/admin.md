# StaySum administration

Dedicated TanStack Start Worker: staysum-admin, hostname staysum-admin.schult.dev. Login uses Aletsaf (https://auth.schult.dev) public Authorization Code + PKCE S256, explicit user assignment, and resource scopes. No Cloudflare Access identity headers are accepted by the new runtime. The existing remote Access lockdown must remain until the isolated preview acceptance is complete and production is explicitly enabled.

## Aletsaf setup

Parent client ID u7xQwxtLY7P9uPmnn4ZklSZS, redirect URI https://staysum-admin.schult.dev/api/auth/aletsaf/callback. Client authentication none, allowed OIDC scope openid. Create resource https://staysum-admin.schult.dev/api, scopes training:read and training:review, assign these resource scopes to the parent client, and explicitly assign only authorized users to that client. Publishing is not implemented. See docs/aletsaf-preview-lifecycle.md for the already installed GitHub workload policy and exact callback constraints.

Unauthenticated navigation to the admin root starts OIDC immediately, without an application login form. GET /login remains an alias. Authenticated HTML uses same-origin referrer policy so browser form POSTs can supply Origin; cross-origin referrers remain suppressed. Business mutations and logout continue to require exact Origin. Local logout displays a signed-out page instead of immediately restarting SSO.

Login uses a five-minute, browser-bound, one-time D1 transaction, random state/nonce/verifier, S256 challenge, exact redirect, and atomic consume. openid-client validates the signed ID token and jose validates the RS256 access token. The runtime keeps the existing issuer, audience, type, expiry, nonce, client and subject checks. An opaque host-only HttpOnly secure SameSite=Lax cookie identifies a short-lived hashed session in D1. No refresh token, raw OAuth token, or user ID is persisted. Read requires training:read; decision requires training:review as well and a same-origin POST. Logout terminates the local session only; Aletsaf SSO remains. Local JWT validation does not immediately reflect IdP revocation; session lifetime is bounded by the five-minute token expiry. Immediate revocation via resource introspection requires separate protected credentials and is deferred. Expired login/session rows are removed on login; no public reads or token logs.

Apply feedback-worker/migrations/0001_quarantine.sql and 0002_admin_auth.sql to each dedicated D1. Preview data must be synthetic only. The default production build is locked and has no D1 binding. Follow the [production activation and rollback runbook](admin-production.md) for the operator gates.

## Native Cloudflare Builds

Separate admin config in admin/cloudflare.config.ts. Root build installs dependencies with npm ci. Native deployment commands: npm run admin:deploy for the native main build (locked by default), npm run admin:preview for native Previews. The CLI uses the actual PR/commit handoff from the trusted GitHub workflow; it refuses a missing or stale client ID, and requires explicit STAYSUM_ADMIN_PREVIEW_PR and STAYSUM_ADMIN_PREVIEW_DB_ID for the exact PR. No production database ID can be used in preview mode. This is a conservative initial configuration: each PR needs a separately provisioned D1 and build config. Do not expose production DB bindings or production secrets in Preview Base. A same-repository privileged deployment configuration is trusted; don't run arbitrary fork code with Cloudflare credentials. Check actual native preview routing, stable custom domain, migration and authentication in browser before activation. Native Builds and exact-head provisioning were verified for commit e242d971ea8989443c3ad91b51e6b23162efe34c. The operator confirmed successful Passkey login and approval of training examples on the isolated PR #3 preview on 2026-12-06. This acceptance applies to that revision, not future framework migrations.

Only an explicit confirmation of the reduced phrase can approve an unblocked pending record. Approval is not training or publication. Reject permanently, including revocation of approved records; training rechecks the full snapshot. The complete snapshot download is private, never publish it or add it to GitHub. See training-review.md for local evaluation. Public ingestion remains unchanged.

## Return path: model delivery

The public site should consume a released model artifact, never the quarantine or individual corrections. Initially couple model and application release: a reviewed private candidate is evaluated, then a separate explicit release packages approved weights and vocabulary as a same-origin content-hashed static asset under /models/. Manifest identifies schema, algorithm, version, digest and byte size. Cache immutable assets; revalidate manifest; rollback together. Browser validates format, supported algorithm, size and digest before activation, and falls back to baseline. Review privacy of the final model artifact itself. Record active model version in future feedback schema rather than mislabeling a new model as ngram-v6. No invoice or inference goes to the server.

This is the intended release design, not an implemented model loader or automated promotion workflow. Browser still uses the baseline. Independent evaluation and promotion require explicit steps.

## PR #3 acceptance

The operator has configured the parent resource, user assignment, preview workload policy and repository opt-in. The first native preview uses an isolated synthetic EU D1. Provisioning is not considered successful until the trusted workflow publishes the exact head's client handoff, the native build reports the registered stable URL, and a real Passkey login is verified. Production remains locked.

The trusted GitHub lifecycle requires a workflow-specific Actions event policy allowing `pull_request_target`. Do not grant the event to unrelated workflows. A startup failure with no jobs must be resolved at the repository policy layer before debugging Aletsaf.

Callback diagnostics in native previews are restricted to fixed stage codes. Do not include request parameters, cookies, tokens, identities or exception details. Repeated login navigation reuses an existing browser binding and keeps independently one-time states until expiry; callbacks still require the exact matching browser, client, origin and unexpired state. Production returns a generic error.

## Application architecture

The public analysis remains a browser-local React 19 / Vite SPA with TanStack Router file-based routing. The admin runs in the separate `staysum-admin` npm workspace. Its file-based Start routes in `admin/src/routes` serve review, signed-out, login, callback, export, decisions and logout. The Worker entry checks the configured origin, enabled mode, exact route and method, and the required session before Start handles the request. The Worker uses the existing Aletsaf client, D1 session logic and SQL migrations.

The review and signed-out pages reuse the React 19 views and render per request. Links and forms work without JavaScript. Responses retain the no-script CSP and `Cache-Control: no-store`. The app serves no hydration payload and has build-time prerendering disabled. The Cloudflare Vite plugin produces native Build Output for `cf`. All admin requests reach the Worker before static asset handling.

Login-start failures return HTTP 503 with fixed diagnostic codes in the isolated preview only: start-discovery, start-crypto, start-storage-cleanup, start-storage-insert, start-authorization-url, session-read, start-unknown. Production remains generic. These are stage labels, not exception messages. Do not log request URLs, tokens, cookies, user data or provider/database error details.

Provider HTTP requests use `redirect: manual` with explicit rejection of every 3xx response. The pinned Workers compatibility date predates native `redirect: error` support. This preserves the fixed-issuer/no-redirect boundary without changing runtime compatibility flags.

## Migration verification

Run `npm run admin:check` to build native output, verify the locked configuration with a `cf` dry-run and test the built Worker in Miniflare with disposable D1 and a mock Aletsaf issuer. These tests cover the callback, session, scoped review and export, logout, rejection of foreign origins, and private response headers.

Repeat live acceptance for the migration commit on PR #3. Verify that the GitHub handoff is for that exact SHA and that Cloudflare reports the registered stable preview origin and isolated synthetic D1. Then verify Passkey login, approval, export and logout in a browser using synthetic data. Production activation remains a separate operator action.
