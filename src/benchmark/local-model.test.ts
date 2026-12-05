// @vitest-environment node
import process from "node:process";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { corpus } from "./corpus";
import { evaluate } from "./evaluate";
import { extractionMessages } from "./prompt";
import { decodeSelection, selectionSchema } from "../invoice/evidence-catalog";

const model = process.env.STAYSUM_BENCHMARK_MODEL;
// Opt-in development benchmark. Only checked-in synthetic fixtures can be sent.
// Fixed loopback endpoint, no redirects and no production browser dependency.
it.skipIf(!model)("benchmarks a local llama.cpp model",async()=>{
  const results=[];
  for(const test of corpus){
    const start=performance.now();
    try {
      const response=await fetch("http://127.0.0.1:8080/v1/chat/completions",{method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},signal:AbortSignal.timeout(180_000),body:JSON.stringify({model,messages:extractionMessages(test.document),temperature:0,seed:42,max_tokens:4096,response_format:{type:"json_object",schema:selectionSchema},chat_template_kwargs:{enable_thinking:false}})});
      if(!response.ok)throw Error("HTTP "+response.status);
      const json=await response.json();
      const choice=json.choices[0];
      const content=choice.message.content;
      let answer: unknown=null;
      let decodeError: string | undefined;
      try { answer=decodeSelection(test.document,JSON.parse(content)); } catch(error) { decodeError=error instanceof Error?error.message:"Invalid selection"; }
      const evaluation=evaluate(test,answer);
      results.push({...evaluation,error:decodeError??evaluation.error,passed:evaluation.passed&&choice.finish_reason==="stop",elapsedMs:Math.round(performance.now()-start),finishReason:choice.finish_reason,tokens:json.usage?.completion_tokens,answer,rawContent:content});
    }catch(error){
      results.push({...evaluate(test,null),elapsedMs:Math.round(performance.now()-start),error:error instanceof Error?error.message:"Unknown inference failure"});
    }
  }
  const report={contract:"selection-v2",model,passed:results.filter(x=>x.passed).length,total:results.length,results};
  mkdirSync("benchmark-results",{recursive:true});
  writeFileSync("benchmark-results/report.json",JSON.stringify(report,null,2)+"\n");
  console.info(JSON.stringify({model,passed:report.passed,total:report.total,results:results.map(x=>({id:x.id,passed:x.passed,valid:x.valid,elapsedMs:x.elapsedMs,error:x.error}))},null,2));
  expect(results.every(x=>x.passed)).toBe(true);
},1_200_000);
