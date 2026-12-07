import {createPrivateKey,createPublicKey,sign} from "node:crypto";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {assertRepo,ghBase,latestAletsafStatus,previewJson,previewName,previewOrigin,repository,repositoryId,request,safeSha,validatedAletsafClient} from "./aletsaf-preview.mjs";
import {compactDatabase,d1Context,githubHeaders,handoffPayload,isolatedAccount,isolatedDatabase,matchesHead,readStatuses,statusId,verifyPreviewHandoff} from "./admin-preview-handoff.mjs";

const workflow=repository+"/.github/workflows/aletsaf-preview.yml@refs/heads/main";
const signalFile="admin-preview-revoke.yml";
const provisioningEvents=new Set(["opened","reopened","synchronize","ready_for_review","edited"]);
const migrationFiles=["0001_quarantine.sql","0002_admin_auth.sql"];
const migrations=()=>Promise.all(migrationFiles.map(file=>readFile(new URL("../feedback-worker/migrations/"+file,import.meta.url),"utf8")));
const markerTable="staysum_preview_owner";
const cfId=value=>typeof value==="string"&&/^[a-f0-9]{32}$/.test(value);

function github(fetcher,token){
  const headers=githubHeaders(token);
  return {
    headers,
    get:async(path,label)=>previewJson(await request(fetcher,ghBase+path,{headers}),label),
    status:async(n,sha,state,description)=>{
      if(description.length>140)throw Error("Preview status description too long");
      const response=await request(fetcher,ghBase+"/statuses/"+sha,{
        method:"POST",headers:{...headers,"Content-Type":"application/json"},
        body:JSON.stringify({state,description,context:d1Context(n),target_url:previewOrigin(n)}),
      });
      if(!response.ok)throw Error("Publish D1 handoff failed (HTTP "+response.status+")");
    },
  };
}

async function eventIdentity(event,env,gh){
  if(env.GITHUB_REPOSITORY_ID!==String(repositoryId)||env.GITHUB_REF!=="refs/heads/main"||env.GITHUB_WORKFLOW_REF!==workflow){
    throw Error("Unexpected trusted preview workflow context");
  }
  if(env.GITHUB_EVENT_NAME==="pull_request_target"){
    const pr=event.pull_request;
    const n=event.number;
    previewName(n);
    assertRepo(pr);
    if(pr.number!==n||pr.base.ref!=="main"||!safeSha(pr.head.sha)||
      event.action!=="closed"&&!provisioningEvents.has(event.action))throw Error("Invalid preview PR event");
    return {n,cleanup:event.action==="closed",sha:pr.head.sha,branch:pr.head.ref};
  }
  if(env.GITHUB_EVENT_NAME==="workflow_run"){
    const run=event.workflow_run;
    const configured=await gh.get("/actions/workflows/"+signalFile,"Verify cleanup workflow");
    const number=/^StaySum admin revoke #([1-9][0-9]*)$/.exec(run?.display_title??"")?.[1];
    if(event.action!=="completed"||!number||!statusId(configured.id)||run.workflow_id!==configured.id||
      run.path!==".github/workflows/"+signalFile||run.event!=="pull_request_target"||
      run.conclusion!=="success"||run.head_repository?.id!==repositoryId||!statusId(run.id)||!statusId(run.run_attempt))throw Error("Invalid preview cleanup signal");
    const jobs=await gh.get("/actions/runs/"+run.id+"/attempts/"+run.run_attempt+"/jobs","Verify cleanup signal job");
    if(!Array.isArray(jobs.jobs)||!jobs.jobs.some(job=>job.name==="signal"&&job.conclusion==="success")){
      throw Error("Preview cleanup signal did not run");
    }
    const n=Number(number);
    previewName(n);
    return {n,cleanup:true};
  }
  throw Error("Unexpected trusted preview event");
}

