import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {reconcileAdminPreview} from "./admin-preview-lifecycle.mjs";
import {github,matchesHead,resolveBuild,stageBuild,stageClient} from "./admin-preview-artifact.mjs";
import {previewOrigin,repository,repositoryId} from "./aletsaf-preview.mjs";
import {legacyPocDatabase} from "../admin/database-policy.mjs";

const account="8887c0e8deee01a8f456a8554e5ed973",zone="2".repeat(32);
const sha="a".repeat(40),next="b".repeat(40),base="f".repeat(40);
const digest="sha256:"+"e".repeat(64),client="prv_"+"p".repeat(22);
const repo={id:repositoryId};
const pr=(number,head=sha)=>({number,state:"open",base:{ref:"main",sha:base,repo},head:{sha:head,ref:"branch-"+number,repo}});
const uuid=n=>"bbbbbbbb-00bb-40bb-80bb-"+String(n).padStart(12,"0");
const cfResult=result=>Response.json({success:true,result});
const missing=code=>Response.json({success:false,errors:[{code}],result:null},{status:404});
const deleted=()=>new Response(null,{status:204});
const deployWorkflow="admin-preview-deploy.yml",cleanupWorkflow="aletsaf-preview.yml";
const env={
  GH_TOKEN:"github",GITHUB_REPOSITORY_ID:String(repositoryId),GITHUB_REF:"refs/heads/main",GITHUB_SHA:base,
  GITHUB_EVENT_NAME:"workflow_run",GITHUB_WORKFLOW_REF:repository+"/.github/workflows/"+deployWorkflow+"@refs/heads/main",
  STAYSUM_PREVIEW_LOCK_PR:"11",STAYSUM_PREVIEW_CF_ACCOUNT_ID:account,STAYSUM_PREVIEW_CF_ZONE_ID:zone,
  STAYSUM_PREVIEW_CF_TOKEN:"cloud",STAYSUM_PREVIEW_OWNERSHIP_KEY:"A".repeat(43),
};
const closeEnv={
  ...env,GITHUB_EVENT_NAME:"pull_request_target",GITHUB_WORKFLOW_REF:repository+"/.github/workflows/"+cleanupWorkflow+"@refs/heads/main",
  ALETSAF_CLEANUP_CONFIRMED:"true",
};

function platform(){
  const prs=new Map([[11,pr(11)],[12,pr(12)]]);
  const dbs=new Map(),workers=new Map(),domains=new Map();
  const mutations=[],statuses=[];
  const control={};
  const fetcher=async(value,init={})=>{
    const url=new URL(value),method=init.method??"GET",body=init.body&&JSON.parse(init.body);
    const path=url.pathname;
    if(path.includes("/pulls/"))return Response.json(prs.get(Number(path.split("/").at(-1))));
    if(path.includes("/statuses/")){
      statuses.push(body);return Response.json({}, {status:201});
    }
    if(path.endsWith("/zones/"+zone))return cfResult({id:zone,name:"schult.dev",status:"active",account:{id:account}});
    if(method!=="GET")mutations.push({method,path,body});
    if(path.endsWith("/workers/routes"))return cfResult(control.routes??[]);
    if(path.includes("/workers/workers/")&&path.includes("/previews/"))return control.legacy?cfResult({}):missing(10025);
    if(path.endsWith("/dns_records"))return cfResult(control.dns??[]);
    const database=/\/d1\/database(?:\/([^/]+))?(\/query)?$/.exec(path);
    if(database){
      const [,id,query]=database;
      if(query){
        const db=dbs.get(id);
        if(body.sql)return cfResult([{success:true,results:[{signature:db.signature}]}]);
        if(body.batch[0].sql.includes("CREATE TABLE staysum_preview_owner"))db.signature=body.batch[1].params[0];
        else if(control.migrate)throw Error("migration failed");
        return cfResult(body.batch.map(()=>({success:true})));
      }
      if(method==="POST"){
        const db={...body,uuid:uuid(dbs.size+1)};
        dbs.set(db.uuid,db);return cfResult(db);
      }
      if(method==="DELETE"){dbs.delete(id);return deleted();}
      return cfResult(id?dbs.get(id):[...dbs.values()].filter(db=>db.name===url.searchParams.get("name")));
    }
    const script=/\/workers\/scripts\/([^/]+)(\/settings|\/domains\/records)?$/.exec(path);
    if(script){
      const [,name,operation]=script;
      if(operation==="/settings")return workers.has(name)?cfResult(workers.get(name)):missing(10007);
      if(operation==="/domains/records"){
        assert.equal(body.override_existing_origin,false);
        assert.equal(body.override_existing_dns_record,false);
        assert.equal(body.override_scope,false);
        const [origin]=body.origins;
        domains.set(origin.hostname,{...origin,service:name,zone_name:"schult.dev",id:(domains.size+1).toString(16).padStart(32,"0")});
        return cfResult([]);
      }
      assert.equal(method,"DELETE");workers.delete(name);return deleted();
    }
    if(path.endsWith("/workers/domains/records")){
      return cfResult([...domains.values()].filter(entry=>entry.hostname===url.searchParams.get("hostname")||entry.service===url.searchParams.get("service")));
    }
    if(path.includes("/workers/domains/records/")){
      for(const [name,entry] of domains)if(path.endsWith("/"+entry.id))domains.delete(name);
      return deleted();
    }
    throw Error("Unexpected request "+method+" "+path);
  };
  const upload=async(_root,config)=>{
    if(control.upload)throw Error("Upload failed");
    assert.equal(config.workersDev,false);
    assert.equal(config.previewUrls,false);
    assert.equal(config.routes,undefined);
    assert.equal(config.env.ADMIN_ENV.value,"preview");
    workers.set(config.name,{bindings:Object.entries(config.env).map(([name,value])=>value.type==="text"?
      {name,type:"plain_text",text:value.value}:{name,...value})});
    if(control.afterUpload)control.afterUpload();
  };
  const deploy=(n=11,head=sha)=>reconcileAdminPreview({}, {...env,STAYSUM_PREVIEW_LOCK_PR:String(n)},fetcher,{
    resolve:async()=>({n,sha:head,recheck:async()=>{
      if(!matchesHead(prs.get(n),{n,sha:head,branch:"branch-"+n}))throw Error("Head changed");
    }}),
    stage:async()=>digest,clientFrom:async()=>client,upload,ready:async()=>{},
  });
  const close=(n=11,confirmed=true)=>{
    const pull_request=prs.get(n);
    pull_request.state="closed";
    return reconcileAdminPreview({action:"closed",number:n,pull_request},{...closeEnv,ALETSAF_CLEANUP_CONFIRMED:String(confirmed)},fetcher);
  };
  return {prs,dbs,workers,domains,mutations,statuses,control,deploy,close,fetcher};
}

