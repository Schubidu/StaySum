import {createLocalJWKSet,jwtVerify} from "jose";
import * as oidc from "openid-client";

export const issuer="https://auth.schult.dev";
export const resource="https://staysum-admin.schult.dev/api";
export const callbackPath="/api/auth/aletsaf/callback";
const parent="u7xQwxtLY7P9uPmnn4ZklSZS";
const sessionCookie="__Host-staysum-session",flowCookie="__Host-staysum-login";
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const random=()=>oidc.randomState();
function base64url(bytes){return btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");}
async function hash(value){return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))));}
const cookie=(name,value,maxAge)=>name+"="+value+"; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age="+maxAge;
function getCookie(request,name){
  const values=(request.headers.get("Cookie")??"").split(";").map(s=>s.trim()).filter(s=>s.startsWith(name+"=")).map(s=>s.slice(name.length+1));
  return values.length===1&&tokenPattern.test(values[0])?values[0]:null;
}
const now=()=>Math.floor(Date.now()/1000);
export function authConfig(env){
  if(env.ADMIN_ENABLED!=="true"||!env.TRAINING||!env.ADMIN_ORIGIN||!env.ALETSAF_CLIENT_ID)return null;
  const origin=env.ADMIN_ORIGIN,clientId=env.ALETSAF_CLIENT_ID;
  if(env.ADMIN_ENV==="production"&&origin==="https://staysum-admin.schult.dev"&&clientId===parent)return {origin,clientId};
  if(env.ADMIN_ENV==="preview"&&/^https:\/\/pr-[1-9]\d*\.staysum-admin\.schult\.dev$/.test(origin)&&/^prv_[A-Za-z0-9_-]{22}$/.test(clientId))return {origin,clientId};
  return null;
}
async function json(response){
  if(!response.ok)throw Error("Identity provider request failed");
  const reader=response.body?.getReader();
  if(!reader)throw Error("Missing provider response");
  const parts=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();throw Error("Provider response too large");}parts.push(value);}}
  finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;
  for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
