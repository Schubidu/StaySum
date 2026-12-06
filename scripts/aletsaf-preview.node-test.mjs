/* global Response, URL */
import test from "node:test";
import assert from "node:assert/strict";
import {reconcile,resolvePreview,previewOrigin,repositoryId,statusContext} from "./aletsaf-preview.mjs";
const sha="a".repeat(40),clientId="prv_"+"x".repeat(22),n=3,origin=previewOrigin(n);
const pr={number:n,state:"open",head:{repo:{id:repositoryId},sha,ref:"feat/browser-poc"},base:{repo:{id:repositoryId},ref:"main"}};
const env={GITHUB_EVENT_NAME:"pull_request_target",GITHUB_REPOSITORY_ID:String(repositoryId),GITHUB_REF:"refs/heads/main",GITHUB_WORKFLOW_REF:"Schubidu/StaySum/.github/workflows/aletsaf-preview.yml@refs/heads/main",GH_TOKEN:"github-test",ACTIONS_ID_TOKEN_REQUEST_URL:"https://oidc.invalid/token",ACTIONS_ID_TOKEN_REQUEST_TOKEN:"oidc-request"};
const event={number:n,action:"synchronize",pull_request:pr};
const json=x=>Response.json(x);
function mock({current=pr,latest=current,mode="none",badRedirect=false,putLost=false,recheckLost=false,revokeStatus=204,statusLost=false}={}){
  const calls=[];let reads=0;
  const fetcher=async(url,init)=>{
    const u=new URL(url);calls.push({url:u.href,method:init.method??"GET",body:init.body});
    if(u.pathname==="/repos/Schubidu/StaySum/pulls/3"){
      const recheck=reads++>0;
      if(recheck&&recheckLost)throw Error("untrusted response");
      return json(recheck?latest:current);
    }
    if(u.hostname==="oidc.invalid"){assert.equal(u.searchParams.get("audience"),"https://auth.schult.dev/api/ci");return json({value:"short-lived-test"});}
    if(u.pathname.includes("/statuses/")){
      if(statusLost&&JSON.parse(init.body).state!=="pending")throw Error("untrusted response");
      return json({});
    }
    if(u.pathname.endsWith("/previews/3")){
      if(init.method==="DELETE")return new Response(null,{status:revokeStatus});
      if(putLost)throw Error("response lost after possible commit");
      assert.equal(init.headers.Authorization,"Bearer short-lived-test");
      assert.deepEqual(JSON.parse(init.body),{redirectUri:origin+"/api/auth/aletsaf/callback"});
      return json({clientId,redirectUri:(badRedirect?"https://wrong.invalid":origin)+"/api/auth/aletsaf/callback",clientAuthMethod:mode,...(mode==="none"?{}:{clientSecret:"not-for-logs"})});
    }
    throw Error("Unexpected request");
  };
  return {calls,fetcher};
}
test("trusted same-repository PR provisions and publishes only safe metadata",async()=>{
  const h=mock();const r=await reconcile(event,env,h.fetcher);
  assert.equal(r.clientId,clientId);
  const s=h.calls.filter(c=>c.url.includes("/statuses/")).map(c=>JSON.parse(c.body));
  assert.deepEqual(s.map(x=>x.state),["pending","success"]);
  assert.equal(s[1].description,"client_id="+clientId);
  assert.equal(s[1].context,statusContext(n));
});
test("rejects wrong workflow/fork before any request",async()=>{
  const h=mock();
  await assert.rejects(reconcile(event,{...env,GITHUB_REF:"refs/heads/evil"},h.fetcher));
  await assert.rejects(reconcile({...event,pull_request:{...pr,head:{...pr.head,repo:{id:123}}}},env,h.fetcher));
  assert.equal(h.calls.length,0);
});
test("cleanup is idempotent and stale events skip",async()=>{
  const closed={...pr,state:"closed"},h=mock({current:closed});
  assert.deepEqual(await reconcile({...event,action:"closed"},env,h.fetcher),{disabled:true,pr:n});
  assert.equal(h.calls.filter(c=>c.method==="DELETE").length,1);
  const stale=mock({current:closed});
  assert.deepEqual(await reconcile(event,env,stale.fetcher),{skipped:true});
  assert.equal(stale.calls.length,1);
  const reopened=mock();
  assert.deepEqual(await reconcile({...event,action:"closed"},env,reopened.fetcher),{skipped:true});
});
test("confidential response is revoked without exporting secrets",async()=>{
  const h=mock({mode:"client_secret_basic"});
  await assert.rejects(reconcile(event,env,h.fetcher));
  assert.equal(h.calls.filter(c=>c.method==="DELETE").length,1);
  assert.ok(!JSON.stringify(h.calls).includes("not-for-logs"));
  assert.equal(JSON.parse(h.calls.at(-1).body).state,"failure");
});
test("head change during provision disables child and fails handoff",async()=>{
  const h=mock({latest:{...pr,head:{...pr.head,sha:"b".repeat(40)}}});
  await assert.rejects(reconcile(event,env,h.fetcher));
  assert.equal(h.calls.filter(c=>c.method==="DELETE").length,1);
});
test("build handoff is exact head, repository, PR, origin and latest status",async()=>{
  const valid={context:statusContext(n),state:"success",description:"client_id="+clientId,creator:{login:"github-actions[bot]"},target_url:origin};
  const paths=[];
  const resolve=(pull,statuses,branch=pr.head.ref,configuredPr=String(n))=>resolvePreview(sha,branch,configuredPr,{
    token:"synthetic-read-token",
    fetcher:async(url,init)=>{
      const parsed=new URL(url);
      assert.equal(parsed.origin,"https://api.github.com");
      assert.equal(init.redirect,"error");
      assert.equal(init.method??"GET","GET");
      assert.equal(init.headers.Authorization,"Bearer synthetic-read-token");
      paths.push(parsed.pathname);
      return json(parsed.pathname.endsWith("/pulls/3")?pull:statuses);
    },
  });
  assert.equal((await resolve(pr,[valid])).clientId,clientId);
  assert.deepEqual(paths,["/repos/Schubidu/StaySum/pulls/3","/repos/Schubidu/StaySum/commits/"+sha+"/statuses"]);
  await assert.rejects(resolve(pr,[valid],"other"));
  await assert.rejects(resolve(pr,[valid],pr.head.ref,"03"));
  await assert.rejects(resolve({...pr,number:n+1},[valid]));
  await assert.rejects(resolve({...pr,state:"closed"},[valid]));
  await assert.rejects(resolve({...pr,head:{...pr.head,sha:"b".repeat(40)}},[valid]));
  await assert.rejects(resolve({...pr,head:{...pr.head,repo:{id:123}}},[valid]));
  await assert.rejects(resolve(pr,[{...valid,state:"pending"},valid]));
  await assert.rejects(resolve(pr,[{...valid,creator:{login:"unknown"}}]));
  await assert.rejects(resolve(pr,[{...valid,target_url:"https://evil.invalid"}]));

});

