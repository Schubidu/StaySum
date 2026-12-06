// @vitest-environment node
import process from "node:process";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { corpus, challengeCorpus } from "./corpus";
import { evaluate } from "./evaluate";
import { rowPlans, rowRequest, decodeRows } from "../invoice/row-selection";

const model = process.env.STAYSUM_BENCHMARK_MODEL;
// Opt-in development benchmark. Only checked-in synthetic fixtures can be sent.
// Fixed loopback endpoint, no redirects and no production browser dependency.
it.skipIf(!model)("benchmarks a local llama.cpp model",async()=>{
  const results=[];
  for(const test of [...corpus,...challengeCorpus]){
    const start=performance.now();
    const rawRows: {line:string;rawContent:string;answer:unknown;tokens:number;finishReason:string}[]=[];
    try {
      for(const row of rowPlans(test.document)){
        const {messages,schema}=rowRequest(test.document,row);
        const response=await fetch("http://127.0.0.1:8080/v1/chat/completions",{method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},signal:AbortSignal.timeout(90_000),body:JSON.stringify({model,messages,temperature:0,seed:42,max_tokens:256,response_format:{type:"json_object",schema},chat_template_kwargs:{enable_thinking:false}})});
        if(!response.ok)throw Error("HTTP "+response.status+" "+row.line.id);
        const json=await response.json(),choice=json.choices[0];
        let answer:unknown=null;
        try{answer=JSON.parse(choice.message.content);}catch{/* retain raw output for diagnostics */}
        rawRows.push({line:row.line.id,rawContent:choice.message.content,answer,tokens:json.usage?.completion_tokens??0,finishReason:choice.finish_reason});
      }
      const answer=decodeRows(test.document,rawRows.map(r=>r.answer));
      const evaluation=evaluate(test,answer);
      results.push({...evaluation,passed:evaluation.passed&&rawRows.every(r=>r.finishReason==="stop"),elapsedMs:Math.round(performance.now()-start),tokens:rawRows.reduce((n,r)=>n+r.tokens,0),answer,rawRows});
    }catch(error){
      results.push({...evaluate(test,null),elapsedMs:Math.round(performance.now()-start),error:error instanceof Error?error.message:"Unknown inference failure",rawRows});
    }
  }
  const report={contract:"structure-assisted-v4",model,passed:results.filter(x=>x.passed).length,total:results.length,developmentPassed:results.slice(0,corpus.length).filter(x=>x.passed).length,challengePassed:results.slice(corpus.length).filter(x=>x.passed).length,results};
  mkdirSync("benchmark-results",{recursive:true});
  writeFileSync("benchmark-results/report.json",JSON.stringify(report,null,2)+"\n");
  console.info(JSON.stringify({model,passed:report.passed,total:report.total,results:results.map(x=>({id:x.id,passed:x.passed,valid:x.valid,elapsedMs:x.elapsedMs,error:x.error}))},null,2));
  expect(results.every(x=>x.passed)).toBe(true);
},1_200_000);
