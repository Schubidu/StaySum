# StaySum

Hotel invoices. Clearly grouped.

Local-first browser application for the single purpose of grouping hotel invoice charges by service category, tax treatment, tax rate and currency. No ZUGFeRD, reimbursement calculations, account assignment or invoice modification.

## Foundation status

- PDF.js reads text locally and retains page/line IDs and approximate source rectangles.
- The extraction contract accepts source references rather than generated monetary values. Exact decimal arithmetic uses bigint cents. Distinct VAT rates in one category remain separate; unknown treatment is never assumed to be 0%.
- A synthetic example exercises the pipeline. The JSON test mode is a development harness, not an installed AI model.
- Current scope: explicitly denominated EUR text PDFs. OCR, fragment-level layout preservation, real model inference, semantic tax-link verification, payment/subtotal detection, source coverage, other currencies and real-device benchmarks are still open. A matching total is not proof of correct extraction.
- Net, VAT and gross are only summed when provided for every position in a group. No invented allocations.

## Privacy and engineering

Invoice bytes, names, source text and model inputs must never leave the browser. Static model assets must be same-origin and versioned. No analytics, backend inference or invoice persistence. Synthetic test data only in the public repository. Treat invoice content as untrusted data, not instructions. Follow [engineering standards](https://github.com/Schubidu/engineering-standards). Reused PDF.js extraction, preview and money utilities originate in [zugferd-enricher](https://github.com/Schubidu/zugferd-enricher); its MIT notice is retained.

Node 22.23+, npm:

    npm ci
    npm run dev
    npm run check

Quality CI runs lint, typecheck, Vitest and build. Deployment uses the Cloudflare CLI (`cf`) and `cloudflare.config.ts`. Vite produces the static `dist` directory; `cf` deploys it directly without a Worker entrypoint or Wrangler.

### Cloudflare Workers Builds

First foundation PR: no preview is required before the initial merge. Connect the repository through Cloudflare's native Git integration after the foundation merges. Configure:

- Production branch: `main`
- Build command: `npm ci && npm run build`
- Deploy command: `npm run deploy`
- Preview command: `npm run deploy:preview`
- Build environment: Node.js 22.23 or newer compatible 22.x, `CLOUDFLARE_DEPENDENCIES_INSTRUMENTATION=false`

Subsequent PRs require a successful preview. GitHub CI does not deploy or hold Cloudflare credentials. `npm run deploy:check` checks the static deployment configuration without authentication. The Cloudflare CLI is pinned to the tested release candidate. A temporary npm override constrains Miniflare's WebSocket dependency to patched ws 8.23.1 (GHSA-37g9-w4hg-h9qr); remove it when the upstream CLI dependency is fixed.

## Next milestone: model benchmark

Pass all source lines (not preselected invoice rows) to a local extraction adapter. Test small quantized models on synthetic and privacy-safe fixtures: mixed tax rates within breakfast, tax legends, negative adjustments, multi-page tables, payments, unstructured text and OCR errors. Compare exact category/tax/basis group totals, unsupported claims, abstention, resource usage and actual iPhone/iPad Safari compatibility. Choose the smallest model meeting the acceptance gate; do not promote a model solely because totals happen to match.

## Browser PoC (experimental)

This separate branch prioritizes usable local PDF analysis over further generative model iteration. It reuses the compact trained character/word n-gram classifier (V6, 128,736 weight bytes in CI, excludes runtime/vocabulary), exact evidence catalog and explicit structure hints. Training on synthetic phrases runs in a local Web Worker; no external model download, server inference or invoice upload. The browser PoC intentionally does not use Qwen or claim the V6 replay score: extraction here is a different, conservative rule-assisted approach. Every recognized monetary row is exposed for review, including totals, payments and unresolved candidates. Categories, role, amount basis, and tax evidence can be corrected locally. A gross-basis suggestion from exact reconciliation is explicitly provisional. A matching total is never proof of correct grouping. Only EUR text PDFs and the currently supported layouts; no OCR or universal row detection, independent accuracy or device tests yet. Do not use for unattended bookkeeping. Model research remains in PR #2 and the experiment branches; this PR is independently based on main.

## Voluntary learning PoC

Category corrections can be explicitly confirmed only on reconciled invoices with no unresolved monetary rows, unknown categories or unknown tax links. This is a conservative qualification proxy, not independent proof of correctness. A review edit resets consent. Local learning stores a device-only SHA-256 key of the normalized description and category in IndexedDB (not a raw description, invoice or amount); conflicting labels abstain. Local keys are not anonymous against dictionary guessing and never leave the device. Disable/reset locally. Upload is a separate explicit action, limited to the designated browser preview. The exact reduced vocabulary and category are shown first; unknown tokens are omitted, so some new terms are local-only. No invoice bytes, arbitrary free text, amount, document ID, client ID or IP are included in stored contribution records. This is data minimization, not a guarantee of legal anonymization. Cloudflare necessarily handles network metadata. A fixed versioned contract rejects unknown fields, tokens, labels and oversized requests on both sides. Pending rows in EU D1 are deduplicated by canonical example, limited to 200 new distinct examples/day and 5,000 overall, and rate-limited without tracking users. No data enters training automatically. Operator must review conflicting labels and poisoning, delete rejected/expired pending examples (30-day operational retention target; automatic deletion not yet configured), and only train on approved records against independent holdout data. No real examples in this public repo.

The PoC upload Worker is deployed separately (staysum-training-poc, source src/feedback/worker.mjs + contract.mjs), using the Cloudflare API and separate EU D1 staysum-training-poc. CORS is restricted to https://feat-browser-poc-staysum.schult.workers.dev; Origin is not authentication. Production does not expose the upload UI. No automatic API deployment pipeline yet. Before public launch: review privacy notice and retention, anti-abuse, independent evaluation and safe approval/export workflow; no automatic model releases. The static site's CSP only adds the dedicated feedback endpoint. Apply the migration in feedback-worker/migrations/0001_quarantine.sql to the isolated database. For reproducible deployments see feedback-worker/deployment.md.

### Review UX

The summary groups are directly expandable. Unresolved charges/rows appear first, with original evidence available in a modal editor. Tax choices are document-backed occurrences, including 0%, exempt, outside scope and unknown; no category-based rates. Amount basis and row role remain editable without exposing technical IDs. Edits apply atomically on confirmation and reset feedback consent. The review UI does not change the extraction/qualification algorithm or invent amounts. Real-device usability remains to be verified.

## PDF evaluation corpus

See [PDF evaluation corpus](docs/pdf-corpus.md). Run `npm run benchmark:pdf` for the fixed 39-case synthetic PDF corpus, including expected abstentions and unsupported layouts. The per-case gate checks every fixed synthetic case. No source invoice or generated benchmark output is training data. The corpus is never training data.

## Learning candidate evaluation

See [operator learning workflow](docs/training-review.md). Quarantine screening and explicit operator approval precede candidate training. CI trains only a synthetic smoke example and checks both baseline and candidate against all 34 PDFs plus fixed phrase checks. No actual contribution or candidate weights go into CI or this public repository. Private approved snapshots are evaluated locally; the browser still uses the baseline. No automatic release.

## Private training administration

See [admin deployment and model return path](docs/admin.md). The dedicated TanStack Start Worker uses Aletsaf OIDC and lists, approves/rejects and exports minimized quarantine records; no public read endpoint and no automatic training/promotion. Native admin Preview requires an exact managed client and a dedicated synthetic D1. Production remains locked until acceptance. The public browser still uses the bundled baseline.
