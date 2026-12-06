import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { callbackPath, issuer, resource } from "../../src/feedback/admin-auth.mjs";
import { adminConfig } from "../cloudflare.config.ts";
import { canonicalExample } from "../../src/feedback/contract.mjs";

const output = fileURLToPath(new URL("../.cloudflare/output/v1/workers/default/", import.meta.url));
const build = JSON.parse(await readFile(join(output, "worker.config.json"), "utf8"));
const modulesRoot = join(output, "bundle");
const mainModule = build.manifest.mainModule;
const chunks = (await readdir(modulesRoot, { recursive: true }))
  .filter(path => path.endsWith(".js") && path !== mainModule);
const modules = [mainModule, ...chunks].map(path => ({
  type: "ESModule", path: join(modulesRoot, path),
}));

const production = process.env.STAYSUM_TEST_ADMIN_MODE === "production";
const sha = "a".repeat(40);
const workerBindings = production ? textBindings(adminConfig(false, {
  STAYSUM_ADMIN_MODE: "production",
  WORKERS_CI_BRANCH: "main",
  WORKERS_CI_COMMIT_SHA: sha,
  STAYSUM_ADMIN_PRODUCTION_APPROVED_SHA: sha,
}, "00000000-0000-4000-8000-000000000001").worker) : {
  ADMIN_ENABLED: "true",
  ADMIN_ENV: "preview",
  ADMIN_ORIGIN: "https://pr-3.staysum-admin.schult.dev",
  ALETSAF_CLIENT_ID: "prv_" + "x".repeat(22),
};
const origin = workerBindings.ADMIN_ORIGIN;
const clientId = workerBindings.ALETSAF_CLIENT_ID;
const readOnlySession = "a".repeat(43);
const good = canonicalExample({ tokens: ["parking", "garage"], category: "parking" });
const blocked = canonicalExample({ tokens: ["discount"], category: "breakfast" });

let worker, db, authorize, tokenCalls = 0, discoveryAvailable = true;
const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
const jwk = { ...await exportJWK(publicKey), kid: "local-key", alg: "RS256", use: "sig" };

async function provider(request) {
  const url = new URL(request.url);
  assert.equal(url.origin, issuer);
  if (url.pathname === "/.well-known/openid-configuration") {
    if (!discoveryAvailable) return new Response("private provider details", { status: 503 });
    return Response.json({
      issuer,
      authorization_endpoint: issuer + "/authorize",
      token_endpoint: issuer + "/token",
      jwks_uri: issuer + "/jwks",
      response_types_supported: ["code"],
      id_token_signing_alg_values_supported: ["RS256"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
    });
  }
  if (url.pathname === "/jwks") return Response.json({ keys: [jwk] });
  assert.equal(url.pathname, "/token");
  tokenCalls++;
  const form = new URLSearchParams(await request.text());
  assert.equal(form.get("client_id"), clientId);
  assert.equal(form.get("redirect_uri"), origin + callbackPath);
  assert.equal(form.get("resource"), resource);
  const challenge = createHash("sha256").update(form.get("code_verifier")).digest("base64url");
  assert.equal(challenge, authorize.searchParams.get("code_challenge"));

  const sign = (payload, aud, typ) => new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: jwk.kid, typ })
    .setIssuer(issuer).setAudience(aud).setSubject("synthetic-user")
    .setIssuedAt().setExpirationTime("4m").sign(privateKey);
  return Response.json({
    token_type: "Bearer",
    id_token: await sign({ nonce: authorize.searchParams.get("nonce") }, clientId, "JWT"),
    access_token: await sign({
      client_id: clientId, scope: "training:read training:review", jti: "local-token",
    }, resource, "at+jwt"),
  });
}

function textBindings(config) {
  return Object.fromEntries(Object.entries(config.env)
    .filter(([, binding]) => binding.type === "text").map(([name, binding]) => [name, binding.value]));
}

function startWorker(bindings, includeTraining = true) {
  return new Miniflare(convertV4MiniflareOptions({
    modulesRoot,
    modules,
    compatibilityDate: build.compatibilityDate,
    compatibilityFlags: build.compatibilityFlags,
    d1Databases: includeTraining ? { TRAINING: "local-synthetic-only" } : {},
    bindings,
    outboundService: provider,
  }));
}

before(async () => {
  worker = startWorker(workerBindings);
  db = await worker.getD1Database("TRAINING");
  for (const migration of ["0001_quarantine.sql", "0002_admin_auth.sql"]) {
    const sql = await readFile(new URL("../../feedback-worker/migrations/" + migration, import.meta.url), "utf8");
    await db.batch(sql.split(";").filter(statement => statement.trim()).map(statement => db.prepare(statement)));
  }
  await db.batch([good, blocked].map(example => db.prepare("INSERT INTO training_quarantine (example) VALUES (?)").bind(example)));
  const hash = createHash("sha256").update(readOnlySession).digest("base64url");
  await db.prepare("INSERT INTO admin_sessions VALUES (?,?,?,?,?)")
    .bind(hash, origin, clientId, 0, Math.floor(Date.now() / 1000) + 240).run();
});

