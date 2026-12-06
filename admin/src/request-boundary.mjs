import {isReviewStatus,reviewSnapshot} from "../../src/feedback/review.mjs";
import {canonicalExample} from "../../src/feedback/contract.mjs";
import {authConfig,createAuth,callbackPath} from "../../src/feedback/admin-auth.mjs";

const security={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'","Permissions-Policy":"camera=(), microphone=(), geolocation=()"};
export const reply=(body,status=200,headers={})=>new Response(body,{status,headers:{...security,"Content-Type":"text/plain; charset=utf-8",...headers}});
// Preview-only, fixed diagnostic codes: never include cookies, state, codes,
// tokens, identity, raw provider errors or exception messages.
const callbackFailures=new Set(["provider-denied","browser-binding","callback-parameters","callback-issuer","state-storage","state-binding","provider-discovery","oidc-grant","token-response","signing-keys","token-signature","token-claims","token-scope","token-expired","session-storage"]);
function failedLogin(env,reason){
  const suffix=env.ADMIN_ENV==="preview"&&callbackFailures.has(reason)?" (STAYSUM: "+reason+")":"";
  return reply("Anmeldung fehlgeschlagen. Bitte rufe die Administration erneut auf."+suffix,403);
}
const startFailures=new Set(["start-discovery","start-crypto","start-storage-cleanup","start-storage-insert","start-authorization-url","session-read","start-unknown"]);
/**
 * @param {{ADMIN_ENV?: string}} [env]
 * @param {string} [reason]
 */
export function unavailable(env,reason){
  const suffix=env?.ADMIN_ENV==="preview"&&startFailures.has(reason)?" (STAYSUM: "+reason+")":"";
  return reply("Administration derzeit nicht verfügbar."+suffix,503);
}
async function startLogin(auth,request,env,config){
  try{
    const result=await auth.start(request,env,config);
    return result?.location?redirect(result):unavailable(env,startFailures.has(result?.failure)?result.failure:"start-unknown");
  }catch{return unavailable(env,"start-unknown");}
}
function redirect(result){const response=reply(null,303,{Location:result.location});for(const value of result.cookies??[])response.headers.append("Set-Cookie",value);return response;}
async function snapshot(db){
  const r=await db.prepare("SELECT example, status, received_day FROM training_quarantine ORDER BY example LIMIT 5001").all();
  if(!r.success)throw Error("Read failed");
  const rows=r.results;
  return {rows,entries:reviewSnapshot(rows)};
}
async function formData(request){
  if(request.headers.get("Content-Type")?.split(";")[0].trim()!=="application/x-www-form-urlencoded")return null;
  if(Number(request.headers.get("Content-Length"))>4096||!request.body)return null;
  const reader=request.body.getReader(),parts=[];let size=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();return null;}parts.push(value);}
  }finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;
  for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
  const form=new URLSearchParams(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  if([...form.keys()].some(k=>!["example","decision","confirmed"].includes(k)||form.getAll(k).length!==1))return null;
  return form;
}
// Admit only the original method/path combinations. Start can normalize paths
// and fall back from HEAD to GET; neither should start an OAuth flow or dispatch
// an action that the existing request boundary would reject.
function routeAccess(request,url){
  if(request.method==="GET"){
    if(url.pathname==="/")return "optional";
    if(url.pathname===callbackPath||(!url.search&&url.pathname==="/signed-out"))return "public";
    if(!url.search&&url.pathname==="/login")return "optional";
    if(!url.search&&url.pathname==="/export")return "session";
  }
  if(request.method==="POST"&&!url.search){
    if(url.pathname==="/logout")return "public";
    if(url.pathname==="/decision")return "session";
  }
  return null;
}

/** @param {{canReview: boolean} | null} session */
function requestActions(auth,request,env,config,url,session){
  return {
    login:()=>session?redirect({location:"/"}):startLogin(auth,request,env,config),
    async callback(){
      try{
        const result=await auth.callback(request,env,config);
        return result?.location?redirect(result):failedLogin(env,result?.failure);
      }catch{return failedLogin(env,"session-storage");}
    },
    async logout(){
      if(request.headers.get("Origin")!==config.origin)return reply("Zugriff verweigert.",403);
      return redirect(await auth.logout(request,env,config));
    },
    async review(){
      if(!session)return startLogin(auth,request,env,config);
      const filter=url.searchParams.get("status")??"pending";
      if(!isReviewStatus(filter)||[...url.searchParams.keys()].some(k=>k!=="status"&&k!=="saved"))return reply("Ungültige Auswahl.",400);
      const {entries}=await snapshot(env.TRAINING);
      return {entries,filter,notice:url.searchParams.get("saved")==="1"?"Entscheidung gespeichert.":"",canReview:session?.canReview===true};
    },
    async exportSnapshot(){
      const {rows}=await snapshot(env.TRAINING);
      return reply(JSON.stringify(rows),200,{"Content-Type":"application/json; charset=utf-8","Content-Disposition":'attachment; filename="staysum-training-snapshot.json"'});
    },
    async decide(){
      // A same-origin browser submission is required. No cross-origin CORS.
      if(!session?.canReview||request.headers.get("Origin")!==config.origin)return reply("Zugriff verweigert.",403);
      const form=await formData(request);
      const example=form?.get("example"),decision=form?.get("decision");
      if(!example||!["approved","rejected"].includes(decision))return reply("Ungültige Entscheidung.",400);
      const {entries}=await snapshot(env.TRAINING);
      const entry=entries.find(e=>canonicalExample(e.example)===example);
      if(!entry||entry.status==="rejected"||(decision==="approved"&&(entry.status!=="pending"||entry.blockers.length||form.get("confirmed")!=="yes")))return reply("Diese Entscheidung ist nicht zulässig. Bitte aktualisieren.",409);
      // Compare status atomically. Later conflicting submissions are screened
      // again during candidate training; no status change can publish a model.
      const r=await env.TRAINING.prepare("UPDATE training_quarantine SET status = ? WHERE example = ? AND status = ?").bind(decision,example,entry.status).run();
      if(!r.success||r.meta?.changes!==1)return reply("Datensatz wurde inzwischen geändert.",409);
      return reply(null,303,{"Location":"/?status=pending&saved=1"});
    },
  };
}

/** @typedef {ReturnType<typeof requestActions>} AdminActions */

/** @param {(request: Request, admin: AdminActions) => Response | Promise<Response>} handle */
export function createAdminWorker(handle,auth=createAuth()){
  return {
    async fetch(request,env){
      try{
        const url=new URL(request.url),config=authConfig(env);
        if(!config||url.origin!==config.origin)return reply("Zugriff verweigert.",403);
        const access=routeAccess(request,url);
        let session=null;
        if(access!=="public"){
          try{session=await auth.session(request,env,config);}
          catch{return unavailable(env,"session-read");}
        }
        if(!access)return session?reply("Nicht gefunden.",404):reply("Zugriff verweigert.",403);
        if(!session&&access==="session")return reply("Zugriff verweigert.",403);

        const response=await handle(request,requestActions(auth,request,env,config,url,session));
        if(response.headers.get("Cache-Control")!=="no-store"){
          await response.body?.cancel();
          return unavailable();
        }
        return response;
      }catch{
        // Do not log records, identity, token or exceptions.
        return unavailable();
      }
    },
  };
}
