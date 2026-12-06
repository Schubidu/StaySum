# StaySum architecture

The public application is a React 19 / Vite SPA with TanStack Router file-based routing. The index route renders the existing local invoice-analysis workflow without putting documents, classification, or personal data into URL parameters or server loaders. Cloudflare's static SPA fallback remains enabled. The router plugin generates the tracked route tree; do not edit the generated file manually.

The separate admin application currently uses the isolated Worker and openid-client OIDC adapter. Its target is React 19 / TanStack Start, with server-side route authorization and separate Cloudflare deployment. The existing browser-only PDF processing must not enter the admin bundle. Workspace separation and shared UI modules follow when the two applications have independently verified builds. Production admin stays disabled until authenticated preview acceptance.

Use npm, existing cf tooling, and isolated synthetic preview D1. No framework migration may weaken authentication, resource-specific JWT validation, CSRF controls or the training review gate.
