import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {test} from "node:test";
import {reconcileAdminPreview} from "./admin-preview-lifecycle.mjs";
import {compactDatabase,d1Context,handoffPayload,resolveAdminPreview} from "./admin-preview-handoff.mjs";
import {previewOrigin,repositoryId,statusContext} from "./aletsaf-preview.mjs";

const sha="a".repeat(40),nextSha="b".repeat(40);
const worker="f".repeat(32),account="e".repeat(32);
const keys=generateKeyPairSync("ed25519");
const publicKey=keys.publicKey.export({type:"spki",format:"pem"});
const resolve=(sha,branch,options)=>resolveAdminPreview(sha,branch,{account,publicKey,...options});
const reconcile=(event,env,fetcher,waitOptions)=>reconcileAdminPreview(event,{
  STAYSUM_PREVIEW_EXPECTED_CLIENT_ID:client(event.number),...env,
},fetcher,waitOptions);
const client=n=>"prv_"+String(n).padStart(22,"x");
const database=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const pr=(n,head=sha)=>({number:n,state:"open",head:{repo:{id:repositoryId},sha:head,ref:"feat/test-"+n},base:{repo:{id:repositoryId},ref:"main"}});
const env={
  GH_TOKEN:"synthetic-github",GITHUB_REPOSITORY_ID:String(repositoryId),GITHUB_REF:"refs/heads/main",
  GITHUB_EVENT_NAME:"pull_request_target",GITHUB_WORKFLOW_REF:"Schubidu/StaySum/.github/workflows/aletsaf-preview.yml@refs/heads/main",
  STAYSUM_PREVIEW_CF_ACCOUNT_ID:account,STAYSUM_PREVIEW_CF_WORKER_ID:worker,
  STAYSUM_PREVIEW_CF_TOKEN:"synthetic-cloudflare",
  STAYSUM_PREVIEW_HANDOFF_PRIVATE_KEY:keys.privateKey.export({type:"pkcs8",format:"pem"}),
};
const event=(pull,action="opened")=>({number:pull.number,action,pull_request:structuredClone(pull)});
const auth=(n,id=n+100)=>({id,context:statusContext(n),state:"success",description:"client_id="+client(n),creator:{login:"github-actions[bot]"},target_url:previewOrigin(n)});

