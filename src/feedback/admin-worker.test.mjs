import {describe,it,expect} from "vitest";
import {createAdminWorker} from "./admin-worker.mjs";
import {canonicalExample} from "./contract.mjs";
const origin="https://staysum-admin.schult.dev";
const make=(tokens,category,status="pending")=>({example:canonicalExample({tokens,category}),received_day:"2026-01-01",status});
function harness(rows){
  let reads=0,starts=0,logouts=0;
  const env={ADMIN_ENABLED:"true",ADMIN_ENV:"production",ADMIN_ORIGIN:origin,ALETSAF_CLIENT_ID:"u7xQwxtLY7P9uPmnn4ZklSZS",TRAINING:{prepare(sql){
    if(sql.startsWith("SELECT"))return {all:async()=>{reads++;return {success:true,results:structuredClone(rows)};}};
    return {bind:(decision,example,status)=>({run:async()=>{const r=rows.find(x=>x.example===example&&x.status===status);if(r)r.status=decision;return {success:true,meta:{changes:r?1:0}};}})};
  }}};
  const identity={session:{canReview:true}};
  const admin=createAdminWorker({session:async()=>identity.session,callback:async()=>({failure:"browser-binding"}),start:async()=>{starts++;return {location:"https://auth.schult.dev/authorize?test=1",cookies:["__Host-staysum-login=test; Path=/; Secure; HttpOnly; SameSite=Lax"]};},logout:async()=>{logouts++;return {location:"/signed-out",cookies:[]};}});
  const get=(path="/",options={})=>admin.fetch(new Request(origin+path,options),env);
  const decide=(row,decision,confirmed=true,site=origin)=>get("/decision",{method:"POST",headers:{Origin:site,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({example:row.example,decision,...(confirmed?{confirmed:"yes"}:{})})});
  return {env,identity,admin,get,decide,reads:()=>reads,starts:()=>starts,logouts:()=>logouts};
}
describe("private learning administration",()=>{
  it("shows only allowlisted start diagnostics in previews and stays generic in production",async()=>{
    const h=harness([]);
    const admin=createAdminWorker({session:async()=>null,start:async()=>({failure:"start-discovery"})});
    const prod=await admin.fetch(new Request(origin),h.env);
    expect(prod.status).toBe(503);
    expect(await prod.text()).toBe("Administration derzeit nicht verfügbar.");
    const previewOrigin="https://pr-3.staysum-admin.schult.dev";
    const env={...h.env,ADMIN_ENV:"preview",ADMIN_ORIGIN:previewOrigin,ALETSAF_CLIENT_ID:"prv_"+"x".repeat(22)};
    for(const path of ["/","/login"]){
      const response=await admin.fetch(new Request(previewOrigin+path),env);
      expect(response.status).toBe(503);
      expect(await response.text()).toContain("STAYSUM: start-discovery");
    }
    const invalid=createAdminWorker({session:async()=>null,start:async()=>({failure:"private-error"})});
    const response=await invalid.fetch(new Request(previewOrigin),env);
    expect(await response.text()).toBe("Administration derzeit nicht verfügbar. (STAYSUM: start-unknown)");
  });
  it("fails closed without an authenticated session or exact enabled runtime config",async()=>{
    const h=harness([]);
    h.identity.session=null;
    const login=await h.get("/");
    expect(login.status).toBe(303);
    expect(login.headers.get("Location")).toBe("https://auth.schult.dev/authorize?test=1");
    expect(login.headers.get("Set-Cookie")).toContain("__Host-staysum-login=");
    expect(login.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(h.starts()).toBe(1);
    expect((await h.get("/export")).status).toBe(403);
    expect((await h.admin.fetch(new Request("https://other.invalid/"),h.env)).status).toBe(403);
    h.env.ADMIN_ENABLED="false";
    expect((await h.get()).status).toBe(403);
    expect(h.reads()).toBe(0);
    expect(h.starts()).toBe(1);
  });
  it("direct entry and legacy login URL start OIDC without a POST; API and decisions remain protected",async()=>{
    const h=harness([]);
    h.identity.session=null;
    expect((await h.get("/login")).headers.get("Location")).toBe("https://auth.schult.dev/authorize?test=1");
    expect((await h.get("/login",{method:"POST"})).status).toBe(403);
    expect((await h.get("/export")).status).toBe(403);
    expect((await h.get("/decision",{method:"POST",headers:{Origin:origin}})).status).toBe(403);
    expect(h.starts()).toBe(1);
    expect(h.reads()).toBe(0);
  });
  it("keeps authenticated forms same-origin and does not immediately re-login after logout",async()=>{
    const h=harness([]);
    const page=await h.get("/");
    expect(page.headers.get("Referrer-Policy")).toBe("same-origin");
    expect((await h.get("/logout",{method:"POST",headers:{Origin:"null"}})).status).toBe(403);
    expect((await h.get("/logout",{method:"POST",headers:{Origin:origin}})).headers.get("Location")).toBe("/signed-out");
    expect(h.logouts()).toBe(1);
    expect((await h.get("/signed-out")).status).toBe(200);
    expect(h.starts()).toBe(0);
  });
  it("exposes only fixed callback diagnostics in a preview, not production",async()=>{
    const h=harness([]);
    const path="/api/auth/aletsaf/callback?code=private-test-code&state=private-test-state";
    const prod=await h.get(path);
    expect(prod.status).toBe(403);
    expect(await prod.text()).not.toContain("browser-binding");
    const previewOrigin="https://pr-3.staysum-admin.schult.dev";
    const preview=await h.admin.fetch(new Request(previewOrigin+path),{...h.env,ADMIN_ENV:"preview",ADMIN_ORIGIN:previewOrigin,ALETSAF_CLIENT_ID:"prv_"+"x".repeat(22)});
    const body=await preview.text();
    expect(preview.status).toBe(403);
    expect(body).toContain("STAYSUM: browser-binding");
    expect(body).not.toContain("private-test");
  });
  it("read-only scope cannot change a record",async()=>{
    const row=make(["parking","garage"],"parking"),h=harness([row]);
    h.identity.session={canReview:false};
    expect((await h.get()).status).toBe(200);
    expect((await h.decide(row,"approved")).status).toBe(403);
    expect(row.status).toBe("pending");
  });
  it("lists and exports only validated minimized rows after authentication",async()=>{
    const rows=[make(["parking","garage"],"parking"),make(["discount"],"breakfast")],h=harness(rows);
    const r=await h.get(),html=await r.text();
    expect(r.status).toBe(200);
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    expect(html).toContain("parking garage");
    expect(html).toContain("Leistung nicht eindeutig");
    expect(html).toContain("Freigeben");
    const document=new DOMParser().parseFromString(html,"text/html");
    expect(document.querySelectorAll("script")).toHaveLength(0);
    expect(document.querySelector('form[action="/decision"] input[name="example"]')?.getAttribute("value")).toBe(rows[0].example);
    expect(document.querySelector('input[name="confirmed"]')?.required).toBe(true);
    expect(document.querySelector('nav [aria-current="page"]')?.textContent).toBe("Offen");
    const exported=await h.get("/export");
    expect(exported.headers.get("Content-Disposition")).toContain("attachment");
    expect(await exported.json()).toEqual(rows);
  });
  it("requires same-origin POST, explicit confirmation and a fresh quality screen; supports revocation",async()=>{
    const good=make(["parking","garage"],"parking"),bad=make(["discount"],"breakfast"),h=harness([good,bad]);
    expect((await h.decide(good,"approved",true,"https://other.invalid")).status).toBe(403);
    expect((await h.decide(good,"approved",false)).status).toBe(409);
    expect((await h.decide(bad,"approved")).status).toBe(409);
    expect((await h.decide(good,"approved")).status).toBe(303);
    expect(good.status).toBe("approved");
    expect((await h.decide(good,"approved")).status).toBe(409);
    expect((await h.decide(good,"rejected")).status).toBe(303);
    expect(good.status).toBe("rejected");
    expect((await h.decide(good,"approved")).status).toBe(409);
  });
  it("blocks conflicting labels and malformed snapshots",async()=>{
    const a=make(["garage"],"parking"),b=make(["garage"],"breakfast"),h=harness([a,b]);
    expect((await h.decide(a,"approved")).status).toBe(409);
    b.example="invalid";
    expect((await h.get()).status).toBe(503);
    expect((await h.get("/export")).status).toBe(503);
  });
});
