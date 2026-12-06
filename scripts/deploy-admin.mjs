import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {mkdir} from "node:fs/promises";
import {resolve,join} from "node:path";
import {build} from "esbuild";
import {loadAndParseConfig} from "@cloudflare/config";
import {cleanBuildOutputDir,getWorkerBundleDir,writeWorkerConfig,writeRootConfig} from "@cloudflare/build-output-utils";
import {resolvePreview} from "./aletsaf-preview.mjs";

const mode=process.argv[2]??"production";
if(!["production","preview","check"].includes(mode))throw Error("Unsupported admin deploy mode");
const env={...process.env,STAYSUM_ADMIN_MODE:mode};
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
// Bundle only the admin Worker, not the public Vite SPA. Generate the
// pinned Cloudflare Build Output v1 using the same config parser and
// writer that cf itself depends on. No additional dev-server needed.
Object.assign(process.env,env);
const buildContext={isPreview:mode==="preview"};
const {result}=await loadAndParseConfig(join(cwd,"cloudflare.config.ts"),buildContext);
if(!result.success)throw Error("Invalid admin config: "+JSON.stringify(result.error.issues));
const config=result.data;
if(!config.worker?.entrypoint||config.worker.name!=="staysum-admin")throw Error("Invalid admin Worker entrypoint");
await cleanBuildOutputDir(cwd);
const bundle=getWorkerBundleDir(cwd);
await mkdir(bundle,{recursive:true});
await build({entryPoints:[resolve(cwd,config.worker.entrypoint)],outfile:join(bundle,"index.js"),bundle:true,format:"esm",platform:"browser",target:"es2022",minify:true,legalComments:"eof"});
await writeWorkerConfig({root:cwd,config:config.worker,manifest:{type:"complete",mainModule:"index.js",modules:{"index.js":{type:"esm"}}}});
await writeRootConfig({root:cwd,buildContext,producer:{name:"staysum-admin",version:"0.1.0"}});
const cli=fileURLToPath(new URL("../node_modules/.bin/cf",import.meta.url));
const r=spawnSync(cli,args,{cwd,env,stdio:"inherit"});
if(r.error||r.status!==0)throw Error("Admin cf deployment/check failed");