test("anonymous API rejection reports only safe GitHub diagnostics",async()=>{
  for(const [status,headers,diagnostic] of [
    [403,{},/Read configured PR failed \(HTTP 403\)\./],
    [403,{"x-ratelimit-remaining":"0"},/HTTP 403, GitHub rate limit/],
    [429,{},/HTTP 429, GitHub rate limit/],
  ]){
    await assert.rejects(resolvePreview(sha,pr.head.ref,String(n),{fetcher:async(_url,init)=>{
      assert.equal(init.headers.Authorization,undefined);
      return new Response("private response body",{status,headers});
    }}),error=>diagnostic.test(error.message)&&!error.message.includes("private response body"));
  }
});

test("any uncertain or invalid provision response triggers confirmed revocation",async()=>{
  for(const options of [{badRedirect:true},{putLost:true},{recheckLost:true},{statusLost:true}]){
    const h=mock(options);
    await assert.rejects(reconcile(event,env,h.fetcher),/Provision failed; child disabled/);
    assert.equal(h.calls.filter(c=>c.method==="DELETE").length,1);
    const failure=h.calls.filter(c=>c.url.includes("/statuses/")).at(-1);
    assert.equal(JSON.parse(failure.body).description,"Provision failed; child disabled");
  }
});
test("unconfirmed revocation remains visible even if status publication fails",async()=>{
  const h=mock({badRedirect:true,revokeStatus:503,statusLost:true});
  await assert.rejects(reconcile(event,env,h.fetcher),/cleanup UNCONFIRMED/);
  assert.equal(h.calls.filter(c=>c.method==="DELETE").length,1);
  assert.equal(JSON.parse(h.calls.at(-1).body).description,"Provision failed; cleanup UNCONFIRMED");
});