// Pin network destinations to the configured issuer. Discovery is standard
// OIDC, but unexpected endpoints or redirects must fail closed.
const providerPaths=new Set(["/.well-known/openid-configuration","/token","/jwks"]);
export function createAuth(fetcher=(input,init)=>fetch(input,init)){
  const fetchProvider=async(input,init={})=>{
    const url=new URL(input);
    if(url.origin!==issuer||!providerPaths.has(url.pathname)||url.search||url.hash||url.username||url.password)throw Error("Unexpected provider endpoint");
    // Workers compatibility date 2026-11-15 predates fetch redirect:error.
    // Manual mode plus explicit rejection preserves the no-redirect boundary
    // for discovery, token exchange and JWKS, including credential-bearing POSTs.
    const response=await fetcher(url.href,{...init,redirect:"manual",signal:init.signal??AbortSignal.timeout(10000)});
    if(response.status>=300&&response.status<400){
      await response.body?.cancel();
      throw Error("Unexpected provider redirect");
    }
    // Bound provider responses without changing the OAuth library's validation.
    const reader=response.body?.getReader();
    if(!reader)return response;
    const chunks=[];let size=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();throw Error("Provider response too large");}chunks.push(value);}}
    finally{reader.releaseLock();}
    const bytes=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    return new Response(bytes,{status:response.status,headers:response.headers});
  };
  async function configuration(config){
    const c=await oidc.discovery(new URL(issuer),config.clientId,{id_token_signed_response_alg:"RS256",token_endpoint_auth_method:"none"},oidc.None(),{[oidc.customFetch]:fetchProvider,timeout:10,execute:[oidc.enableNonRepudiationChecks]});
    const m=c.serverMetadata();
    if(m.issuer!==issuer||m.authorization_endpoint!==issuer+"/authorize"||m.token_endpoint!==issuer+"/token"||m.jwks_uri!==issuer+"/jwks"||!m.code_challenge_methods_supported?.includes("S256"))throw Error("Unexpected Aletsaf metadata");
    return c;
  }
  return {
    async start(request,env,config){
      let stage="start-discovery";
      try{
      const db=env.TRAINING;
      // Reuse the browser binding during concurrent/restarted login attempts.
      // Each state remains independently one-time; one navigation cannot
      // invalidate another pending state from the same browser.
      const c=await configuration(config);
      stage="start-crypto";
      const browser=getCookie(request,flowCookie)??random(),state=oidc.randomState(),verifier=oidc.randomPKCECodeVerifier(),nonce=oidc.randomNonce(),expires=now()+300;
      const browserHash=await hash(browser),stateHash=await hash(state);
      // Bound the auth table by expiry and a hard row cap. No invoice or token data.
      stage="start-storage-cleanup";
      await db.batch([db.prepare("DELETE FROM admin_login WHERE expires <= ?").bind(now()),db.prepare("DELETE FROM admin_sessions WHERE expires <= ?").bind(now())]);
      stage="start-storage-insert";
      const r=await db.prepare("INSERT INTO admin_login (state_hash,browser_hash,verifier,nonce,origin,client_id,expires) SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM admin_login) < 1000").bind(stateHash,browserHash,verifier,nonce,config.origin,config.clientId,expires).run();
      if(!r.success||r.meta?.changes!==1)throw Error("Login capacity");
      stage="start-authorization-url";
      const url=oidc.buildAuthorizationUrl(c,{redirect_uri:config.origin+callbackPath,scope:"openid training:read training:review",resource,state,nonce,code_challenge:await oidc.calculatePKCECodeChallenge(verifier),code_challenge_method:"S256"});
      return {location:url.href,cookies:[cookie(flowCookie,browser,300)]};
      }catch{return {failure:stage};}
    },
    async callback(request,env,config){
      const url=new URL(request.url),state=url.searchParams.get("state"),code=url.searchParams.get("code"),browser=getCookie(request,flowCookie);
      if(url.searchParams.has("error"))return {failure:"provider-denied"};
      if(!browser)return {failure:"browser-binding"};
      if(!tokenPattern.test(state??"")||!code||code.length>2048||url.searchParams.getAll("state").length!==1||url.searchParams.getAll("code").length!==1)return {failure:"callback-parameters"};
      const responseIssuer=url.searchParams.get("iss");
      if(responseIssuer!==null&&(responseIssuer!==issuer||url.searchParams.getAll("iss").length!==1))return {failure:"callback-issuer"};
      const db=env.TRAINING;
      // Atomic one-time consume; exact browser, origin, client and state binding.
      let consumed;
      try{
        consumed=await db.prepare("DELETE FROM admin_login WHERE state_hash = ? AND browser_hash = ? AND origin = ? AND client_id = ? AND expires > ? RETURNING verifier,nonce").bind(await hash(state),await hash(browser),config.origin,config.clientId,now()).all();
      }catch{return {failure:"state-storage"};}
      if(!consumed.success||!Array.isArray(consumed.results))return {failure:"state-storage"};
      if(consumed.results.length!==1)return {failure:"state-binding"};
      const login=consumed.results[0];
      let c,result;
      try{c=await configuration(config);}catch{return {failure:"provider-discovery"};}
      try{
        // The atomic lookup above binds this exact state to the browser.
        // openid-client handles response validation, PKCE, token exchange,
        // ID-token claims and signature validation (non-repudiation enabled).
        result=await oidc.authorizationCodeGrant(c,url,{expectedState:state,expectedNonce:login.nonce,pkceCodeVerifier:login.verifier,idTokenExpected:true},{resource});
      }catch{return {failure:"oidc-grant"};}
      if(result.token_type?.toLowerCase()!=="bearer"||typeof result.id_token!=="string"||typeof result.access_token!=="string"||result.id_token.length>8192||result.access_token.length>8192||Object.hasOwn(result,"refresh_token"))return {failure:"token-response"};
      const id=result.claims();
      let access;
      try{
        const jwks=createLocalJWKSet(await json(await fetchProvider(issuer+"/jwks")));
        access=(await jwtVerify(result.access_token,jwks,{issuer,audience:resource,algorithms:["RS256"],typ:"at+jwt",requiredClaims:["sub","iat","exp","client_id","scope","jti"],maxTokenAge:"5m"})).payload;
      }catch{return {failure:"token-signature"};}
      if(!id||typeof id.iat!=="number"||id.iat<now()-300)return {failure:"token-claims"};
      if(id.nonce!==login.nonce||id.aud!==config.clientId||access.aud!==resource||access.client_id!==config.clientId||typeof id.sub!=="string"||!id.sub||id.sub!==access.sub||typeof access.scope!=="string"||typeof access.jti!=="string"||!access.jti)return {failure:"token-claims"};
      const scopes=access.scope.split(/\s+/).filter(Boolean);
      if(!scopes.includes("training:read"))return {failure:"token-scope"};
      const expires=Math.min(id.exp,access.exp,now()+300);
      if(!Number.isSafeInteger(expires)||expires<=now())return {failure:"token-expired"};
      const session=random(),sessionHash=await hash(session);
      const old=getCookie(request,sessionCookie);
      if(old)await db.prepare("DELETE FROM admin_sessions WHERE session_hash = ?").bind(await hash(old)).run();
      const r=await db.prepare("INSERT INTO admin_sessions (session_hash,origin,client_id,can_review,expires) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM admin_sessions) < 1000").bind(sessionHash,config.origin,config.clientId,Number(scopes.includes("training:review")),expires).run();
      if(!r.success||r.meta?.changes!==1)throw Error("Session capacity");
      // The OAuth tokens and subject are not persisted; the session cannot
      // outlive either verified JWT. No refresh token or browser token storage.
      return {location:"/",cookies:[cookie(flowCookie,"",0),cookie(sessionCookie,session,expires-now())]};
    },
    async session(request,env,config){
      const token=getCookie(request,sessionCookie);
      if(!token)return null;
      const row=await env.TRAINING.prepare("SELECT can_review,expires FROM admin_sessions WHERE session_hash = ? AND origin = ? AND client_id = ? AND expires > ?").bind(await hash(token),config.origin,config.clientId,now()).first();
      if(!row||!Number.isSafeInteger(row.expires)||row.expires<=now()||![0,1].includes(row.can_review))return null;
      return {canReview:row.can_review===1};
    },
    async logout(request,env){
      const token=getCookie(request,sessionCookie),flow=getCookie(request,flowCookie);
      if(token)await env.TRAINING.prepare("DELETE FROM admin_sessions WHERE session_hash = ?").bind(await hash(token)).run();
      if(flow)await env.TRAINING.prepare("DELETE FROM admin_login WHERE browser_hash = ?").bind(await hash(flow)).run();
      return {location:"/signed-out",cookies:[cookie(sessionCookie,"",0),cookie(flowCookie,"",0)]};
    }
  };
}
