import {bindings,defineConfig} from "cf/config";

const legacyPocDatabase="e064a6bf-8f2f-43e5-95d4-d955eff7b061";
// Pin the operator-provisioned EU database in a reviewed change so that
// Preview builds can reject it without access to Production build variables.
const productionDatabase: string | null = null;
const databaseId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const commitSha=/^[a-f0-9]{40}$/;

export function adminConfig(isPreview:boolean,env:NodeJS.ProcessEnv,productionDb:string|null){
  const preview=env.STAYSUM_ADMIN_MODE==="preview";
  if(preview!==isPreview)throw new Error("Admin deployment mode mismatch");
  const activate=env.STAYSUM_ADMIN_MODE==="production"&&env.WORKERS_CI_BRANCH==="main"&&
    commitSha.test(env.WORKERS_CI_COMMIT_SHA??"")&&env.STAYSUM_ADMIN_PRODUCTION_APPROVED_SHA===env.WORKERS_CI_COMMIT_SHA;
  const database=preview?env.STAYSUM_ADMIN_PREVIEW_DB_ID:activate?productionDb:undefined;
  const origin=preview?env.STAYSUM_ADMIN_ORIGIN:"https://staysum-admin.schult.dev";
  const client=preview?env.STAYSUM_ADMIN_CLIENT_ID:"u7xQwxtLY7P9uPmnn4ZklSZS";
  if((preview||activate)&&(!database||!databaseId.test(database)||database===legacyPocDatabase||preview&&database===productionDb)){
    throw new Error("Missing isolated admin database");
  }
  if(!origin||!client||preview&&(!/^https:\/\/pr-[1-9]\d*\.staysum-admin\.schult\.dev$/.test(origin)||!/^prv_[A-Za-z0-9_-]{22}$/.test(client))){
    throw new Error("Invalid admin origin or client");
  }
  return {worker:{
    name:"staysum-admin",entrypoint:"./src/server.tsx",compatibilityFlags:["nodejs_compat"],compatibilityDate:"2026-11-15",observability:{enabled:false},logpush:false,workersDev:false,assets:{runWorkerFirst:true},
    env:{
      ...(database&&{TRAINING:bindings.d1({id:database})}),
      ADMIN_ENABLED:bindings.text(preview||activate?"true":"false"),
      ADMIN_ENV:bindings.text(preview?"preview":"production"),
      ADMIN_ORIGIN:bindings.text(origin),ALETSAF_CLIENT_ID:bindings.text(client)
    }
  }};
}

export default defineConfig(({isPreview})=>adminConfig(isPreview,process.env,productionDatabase));
