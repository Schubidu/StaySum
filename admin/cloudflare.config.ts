import {bindings,defineConfig} from "cf/config";

// Never select the production quarantine for a Preview, even if a build
// accidentally supplies its ID. Preview config must match its exact PR.
const productionDatabase="e064a6bf-8f2f-43e5-95d4-d955eff7b061";
export default defineConfig(({isPreview})=>{
  const preview=process.env.STAYSUM_ADMIN_MODE==="preview";
  if(preview!==isPreview)throw new Error("Admin deployment mode mismatch");
  const database=preview?process.env.STAYSUM_ADMIN_PREVIEW_DB_ID:productionDatabase;
  const origin=preview?process.env.STAYSUM_ADMIN_ORIGIN:"https://staysum-admin.schult.dev";
  const client=preview?process.env.STAYSUM_ADMIN_CLIENT_ID:"u7xQwxtLY7P9uPmnn4ZklSZS";
  if(!database||!/^[a-f0-9-]{36}$/.test(database)||!origin||!client||(preview&&(database===productionDatabase||!/^https:\/\/pr-[1-9]\d*\.staysum-admin\.schult\.dev$/.test(origin)||!/^prv_[A-Za-z0-9_-]{22}$/.test(client))))throw new Error("Missing isolated admin config");
  return {worker:{
    name:"staysum-admin",entrypoint:"./src/server.tsx",compatibilityFlags:["nodejs_compat"],compatibilityDate:"2026-11-15",observability:{enabled:false},logpush:false,workersDev:false,assets:{runWorkerFirst:true},
    env:{
      TRAINING:bindings.d1({id:database}),
      ADMIN_ENABLED:bindings.text(preview?"true":"false"),
      ADMIN_ENV:bindings.text(preview?"preview":"production"),
      ADMIN_ORIGIN:bindings.text(origin),ALETSAF_CLIENT_ID:bindings.text(client)
    }
  }};
});
