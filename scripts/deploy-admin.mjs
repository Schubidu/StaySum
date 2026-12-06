import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {resolvePreview} from "./aletsaf-preview.mjs";

const mode=process.argv[2]??"production";
if(!["production","preview","check"].includes(mode))throw Error("Unsupported admin deploy mode");
const env={...process.env,STAYSUM_ADMIN_MODE:mode,CLOUDFLARE_PREVIEW_BUILD:String(mode==="preview")};
const args=mode==="preview"?["previews","deploy","--prebuilt"]:["deploy","--prebuilt"];
if(mode==="preview"){
  const p=await resolvePreview(env.WORKERS_CI_COMMIT_SHA,env.WORKERS_CI_BRANCH);
  // One explicitly provisioned synthetic D1 per PR. Do not silently share.
  if(env.STAYSUM_ADMIN_PREVIEW_PR!==String(p.pr)||!env.STAYSUM_ADMIN_PREVIEW_DB_ID)throw Error("No dedicated synthetic D1 configured for this PR");
  env.STAYSUM_ADMIN_ORIGIN=p.origin;
  env.STAYSUM_ADMIN_CLIENT_ID=p.clientId;
  args.push("--preview-name",p.previewName);
}
if(mode==="check")args.push("--dry-run");
const cwd=fileURLToPath(new URL("../admin/",import.meta.url));
// The Cloudflare Vite plugin builds the admin Worker and writes native
// Build Output. Resolve and verify the preview handoff before building it.
const result=spawnSync("npm",["run","build","--workspace","staysum-admin"],{
  cwd:fileURLToPath(new URL("../",import.meta.url)),env,stdio:"inherit",
});
if(result.error||result.status!==0)throw Error("Admin build failed");
const cli=fileURLToPath(new URL("../node_modules/.bin/cf",import.meta.url));
const r=spawnSync(cli,args,{cwd,env,stdio:"inherit"});
if(r.error||r.status!==0)throw Error("Admin cf deployment/check failed");
