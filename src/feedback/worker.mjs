import { canonicalExample, maxBytes, previewOrigin, validateContribution } from "./contract.mjs";

function reply(status,body,origin) {
  const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Vary":"Origin"};
  if(origin===previewOrigin)headers["Access-Control-Allow-Origin"]=origin;
  if(status===204)return new Response(null,{status,headers:{...headers,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Access-Control-Max-Age":"600"}});
  return Response.json(body,{status,headers});
}

async function readLimited(request) {
  if(!request.body)throw Error("missing");
  const reader=request.body.getReader();
  const parts=[];let size=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>maxBytes){await reader.cancel();throw Error("large");}
      parts.push(value);
    }
    const bytes=new Uint8Array(size);let offset=0;
    for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  } finally {reader.releaseLock();}
}

export default {
  async fetch(request,env) {
    const origin=request.headers.get("Origin");
    const url=new URL(request.url);
    if(url.pathname!=="/v1/contributions"||url.search)return reply(404,{error:"not_found"},origin);
    if(origin!==previewOrigin)return reply(403,{error:"origin"},origin);
    if(request.method==="OPTIONS")return reply(204,null,origin);
    if(request.method!=="POST")return reply(405,{error:"method"},origin);
    if(request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase()!=="application/json")return reply(415,{error:"type"},origin);
    if(Number(request.headers.get("Content-Length"))>maxBytes)return reply(413,{error:"size"},origin);
    try {
      // Global per-location limit, no IP/user identifier. Origin is not authentication.
      if(!(await env.INGEST_LIMIT.limit({key:"training-poc"})).success)return reply(429,{error:"rate"},origin);
      let body;
      try{body=await readLimited(request);}catch{return reply(400,{error:"invalid_body"},origin);}
      if(!validateContribution(body))return reply(400,{error:"invalid_schema"},origin);
      const examples=[...new Set(body.examples.map(canonicalExample))];
      // Pending-only data, no raw invoice text, no IDs, no request logs.
      // Atomic INSERT SELECT keeps a hard cap on the PoC quarantine.
      const statements=examples.map(example=>env.TRAINING.prepare(
        "INSERT INTO training_quarantine(example) SELECT ? WHERE (SELECT COUNT(*) FROM training_quarantine WHERE received_day=date('now')) < 200 AND (SELECT COUNT(*) FROM training_quarantine) < 5000 ON CONFLICT(example) DO NOTHING"
      ).bind(example));
      const results=await env.TRAINING.batch(statements);
      if(results.some(r=>!r.success))return reply(503,{error:"unavailable"},origin);
      const stored=results.reduce((n,r)=>n+(r.meta?.changes??0),0);
      return reply(202,{stored,notStored:examples.length-stored},origin);
    }catch{
      // Do not log request content or error objects containing request data.
      return reply(503,{error:"unavailable"},origin);
    }
  }
};
