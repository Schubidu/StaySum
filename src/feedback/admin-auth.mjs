import {createLocalJWKSet,jwtVerify} from "jose";

export const issuer="https://auth.schult.dev";
export const resource="https://staysum-admin.schult.dev/api";
export const callbackPath="/api/auth/aletsaf/callback";
const parent="u7xQwxtLY7P9uPmnn4ZklSZS";
const sessionCookie="__Host-staysum-session",flowCookie="__Host-staysum-login";
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const random=()=>base64url(crypto.getRandomValues(new Uint8Array(32)));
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
const fetchProvider=(fetcher,path,init={})=>fetcher(issuer+path,{...init,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000)});
export function createAuth(fetcher=fetch){
  return {
    async start(request,env,config){
      const db=env.TRAINING;
      const browser=random(),state=random(),verifier=random(),nonce=random(),expires=now()+300;
      const browserHash=await hash(browser),stateHash=await hash(state);
      const old=getCookie(request,flowCookie);
      // Bound the auth table by expiry and a hard row cap. No invoice or token data.
      await db.batch([db.prepare("DELETE FROM admin_login WHERE expires <= ?").bind(now()),db.prepare("DELETE FROM admin_sessions WHERE expires <= ?").bind(now()),...(old?[db.prepare("DELETE FROM admin_login WHERE browser_hash = ?").bind(await hash(old))]:[])]);
      const r=await db.prepare("INSERT INTO admin_login (state_hash,browser_hash,verifier,nonce,origin,client_id,expires) SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM admin_login) < 1000").bind(stateHash,browserHash,verifier,nonce,config.origin,config.clientId,expires).run();
      if(!r.success||r.meta?.changes!==1)throw Error("Login capacity");
      const url=new URL(issuer+"/authorize");
      url.search=new URLSearchParams({response_type:"code",client_id:config.clientId,redirect_uri:config.origin+callbackPath,scope:"openid training:read training:review",resource,state,nonce,code_challenge:await hash(verifier),code_challenge_method:"S256"}).toString();
      return {location:url.href,cookies:[cookie(flowCookie,browser,300)]};
    },
    async callback(request,env,config){
      const url=new URL(request.url),state=url.searchParams.get("state"),code=url.searchParams.get("code"),browser=getCookie(request,flowCookie);
      if(!browser||!tokenPattern.test(state??"")||!code||code.length>2048||url.searchParams.getAll("state").length!==1||url.searchParams.getAll("code").length!==1||url.searchParams.has("error"))return null;
      const db=env.TRAINING;
      // Atomic one-time consume; exact browser, origin, client and state binding.
      const login=await db.prepare("DELETE FROM admin_login WHERE state_hash = ? AND browser_hash = ? AND origin = ? AND client_id = ? AND expires > ? RETURNING verifier,nonce").bind(await hash(state),await hash(browser),config.origin,config.clientId,now()).first();
      if(!login)return null;
      const result=await json(await fetchProvider(fetcher,"/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"authorization_code",code,client_id:config.clientId,redirect_uri:config.origin+callbackPath,code_verifier:login.verifier,resource})}));
      if(result.token_type?.toLowerCase()!=="bearer"||typeof result.id_token!=="string"||typeof result.access_token!=="string"||result.id_token.length>8192||result.access_token.length>8192||Object.hasOwn(result,"refresh_token"))return null;
      const jwks=createLocalJWKSet(await json(await fetchProvider(fetcher,"/jwks")));
      const id=(await jwtVerify(result.id_token,jwks,{issuer,audience:config.clientId,algorithms:["RS256"],typ:"JWT",requiredClaims:["sub","iat","exp","nonce"],maxTokenAge:"5m"})).payload;
      const access=(await jwtVerify(result.access_token,jwks,{issuer,audience:resource,algorithms:["RS256"],typ:"at+jwt",requiredClaims:["sub","iat","exp","client_id","scope","jti"],maxTokenAge:"5m"})).payload;
      if(id.nonce!==login.nonce||id.aud!==config.clientId||access.aud!==resource||access.client_id!==config.clientId||typeof id.sub!=="string"||!id.sub||id.sub!==access.sub||typeof access.scope!=="string"||typeof access.jti!=="string"||!access.jti)return null;
      const scopes=access.scope.split(/\s+/).filter(Boolean);
      if(!scopes.includes("training:read"))return null;
      const expires=Math.min(id.exp,access.exp,now()+300);
      if(!Number.isSafeInteger(expires)||expires<=now())return null;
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
