import {describe,it,expect} from "vitest";
import admin from "./admin-worker.mjs";
import {canonicalExample} from "./contract.mjs";
const origin="https://staysum-admin.schult.dev";
const make=(tokens,category,status="pending")=>({example:canonicalExample({tokens,category}),received_day:"2026-01-01",status});
function harness(rows){
  let reads=0;
  const env={ADMIN_AUD:"aud-test",ADMIN_EMAIL:"operator@example.invalid",TRAINING:{prepare(sql){
    if(sql.startsWith("SELECT"))return {all:async()=>{reads++;return {success:true,results:structuredClone(rows)};}};
    return {bind:(decision,example,status)=>({run:async()=>{const r=rows.find(x=>x.example===example&&x.status===status);if(r)r.status=decision;return {success:true,meta:{changes:r?1:0}};}})};
  }}};
  const ctx={access:{aud:"aud-test",getIdentity:async()=>({email:"operator@example.invalid"})}};
  const get=(path="/",context=ctx,options={})=>admin.fetch(new Request(origin+path,options),env,context);
  const decide=(row,decision,confirmed=true,site=origin)=>get("/decision",ctx,{method:"POST",headers:{Origin:site,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({example:row.example,decision,...(confirmed?{confirmed:"yes"}:{})})});
  return {env,ctx,get,decide,reads:()=>reads};
}
describe("private learning administration",()=>{
  it("fails closed before reading the database without trusted Access identity, correct audience and configured email",async()=>{
    const h=harness([]);
    expect((await h.get("/",{})).status).toBe(403);
    expect((await h.get("/",{access:{...h.ctx.access,aud:"wrong"}})).status).toBe(403);
    expect((await h.get("/",{access:{...h.ctx.access,getIdentity:async()=>({email:"other@example.invalid"})}})).status).toBe(403);
    expect((await admin.fetch(new Request("https://other.invalid/"),h.env,h.ctx)).status).toBe(403);
    h.env.ADMIN_EMAIL="";
    expect((await h.get()).status).toBe(403);
    expect(h.reads()).toBe(0);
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