function harness(){
  const pulls=new Map([[11,pr(11)],[12,pr(12)]]);
  const statuses=new Map([[sha,[auth(11),auth(12)]]]);
  const dbs=new Map(),calls=[],aliases=new Map();
  function deploy(n,revision,database){
    const status=statuses.get(revision).find(s=>s.context===d1Context(n)&&s.state==="success");
    aliases.set("pr-"+n,{
      id:String(n).padStart(32,"0"),
      origin:previewOrigin(n),
      deployments:[{env:{
        ADMIN_PREVIEW_PROVENANCE:{type:"plain_text",text:revision+":"+status.description},
        ADMIN_ENV:{type:"plain_text",text:"preview"},
        ADMIN_ORIGIN:{type:"plain_text",text:previewOrigin(n)},
        ALETSAF_CLIENT_ID:{type:"plain_text",text:client(n)},
        TRAINING:{type:"d1",database_id:database},
      }}],
    });
  }
  const control={failMigration:false,builds:[],afterMigration:undefined,signalRan:true};
  let creations=0;
  const envelope=(result,result_info)=>Response.json({success:true,result,result_info});
  const missing=()=>new Response(null,{status:404});
  const fetcher=async(url,init)=>{
    const u=new URL(url),method=init.method??"GET",path=u.pathname;
    const body=init.body&&JSON.parse(init.body);
    calls.push({origin:u.origin,path,method,body});
    assert.equal(init.redirect,"error");
    if(u.hostname==="api.github.com"){
      const endpoint=path.replace("/repos/Schubidu/StaySum","");
      if(endpoint==="/pulls"){
        const branch=u.searchParams.get("head").split(":")[1];
        return Response.json([...pulls.values()].filter(p=>p.head.ref===branch&&p.state==="open"&&p.base.ref==="main"));
      }
      if(endpoint.startsWith("/pulls/"))return Response.json(pulls.get(Number(endpoint.split("/").at(-1))));
      if(endpoint.endsWith("/statuses"))return Response.json(statuses.get(endpoint.split("/")[2])??[]);
      if(endpoint.startsWith("/statuses/")){
        assert.ok(body.description.length<=140);
        const revision=endpoint.split("/").at(-1);
        statuses.set(revision,[{...body,creator:{login:"github-actions[bot]"}},...(statuses.get(revision)??[])]);
        return Response.json({});
      }
      if(endpoint.startsWith("/actions/workflows/"))return Response.json({id:42});
      if(endpoint.endsWith("/jobs"))return Response.json({jobs:[{name:"signal",conclusion:control.signalRan?"success":"skipped"}]});
      throw Error("Unexpected GitHub request");
    }
    assert.equal(init.headers.Authorization,"Bearer synthetic-cloudflare");
    assert.equal(u.origin,"https://api.cloudflare.com");
    const route=path.replace("/client/v4/accounts/"+account,"");
    if(route==="/workers/workers/"+worker)return envelope({id:worker,name:"staysum-admin"});
    if(route==="/builds/workers/"+worker+"/builds")return envelope(control.builds,{total_pages:1});
    if(route.startsWith("/workers/workers/"+worker+"/previews/")){
      const [reference,inventory]=route.split("/previews/")[1].split("/");
      const entry=[...aliases.entries()].find(([name,preview])=>name===reference||preview.id===reference);
      if(!entry)return Response.json({success:false,errors:[{code:10025}]},{status:404});
      const [name,preview]=entry;
      if(method==="DELETE"){aliases.delete(name);return envelope(null);}
      if(inventory==="deployments")return envelope(preview.deployments,{total_count:preview.deployments.length});
      return envelope({id:preview.id,name,slug:name,urls:[preview.origin]});
    }
    if(route==="/d1/database"&&method==="GET"){
      return envelope([...dbs.values()].filter(db=>db.name===u.searchParams.get("name")));
    }
    if(route==="/d1/database"&&method==="POST"){
      assert.equal(body.jurisdiction,"eu");
      const uuid=database(++creations);
      const db={name:body.name,uuid,jurisdiction:"eu",rows:[]};
      dbs.set(uuid,db);
      return envelope(db);
    }
    const match=/^\/d1\/database\/([^/]+)(\/query)?$/.exec(route);
    const db=match&&dbs.get(match[1]);
    if(!db)return missing();
    if(method==="DELETE"){dbs.delete(db.uuid);return envelope(null);}
    if(!match[2])return envelope(db);
    if(body.sql==="SELECT signature FROM staysum_preview_owner"){
      return envelope([{success:true,results:db.marker?[{signature:db.marker}]:[]}]);
    }
    if(body.batch[0].sql.startsWith("CREATE TABLE staysum_preview_owner")){
      db.marker=body.batch[1].params[0];
      return envelope([{success:true},{success:true}]);
    }
    assert.match(body.batch[0].sql,/CREATE TABLE IF NOT EXISTS training_quarantine/);
    assert.ok(body.batch.some(item=>item.sql.includes("CREATE TABLE IF NOT EXISTS admin_sessions")));
    if(control.failMigration)return envelope([{success:false}]);
    db.migrated=true;
    control.afterMigration?.();
    return envelope([{success:true}]);
  };
  return {pulls,statuses,dbs,calls,aliases,deploy,control,fetcher,creations:()=>creations};
}

test("isolates two concurrent PRs, preserves one PR's D1 on a new head and cleans only the closed PR",async()=>{
  const h=harness();
  const results=await Promise.all([11,12].map(n=>reconcile(event(h.pulls.get(n)),env,h.fetcher)));
  assert.notEqual(results[0].database,results[1].database);
  for(const result of results){
    const resolved=await resolve(sha,pr(result.pr).head.ref,{fetcher:h.fetcher,attempts:1});
    assert.equal(resolved.database,result.database);
    assert.equal(resolved.clientId,client(result.pr));
    assert.equal(resolved.origin,previewOrigin(result.pr));
    assert.equal(h.dbs.get(result.database).migrated,true);
    h.deploy(result.pr,sha,result.database);
  }
  h.dbs.get(results[0].database).rows.push("synthetic-isolation");
  assert.deepEqual(h.dbs.get(results[1].database).rows,[]);

  const changed=pr(11,nextSha);
  h.pulls.set(11,changed);
  h.statuses.set(nextSha,[auth(11,210)]);
  assert.equal((await reconcile(event(changed,"synchronize"),env,h.fetcher)).database,results[0].database);
  assert.equal(h.creations(),2);
  await assert.rejects(resolve(sha,changed.head.ref,{fetcher:h.fetcher,attempts:1}),/unique open/);
  changed.state="closed";
  await reconcile(event(changed,"closed"),env,h.fetcher);
  await reconcile(event(changed,"closed"),env,h.fetcher);
  assert.equal(h.dbs.has(results[0].database),false);
  assert.equal(h.aliases.has("pr-11"),false);
  assert.equal(h.aliases.has("pr-12"),true);
  assert.equal(h.dbs.has(results[1].database),true);
});

