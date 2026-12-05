// @vitest-environment node
import {describe,it,expect,vi} from "vitest";
import worker from "./worker.mjs";
import {previewOrigin,uploadUrl,modelVersion,maxBytes} from "./contract.mjs";

const valid={schema:1,model:modelVersion,examples:[{tokens:["zimmer"],category:"accommodation"}]};
function req(body=valid,origin=previewOrigin,method="POST"){
  return new Request(uploadUrl,{method,headers:{Origin:origin,"Content-Type":"application/json"},body:method==="POST"?JSON.stringify(body):undefined});
}
function env(){
  const bind=vi.fn(example=>({example}));
  const prepare=vi.fn(()=>({bind}));
  const batch=vi.fn(async statements=>statements.map(()=>({success:true,meta:{changes:1}})));
  return {TRAINING:{prepare,batch},INGEST_LIMIT:{limit:vi.fn(async()=>({success:true}))},bind};
}
describe("quarantine ingress",()=>{
  it("accepts only canonical qualified-schema data, deduplicating within a request",async()=>{
    const e=env(),body={...valid,examples:[valid.examples[0],valid.examples[0]]};
    const r=await worker.fetch(req(body),e);
    expect(r.status).toBe(202);
    expect(await r.json()).toEqual({stored:1,notStored:0});
    expect(e.bind).toHaveBeenCalledTimes(1);
    expect(JSON.parse(e.bind.mock.calls[0][0])).toEqual({schema:1,model:modelVersion,tokens:["zimmer"],category:"accommodation"});
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe(previewOrigin);
  });
  it("rejects foreign origin, unknown fields, unknown tokens and wrong method without writing",async()=>{
    const e=env();
    expect((await worker.fetch(req(valid,"https://other.invalid"),e)).status).toBe(403);
    expect((await worker.fetch(req({...valid,invoice:"private"}),e)).status).toBe(400);
    expect((await worker.fetch(req({...valid,examples:[{tokens:["private"],category:"accommodation"}]}),e)).status).toBe(400);
    expect((await worker.fetch(req(valid,previewOrigin,"GET"),e)).status).toBe(405);
    expect(e.TRAINING.batch).not.toHaveBeenCalled();
  });
  it("limits bodies even without content-length and fails closed on rate limit",async()=>{
    const e=env();
    expect((await worker.fetch(req({...valid,padding:"x".repeat(maxBytes)}),e)).status).toBe(400);
    e.INGEST_LIMIT.limit.mockResolvedValue({success:false});
    expect((await worker.fetch(req(),e)).status).toBe(429);
    expect(e.TRAINING.batch).not.toHaveBeenCalled();
  });
  it("reports DB failure without exposing payload or exception",async()=>{
    const e=env();e.TRAINING.batch.mockRejectedValue(new Error("sensitive exception"));
    const r=await worker.fetch(req(),e);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({error:"unavailable"});
  });
});
