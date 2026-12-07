import {createHmac} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {databaseId,legacyPocDatabase,productionDatabase} from "../admin/database-policy.mjs";
import {assertRepo,ghBase,previewName,previewOrigin,repository,repositoryId,request,safeClient,safeSha} from "./aletsaf-preview.mjs";
import {github,positiveId,resolveBuild,stageBuild,stageClient} from "./admin-preview-artifact.mjs";

const workflow=repository+"/.github/workflows/aletsaf-preview.yml@refs/heads/main";
const signalFile="admin-preview-revoke.yml";
const migrationFiles=["0001_quarantine.sql","0002_admin_auth.sql"];
const migrations=()=>Promise.all(migrationFiles.map(file=>readFile(new URL("../feedback-worker/migrations/"+file,import.meta.url),"utf8")));
const markerTable="staysum_preview_owner";
const cfId=value=>typeof value==="string"&&/^[a-f0-9]{32}$/.test(value);

const accountId="8887c0e8deee01a8f456a8554e5ed973";
const zoneName="schult.dev";
const legacyWorkerId="6c6264dbc96b4035b22ee87520b75542";
const isolatedDatabase=id=>typeof id==="string"&&databaseId.test(id)&&id!==legacyPocDatabase&&id!==productionDatabase;
const statusContext=n=>"staysum-admin/preview/"+previewName(n);

async function status(gh,n,sha,state,description){
  const response=await request(gh.fetcher,ghBase+"/statuses/"+sha,{
    method:"POST",headers:{...gh.headers,"Content-Type":"application/json"},
    body:JSON.stringify({state,description,context:statusContext(n),target_url:previewOrigin(n)}),
  });
  if(!response.ok)throw Error("Publish Admin preview status failed (HTTP "+response.status+")");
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
      event.action!=="closed")throw Error("Invalid preview PR event");
    return n;
  }
  if(env.GITHUB_EVENT_NAME==="workflow_run"){
    const run=event.workflow_run;
    const configured=await gh.get("/actions/workflows/"+signalFile,"Verify cleanup workflow");
    const number=/^StaySum admin revoke #([1-9][0-9]*)$/.exec(run?.display_title??"")?.[1];
    if(event.action!=="completed"||!number||!positiveId(configured.id)||run.workflow_id!==configured.id||
      run.path!==".github/workflows/"+signalFile||run.event!=="pull_request_target"||
      run.conclusion!=="success"||run.head_repository?.id!==repositoryId||!positiveId(run.id)||!positiveId(run.run_attempt))throw Error("Invalid preview cleanup signal");
    const jobs=await gh.get("/actions/runs/"+run.id+"/attempts/"+run.run_attempt+"/jobs","Verify cleanup signal job");
    if(!Array.isArray(jobs.jobs)||!jobs.jobs.some(job=>job.name==="signal"&&job.conclusion==="success")){
      throw Error("Preview cleanup signal did not run");
    }
    const n=Number(number);
    previewName(n);
    return n;
  }
  throw Error("Unexpected trusted preview event");
}

async function cloudflare(env,fetcher){
  const account=env.STAYSUM_PREVIEW_CF_ACCOUNT_ID,zone=env.STAYSUM_PREVIEW_CF_ZONE_ID,token=env.STAYSUM_PREVIEW_CF_TOKEN;
  const secret=env.STAYSUM_PREVIEW_OWNERSHIP_KEY;
  if(account!==accountId||!cfId(zone)||!token||!secret||!/^[A-Za-z0-9_-]{43}$/.test(secret)){
    throw Error("Missing or unexpected Admin preview credentials");
  }
  const headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
  async function api(path,method="GET",body,missingCode){
    const base="https://api.cloudflare.com/client/v4";
    const response=await request(fetcher,base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
    if(method==="DELETE"&&response.status===204)return null;
    const envelope=await response.json().catch(()=>null);
    if(response.status===404&&missingCode&&envelope?.success===false&&envelope.errors?.length===1&&envelope.errors[0].code===missingCode)return null;
    if(!response.ok||envelope?.success!==true)throw Error("Cloudflare "+method+" failed (HTTP "+response.status+")");
    return envelope;
  }
  const {result}=await api("/zones/"+zone);
  if(result?.id!==zone||result.name!==zoneName||result.status!=="active"||result.account?.id!==account){
    throw Error("Unexpected preview routing zone");
  }
  const owner=(kind,n,...data)=>createHmac("sha256",Buffer.from(secret,"base64url"))
    .update(JSON.stringify(["staysum-admin-preview-v2",repositoryId,account,zone,kind,n,...data])).digest("base64url");
  return {api:(path,...args)=>api("/accounts/"+account+path,...args),zoneApi:(path,...args)=>api("/zones/"+zone+path,...args),account,zone,token,owner};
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
  const signature=id=>cf.owner("database",n,id);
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
    remove:id=>cf.api(path(id),"DELETE"),
  };
}

