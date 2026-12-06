import {describe,it,expect} from "vitest";
import {createAdminWorker} from "./admin-worker.mjs";
import {canonicalExample} from "./contract.mjs";
const origin="https://staysum-admin.schult.dev";
const make=(tokens,category,status="pending")=>({example:canonicalExample({tokens,category}),received_day:"2026-01-01",status});
function harness(rows){
  let reads=0;
  const env={ADMIN_ENABLED:"true",ADMIN_ENV:"production",ADMIN_ORIGIN:origin,ALETSAF_CLIENT_ID:"u7xQwxtLY7P9uPmnn4ZklSZS",TRAINING:{prepare(sql){
    if(sql.startsWith("SELECT"))return {all:async()=>{reads++;return {success:true,results:structuredClone(rows)};}};
    return {bind:(decision,example,status)=>({run:async()=>{const r=rows.find(x=>x.example===example&&x.status===status);if(r)r.status=decision;return {success:true,meta:{changes:r?1:0}};}})};
  }}};
  const identity={session:{canReview:true}};
  const admin=createAdminWorker({session:async()=>identity.session});
  const get=(path="/",options={})=>admin.fetch(new Request(origin+path,options),env);
  const decide=(row,decision,confirmed=true,site=origin)=>get("/decision",{method:"POST",headers:{Origin:site,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({example:row.example,decision,...(confirmed?{confirmed:"yes"}:{})})});
  return {env,identity,admin,get,decide,reads:()=>reads};
}
describe("private learning administration",()=>{
  it("fails closed without an authenticated session or exact enabled runtime config",async()=>{
    const h=harness([]);
    h.identity.session=null;
    expect((await h.get("/")).status).toBe(303);
    expect((await h.get("/export")).status).toBe(403);
    expect((await h.admin.fetch(new Request("https://other.invalid/"),h.env)).status).toBe(403);
    h.env.ADMIN_ENABLED="false";
    expect((await h.get()).status).toBe(403);
    expect(h.reads()).toBe(0);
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