test("isolates two PRs, reuses EU D1 on revision and cleans only the closed stack",async()=>{
  const h=platform();
  const a=await h.deploy(),b=await h.deploy(12);
  assert.notEqual(a.database,b.database);
  assert.equal(h.dbs.get(a.database).jurisdiction,"eu");
  h.prs.set(11,pr(11,next));
  assert.equal((await h.deploy(11,next)).database,a.database);
  assert.deepEqual(await h.close(),{pr:11,cloudflareCleaned:true,aletsafOperatorRevocation:false});
  assert.equal(h.workers.has("staysum-admin-preview-pr-11"),false);
  assert.equal(h.workers.has("staysum-admin-preview-pr-12"),true);
  assert.equal(h.dbs.has(b.database),true);
  assert.equal(h.dbs.has(a.database),false);
  assert.equal(h.domains.has(new URL(previewOrigin(12)).hostname),true);
});

test("cleans either partial state and repeated cleanup performs no extra deletes",async()=>{
  const h=platform();
  const a=await h.deploy();
  h.dbs.delete(a.database);
  await h.close();
  assert.equal(h.workers.size,0);
  assert.equal(h.domains.size,0);
  const deletes=h.mutations.filter(call=>call.method==="DELETE").length;
  await h.close();
  assert.equal(h.mutations.filter(call=>call.method==="DELETE").length,deletes);
  const other=platform();
  other.control.upload=true;
  await assert.rejects(other.deploy(),/Upload failed/);
  assert.equal(other.dbs.size,1);
  assert.equal((await other.close(11,false)).aletsafOperatorRevocation,true);
  assert.equal(other.dbs.size,0);
  assert.match(other.statuses.at(-1).description,/revocation unconfirmed/);
});

