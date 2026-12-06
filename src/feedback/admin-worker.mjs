import {reviewSnapshot} from "./review.mjs";
import {canonicalExample} from "./contract.mjs";
import {authConfig,createAuth,callbackPath} from "./admin-auth.mjs";

const security={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'","Permissions-Policy":"camera=(), microphone=(), geolocation=()"};
const reply=(body,status=200,headers={})=>new Response(body,{status,headers:{...security,"Content-Type":"text/plain; charset=utf-8",...headers}});
const esc=value=>String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const categories={accommodation:"Übernachtung",breakfast:"Frühstück",lunch:"Mittagessen",dinner:"Abendessen",other_food:"Weitere Verpflegung",parking:"Parken",city_tax:"Kurtaxe / kommunale Abgaben",package:"Pauschale",other:"Sonstige Leistungen"};
const labels={pending:"Offen",approved:"Freigegeben",rejected:"Abgelehnt"};
const reasons={"repeated-token":"Wiederholte Wörter / Testmarkierung","missing-service-context":"Leistung nicht eindeutig","conflicting-labels":"Widersprüchliche Zuordnungen",rejected:"Abgelehnt"};
const style=":root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif;--surface:#fff;--line:#dce3e8;--muted:#526572;--accent:#145b73;background:#f6f8fa;color:#18242e}*{box-sizing:border-box}body{margin:0}main{max-width:760px;margin:auto;padding:clamp(16px,4vw,32px)}header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:24px}.brand{font-size:24px;font-weight:750;letter-spacing:-.04em}h1{font-size:1.75rem;margin:0}h2{font-size:1.1rem;margin:24px 0 8px}small,.muted{color:var(--muted);font-size:.875rem}.counts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:16px 0}.counts div,article{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px}.counts strong{display:block;font-size:1.5rem;font-variant-numeric:tabular-nums}article+article{margin-top:8px}article p{margin:0 0 8px;overflow-wrap:anywhere}.phrase{font-weight:650;font-size:1.1rem}.actions,nav{display:flex;flex-wrap:wrap;gap:8px;align-items:center}nav{margin:16px 0}button,a.action{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:8px 12px;border:1px solid var(--line);border-radius:8px;background:var(--surface);font:inherit;color:inherit;text-decoration:none;cursor:pointer}button.approve{background:var(--accent);color:white;border-color:var(--accent)}a[aria-current=page]{font-weight:700;border-color:var(--accent)}button:focus-visible,a:focus-visible,input:focus-visible{outline:3px solid #3997b4;outline-offset:3px}label{display:flex;align-items:flex-start;gap:8px;font-size:.875rem;margin:12px 0}input[type=checkbox]{width:20px;height:20px;flex-shrink:0}.warn{color:#80520e}footer{margin-top:24px;font-size:.8rem;color:var(--muted)}@media(prefers-color-scheme:dark){:root{background:#121b22;color:#e6edf2;--surface:#1b2832;--line:#394b56;--muted:#a7bac7;--accent:#145b73}.warn{color:#f2cc85}}";
// Preview-only, fixed diagnostic codes: never include cookies, state, codes,
 // tokens, identity, raw provider errors or exception messages.
const callbackFailures=new Set(["provider-denied","browser-binding","callback-parameters","callback-issuer","state-storage","state-binding","provider-discovery","oidc-grant","token-response","signing-keys","token-signature","token-claims","token-scope","token-expired","session-storage"]);
function failedLogin(env,reason){
  const suffix=env.ADMIN_ENV==="preview"&&callbackFailures.has(reason)?" (STAYSUM: "+reason+")":"";
  return reply("Anmeldung fehlgeschlagen. Bitte rufe die Administration erneut auf."+suffix,403);
}
const startFailures=new Set(["start-discovery","start-crypto","start-storage-cleanup","start-storage-insert","start-authorization-url","session-read","start-unknown"]);
function unavailable(env,reason){
  const suffix=env.ADMIN_ENV==="preview"&&startFailures.has(reason)?" (STAYSUM: "+reason+")":"";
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
function page(entries,filter,notice,canReview){
  const count=status=>entries.filter(e=>e.status===status).length;
  const rows=entries.filter(e=>e.status===filter);
  const max=100;
  const body=rows.slice(0,max).map(e=>{
    const blocked=e.blockers.length>0;
    const blockers=e.blockers.map(b=>esc(reasons[b]??b)).join(" · ");
    const hidden='<input type="hidden" name="example" value="'+esc(canonicalExample(e.example))+'">';
    const form=!canReview?"":e.status==="pending"?'<div class="actions">'+(!blocked?'<form method="post" action="/decision">'+hidden+'<input type="hidden" name="decision" value="approved"><label><input type="checkbox" name="confirmed" value="yes" required> Ich bestätige, dass die reduzierte Wortfolge diese Kategorie fachlich eindeutig belegt.</label><button class="approve">Freigeben</button></form>':'')+'<form method="post" action="/decision">'+hidden+'<input type="hidden" name="decision" value="rejected"><button>Ablehnen</button></form></div>':e.status==="approved"?'<form method="post" action="/decision">'+hidden+'<input type="hidden" name="decision" value="rejected"><button>Freigabe widerrufen</button></form>':"";
    return '<article><p class="phrase">'+esc(e.example.tokens.join(" "))+'</p><p>'+esc(categories[e.example.category])+'</p><small>'+esc(labels[e.status])+'</small>'+(blockers?'<p class="warn">'+blockers+'</p>':"")+form+'</article>';
  }).join("");
  return '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>StaySum Administration</title><style>'+style+'</style></head><body><main><header><span class="brand">StaySum</span><form method="post" action="/logout"><button>Abmelden</button></form></header><h1>Lernbeispiele</h1><p class="muted">Nur die reduzierte Wortfolge beurteilen. Unklare Beispiele ablehnen.</p><div class="counts">'+Object.keys(labels).map(s=>'<div><small>'+labels[s]+'</small><strong>'+count(s)+'</strong></div>').join("")+'</div><nav aria-label="Statusfilter">'+Object.keys(labels).map(s=>'<a class="action" href="/?status='+s+'"'+(filter===s?' aria-current="page"':'')+'>'+labels[s]+'</a>').join("")+'</nav>'+(notice?'<p role="status">'+esc(notice)+'</p>':'')+(body||'<p class="muted">Keine Lernbeispiele in dieser Ansicht.</p>')+(rows.length>max?'<p class="muted">Erste '+max+' von '+rows.length+' Beispielen. Offene Beispiele können nacheinander abgearbeitet werden.</p>':'')+'<h2>Training vorbereiten</h2><p class="muted">Die vollständige reduzierte Quarantäne für die lokale Kandidatenprüfung exportieren. Keine automatische Veröffentlichung.</p><a class="action" href="/export" download>Prüfdaten exportieren</a><footer>Interner PoC · Keine Rechnungsdaten · Export privat behandeln.</footer></main></body></html>';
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
export function createAdminWorker(auth=createAuth()){
  return {
  async fetch(request,env){
    try{
      const url=new URL(request.url),config=authConfig(env);
      if(!config||url.origin!==config.origin)return reply("Zugriff verweigert.",403);
      const origin=config.origin;
      // Logout is explicit and same-origin; render a signed-out landing page
      // rather than immediately restarting SSO. Normal entry starts OIDC.
      if(request.method==="POST"&&url.pathname==="/logout"&&!url.search){
        if(request.headers.get("Origin")!==origin)return reply("Zugriff verweigert.",403);
        return redirect(await auth.logout(request,env,config));
      }
      if(request.method==="GET"&&url.pathname==="/signed-out"&&!url.search){
        return reply('<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>StaySum Administration</title><style>'+style+'</style></head><body><main><h1>Abgemeldet</h1><a class="action" href="/">Erneut anmelden</a></main></body></html>',200,{"Content-Type":"text/html; charset=utf-8"});
      }
      if(request.method==="GET"&&url.pathname===callbackPath){
        try{
          const result=await auth.callback(request,env,config);
          return result?.location?redirect(result):failedLogin(env,result?.failure);
        }catch{return failedLogin(env,"session-storage");}
      }
      let session;
      try{session=await auth.session(request,env,config);}
      catch{return unavailable(env,"session-read");}
      // GET starts the OAuth transaction, never a business mutation. The
      // callback requires the one-time browser-bound state, nonce and PKCE.
      if(request.method==="GET"&&url.pathname==="/login"&&!url.search){
        return session?redirect({location:"/"}):startLogin(auth,request,env,config);
      }
      if(!session)return request.method==="GET"&&url.pathname==="/"?startLogin(auth,request,env,config):reply("Zugriff verweigert.",403);
      if(request.method==="GET"&&url.pathname==="/"){
        const filter=url.searchParams.get("status")??"pending";
        if(!Object.hasOwn(labels,filter)||[...url.searchParams.keys()].some(k=>k!=="status"&&k!=="saved"))return reply("Ungültige Auswahl.",400);
        const {entries}=await snapshot(env.TRAINING);
        return reply(page(entries,filter,url.searchParams.get("saved")==="1"?"Entscheidung gespeichert.":"",session.canReview),200,{"Content-Type":"text/html; charset=utf-8","Referrer-Policy":"same-origin"});
      }
      if(request.method==="GET"&&url.pathname==="/export"&&!url.search){
        const {rows}=await snapshot(env.TRAINING);
        return reply(JSON.stringify(rows),200,{"Content-Type":"application/json; charset=utf-8","Content-Disposition":'attachment; filename="staysum-training-snapshot.json"'});
      }
      if(request.method==="POST"&&url.pathname==="/decision"&&!url.search){
        // A same-origin browser submission is required. No cross-origin CORS.
        if(!session.canReview||request.headers.get("Origin")!==origin)return reply("Zugriff verweigert.",403);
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
      }
      return reply("Nicht gefunden.",404);
    }catch{
      // Do not log records, identity, token or exceptions.
      return reply("Administration derzeit nicht verfügbar.",503);
    }
  }
  };
}
export default createAdminWorker();