after(() => worker?.dispose());

const fetchAdmin = (path, options) => worker.dispatchFetch(origin + path, { redirect: "manual", ...options });
const sessionCookie = value => "__Host-staysum-session=" + value;
const cookiePair = value => value.split(";")[0];

async function decide(cookie, example, decision, { confirmed = true, site = origin } = {}) {
  const body = new URLSearchParams({ example, decision, ...(confirmed && { confirmed: "yes" }) });
  return fetchAdmin("/decision", {
    method: "POST",
    headers: { Cookie: cookie, Origin: site, "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
}

function assertPrivate(response) {
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("X-Frame-Options"), "DENY");
  assert.equal(response.headers.get("Content-Security-Policy"),
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
}

test("the built worker stays locked and protects static asset paths", async () => {
  const bindings = textBindings(build);
  assert.equal(build.assets.runWorkerFirst, true);
  const assets = join(output, "assets");
  for (const path of await readdir(assets, { recursive: true })) {
    assert.doesNotMatch(path, /\.html$/);
    if (path.endsWith(".js")) {
      assert.doesNotMatch(await readFile(join(assets, path), "utf8"), /admin_sessions|training_quarantine/);
    }
  }
  assert.equal(bindings.ADMIN_ENABLED, "false");
  assert.equal(bindings.ADMIN_ENV, "production");
  assert.equal(build.env.TRAINING, undefined);
  const locked = startWorker(bindings, false);
  try {
    assert.equal((await locked.dispatchFetch(bindings.ADMIN_ORIGIN + "/signed-out")).status, 403);
  } finally {
    await locked.dispose();
  }
  assert.equal((await worker.dispatchFetch("https://pr-4.staysum-admin.schult.dev/signed-out")).status, 403);
});

test("rejects framework endpoints, HEAD, alternate paths and unsigned requests", async () => {
  for (const path of ["/export", "/login/", "/SIGNED-OUT", "/_serverFn/test", "/signed-out?extra=1"]) {
    const response = await fetchAdmin(path, { headers: { "Cf-Access-Authenticated-User-Email": "synthetic@example.invalid" } });
    assert.equal(response.status, 403, path);
    assertPrivate(response);
  }
  assert.equal((await fetchAdmin("/", { method: "HEAD" })).status, 403);
  assert.equal((await fetchAdmin("/decision", { method: "POST", headers: { Origin: origin } })).status, 403);
  assert.equal((await fetchAdmin("/logout")).status, 403);
  assert.equal((await fetchAdmin("/login/extra", { headers: { Cookie: sessionCookie(readOnlySession) } })).status, 404);
  assert.equal(tokenCalls, 0);
});

test("login failures disclose only the diagnostics permitted in this mode", async () => {
  discoveryAvailable = false;
  try {
    for (const path of ["/", "/login"]) {
      const response = await fetchAdmin(path);
      assert.equal(response.status, 503);
      assert.equal(await response.text(), "Administration derzeit nicht verfügbar." + (production ? "" : " (STAYSUM: start-discovery)"));
      assertPrivate(response);
    }
    const error = await fetchAdmin(callbackPath + "?code=private-test-code&state=private-test-state");
    assert.equal(error.status, 403);
    const message = await error.text();
    if (production) assert.equal(message, "Anmeldung fehlgeschlagen. Bitte rufe die Administration erneut auf.");
    else assert.match(message, /^Anmeldung fehlgeschlagen\..*\(STAYSUM: browser-binding\)$/);
  } finally {
    discoveryAvailable = true;
  }
});

test("read-only sessions render and export but cannot approve", async () => {
  const cookie = sessionCookie(readOnlySession);
  const page = await fetchAdmin("/", { headers: { Cookie: cookie, Accept: "application/json" } });
  assert.equal(page.status, 200);
  assertPrivate(page);
  assert.equal(page.headers.get("Referrer-Policy"), "same-origin");
  const html = await page.text();
  assert.match(html, /parking garage/);
  assert.match(html, /Leistung nicht eindeutig/);
  assert.doesNotMatch(html, /Freigeben|<script\b/i);
  assert.equal((await decide(cookie, good, "approved")).status, 403);
  const exported = await fetchAdmin("/export", { headers: { Cookie: cookie } });
  assert.equal(exported.status, 200);
  assertPrivate(exported);
  assert.match(exported.headers.get("Content-Disposition"), /^attachment;/);
  assert.deepEqual((await exported.json()).map(row => row.example).sort(), [good, blocked].sort());
  assert.equal((await fetchAdmin("/?status=unknown", { headers: { Cookie: cookie } })).status, 400);
});

test("routed PKCE callback creates a one-time D1 session for review and logout", async () => {
  const login = await fetchAdmin("/");
  assert.equal(login.status, 303);
  assert.equal(login.headers.get("Referrer-Policy"), "no-referrer");
  assertPrivate(login);
  const flow = login.headers.get("Set-Cookie");
  assert.match(flow, /^__Host-staysum-login=.*; Path=\/; Secure; HttpOnly; SameSite=Lax/);
  authorize = new URL(login.headers.get("Location"));
  assert.equal(authorize.origin, issuer);
  assert.equal(authorize.searchParams.get("client_id"), clientId);
  assert.equal(authorize.searchParams.get("redirect_uri"), origin + callbackPath);
  assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");

  const callback = callbackPath + "?" + new URLSearchParams({
    code: "synthetic-code", state: authorize.searchParams.get("state"), iss: issuer,
  });
  const result = await fetchAdmin(callback, { headers: { Cookie: cookiePair(flow) } });
  assert.equal(result.status, 303, result.status === 303 ? "" : await result.text());
  assert.equal(result.headers.get("Location"), "/");
  const cookies = result.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  const cookie = cookiePair(cookies.find(value => value.startsWith("__Host-staysum-session=")));
  assert.match(cookies[1], /; Secure; HttpOnly; SameSite=Lax/);
  assert.equal((await fetchAdmin(callback, { headers: { Cookie: cookiePair(flow) } })).status, 403);
  assert.equal(tokenCalls, 1);

  const [page, readOnlyPage] = await Promise.all([
    fetchAdmin("/", { headers: { Cookie: cookie } }),
    fetchAdmin("/", { headers: { Cookie: sessionCookie(readOnlySession) } }),
  ]);
  assert.equal(page.status, 200);
  assert.equal(readOnlyPage.status, 200);
  assert.doesNotMatch(await readOnlyPage.text(), /Freigeben/);
  assertPrivate(page);
  const html = await page.text();
  assert.match(html, /<form(?=[^>]*method="post")(?=[^>]*action="\/decision")[^>]*>/);
  assert.match(html, /required="" name="confirmed"/);
  assert.match(html, /aria-current="page">Offen/);
  assert.doesNotMatch(html, /<script\b|synthetic-code|synthetic-user/i);
  assert.equal((await fetchAdmin("/login", { headers: { Cookie: cookie } })).headers.get("Location"), "/");

  assert.equal((await decide(cookie, good, "approved", { site: "https://foreign.invalid" })).status, 403);
  assert.equal((await decide(cookie, good, "approved", { confirmed: false })).status, 409);
  assert.equal((await decide(cookie, blocked, "approved")).status, 409);
  const conflict = canonicalExample({ tokens: ["parking", "garage"], category: "breakfast" });
  await db.prepare("INSERT INTO training_quarantine (example) VALUES (?)").bind(conflict).run();
  assert.equal((await decide(cookie, good, "approved")).status, 409);
  await db.prepare("DELETE FROM training_quarantine WHERE example=?").bind(conflict).run();
  const approved = await decide(cookie, good, "approved");
  assert.equal(approved.status, 303);
  assert.equal(approved.headers.get("Location"), "/?status=pending&saved=1");
  const filtered = await fetchAdmin("/?status=approved&saved=1", { headers: { Cookie: cookie } });
  assert.match(await filtered.text(), /Entscheidung gespeichert\.[\s\S]*parking garage/);
  assert.equal((await decide(cookie, good, "approved")).status, 409);
  assert.equal((await decide(cookie, good, "rejected")).status, 303);
  assert.equal((await decide(cookie, good, "approved")).status, 409);
  assert.equal((await db.prepare("SELECT status FROM training_quarantine WHERE example=?").bind(good).first()).status, "rejected");

  assert.equal((await fetchAdmin("/logout", { method: "POST", headers: { Cookie: cookie, Origin: "null" } })).status, 403);
  const logout = await fetchAdmin("/logout", { method: "POST", headers: { Cookie: cookie, Origin: origin } });
  assert.equal(logout.status, 303);
  assert.equal(logout.headers.get("Location"), "/signed-out");
  assert.match(logout.headers.get("Set-Cookie"), /Max-Age=0/);
  assert.equal((await fetchAdmin("/export", { headers: { Cookie: cookie } })).status, 403);
  const signedOut = await fetchAdmin("/signed-out");
  assert.equal(signedOut.status, 200);
  assertPrivate(signedOut);
  const signedOutHtml = await signedOut.text();
  assert.match(signedOutHtml, /Abgemeldet/);
  assert.doesNotMatch(signedOutHtml, /<script\b/i);
});

test("malformed quarantine rows fail closed in both review and export", async () => {
  await db.prepare("INSERT INTO training_quarantine (example) VALUES ('invalid')").run();
  for (const path of ["/", "/export"]) {
    const response = await fetchAdmin(path, { headers: { Cookie: sessionCookie(readOnlySession) } });
    assert.equal(response.status, 503);
    assertPrivate(response);
    assert.equal(await response.text(), "Administration derzeit nicht verfügbar.");
  }
});
