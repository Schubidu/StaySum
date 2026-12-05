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
- Build command: `npm run build` (Workers Builds installs dependencies automatically)
- Deploy command: `npm run deploy`
- Preview command: `npm run deploy:preview`
- Build environment: Node.js 22.23 or newer compatible 22.x, `CLOUDFLARE_DEPENDENCIES_INSTRUMENTATION=false`

Subsequent PRs require a successful preview. GitHub CI does not deploy or hold Cloudflare credentials. `npm run deploy:check` checks the static deployment configuration without authentication. The Cloudflare CLI is pinned to the tested release candidate. A temporary npm override constrains Miniflare's WebSocket dependency to patched ws 8.23.1 (GHSA-37g9-w4hg-h9qr); remove it when the upstream CLI dependency is fixed.

## Next milestone: model benchmark

Pass all source lines (not preselected invoice rows) to a local extraction adapter. Test small quantized models on synthetic and privacy-safe fixtures: mixed tax rates within breakfast, tax legends, negative adjustments, multi-page tables, payments, unstructured text and OCR errors. Compare exact category/tax/basis group totals, unsupported claims, abstention, resource usage and actual iPhone/iPad Safari compatibility. Choose the smallest model meeting the acceptance gate; do not promote a model solely because totals happen to match.

### Local benchmark harness

The checked-in synthetic corpus covers split breakfast VAT, multi-page wrapped lines, negative adjustments, deposits, explicit net/VAT/gross, repeated amounts, indivisible packages, unknown/exempt/zero/outside-scope taxes, and OCR-like unreadable numbers. Golden group totals are defined independently of the app calculation. CI exercises the oracle and negative cases, not actual inference.

