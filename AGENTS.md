# StaySum agent guidance

Follow the repository README and https://github.com/Schubidu/engineering-standards. Keep changes small, source-backed and deterministic. Never upload real invoice content, log it or store it in the repository. Model output is untrusted. Do not infer tax rates from categories, split unsupported bundles, or treat payments as charges. Unknowns must remain visible. Use npm and npm run check. Report actual checks and unresolved blockers; no automatic merge. User-facing UI should show sums first and technical diagnostics only when useful.

## Cloud agent workflow

See `docs/codex-cloud.md` for the reusable Codex environment. Install from the committed npm lockfile with `npm ci`; dependency changes must update the lockfile using npm. Match the Node engine in `package.json` and the CI workflow. Use `npm run check`, both deployment dry-runs and the audit gate before handoff. Never run real deployment commands or use Cloudflare/Aletsaf production credentials in a coding environment. Preserve the SHA-bound preview lifecycle and production lockdown. Work from the requested branch; report the exact resulting commit or patch and actual test results. Do not merge or open a competing PR without instruction.