async function cloudflare(env,fetcher){
  const account=env.STAYSUM_PREVIEW_CF_ACCOUNT_ID,worker=env.STAYSUM_PREVIEW_CF_WORKER_ID;
  if(!isolatedAccount(account)||!cfId(worker)||!env.STAYSUM_PREVIEW_CF_TOKEN||
    !env.STAYSUM_PREVIEW_HANDOFF_PRIVATE_KEY)throw Error("Missing isolated preview account credentials or ownership key");
  const key=createPrivateKey(env.STAYSUM_PREVIEW_HANDOFF_PRIVATE_KEY);
  if(key.asymmetricKeyType!=="ed25519")throw Error("Invalid preview handoff signing key");
  const base="https://api.cloudflare.com/client/v4/accounts/"+account;
  const headers={Authorization:"Bearer "+env.STAYSUM_PREVIEW_CF_TOKEN,"Content-Type":"application/json"};
  async function api(path,method="GET",body,allowMissing=false){
    const response=await request(fetcher,base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
    if(method==="DELETE"&&(response.status===204||response.status===404&&allowMissing))return null;
    if(response.status===404&&typeof allowMissing==="number"){
      const missing=await response.json().catch(()=>null);
      if(missing?.success===false&&missing.errors?.length===1&&missing.errors[0].code===allowMissing)return null;
    }
    if(!response.ok)throw Error("Cloudflare "+method+" "+path.split("/")[1]+" failed (HTTP "+response.status+")");
    const envelope=await response.json().catch(()=>{throw Error("Invalid Cloudflare preview response");});
    if(envelope?.success!==true)throw Error("Cloudflare rejected preview operation");
    return envelope;
  }
  const workerPath="/workers/workers/"+worker;
  const {result}=await api(workerPath);
  if(result?.id!==worker||result.name!=="staysum-admin")throw Error("Unexpected isolated preview Worker");
  return {api,account,worker,workerPath,key};
}

function databaseOperations(cf,n){
  const name="staysum-admin-"+previewName(n),collection="/d1/database";
  const path=id=>collection+"/"+id;
  function verify(database,id=database?.uuid){
    if(!isolatedDatabase(id)||database?.uuid!==id||database.name!==name||database.jurisdiction!=="eu"){
      throw Error("Unexpected preview D1 identity or jurisdiction");
    }
    return database;
  }
  const signature=id=>sign(null,Buffer.from(JSON.stringify(
    ["staysum-preview-owner-v1",repositoryId,cf.account,cf.worker,n,id]
  )),cf.key).toString("base64url");
  async function query(id,body){
    const {result}=await cf.api(path(id)+"/query","POST",body);
    if(!Array.isArray(result)||!result.length||result.some(entry=>entry.success!==true))throw Error("Preview D1 query failed");
    return result;
  }
  async function owned(id){
    verify((await cf.api(path(id))).result,id);
    const [result]=await query(id,{sql:"SELECT signature FROM "+markerTable});
    if(result.results?.length!==1||result.results[0].signature!==signature(id))throw Error("Preview D1 ownership not verified");
  }
  return {
    async lookup(){
      const {result,result_info}=await cf.api(collection+"?"+new URLSearchParams({name,per_page:"100"}));
      if(!Array.isArray(result)||result.length>=100||result_info?.total_pages>1||result_info?.total_count>result.length)throw Error("Incomplete preview database inventory");
      const exact=result.filter(database=>database.name===name);
      if(exact.length>1)throw Error("Ambiguous preview database ownership");
      return exact.length?verify(exact[0]).uuid:null;
    },
    owned,
    async create(){
      // Only a confirmed create may claim a database. A lost response leaves
      // an unowned database for manual inspection, never adoption or deletion.
      const id=verify((await cf.api(collection,"POST",{name,jurisdiction:"eu"})).result).uuid;
      await query(id,{batch:[
        {sql:"CREATE TABLE "+markerTable+" (signature TEXT PRIMARY KEY NOT NULL)"},
        {sql:"INSERT INTO "+markerTable+" (signature) VALUES (?)",params:[signature(id)]},
      ]});
      return id;
    },
    async migrate(id){
      const statements=(await migrations()).flatMap(sql=>sql.split(";").map(statement=>statement.trim()).filter(Boolean));
      await query(id,{batch:statements.map(sql=>({sql}))});
    },
    remove:id=>cf.api(path(id),"DELETE",undefined,true),
  };
}

function previewOperations(cf,n){
  const name=previewName(n),origin=previewOrigin(n);
  const collection=cf.workerPath+"/previews/";
  const key=createPublicKey(cf.key);
  async function lookup(){
    const response=await cf.api(collection+name,"GET",undefined,10025);
    if(!response)return null;
    const {result}=response;
    if(!cfId(result?.id)||result.name!==name||result.slug!==name||!Array.isArray(result.urls)||!result.urls.includes(origin)){
      throw Error("Unexpected named Preview identity");
    }
    return result.id;
  }
  async function owned(id){
    const {result,result_info}=await cf.api(collection+id+"/deployments?per_page=100");
    if(!Array.isArray(result)||!result.length||result_info?.total_count!==result.length){
      throw Error("Incomplete Preview deployment ownership inventory");
    }
    for(const deployment of result){
      const env=deployment?.env;
      const provenance=env?.ADMIN_PREVIEW_PROVENANCE?.text;
      const [sha,description,extra]=typeof provenance==="string"?provenance.split(":"):[];
      try{
        const database=verifyPreviewHandoff(description,{account:cf.account,n,sha,clientId:env?.ALETSAF_CLIENT_ID?.text,key});
        if(extra!==undefined||env.ADMIN_ENV?.text!=="preview"||env.ADMIN_ORIGIN?.text!==origin||env.TRAINING?.type!=="d1"||env.TRAINING.database_id!==database){
          throw Error("Preview binding mismatch");
        }
      }catch{throw Error("Preview deployment ownership not verified");}
    }
    if(await lookup()!==id)throw Error("Named Preview changed during ownership verification");
  }
  return {lookup,owned,remove:id=>cf.api(collection+id,"DELETE",undefined,true)};
}

async function activeBuilds(cf,branch){
  for(let page=1;page<=10;page++){
    const {result,result_info}=await cf.api("/builds/workers/"+cf.worker+"/builds?page="+page+"&per_page=100");
    if(!Array.isArray(result))throw Error("Invalid preview build inventory");
    for(const build of result){
      if(build.status!=="stopped"&&(!build.build_trigger_metadata?.branch||build.build_trigger_metadata.branch===branch)){
        return true;
      }
    }
    if(result.length<100&&!(result_info?.total_pages>page))return false;
  }
  throw Error("Incomplete preview build inventory");
}

async function waitForBuilds(cf,branch,{attempts=8,pause=()=>new Promise(resolve=>setTimeout(resolve,5000))}={}){
  for(let attempt=0;attempt<attempts;attempt++){
    if(!await activeBuilds(cf,branch))return;
    if(attempt+1<attempts)await pause();
  }
  throw Error("Preview build still active; rerun cleanup after it stops");
}

export async function reconcileAdminPreview(event,env,fetcher=fetch,waitOptions){
  if(!env.GH_TOKEN)throw Error("Missing trusted GitHub token");
  const gh=github(fetcher,env.GH_TOKEN);
  const identity=await eventIdentity(event,env,gh);
  const {n,cleanup,sha,branch}=identity;
  const current=async()=>{
    const pr=await gh.get("/pulls/"+n,"Read current preview PR");
    assertRepo(pr);
    if(pr.number!==n||!safeSha(pr.head.sha)||typeof pr.head.ref!=="string")throw Error("Invalid current preview PR");
    return pr;
  };
  const eligible=pr=>cleanup?(pr.state==="closed"||pr.state==="open"&&pr.base.ref!=="main"):matchesHead(pr,sha,branch);
  const initial=await current();
  if(!eligible(initial))return {skipped:true};
  const statusSha=cleanup?initial.head.sha:sha;
  const recheck=async()=>{
    const pr=await current();
    if(!eligible(pr)||pr.head.sha!==statusSha||pr.head.ref!==initial.head.ref)throw Error("Preview PR changed during reconciliation");
    return pr;
  };
  await gh.status(n,statusSha,cleanup?"failure":"pending",cleanup?"Preview withdrawn":"Preparing isolated D1");
  try{
    const cf=await cloudflare(env,fetcher);
    const db=databaseOperations(cf,n);
    await recheck();
    let id=await db.lookup();
    if(cleanup){
      const preview=previewOperations(cf,n);
      await waitForBuilds(cf,initial.head.ref,waitOptions);
      await recheck();
      const previewId=await preview.lookup();
      if(id)await db.owned(id);
      if(previewId){
        await preview.owned(previewId);
        await recheck();
        await preview.remove(previewId);
      }
      if(await preview.lookup())throw Error("Named Preview still exists after cleanup");
      if(id){
        await db.owned(id);
        await recheck();
        await db.remove(id);
      }
      if(await db.lookup())throw Error("Named Preview D1 still exists after cleanup");
      return {pr:n,cleaned:true,aletsafOperatorRevocation:initial.base.ref!=="main"};
    }

    const readAuth=async()=>{
      const statuses=await readStatuses(sha,gh.headers,fetcher);
      const entry=latestAletsafStatus(statuses,n);
      const client=validatedAletsafClient(entry,n);
      if(client!==env.STAYSUM_PREVIEW_EXPECTED_CLIENT_ID)throw Error("Aletsaf status differs from trusted workflow output");
      if(!statusId(entry.id))throw Error("Invalid Aletsaf publication ID");
      return entry.id;
    };
    const auth=await readAuth();
    await recheck();
    if(!id)id=await db.create();
    await db.owned(id);
    await db.migrate(id);
    await recheck();
    if(await readAuth()!==auth)throw Error("Aletsaf handoff changed during D1 provisioning");
    const payload=handoffPayload(cf.account,n,sha,id,env.STAYSUM_PREVIEW_EXPECTED_CLIENT_ID,auth);
    const signature=sign(null,Buffer.from(payload),cf.key).toString("base64url");
    await gh.status(n,sha,"success",[compactDatabase(id),auth,signature].join("."));
    return {pr:n,database:id,sha};
  }catch(error){
    // A verified, owned database survives a partial failure for retry or close.
    // Never delete by name in a recovery path.
    try{await gh.status(n,statusSha,"failure",cleanup?"Preview cleanup failed":"Preview D1 provisioning failed");}
    catch{throw Error("Preview operation failed and failure status was not published",{cause:error});}
    throw error;
  }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    console.log(JSON.stringify(await reconcileAdminPreview(JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH,"utf8")),process.env)));
  }catch(error){
    console.error(error instanceof Error ? error.message : "Admin preview reconciliation failed");
    process.exitCode=1;
  }
}
