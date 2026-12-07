import assert from "node:assert/strict";
import { test } from "node:test";
import { adminConfig } from "../cloudflare.config.ts";

const productionDb = "00000000-0000-4000-8000-000000000001";
const previewDb = "00000000-0000-4000-8000-000000000002";
const legacyDb = "e064a6bf-8f2f-43e5-95d4-d955eff7b061";
const sha = "a".repeat(40);
const nativeMain = {
  STAYSUM_ADMIN_MODE: "production",
  WORKERS_CI_BRANCH: "main",
  WORKERS_CI_COMMIT_SHA: sha,
  STAYSUM_ADMIN_PRODUCTION_APPROVED_SHA: sha,
};

test("only the approved native main SHA binds the dedicated production database", () => {
  for (const override of [
    { STAYSUM_ADMIN_PRODUCTION_APPROVED_SHA: undefined },
    { STAYSUM_ADMIN_PRODUCTION_APPROVED_SHA: "b".repeat(40) },
    { WORKERS_CI_BRANCH: "feat/browser-poc" },
    { WORKERS_CI_COMMIT_SHA: undefined, STAYSUM_ADMIN_PRODUCTION_APPROVED_SHA: undefined },
    { WORKERS_CI_COMMIT_SHA: "not-a-sha", STAYSUM_ADMIN_PRODUCTION_APPROVED_SHA: "not-a-sha" },
    { STAYSUM_ADMIN_MODE: "check" },
  ]) {
    const { env } = adminConfig(false, { ...nativeMain, ...override }, productionDb).worker;
    assert.equal(env.ADMIN_ENABLED.value, "false");
    assert.equal(env.TRAINING, undefined);
  }

  for (const invalid of [null, legacyDb, "malformed"]) {
    assert.throws(() => adminConfig(false, nativeMain, invalid), /Missing isolated admin database/);
  }

  const { env } = adminConfig(false, nativeMain, productionDb).worker;
  assert.equal(env.ADMIN_ENABLED.value, "true");
  assert.equal(env.ADMIN_ENV.value, "production");
  assert.equal(env.TRAINING.id, productionDb);
});

test("preview rejects production and PoC bindings even with production activation in its environment", () => {
  const preview = {
    ...nativeMain,
    STAYSUM_ADMIN_MODE: "preview",
    STAYSUM_ADMIN_ORIGIN: "https://pr-3.staysum-admin.schult.dev",
    STAYSUM_ADMIN_CLIENT_ID: "prv_" + "x".repeat(22),
    STAYSUM_ADMIN_PREVIEW_DB_ID: previewDb,
  };
  const { env } = adminConfig(true, preview, productionDb).worker;
  assert.equal(env.ADMIN_ENV.value, "preview");
  assert.equal(env.TRAINING.id, previewDb);
  assert.throws(() => adminConfig(true, nativeMain, productionDb), /mode mismatch/);
  assert.throws(() => adminConfig(false, preview, productionDb), /mode mismatch/);
  for (const id of [productionDb, legacyDb, undefined]) {
    assert.throws(() => adminConfig(true, { ...preview, STAYSUM_ADMIN_PREVIEW_DB_ID: id }, productionDb), /Missing isolated admin database/);
  }
});
