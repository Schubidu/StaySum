// @vitest-environment node
import {describe,it,expect} from "vitest";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {createAuth,authConfig,issuer,resource,callbackPath} from "./admin-auth.mjs";
const origin="https://pr-3.staysum-admin.schult.dev",clientId="prv_"+"x".repeat(22);
function harness(){
  const flows=new Map(),sessions=new Map();
  const db={
    batch:async statements=>Promise.all(statements.map(s=>s.run())),
    prepare(sql){
      return {bind(...v){
        return {
          run:async()=>{
            if(sql.startsWith("INSERT INTO admin_login"))flows.set(v[0],{browser:v[1],verifier:v[2],nonce:v[3],origin:v[4],client:v[5],expires:v[6]});
            if(sql.startsWith("INSERT INTO admin_sessions"))sessions.set(v[0],{origin:v[1],client:v[2],can_review:v[3],expires:v[4]});
            if(sql.startsWith("DELETE FROM admin_sessions WHERE session_hash"))sessions.delete(v[0]);
            return {success:true,meta:{changes:1}};
          },
          all:async()=>{
            if(sql.startsWith("DELETE FROM admin_login")){
              const row=flows.get(v[0]);
              if(!row||row.browser!==v[1]||row.origin!==v[2]||row.client!==v[3]||row.expires<=v[4])return {success:true,results:[]};
              flows.delete(v[0]);return {success:true,results:[row]};
            }
            throw Error("Unexpected query");
          },
          first:async()=>{
            if(sql.startsWith("SELECT can_review")){
              const row=sessions.get(v[0]);
              return row&&row.origin===v[1]&&row.client===v[2]&&row.expires>v[3]?row:null;
            }
            throw Error("Unexpected query");
          }
        };
      }};
    }
  };
  const env={ADMIN_ENABLED:"true",ADMIN_ENV:"preview",ADMIN_ORIGIN:origin,ALETSAF_CLIENT_ID:clientId,TRAINING:db};
  return {env,config:authConfig(env),flows,sessions};
}
const cookieHeader=s=>s.split(";")[0];
async function setup(overrides={}){
  const h=harness();
  const pair=await generateKeyPair("RS256",{extractable:true});
  const jwk={...await exportJWK(pair.publicKey),kid:"test-key",alg:"RS256",use:"sig"};
  let authorize,tokenCalls=0;
  const auth=createAuth(async(url,init)=>{
    expect(init.redirect).toBe("manual");
    if(url===issuer+"/.well-known/openid-configuration")return Response.json({issuer,authorization_endpoint:issuer+"/authorize",token_endpoint:issuer+"/token",jwks_uri:issuer+"/jwks",response_types_supported:["code"],id_token_signing_alg_values_supported:["RS256"],token_endpoint_auth_methods_supported:["none"],code_challenge_methods_supported:["S256"],authorization_response_iss_parameter_supported:true});
    if(url===issuer+"/jwks")return Response.json({keys:[jwk]});
    expect(url).toBe(issuer+"/token");
    tokenCalls++;
    const body=new URLSearchParams(init.body);
    expect(body.get("client_id")).toBe(clientId);
    expect(body.get("redirect_uri")).toBe(origin+callbackPath);
    expect(body.get("resource")).toBe(resource);
    expect(body.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const now=Math.floor(Date.now()/1000);
    const sign=(payload,aud,typ)=>new SignJWT(payload).setProtectedHeader({alg:"RS256",kid:"test-key",typ}).setIssuer(issuer).setAudience(aud).setSubject("test-user").setIssuedAt(now).setExpirationTime(now+240).sign(pair.privateKey);
    return Response.json({token_type:"Bearer",id_token:await sign({nonce:overrides.nonce??authorize.searchParams.get("nonce")},clientId,"JWT"),access_token:await sign({client_id:overrides.client??clientId,scope:overrides.scope??"training:read training:review",jti:"test-jti"},overrides.aud??resource,"at+jwt")});
  });
  const start=await auth.start(new Request(origin+"/login",{method:"POST"}),h.env,h.config);
  authorize=new URL(start.location);
  expect(authorize.origin).toBe(issuer);
  expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
  expect(authorize.searchParams.get("resource")).toBe("https://staysum-admin.schult.dev/api");
  expect(resource).toBe("https://staysum-admin.schult.dev/api");
  expect(start.cookies[0]).toContain("Secure; HttpOnly; SameSite=Lax");
  const callback=(state=authorize.searchParams.get("state"),cookie=cookieHeader(start.cookies[0]))=>auth.callback(new Request(origin+callbackPath+"?code=test-code&state="+state+"&iss="+encodeURIComponent(issuer),{headers:{Cookie:cookie}}),h.env,h.config);
  return {...h,auth,callback,tokenCalls:()=>tokenCalls,authorize,start};
}
describe("Aletsaf admin authorization",()=>{
  it("uses Workers-compatible manual redirects and never follows a discovery redirect",async()=>{
    const h=harness();
    const calls=[];
    const auth=createAuth(async(url,init)=>{
      calls.push({url,redirect:init.redirect});
      return new Response(null,{status:302,headers:{Location:"https://other.invalid/discovery"}});
    });
    expect(await auth.start(new Request(origin),h.env,h.config)).toEqual({failure:"start-discovery"});
    expect(calls).toEqual([{url:issuer+"/.well-known/openid-configuration",redirect:"manual"}]);
    expect(h.flows.size).toBe(0);
  });
  it("reports a fixed login start stage when discovery fails",async()=>{
    const h=harness();
    const auth=createAuth(async()=>{throw Error("private provider details");});
    expect(await auth.start(new Request(origin),h.env,h.config)).toEqual({failure:"start-discovery"});
    expect(h.flows.size).toBe(0);
  });
  it("reports a fixed storage stage when login cleanup fails",async()=>{
    const h=harness();
    h.env.TRAINING.batch=async()=>{throw Error("private database details");};
    const auth=createAuth(async()=>Response.json({issuer,authorization_endpoint:issuer+"/authorize",token_endpoint:issuer+"/token",jwks_uri:issuer+"/jwks",response_types_supported:["code"],id_token_signing_alg_values_supported:["RS256"],token_endpoint_auth_methods_supported:["none"],code_challenge_methods_supported:["S256"],authorization_response_iss_parameter_supported:true}));
    expect(await auth.start(new Request(origin),h.env,h.config)).toEqual({failure:"start-storage-cleanup"});
    expect(h.flows.size).toBe(0);
  });
  it("checks config, rejects parent reuse and disabled or foreign origins",()=>{
    const h=harness();
    expect(h.config.clientId).toBe(clientId);
    expect(authConfig({...h.env,ALETSAF_CLIENT_ID:"u7xQwxtLY7P9uPmnn4ZklSZS"})).toBeNull();
    expect(authConfig({...h.env,ADMIN_ENABLED:"false"})).toBeNull();
    expect(authConfig({...h.env,ADMIN_ORIGIN:"https://evil.invalid"})).toBeNull();
  });
  it("consumes browser-bound state once, verifies both signed tokens and creates a short server session",async()=>{
    const h=await setup();
    expect(await h.callback("wrong")).toEqual({failure:"callback-parameters"});
    expect(await h.callback(undefined,"")).toEqual({failure:"browser-binding"});
    expect(h.tokenCalls()).toBe(0);
    const result=await h.callback();
    expect(result.location).toBe("/");
    expect(await h.callback()).toEqual({failure:"state-binding"});
    expect(h.tokenCalls()).toBe(1);
    const request=new Request(origin,{headers:{Cookie:cookieHeader(result.cookies[1])}});
    expect(await h.auth.session(request,h.env,h.config)).toEqual({canReview:true});
    expect(await h.auth.session(request,h.env,{...h.config,clientId:"prv_"+"z".repeat(22)})).toBeNull();
    await h.auth.logout(request,h.env);
    expect(await h.auth.session(request,h.env,h.config)).toBeNull();
  });
  it("keeps a stable browser binding across concurrent login attempts",async()=>{
    const h=await setup();
    const browserCookie=cookieHeader(h.start.cookies[0]);
    const second=await h.auth.start(new Request(origin,{headers:{Cookie:browserCookie}}),h.env,h.config);
    expect(cookieHeader(second.cookies[0])).toBe(browserCookie);
    expect(new URL(second.location).searchParams.get("state")).not.toBe(h.authorize.searchParams.get("state"));
    expect(h.flows.size).toBe(2);
    expect((await h.callback()).location).toBe("/");
    expect(h.tokenCalls()).toBe(1);
  });
  it("does not grant a review scope when only read is authorized",async()=>{
    const h=await setup({scope:"training:read"});
    const result=await h.callback();
    const request=new Request(origin,{headers:{Cookie:cookieHeader(result.cookies[1])}});
    expect(await h.auth.session(request,h.env,h.config)).toEqual({canReview:false});
  });
  it("rejects wrong nonce, wrong client, missing scope and foreign audience",async()=>{
    for(const override of [{nonce:"wrong"},{client:"wrong"},{scope:"training:review"}]){
      const h=await setup(override);
      expect(await h.callback()).toEqual({failure:override.nonce?"oidc-grant":override.scope?"token-scope":"token-claims"});
      expect(h.sessions.size).toBe(0);
    }
    const h=await setup({aud:"urn:wrong"});
    expect(await h.callback()).toEqual({failure:"token-signature"});
    expect(h.sessions.size).toBe(0);
  });
});