function previewOperations(cf,n){
  const name="staysum-admin-preview-"+previewName(n),origin=previewOrigin(n),hostname=new URL(origin).hostname;
  const script="/workers/scripts/"+name,domains="/workers/domains/records";
  const configBindings=(database,client,sha,digest)=>({
    ADMIN_ENABLED:"true",ADMIN_ENV:"preview",ADMIN_ORIGIN:origin,ALETSAF_CLIENT_ID:client,
    ADMIN_PREVIEW_SHA:sha,ADMIN_PREVIEW_ARTIFACT:digest,
    ADMIN_PREVIEW_OWNER:cf.owner("worker",n,name,origin,database,client,sha,digest),
  });

  async function worker(){
    const response=await cf.api(script+"/settings","GET",undefined,10007);
    if(!response)return null;
    const entries=response.result?.bindings;
    if(!Array.isArray(entries))throw Error("Missing Preview Worker bindings");
    const actual=new Map(entries.map(binding=>[binding.name,binding]));
    const text=key=>actual.get(key)?.type==="plain_text"?actual.get(key).text:undefined;
    const database=actual.get("TRAINING")?.id;
    const client=text("ALETSAF_CLIENT_ID"),sha=text("ADMIN_PREVIEW_SHA"),digest=text("ADMIN_PREVIEW_ARTIFACT");
    const expected=configBindings(database,client,sha,digest);
    if(!isolatedDatabase(database)||actual.get("TRAINING").type!=="d1"||!safeClient(client)||!safeSha(sha)||
      !/^sha256:[a-f0-9]{64}$/.test(digest??"")||entries.length!==Object.keys(expected).length+1||
      Object.entries(expected).some(([key,value])=>text(key)!==value))throw Error("Preview Worker ownership or bindings not verified");
    return {database,client,sha,digest};
  }

  async function domain(){
    let exact;
    for(const filter of [{hostname},{service:name}]){
      const {result,result_info}=await cf.api(domains+"?"+new URLSearchParams(filter));
      if(!Array.isArray(result)||result.length>1||result_info?.total_count>result.length)throw Error("Ambiguous preview custom domain");
      const [entry]=result;
      if(entry&&(!/^[a-f0-9]{32,64}$/.test(entry.id)||entry.hostname!==hostname||entry.service!==name||
        entry.zone_id!==cf.zone||entry.zone_name!==zoneName||entry.enabled!==true||entry.previews_enabled!==false)){
        throw Error("Unexpected preview custom domain");
      }
      if(filter.hostname)exact=entry;
      else if(exact?.id!==entry?.id)throw Error("Inconsistent preview custom domain");
    }
    return exact;
  }

  async function verifyRouting(){
    const legacy=await cf.api("/workers/workers/"+legacyWorkerId+"/previews/"+previewName(n),"GET",undefined,10025);
    if(legacy)throw Error("Legacy named Preview still occupies the origin");
    const {result,result_info}=await cf.zoneApi("/workers/routes");
    if(!Array.isArray(result)||result_info?.total_count>result.length)throw Error("Incomplete Workers route inventory");
    for(const entry of result){
      if(typeof entry.pattern!=="string")throw Error("Invalid Workers route inventory");
      const host=entry.pattern.replace(/^https?:\/\//i,"").split("/")[0].toLowerCase();
      if(!/^[a-z0-9.*-]+$/.test(host))throw Error("Invalid Workers route hostname");
      const pattern=host.replaceAll(".", "\\.").replaceAll("*",".*");
      if(new RegExp("^"+pattern+"$").test(hostname))throw Error("A Workers route overlaps the preview hostname");
    }
  }

  async function verifyFreeDns(){
    const {result}=await cf.zoneApi("/dns_records?name.exact="+hostname);
    if(!Array.isArray(result)||result.length)throw Error("Exact preview hostname already has a DNS record");
  }

  return {
    worker,domain,verifyFreeDns,verifyRouting,
    async attach(recheck){
      await verifyRouting();
      if(await domain())return;
      await verifyFreeDns();
      await recheck();
      // cf deploy's non-interactive custom-domain path opts into overrides.
      // Keep that path out of the config and attach our one origin explicitly.
      await cf.api(script+"/domains/records","PUT",{
        origins:[{hostname,zone_id:cf.zone,enabled:true,previews_enabled:false}],
        override_scope:false,override_existing_origin:false,override_existing_dns_record:false,
      });
    },
    removeDomain:id=>cf.api(domains+"/"+id,"DELETE"),
    removeWorker:()=>cf.api(script,"DELETE"),
    config:(database,client,sha,digest)=>({
      name,compatibilityDate:"2026-11-15",compatibilityFlags:["nodejs_compat"],assets:{runWorkerFirst:true},
      logpush:false,observability:{enabled:false},workersDev:false,previewUrls:false,
      env:{TRAINING:{type:"d1",id:database},
        ...Object.fromEntries(Object.entries(configBindings(database,client,sha,digest)).map(([key,value])=>[key,{type:"text",value}]))},
    }),
  };
}

export async function uploadPreview(root,config,cf,dryRun=false){
  const output=join(root,".cloudflare/output/v1"),worker=join(output,"workers/default");
  // Only rename the checked, regular payload directories. Construct the
  // entire Build Output envelope and module inventory from trusted policy.
  const bundle=join(worker,"bundle");
  const modules={"index.js":{type:"esm"},...Object.fromEntries((await readdir(join(bundle,"assets"))).map(file=>["assets/"+file,{type:"esm"}]))};
  await writeFile(join(output,"config.json"),JSON.stringify({buildContext:{isPreview:false,mode:"production"}}),{flag:"wx"});
  await writeFile(join(worker,"worker.config.json"),JSON.stringify({
    ...config,manifest:{type:"complete",mainModule:"index.js",modules},
  }),{flag:"wx"});
  const cli=fileURLToPath(new URL("../node_modules/.bin/cf",import.meta.url));
  execFileSync(process.execPath,[cli,"deploy","--prebuilt","--no-provision",...(dryRun?["--dry-run"]:[])],{
    cwd:root,timeout:180_000,stdio:dryRun?"inherit":"ignore",
    env:{PATH:"/usr/bin:/bin",CI:"true",
      ...(!dryRun&&{CLOUDFLARE_API_TOKEN:cf.token,CLOUDFLARE_ACCOUNT_ID:cf.account}),
      CLOUDFLARE_DEPENDENCIES_INSTRUMENTATION:"false",CLOUDFLARE_SEND_METRICS:"false"},
  });
}

async function readiness(fetcher,n,recheck){
  for(let i=0;i<24;i++){
    await recheck();
    const response=await fetcher(previewOrigin(n),{redirect:"manual",signal:AbortSignal.timeout(5000)}).catch(()=>null);
    await response?.body?.cancel();
    if(response?.status===200)return;
    if(response&&response.status<500)break;
    await new Promise(resolve=>setTimeout(resolve,5000));
  }
  throw Error("Admin preview HTTPS readiness failed");
}

export async function reconcileAdminPreview(event,env,fetcher=fetch,{
  upload=uploadPreview,ready=readiness,resolve=resolveBuild,stage=stageBuild,clientFrom=stageClient,
}={}){
  const gh=github(fetcher,env.GH_TOKEN);
  const deploy=env.GITHUB_WORKFLOW_REF===repository+"/.github/workflows/admin-preview-deploy.yml@refs/heads/main";
  const target=deploy?await resolve(event,env,gh):null;
  const n=target?.n??await eventIdentity(event,env,gh);
  if(deploy&&env.STAYSUM_PREVIEW_LOCK_PR!==String(n))throw Error("Preview lock does not match PR");
  const current=async()=>{
    const pr=await gh.get("/pulls/"+n,"Read current preview PR");
    assertRepo(pr);
    if(pr.number!==n||!safeSha(pr.head.sha))throw Error("Invalid current preview PR");
    return pr;
  };
  const initial=await current();
  const closed=pr=>pr.state==="closed"||pr.state==="open"&&pr.base.ref!=="main";
  if(!deploy&&!closed(initial))return {skipped:true};
  const recheck=target?.recheck??(async()=>{
    const pr=await current();
    if(!closed(pr)||pr.head.sha!==initial.head.sha)throw Error("Preview PR changed during cleanup");
  });
  const sha=target?.sha??initial.head.sha;
  await recheck();
  await status(gh,n,sha,deploy?"pending":"failure",deploy?"Validating tested Admin preview":"Preview withdrawn");
  try{
    if(!deploy){
      const cf=await cloudflare(env,fetcher);
      const db=databaseOperations(cf,n),preview=previewOperations(cf,n);
      const id=await db.lookup(),worker=await preview.worker(),domain=await preview.domain();
      if(id)await db.owned(id);
      if(domain&&!worker||id&&worker&&worker.database!==id)throw Error("Inconsistent Preview resource ownership");
      if(domain){
        await recheck();
        await preview.removeDomain(domain.id);
      }
      if(await preview.domain())throw Error("Preview domain still exists after cleanup");
      if(worker){
        await recheck();
        await preview.removeWorker();
      }
      if(await preview.worker())throw Error("Preview Worker still exists after cleanup");
      if(id){
        await db.owned(id);
        await recheck();
        await db.remove(id);
      }
      if(await db.lookup())throw Error("Preview D1 still exists after cleanup");
      const aletsafOperatorRevocation=initial.base.ref!=="main"||env.ALETSAF_CLEANUP_CONFIRMED!=="true";
      if(aletsafOperatorRevocation)await status(gh,n,sha,"failure","Cloudflare cleaned; Aletsaf revocation unconfirmed");
      return {pr:n,cloudflareCleaned:true,aletsafOperatorRevocation};
    }

    const root=await mkdtemp(join(tmpdir(),"staysum-admin-preview-"));
    try{
      const payload=join(root,".cloudflare/output/v1/workers/default");
      await mkdir(join(payload,".."),{recursive:true});
      const digest=await stage(gh,target,payload);
      const client=await clientFrom(gh,target,join(root,"client"));
      const cf=await cloudflare(env,fetcher);
      const db=databaseOperations(cf,n),preview=previewOperations(cf,n);
      let id=await db.lookup();
      const worker=await preview.worker(),domain=await preview.domain();
      if(domain&&!worker||id&&worker&&worker.database!==id)throw Error("Inconsistent Preview resource ownership");
      await preview.verifyRouting();
      if(!domain)await preview.verifyFreeDns();
      if(!id){
        await recheck();
        id=await db.create();
      }
      await db.owned(id);
      await recheck();
      await db.migrate(id);
      await recheck();
      await upload(root,preview.config(id,client,sha,digest),cf);
      const deployed=await preview.worker();
      if(deployed?.database!==id||deployed.sha!==sha||deployed.client!==client||deployed.digest!==digest)throw Error("Unexpected deployed Preview identity");
      await preview.attach(recheck);
      if(!await preview.domain())throw Error("Preview custom domain not verified");
      await ready(fetcher,n,recheck);
      await recheck();
      await status(gh,n,sha,"success","Tested Admin preview ready");
      return {pr:n,sha,database:id,digest};
    }finally{
      await rm(root,{recursive:true,force:true});
    }
  }catch(error){
    try{await status(gh,n,sha,"failure",deploy?"Admin preview deployment failed":"Admin preview cleanup failed");}
    catch{throw Error("Preview operation failed and failure status was not published",{cause:error});}
    throw error;
  }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    console.log(JSON.stringify(await reconcileAdminPreview(JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH,"utf8")),process.env)));
  }catch(error){
    console.error(error instanceof Error?error.message:"Admin preview reconciliation failed");
    process.exitCode=1;
  }
}
