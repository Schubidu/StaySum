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

Die beiden Deployment-Checks sind Dry-Runs. Echte Deployments erfolgen ausschließlich über die bestehende GitHub-/Cloudflare-Pipeline. Keine Produktionsaktivierung oder automatische Merges.

## Erster Task

Den bestehenden Branch `feat/browser-poc` (PR #3) als Ausgangspunkt wählen. Die React-19-Admin-Views sind die Vorbereitung für die separate TanStack-Start-App. `docs/admin.md` beschreibt die Zielarchitektur und Trust Boundaries. Vor Änderungen den aktuellen Head und die CI prüfen. Den bestehenden PR weiterführen, soweit Codex dies unterstützt; andernfalls einen Patch oder Commit zur kontrollierten Übernahme liefern, keinen konkurrierenden PR erzeugen. Die öffentliche Vite-/TanStack-Router-SPA und Aletsaf/D1-Sicherheitsgrenzen unverändert erhalten. Nach der Migration die isolierte Preview erneut manuell abnehmen.

Die Environment-Konfiguration selbst wird außerhalb dieses Repositorys veröffentlicht. Ein erfolgreicher Setup-/Testlauf muss dort bestätigt werden.
