# Operator learning workflow (PoC)

The public ingestion endpoint remains write-only; there is no public reviewer endpoint, no GitHub secret or database credential in CI, and no automatic approval. A structurally valid reduced word sequence is not necessarily a correct service label. Repeated tokens (including the reserved CI marker), generic context-free phrases, duplicate/contradictory labels and malformed records are blocked. The operator must independently verify the semantic category of each remaining phrase; agreement, submission counts, and reconciliation are not evidence of correctness. A rejected record cannot enter training.

## Review and approval

The dedicated [admin Worker](admin.md) provides the protected listing, approval, rejection/revocation and complete snapshot export after deployment. The following manual D1 procedure remains an operator fallback.

1. Use the authenticated Cloudflare D1 dashboard / API in the isolated EU PoC database to query a complete snapshot:
   
       SELECT example, status, received_day FROM training_quarantine ORDER BY example;

   Save the returned rows (array, not API envelope) as local JSON in .training-private/snapshot.json. No raw PDF, arbitrary invoice text or identifiers; never commit snapshots or send them to CI. Do not use partial pages or an approved-only query, because pending conflicts matter. Run npm run training:review -- .training-private/snapshot.json. Review reasons are local terminal output.
2. Reject invalid or context-free examples. Approve only a pending record which passed the screen and whose reduced text independently supports the category. Use a parameterized authenticated query with the exact canonical example from the reviewed snapshot, e.g.:

       UPDATE training_quarantine SET status = ? WHERE example = ? AND status = 'pending';

   Parameter 1 must be approved or rejected; parameter 2 is the exact reviewed stored JSON. Verify one affected row. Re-query the complete snapshot immediately before training. A conflicting pending label added later blocks candidate training even if another row is approved. No auto-approval or label editing.
3. Run locally (Node/npm):

       STAYSUM_TRAINING_SNAPSHOT=.training-private/snapshot.json npm run training:evaluate

   Only approved, screened, novel examples enter the candidate; rejected/pending stay excluded. Base-label conflicts, fixed phrase overlaps, normalized conflicting labels, empty candidate batches, >100 examples or >20 per class fail closed. Candidate examples are single-weighted relative to the augmented synthetic base. Training order is deterministic. The candidate must preserve every expected group, amount, reconciliation and review flag in all 34 PDF cases and must not regress on the fixed phrase guard or introduce a new wrong category. The serialized candidate must stay below 1 MiB. A SHA-256-addressed private candidate JSON is written only after passing. Re-running the same snapshot deliberately refuses to overwrite an existing artifact. Keep it private; model vocabulary/weights may encode learned information. The browser does not load candidate JSON; a separate reviewed promotion/loader change and independent holdout/device evaluation are required. No claim of improvement solely from equal benchmark score.

## CI and release boundary

CI uses a fictional approved phrase and runs both baseline and candidate against the fixed synthetic PDF corpus. The published report contains only synthetic data and aggregate candidate metadata. No approved user records or private weights are fetched or published by CI. The fixed PDF and phrase suites are development regression checks, not a blind independent holdout. Before promotion require new independently labeled examples, a separate real-layout holdout and human review of accuracy, abstention, resource usage and privacy. No model is deployed automatically. Retention cleanup remains manual (30-day pending/rejected target); retention for approved examples and model deletion/versioning need explicit policy before launch.

This workflow concerns category classification only; learning document structure, row extraction, or tax links remains out of scope.