test("retries migration on owned D1 and rejects an unowned database",async()=>{
  const h=harness();
  const input=event(h.pulls.get(11));
  h.control.failMigration=true;
  await assert.rejects(reconcile(input,env,h.fetcher),/query failed/);
  await assert.rejects(resolve(sha,pr(11).head.ref,{fetcher:h.fetcher,attempts:1}),/handoff rejected/);
  h.control.failMigration=false;
  await reconcile(input,env,h.fetcher);
  assert.equal(h.creations(),1);
  h.dbs.get(database(1)).marker="tampered";
  await assert.rejects(reconcile(input,env,h.fetcher),/ownership not verified/);
  h.pulls.get(11).state="closed";
  await assert.rejects(reconcile(event(h.pulls.get(11),"closed"),env,h.fetcher),/ownership not verified/);
  assert.equal(h.calls.some(c=>c.method==="DELETE"),false);
});

test("rejects stale inputs, fork identities and production credentials before Cloudflare calls",async()=>{
  const h=harness();
  assert.deepEqual(await reconcile(event(pr(11,nextSha)),env,h.fetcher),{skipped:true});
  const fork=pr(11);fork.head.repo.id=123;
  await assert.rejects(reconcile(event(fork),env,h.fetcher),/Unexpected PR repository/);
  await assert.rejects(reconcile(event(pr(11)),{
    ...env,STAYSUM_PREVIEW_CF_ACCOUNT_ID:"8887c0e8deee01a8f456a8554e5ed973",
  },h.fetcher),/isolated preview account/);
  assert.equal(h.calls.some(c=>c.origin==="https://api.cloudflare.com"),false);
});

test("never publishes success when the head changes during migration",async()=>{
  const h=harness();
  h.control.afterMigration=()=>h.pulls.set(11,pr(11,nextSha));
  await assert.rejects(reconcile(event(pr(11)),env,h.fetcher),/changed during reconciliation/);
  const latest=h.statuses.get(sha).find(s=>s.context===d1Context(11));
  assert.equal(latest.state,"failure");
});

test("retarget cleanup validates the signal, live PR and native build state",async()=>{
  const h=harness();
  const {database:id}=await reconcile(event(pr(11)),env,h.fetcher);
  h.deploy(11,sha,id);
  const signal={action:"completed",workflow_run:{
    id:45,run_attempt:1,workflow_id:42,path:".github/workflows/admin-preview-revoke.yml",
    display_title:"StaySum admin revoke #11",event:"pull_request_target",conclusion:"success",head_repository:{id:repositoryId},
  }};
  const runEnv={...env,GITHUB_EVENT_NAME:"workflow_run"};
  h.control.signalRan=false;
  await assert.rejects(reconcile(signal,runEnv,h.fetcher),/did not run/);
  h.control.signalRan=true;
  assert.deepEqual(await reconcile(signal,runEnv,h.fetcher),{skipped:true});
  h.pulls.get(11).base.ref="elsewhere";
  h.dbs.delete(id);
  h.control.builds=[{status:"running",build_trigger_metadata:{branch:pr(11).head.ref}}];
  await assert.rejects(reconcile(signal,runEnv,h.fetcher,{attempts:1}),/build still active/);
  assert.equal(h.calls.some(c=>c.method==="DELETE"),false);
  const pause=async()=>{h.control.builds[0].status="stopped";};
  assert.deepEqual(await reconcile(signal,runEnv,h.fetcher,{attempts:2,pause}),{pr:11,cleaned:true,aletsafOperatorRevocation:true});
});