For a real candidate run, start a local [llama.cpp server](https://github.com/ggml-org/llama.cpp/tree/master/tools/server) on 127.0.0.1:8080 using a pinned GGUF model, e.g. Qwen3.5 0.8B or 2B Q4_K_M:

    llama-server -m /path/to/model.gguf --host 127.0.0.1 --port 8080 -c 8192 --jinja

Then:

    STAYSUM_BENCHMARK_MODEL=local npm run benchmark:model

The opt-in test only transmits checked-in synthetic fixtures to loopback, not user PDFs; it is not part of the production app. Record model revision, quantization, runtime version and hardware alongside results. It reports per-case JSON validity, exact group/position/total match, unresolved presence, token count and latency. It fails unless all cases pass. Exact references are a conservative acceptance proxy; equivalent alternatives and the meaning of free-text ambiguity reports need manual review. This initial corpus is not a statistically representative production evaluation. Browser memory, model asset size, actual PDF/OCR extraction and iPhone/iPad inference are separate acceptance gates. No model is selected or bundled yet.

### GitHub Actions model comparison

The separate Model benchmark workflow runs on relevant same-repository PR changes and can be dispatched manually after merge. It compares pinned bartowski Qwen3.5 0.8B and 2B Q4_K_M GGUF revisions on identical synthetic fixtures with llama.cpp b12868 (verified archive digest), CPU only, two threads, 8192 context, temperature 0 and seed 42. Each matrix job publishes a JSON report, raw synthetic answers, runtime/model provenance (including downloaded GGUF SHA-256 and size), and server diagnostics, even if a candidate fails. Failed model quality is a benchmark result, not a reason to weaken the ordinary Quality gate; no candidate is approved until all acceptance cases pass. Do not equate CPU runner latency with browser/mobile latency. No real user invoice or secret is used.

#### Baseline v1 and selection v2

First real run ([47528999853](https://github.com/Schubidu/StaySum/actions/runs/47528999853)): both candidates 0/6 accepted, 0/6 validator-valid. 0.8B: 549,916,416 bytes, mean inference 11.53 s; 2B: 1,396,198,496 bytes, mean 13.86 s on separate CPU runners. Raw reports show generated numbers instead of source references, misclassified payment/total rows, missed tax legends and guessed OCR values. Do not select either model from this result. Selection v2 enumerates lexical amount/currency/tax evidence on **all** lines, constrains response syntax with JSON schema, and decodes only existing typed IDs into the original evidence contract. It does not preselect service rows or weaken the independently specified oracle. All semantic decisions still belong to the model. The lexical scanner is not an OCR engine; unsupported formats and semantic linkage remain open. V2 results are a new experiment, not evidence of improved quality until measured.

#### Row selection v3

[Selection v2](https://github.com/Schubidu/StaySum/actions/runs/47531343304): 0/6 accepted for both candidates; 1/6 validator-valid for 0.8B, 0/6 for 2B. Raw answers still confused IDs, totals, headers and tax evidence. V3 makes one constrained decision per source line, each with full document context. Every line is inspected; amount-free lines can be ignored or marked unresolved. For a single printed amount the model selects its role rather than its ID, for several amounts the allowed IDs are restricted to the target row. Currency is resolved from explicit EUR evidence. The model still decides service category, tax link, wrapped description and charge versus total/payment. Existing exact evidence checks and independent golden groups remain unchanged. V3 is a bounded experiment: it does not yet support multiple separate charges on the same source line or amounts spread across multiple lines, and repeated whole-document context can be costly. Results on synthetic fixtures are not a production or mobile acceptance gate.

#### Structure-assisted v4

[V3](https://github.com/Schubidu/StaySum/actions/runs/47532121043): 0/6 accepted and 5/6 validator-valid for each candidate, mean CPU time approximately 22 s (0.8B) and 45 s (2B). Raw decisions show repeated misclassification of totals/payments as charges, wrong tax-code resolution, and repeated amount references. V4 adds conservative source-backed constraints for explicit total/payment labels, adjacent tax codes with unique printed definitions, literal tax evidence, immediately wrapped descriptions and consistent printed net/VAT/gross headers. These are not legal VAT defaults. All lines still reach the model; unsupported layouts remain model decisions. The rules are intentionally incomplete and must not be regarded as a validated general invoice parser. Original six cases remain unchanged; two additional synthetic challenge cases are scored separately, not used as examples. The new cases are not an independent blinded holdout. The strict acceptance threshold is unchanged; neither model is approved. If V4 does not materially improve accuracy, stop prompt-only tuning and evaluate task-specific training / a stronger reference before expanding rule coverage.

#### Semantic selection v5 (experiment)

[V4](https://github.com/Schubidu/StaySum/actions/runs/47532955678): 0.8B 4/8 accepted, 8/8 validator-valid (2/6 development, 2/2 additional challenge). Actual errors: wrong category on Kurtaxe/combined arrangement/miscellaneous service, borrowing a different charge's tax for garage, and ignoring an unreadable amount. The 2B run had not completed when the V5 branch was prepared. V5 separates evidence selection from an isolated service classification call. It rejects tax references from other monetary rows except explicitly linked legends and conservatively flags suspicious decimal-shaped OCR tokens on amount-free rows with a rate, without constructing amounts. Unsupported global tax layouts may now abstain. The original eight cases and oracle remain unchanged; they are development data, not an independent holdout. This is an architectural experiment, not trained-model evidence. The experiment branch runs separately so the V4 benchmark is not canceled. Before adopting V5, review explicit-label rules, validate real PDFs and add a genuinely unseen evaluation set. No browser model is approved.

#### Compact classifier v6 (development replay)

The 0.8B V5 run accepted 4/8 invoices and all 8 were validator-valid. Four failures were isolated to service category; amount and tax references remained correct. Instead of another generative prompt experiment, train a deterministic small multinomial linear classifier on handwritten labeled hotel-service phrases (word and character 2–4-gram features, generic OCR substitutions). The V5 extraction answers are replayed unchanged against the existing oracle, substituting only this classifier for the generative service classification. The first local experiment accepted 7/8 cases with one explicit abstention, versus 4/8 with V5. This is post-hoc development replay, NOT a new end-to-end inference run, a blinded test or a model approval. The training phrases were created after observing the development corpus and results; calibration and held-out multilingual/real-document evaluation remain mandatory. No production app imports the classifier; weight size excludes vocabulary/runtime. The experiment branch has an ordinary quality check and does not cancel the 2B V5 run. Keep the financial acceptance gate unchanged.