test("rejects foreign resources, production aliases and forged or extra bindings",async()=>{
  const hostname=new URL(previewOrigin(11)).hostname;
  const h=platform();
  h.control.legacy=true;
  await assert.rejects(h.deploy(),/Legacy named Preview/);
  h.control.legacy=false;
  h.control.routes=[{pattern:"https://*.staysum-admin.schult.dev/some-path/*"}];
  await assert.rejects(h.deploy(),/overlaps the preview hostname/);
  h.control.routes=[];
  h.control.dns=[{name:hostname,type:"CNAME"}];
  await assert.rejects(h.deploy(),/DNS record/);
  assert.equal(h.mutations.length,0);
  delete h.control.dns;
  h.domains.set(hostname,{hostname,service:"staysum-admin",zone_id:zone,id:sha});
  await assert.rejects(h.deploy(),/custom domain/);
  assert.equal(h.mutations.length,0);
  h.domains.clear();
  const a=await h.deploy();
  const bindings=h.workers.get("staysum-admin-preview-pr-11").bindings;
  bindings.push({name:"PRODUCTION_SERVICE",type:"service",service:"staysum-admin"});
  await assert.rejects(h.close(),/bindings not verified/);
  bindings.pop();
  bindings.find(binding=>binding.name==="TRAINING").id=legacyPocDatabase;
  await assert.rejects(h.close(),/bindings not verified/);
  assert.equal(h.dbs.has(a.database),true);
  assert.equal(h.mutations.some(call=>call.method==="DELETE"),false);
});

test("refuses an unowned database and retries an interrupted migration safely",async()=>{
  const h=platform();
  h.control.migrate=true;
  await assert.rejects(h.deploy(),/migration failed/);
  h.control.migrate=false;
  assert.equal((await h.deploy()).database,uuid(1));
  h.dbs.get(uuid(1)).signature="forged";
  await assert.rejects(h.close(),/ownership not verified/);
  assert.equal(h.mutations.some(call=>call.method==="DELETE"),false);
});

test("a head change after upload cannot attach a domain or publish readiness",async()=>{
  const h=platform();
  h.control.afterUpload=()=>h.prs.set(11,pr(11,next));
  await assert.rejects(h.deploy(),/Head changed/);
  assert.equal(h.domains.size,0);
  assert.equal(h.statuses.some(status=>status.state==="success"),false);
  h.control.afterUpload=undefined;
  assert.equal((await h.deploy(11,next)).database,uuid(1));
});

test("retarget signal is checked and reopened eligible PRs skip cleanup",async()=>{
  const h=platform();
  await h.deploy();
  const signal={action:"completed",workflow_run:{
    id:45,run_attempt:1,workflow_id:42,path:".github/workflows/admin-preview-revoke.yml",
    display_title:"StaySum admin revoke #11",event:"pull_request_target",conclusion:"success",head_repository:repo,
  }};
  let didSignal=false;
  const fetcher=async(value,init)=>{
    if(value.includes("/actions/workflows/"))return Response.json({id:42});
    if(value.endsWith("/jobs"))return Response.json({jobs:didSignal?[{name:"signal",conclusion:"success"}]:[]});
    return h.fetcher(value,init);
  };
  const runEnv={...closeEnv,GITHUB_EVENT_NAME:"workflow_run"};
  await assert.rejects(reconcileAdminPreview(signal,runEnv,fetcher),/signal did not run/);
  didSignal=true;
  assert.deepEqual(await reconcileAdminPreview(signal,runEnv,fetcher),{skipped:true});
  h.prs.get(11).base.ref="elsewhere";
  assert.deepEqual(await reconcileAdminPreview(signal,runEnv,fetcher),{pr:11,cloudflareCleaned:true,aletsafOperatorRevocation:true});
});

const run=(file="ci.yml",event="pull_request")=>({
  id:31,workflow_id:41,run_attempt:1,path:".github/workflows/"+file,event,
  head_sha:sha,head_branch:"branch-11",repository:repo,head_repository:repo,status:"completed",conclusion:"success",
  pull_requests:[pr(11)],
});
const trigger={action:"completed",workflow_run:run()};
const target={n:11,sha,branch:"branch-11",run:run(),recheck:async()=>{}};

test("admission checks server-side run, current PR and unchanged Quality workflow",async()=>{
  const file=await readFile(new URL("../.github/workflows/ci.yml",import.meta.url));
  const blob=createHash("sha1").update("blob "+file.length+"\0").update(file).digest("hex");
  let source=run(),live=pr(11),workflowBlob=blob;
  const fetcher=async value=>{
    const path=new URL(value).pathname;
    if(path.endsWith("/actions/workflows/ci.yml"))return Response.json({id:41});
    if(path.endsWith("/runs/31"))return Response.json(source);
    if(path.endsWith("/pulls/11"))return Response.json(live);
    if(path.endsWith("/contents/.github/workflows/ci.yml"))return Response.json({sha:workflowBlob});
    throw Error(path);
  };
  const admit=()=>resolveBuild(trigger,env,github(fetcher,"token"));
  assert.equal((await admit()).n,11);
  source={...run(),head_repository:{id:3}};
  await assert.rejects(admit(),/source run/);
  source={...run(),run_attempt:2};
  await assert.rejects(admit(),/attempt changed/);
  source=run();
  live=pr(11,next);
  await assert.rejects(admit(),/stale/);
  live=pr(11);
  workflowBlob="changed";
  await assert.rejects(admit(),/Unreviewed Quality/);
});

