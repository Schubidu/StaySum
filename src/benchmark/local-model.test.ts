// @vitest-environment node
import process from "node:process";
import { expect, it } from "vitest";
import { corpus } from "./corpus";
import { evaluate } from "./evaluate";
import { extractionMessages } from "./prompt";

const model = process.env.STAYSUM_BENCHMARK_MODEL;
// Opt-in development benchmark. Only checked-in synthetic fixtures can be sent.
// Fixed loopback endpoint, no redirects and no production browser dependency.
it.skipIf(!model)("benchmarks a local llama.cpp model",async()=>{
  const results=[];
  for(const test of corpus){
    const start=performance.now();
    try {
      const response=await fetch("http://127.0.0.1:8080/v1/chat/completions",{method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},signal:AbortSignal.timeout(180_000),body:JSON.stringify({model,messages:extractionMessages(test.document),temperature:0,seed:42,max_tokens:4096,response_format:{type:"json_object"},chat_template_kwargs:{enable_thinking:false}})});
      if(!response.ok)throw Error("HTTP "+response.status);
      const json=await response.json();
      const answer=JSON.parse(json.choices[0].message.content);
      results.push({...evaluate(test,answer),elapsedMs:Math.round(performance.now()-start),finishReason:json.choices[0].finish_reason,tokens:json.usage?.completion_tokens});
    }catch{
      results.push({...evaluate(test,null),elapsedMs:Math.round(performance.now()-start)});
    }
  }
  console.info(JSON.stringify({model,passed:results.filter(x=>x.passed).length,total:results.length,results},null,2));
  expect(results.every(x=>x.passed)).toBe(true);
},1_200_000);
