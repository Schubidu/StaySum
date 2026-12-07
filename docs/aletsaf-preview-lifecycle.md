# Aletsaf admin preview lifecycle

GitHub-hosted ubuntu-latest handles the Aletsaf identity lifecycle. Native Cloudflare Workers Builds remains the deployment platform. The separate [admin preview controller](admin-preview-automation.md) uses a protected, isolated Cloudflare credential for D1 and cleanup. All Aletsaf credentials used by the privileged workflow are short-lived workload tokens. The user must explicitly activate the repository variable STAYSUM_ADMIN_PREVIEWS_ENABLED=true only after the remaining admin runtime and Cloudflare build configuration are ready.

## Aletsaf policy (exact values)

Parent: u7xQwxtLY7P9uPmnn4ZklSZS, issuer https://auth.schult.dev, production callback https://staysum-admin.schult.dev/api/auth/aletsaf/callback.

OIDC workload issuer: https://token.actions.githubusercontent.com (exactly, without a trailing slash; discovery issuer equality is strict)

Required claims (one per line):

    repository_id=1484417083
    event_name=pull_request_target
    workflow_ref=Schubidu/StaySum/.github/workflows/aletsaf-preview.yml@refs/heads/main
    ref=refs/heads/main

PR binding claim: environment

PR binding template: staysum-admin-pr-{pr}

Allowed origin: https://pr-*.staysum-admin.schult.dev

Callback path: /api/auth/aletsaf/callback

Workload audience: https://auth.schult.dev/api/ci

Do not activate a broad wildcard policy. This is intentionally a trusted base-branch workflow, not a workflow running PR-controlled code. Do not change the event to pull_request. Only same-repository PRs targeting main are accepted. Provisioning is opt-in via the repository variable; close always attempts cleanup (a disabled/missing policy currently causes a visible failure). Retargeting away from main is not automatically handled by this workflow; disable the corresponding child manually if needed. No automatic expiry is assumed.

## Deployment handoff

The [automated resolver](admin-preview-automation.md) discovers the PR from the native branch and SHA and requires the signed D1 handoff in addition to the Aletsaf status. The commands below document compatibility with legacy branch-specific triggers during cutover.

The trusted workflow registers the exact intended PR-specific callback and publishes only the returned non-secret client ID as a SHA-bound commit status, scoped by PR number. It does not derive IDs. A native Cloudflare build may read this public status without a GitHub token using:

    node scripts/aletsaf-preview.mjs resolve

The resolver reads STAYSUM_ADMIN_PREVIEW_PR directly from GitHub and checks that the current open same-repository PR matches WORKERS_CI_COMMIT_SHA and WORKERS_CI_BRANCH. It accepts only the latest successful status from github-actions[bot] with the exact PR context and expected stable origin. If provision and build race, the resolver fails closed; rerun the native build after provisioning. No fallbacks to parent client or stale status. The output is JSON containing previewName, origin, issuer, clientId, redirectUri and pr. If the anonymous GitHub API is blocked or rate-limited, configure `STAYSUM_PREVIEW_GITHUB_READ_TOKEN` as a Preview-only build secret with read access to pull requests and commit statuses for this repository. The resolver uses it only on fixed GitHub API URLs and removes it from the Vite and cf child environments. This is a configuration handoff, not an authorization decision. Aletsaf itself must validate the exact callback, client, scopes and PKCE.

The intended native deployment command is cf previews deploy --preview-name pr-N. The actual deployment output must confirm that the stable preview URL equals the registered origin before enabling login. Only synthetic isolated D1 and session bindings may be used in a preview. The public StaySum site's deployment is unchanged.

This first lifecycle implementation intentionally supports a public client with mandatory PKCE (none). If Aletsaf returns a confidential child, the workflow attempts to disable it and fails without exposing the secret. Any failed PUT attempt or follow-up validation/handoff failure now attempts revocation, including an uncertain response after a possible remote commit. The runner reports whether cleanup was confirmed; unconfirmed cleanup requires operator investigation before enabling another preview. Confidential child delivery needs a separate protected server-side secret mechanism. Do not change an existing confidential parent to public merely to work around this limitation.

## Bootstrap

Merge this small trusted workflow PR first, separately from the admin UI PR, so GitHub runs the reviewed workflow on main. Verify its OIDC claims and Aletsaf policy with an actual run after the remaining native admin deployment and authentication changes. On a subsequent push/reopen of the admin PR the trusted workflow can provision it; do not merge the admin PR to bootstrap its own authentication. The normal unprivileged lifecycle tests run on GitHub-hosted runners and use only mocked APIs. No real workload token, production session, Cloudflare secret, or user contribution is used in tests.

The native admin Cloudflare build project, OIDC runtime/login, preview binding isolation and production unlock are not implemented by this bootstrap PR. Until those are implemented, leave STAYSUM_ADMIN_PREVIEWS_ENABLED unset and keep the admin locked down. A live lifecycle run and exact Cloudflare custom-domain routing are still acceptance gates.