async function zip(root,files){
  const archive=join(root,"test.zip");
  execFileSync("/usr/bin/python3",["-I","-c",`
import json, stat, sys, warnings, zipfile
warnings.filterwarnings("ignore", message="Duplicate name")
with zipfile.ZipFile(sys.argv[1], "w") as archive:
    for name, value, symlink in json.loads(sys.argv[2]):
        item = zipfile.ZipInfo(name)
        if symlink:
            item.create_system = 3
            item.external_attr = (stat.S_IFLNK | 0o777) << 16
        archive.writestr(item, value)
`,archive,JSON.stringify(files)]);
  return readFile(archive);
}

function githubArtifact(bytes,{name="admin-preview-31-1-11-"+sha,badDigest=false,host="artifacts.blob.core.windows.net",sourceRun=31}={}){
  return github(async(value,init)=>{
    const url=new URL(value);
    if(url.pathname.endsWith("/workflows/aletsaf-preview.yml"))return Response.json({id:41});
    if(url.pathname.endsWith("/workflows/41/runs"))return Response.json({workflow_runs:[run("aletsaf-preview.yml","pull_request_target")]});
    if(url.pathname.endsWith("/artifacts"))return Response.json({total_count:1,artifacts:[{
      id:81,name,expired:false,size_in_bytes:bytes.length,digest:badDigest?digest:"sha256:"+createHash("sha256").update(bytes).digest("hex"),
      workflow_run:{id:sourceRun,repository_id:repositoryId,head_repository_id:repositoryId,head_branch:target.branch,head_sha:sha},
    }]});
    if(url.pathname.endsWith("/artifacts/81/zip"))return new Response(null,{status:302,headers:{location:"https://"+host+"/zip"}});
    if(url.hostname===host){
      assert.equal(init.headers,undefined);
      return new Response(bytes);
    }
    throw Error(url.pathname);
  },"token");
}

test("verifies the selected run and SHA-256, extracts regular files without executing them",async()=>{
  const root=await mkdtemp(join(tmpdir(),"staysum-artifact-test-"));
  try{
    const code='throw new Error("this module must never run at deployment")';
    const files=[["bundle/index.js",code,false],["assets/assets/entry.js","asset",false]];
    let bytes=await zip(root,files);
    const unpacked=join(root,"accepted");
    assert.match(await stageBuild(githubArtifact(bytes),target,unpacked),/^sha256:/);
    assert.equal(await readFile(join(unpacked,"bundle/index.js"),"utf8"),code);
    await assert.rejects(stageBuild(githubArtifact(bytes,{badDigest:true}),target,join(root,"bad")),/integrity/);
    await assert.rejects(stageBuild(githubArtifact(bytes,{sourceRun:32}),target,join(root,"foreign")),/identity/);
    await assert.rejects(stageBuild(githubArtifact(bytes,{host:"outside.example"}),target,join(root,"host")),/download host/);
    for(const entry of [
      ["bundle/../../outside.js","unsafe",false],
      ["bundle/assets/symlink.js","/etc/passwd",true],
      ["worker.config.json",'{"name":"staysum-admin"}',false],
      ["bundle/index.js","duplicate",false],
    ]){
      bytes=await zip(root,[...files,entry]);
      await assert.rejects(stageBuild(githubArtifact(bytes),target,join(root,"rejected")),/Rejected preview archive/);
    }
  }finally{await rm(root,{recursive:true,force:true});}
});

test("accepts only the trusted Aletsaf workflow run artifact for the exact PR head",async()=>{
  const root=await mkdtemp(join(tmpdir(),"staysum-client-test-"));
  try{
    const name="admin-client-31-1-11-"+sha;
    const good=await zip(root,[["client.json",JSON.stringify({client,sha,pr:11}),false]]);
    assert.equal(await stageClient(githubArtifact(good,{name}),target,join(root,"good")),client);
    const stale=await zip(root,[["client.json",JSON.stringify({client,sha:next,pr:11}),false]]);
    await assert.rejects(stageClient(githubArtifact(stale,{name}),target,join(root,"stale")),/trusted Aletsaf handoff/);
    await assert.rejects(stageClient(githubArtifact(good,{name,sourceRun:32}),target,join(root,"other-run")),/artifact identity/);
  }finally{await rm(root,{recursive:true,force:true});}
});
