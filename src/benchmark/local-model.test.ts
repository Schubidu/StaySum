// @vitest-environment node
import process from "node:process";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { corpus, challengeCorpus } from "./corpus";
import { evaluate } from "./evaluate";
import { rowPlans } from "../invoice/row-selection";
import { extractionRequest, readExtraction, categoryRequest, decodeSemanticRows } from "../invoice/semantic-selection";

const model = process.env.STAYSUM_BENCHMARK_MODEL;
type Request = {messages:{role:string;content:string}[];schema:unknown};
async function complete(request:Request){
  const response=await fetch("http://127.0.0.1:8080/v1/chat/completions",{method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},signal:AbortSignal.timeout(90_000),body:JSON.stringify({model,messages:request.messages,temperature:0,seed:42,max_tokens:256,response_format:{type:"json_object",schema:request.schema},chat_template_kwargs:{enable_thinking:false}})});
  if(!response.ok)throw Error("HTTP "+response.status);
  const json=await response.json(),choice=json.choices[0];
  let answer:unknown=null;
  try{answer=JSON.parse(choice.message.content);}catch{/* preserve raw output */}
  return {answer,rawContent:choice.message.content,tokens:Number(json.usage?.completion_tokens??0),finishReason:String(choice.finish_reason)};
}

// Only checked-in synthetic documents, fixed loopback, no production dependency.
it.skipIf(!model)("benchmarks a local llama.cpp model",async()=>{
  const results=[];
  for(const test of [...corpus,...challengeCorpus]){
    const start=performance.now();
    const rawRows:{line:string;extraction:Awaited<ReturnType<typeof complete>>;classification:Awaited<ReturnType<typeof complete>>|null}[]=[];
    try {
      for(const row of rowPlans(test.document)){
        const extraction=await complete(extractionRequest(test.document,row));
        const entry={line:row.line.id,extraction,classification:null as Awaited<ReturnType<typeof complete>>|null};
        rawRows.push(entry);
        const decision=readExtraction(test.document,row,extraction.answer);
        const request=categoryRequest(test.document,row,decision);
        if(request)entry.classification=await complete(request);
      }
      const answer=decodeSemanticRows(test.document,rawRows.map(r=>r.extraction.answer),rawRows.map(r=>r.classification?.answer??null));
      const evaluation=evaluate(test,answer);
      results.push({...evaluation,passed:evaluation.passed&&rawRows.every(r=>r.extraction.finishReason==="stop"&&(!r.classification||r.classification.finishReason==="stop")),elapsedMs:Math.round(performance.now()-start),tokens:rawRows.reduce((n,r)=>n+r.extraction.tokens+(r.classification?.tokens??0),0),answer,rawRows});
    }catch(error){
      results.push({...evaluate(test,null),elapsedMs:Math.round(performance.now()-start),error:error instanceof Error?error.message:"Unknown inference failure",rawRows});
    }
  }
  const report={contract:"semantic-selection-v5",model,passed:results.filter(x=>x.passed).length,total:results.length,developmentPassed:results.slice(0,corpus.length).filter(x=>x.passed).length,challengePassed:results.slice(corpus.length).filter(x=>x.passed).length,results};
  mkdirSync("benchmark-results",{recursive:true});
  writeFileSync("benchmark-results/report.json",JSON.stringify(report,null,2)+"\n");
  console.info(JSON.stringify({model,passed:report.passed,total:report.total,results:results.map(x=>({id:x.id,passed:x.passed,valid:x.valid,elapsedMs:x.elapsedMs,error:x.error}))},null,2));
  expect(results.every(x=>x.passed)).toBe(true);
},1_200_000);
