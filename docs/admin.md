# StaySum administration (PoC)

Dedicated plain Worker: staysum-admin, hostname staysum-admin.schult.dev. No Static Assets binding: authenticated Cloudflare Access context must reach the Worker. Use Cloudflare Access self-hosted application, exact hostname, explicit single-email Allow policy (one-time PIN or configured IdP). Never allow all users, bypass or whole domain. Set ADMIN_AUD to the exact application audience and ADMIN_EMAIL to the explicitly authorized mailbox. Both are required by the Worker in addition to the runtime-provided ctx.access identity. Workers.dev and preview URLs disabled. No route to the public ingestion Worker. Do not bind a domain until Access is configured and the app denies unauthenticated access. No shared credentials in the repo.

Deploy the three modules from the same reviewed commit: admin-worker.mjs, review.mjs, contract.mjs. Bind TRAINING to the existing isolated EU PoC D1. No logs or observability, no public API reads. Verify unauthenticated denial, authenticated listing, explicit approval and rejection with synthetic examples. Validate the actual authenticated ctx.access path in a real browser before use. Unit tests mock the trusted runtime context, not the Access login.

Only an explicit confirmation of the *reduced* phrase can approve an unblocked pending record. Approval is not training or publication. Reject permanently, including revocation of approved records; training rechecks the full snapshot and may still block conflicting/base/evaluation labels. The complete snapshot download is local operator-only, never publish it or add it to GitHub. See training-review.md for local evaluation. The existing public ingress remains unchanged.

## Return path: model delivery

The public site should consume a released model artifact, never the quarantine or individual corrections. Keep the initial version coupled to the application release: a reviewed private candidate is evaluated, then a separate explicit release packages approved weights and vocabulary as a same-origin content-hashed static asset (under /models/). Its manifest identifies schema, algorithm, model version, digest and byte size. The deployment pins manifest and asset together; cache immutable assets, revalidate the manifest, roll back the manifest/app deployment to the previous model. The browser validates format, supported algorithm, size and digest before activation, and falls back to the bundled baseline if invalid/unavailable. No raw feedback or private model candidate is published; human approval includes privacy review of the final model artifact itself. Record the active model version in future feedback schema rather than mislabeling a new model as ngram-v6. No invoice or inference goes to the server.

This is the intended release design, not an implemented model loader or automated promotion workflow. The current app still trains its bundled baseline locally. Candidate training, independent evaluation and promotion require their own explicit steps. No additional KV/R2 or public model API for the initial release.


## Aletsaf migration and native Cloudflare Previews

Decision: use native Cloudflare Workers Builds and the pinned `cf` CLI to deploy the application, not a second GitHub deployment pipeline or a named Worker per PR. Public StaySum retains its existing static native build and branch preview URL (the current feedback allowlist depends on it).

The existing `staysum-admin.schult.dev` custom domain on the admin Worker is now enabled for both production and Preview routing. Cloudflare's stable Preview URLs are `<preview-slug>.staysum-admin.schult.dev`; the intended explicit Preview name is `pr-N`. Exact TLS issuance and routing must be verified with the first real Preview.

- Issuer: https://auth.schult.dev
- Parent client ID: u7xQwxtLY7P9uPmnn4ZklSZS
- Parent redirect: https://staysum-admin.schult.dev/api/auth/aletsaf/callback
- Preview origin pattern: https://pr-*.staysum-admin.schult.dev
- Callback path: /api/auth/aletsaf/callback
- Example PR #3 callback: https://pr-3.staysum-admin.schult.dev/api/auth/aletsaf/callback
- Proposed resource: urn:staysum:admin
- Proposed scopes: training:read and training:review. Publishing is not implemented.

Use a separate admin project configuration with `defineConfig(({ isPreview }) => ...)`, native build command and production `cf deploy` / Preview `cf previews deploy --preview-name pr-N`. Resolve the actual PR number in trusted deployment context, not from an untrusted branch name. Use the actual returned stable Preview URL as the redirect source of truth; do not use immutable deployment URLs for authentication. Preview runtime must bind only a separate synthetic test D1 database (prefer one per PR), not the actual training quarantine or production session store. Fail closed if its exact origin, managed client ID, expected audience, or isolated binding is missing. A Preview client is not a production client, even when it inherits the same resource grants.

Aletsaf managed-client provisioning is a separate control-plane operation. Cloudflare Builds OIDC workload-token support for this purpose has not been established. Keep a narrow trusted GitHub Actions workload identity step for registering/refreshing/deleting Aletsaf children unless native workload identity is confirmed. Pin repository_id=1484417083, exact trusted workflow_ref and event_name; use the actual workload PR-binding claim (for a trusted pull_request_target workflow, an explicit environment such as staysum-admin-pr-N is preferable to the pull_request merge-ref claim). Verify the claims and workflow on main before enabling the policy. Do not copy production secrets into previews. Confidential child secrets, if required by the actual parent authentication mode, go only into the protected Preview runtime secret store. Coordinate provisioning and Preview configuration before enabling login; clean up on PR closure.

Implementation status: domain routing enabled via Cloudflare API; existing production admin is still locked down by Access and its runtime guard. Native admin build connection, separate config/build tool, OIDC runtime login/session/authorization, per-PR isolated bindings and managed-client lifecycle are not implemented or live-tested yet. Do not remove the Access lockdown or enable an admin Preview with real data before these controls are in place. The parent redirect was saved by the operator. See https://developers.cloudflare.com/workers/previews/custom-domains/ and https://developers.cloudflare.com/workers/previews/resources/ for native Preview routing and isolation, and Aletsaf's docs/managed-preview-clients.md for its CI protocol.
