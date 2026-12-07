# Codex Cloud für StaySum

Eine wiederverwendbare Umgebung für das Repository `Schubidu/StaySum` anlegen und veröffentlichen. Die Einrichtung erfolgt im Codex-Web/Desktop-Client; sie ist keine Cloudflare-Deployment-Umgebung.

- Node: eine Version gemäß `package.json`, vorzugsweise die CI-Version (22.23.x).
- npm, kein pnpm.
- Setup aus dem Repository-Root: `bash scripts/codex-setup.sh`.
- Environment variables: `CI=true`, `CLOUDFLARE_DEPENDENCIES_INSTRUMENTATION=false`, `CLOUDFLARE_SEND_METRICS=false`.
- Netzwerkzugriff für npm-Registry, GitHub und benötigte offizielle Dokumentation (TanStack, Cloudflare); so eng wie möglich. Engineering Standards unter https://github.com/Schubidu/engineering-standards lesen.
- Keine Secrets, produktiven Zugangsdaten, echten Rechnungen oder privaten Trainingsdaten bereitstellen.

## Validierung

```sh
npm run check
npm run deploy:check
npm run admin:check
npm audit --audit-level=high
```

Die beiden Deployment-Checks sind Dry-Runs. `npm run admin:check` prüft zusätzlich den gebauten Admin-Worker mit lokalem D1 und einem Aletsaf-Testanbieter. Echte Deployments erfolgen ausschließlich über die bestehende GitHub-/Cloudflare-Pipeline. Keine Produktionsaktivierung oder automatische Merges.

## Entwicklungsworkflow

Den bestehenden Branch `feat/browser-poc` (PR #3) als Ausgangspunkt wählen. Die React-19-Admin-Views laufen in der separaten TanStack-Start-App unter `admin/`. `docs/admin.md` beschreibt deren Architektur und Sicherheitsgrenzen. Vor Änderungen den aktuellen Head und die CI prüfen. Den bestehenden PR weiterführen, soweit Codex dies unterstützt; andernfalls einen Patch oder Commit zur kontrollierten Übernahme liefern, keinen konkurrierenden PR erzeugen. Die öffentliche Vite-/TanStack-Router-SPA und Aletsaf/D1-Sicherheitsgrenzen unverändert erhalten. Nach der Migration die isolierte Preview erneut manuell abnehmen.

Die Environment-Konfiguration selbst wird außerhalb dieses Repositorys veröffentlicht. Ein erfolgreicher Setup-/Testlauf muss dort bestätigt werden.

## Cloudflare-Preview diagnostizieren

Für die Diagnose genügt ein lesender Cloudflare-Token mit Zugriff auf Workers Builds. Hinterlege ihn als Network Secret `CLOUDFLARE_API_TOKEN` für `api.cloudflare.com`. Bei einem User-Token muss `GET /user/tokens/verify` den Status `active` melden. Für Account-Tokens gilt `GET /accounts/<account-id>/tokens/verify`. Entscheidend für die Berechtigung ist ein erfolgreicher GET auf die Build-Logs.

```bash
sha=$(gh pr view 3 --json headRefOid --jq .headRefOid)
gh api "repos/Schubidu/StaySum/commits/$sha/check-runs" \
  --jq '.check_runs[] | select(.name == "Workers Builds: staysum-admin") | {conclusion, build: .external_id, details_url}'
```

Der Cloudflare-Check des exakten PR-Heads liefert die Build-UUID in `external_id`. Für Pfade und HTTP-Methoden helfen `cf schema builds get` und `cf schema builds logs`. In Codex Cloud kann `cf` den Netzwerkproxy umgehen. Verwende dann `curl` mit der vorhandenen Proxy-Konfiguration und übergib den Authorization-Header über stdin. Verwende weder Shell-Tracing noch verbose HTTP-Ausgaben.

```bash
cf_get() {
  curl -fsS --max-time 20 --config - <<CONFIG
url = "https://api.cloudflare.com/client/v4/$1"
header = "Authorization: Bearer ${CLOUDFLARE_API_TOKEN:?Network Secret fehlt}"
CONFIG
}
cf_get user/tokens/verify | jq '{success, status: .result.status}'
# build_uuid aus dem Check des aktuellen PR-Heads übernehmen
cf_get "accounts/8887c0e8deee01a8f456a8554e5ed973/builds/builds/$build_uuid/logs"
```

Prüfe bei gekürzten Logs `result.truncated` und frage mit `result.cursor` weitere Seiten ab. Lies Logdaten lokal und gib nur bereinigte Fehlermeldungen weiter. Nach einer Korrektur den Check für den neuen Commit, den SHA-gebundenen Aletsaf-Handoff und den stabilen Preview-Ursprung prüfen. Die Live-Abnahme im Browser erfordert einen berechtigten Passkey.


Nach dem Admin-Cutover über Variante B kommen Admin-Build- und Deployment-Diagnosen aus den GitHub-Workflows `Quality`, `Aletsaf admin preview lifecycle` und `Deploy tested Admin preview`. Vergleiche Run, Attempt, PR, SHA und Artefakt-Digest mit dem veröffentlichten Status. Die lesende Cloudflare-API kann die Worker-Einstellungen und das exakte Custom Domain prüfen. Die native Workers-Builds-Diagnose gilt weiterhin für die öffentliche SPA. Das [Admin-Runbook](admin-preview-automation.md) beschreibt die Live-Abnahme.