test("waits for the newest correlated statuses and rejects forged or terminal handoffs",async()=>{
  const h=harness();
  const signature=sign(null,Buffer.from(handoffPayload(account,11,sha,database(1),client(11),111)),keys.privateKey).toString("base64url");
  const description=id=>[compactDatabase(id),111,signature].join(".");
  const success={context:d1Context(11),state:"success",description:description(database(1)),
    creator:{login:"github-actions[bot]"},target_url:previewOrigin(11)};
  const list=h.statuses.get(sha);
  list.unshift({...success,description:success.description.replace(".111.",".999.")});
  const resolved=await resolve(sha,pr(11).head.ref,{fetcher:h.fetcher,attempts:2,pause:async()=>list.unshift(success)});
  assert.equal(resolved.database,database(1));
  for(const invalid of [
    {...success,state:"failure"},
    {...success,creator:{login:"untrusted"}},
    {...success,target_url:previewOrigin(12)},
    {...success,description:description("e064a6bf-8f2f-43e5-95d4-d955eff7b061")},
    {...success,description:description(database(2))},
  ]){
    list.unshift(invalid);
    await assert.rejects(resolve(sha,pr(11).head.ref,{fetcher:h.fetcher,attempts:1}),/handoff rejected|Invalid preview D1|Invalid preview handoff signature/);
  }
  h.statuses.set(sha,[auth(11)]);
  await assert.rejects(resolve(sha,pr(11).head.ref,{fetcher:h.fetcher,attempts:1}),/not ready/);
});

test("the D1 signer requires the Aletsaf client emitted by the trusted job",async()=>{
  const h=harness();
  await assert.rejects(reconcile(event(pr(11)),{
    ...env,STAYSUM_PREVIEW_EXPECTED_CLIENT_ID:client(12),
  },h.fetcher),/differs from trusted workflow output/);
  assert.equal(h.creations(),0);
});

test("removes a signed orphaned Preview even when its D1 is already gone",async()=>{
  const h=harness();
  const {database:id}=await reconcile(event(pr(11)),env,h.fetcher);
  h.deploy(11,sha,id);
  h.dbs.delete(id);
  h.pulls.get(11).state="closed";
  await reconcile(event(h.pulls.get(11),"closed"),env,h.fetcher);
  assert.equal(h.aliases.has("pr-11"),false);
  await reconcile(event(h.pulls.get(11),"closed"),env,h.fetcher);
  const deletes=h.calls.filter(call=>call.method==="DELETE");
  assert.equal(deletes.length,1);
  assert.ok(deletes[0].path.endsWith("/previews/"+String(11).padStart(32,"0")));
});

test("fails closed if a same-name orphan lacks deployment ownership evidence",async()=>{
  const h=harness();
  const {database:id}=await reconcile(event(pr(11)),env,h.fetcher);
  h.deploy(11,sha,id);
  h.dbs.delete(id);
  delete h.aliases.get("pr-11").deployments[0].env.ADMIN_PREVIEW_PROVENANCE;
  h.pulls.get(11).state="closed";
  await assert.rejects(reconcile(event(h.pulls.get(11),"closed"),env,h.fetcher),/Preview deployment ownership/);
  assert.equal(h.aliases.has("pr-11"),true);
  assert.equal(h.calls.some(c=>c.method==="DELETE"),false);
});

test("removes an owned D1 when the named Preview is already absent",async()=>{
  const h=harness();
  const {database:id}=await reconcile(event(pr(11)),env,h.fetcher);
  h.pulls.get(11).state="closed";
  const closed=event(h.pulls.get(11),"closed");
  assert.deepEqual(await reconcile(closed,env,h.fetcher),{pr:11,cleaned:true,aletsafOperatorRevocation:false});
  assert.equal(h.dbs.has(id),false);
  assert.deepEqual(await reconcile(closed,env,h.fetcher),{pr:11,cleaned:true,aletsafOperatorRevocation:false});
  const deletes=h.calls.filter(call=>call.method==="DELETE");
  assert.equal(deletes.length,1);
  assert.ok(deletes[0].path.endsWith("/d1/database/"+id));
});
