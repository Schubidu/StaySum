// @vitest-environment node
import {describe,it,expect} from "vitest";
import {getDocument,Util} from "pdfjs-dist/legacy/build/pdf.mjs";
import {createRequire} from "node:module";
import {dirname,join,sep} from "node:path";
import {mkdir,writeFile} from "node:fs/promises";
import {readPdfText} from "../invoice/pdf-text";
import {analyzeDocument,extractionFromPlan} from "../invoice/poc";
import {summarize} from "../invoice/summary";
import {pdfFixtures} from "./pdf-fixtures";
import {fixturePdf} from "./synthetic-pdf";
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {buildCandidate} from "../classifier/candidate";
import {canonicalExample} from "../feedback/contract.mjs";

const require=createRequire(import.meta.url);
const fontDir=join(dirname(require.resolve("pdfjs-dist/package.json")),"standard_fonts")+sep;
const ordered=<T,>(v:T[])=>v.map(x=>JSON.stringify(x)).sort();
const number=(n:bigint|null)=>n===null?null:Number(n);
describe("PDF corpus: real PDF.js text extraction, then local PoC",()=>{
  it("measures 34 fixed synthetic cases and preserves the report",async()=>{
    expect(pdfFixtures).toHaveLength(34);
    expect(new Set(pdfFixtures.map(c=>c.id)).size).toBe(34);
    const snapshotPath=process.env.STAYSUM_TRAINING_SNAPSHOT;
    if(snapshotPath&&process.env.CI)throw Error("Private training snapshots are prohibited in CI");
    // CI only trains a fictional approved example. Actual snapshot use is local, explicit.
    const input=snapshotPath?JSON.parse(await readFile(snapshotPath,"utf8")):[{example:canonicalExample({tokens:["parking","garage"],category:"parking"}),status:"approved",received_day:"2025-01-01"}];
    const training=buildCandidate(input);
    const results=[];
    const candidateFailures:string[]=[];
    for(const fixture of pdfFixtures){
      const loading=getDocument({data:fixturePdf(fixture.pages),standardFontDataUrl:fontDir,useSystemFonts:true});
      const pdf=await loading.promise;
      try{
        const doc=await readPdfText(pdf,Util.transform);
        expect(doc.pageCount).toBe(fixture.pages.length);
        const plan=analyzeDocument(doc,{},training.baseline);
        const candidatePlan=analyzeDocument(doc,{},training.candidate);
        if(fixture.unsupported){
          if(candidatePlan.currency)candidateFailures.push(fixture.id);
          results.push({id:fixture.id,description:fixture.description,pass:!plan.currency,unsupported:true,groupsMatch:!plan.currency,totalMatch:!plan.currency,reviewMatch:!plan.currency});
          continue;
        }
        try{
          const candidateResult=summarize(doc,extractionFromPlan(doc,candidatePlan));
          const groups=candidateResult.groups.map(x=>({category:x.category,tax:x.tax,gross:number(x.gross),net:number(x.net),vat:number(x.vat),count:x.count}));
          if(JSON.stringify(ordered(groups))!==JSON.stringify(ordered(fixture.groups))||number(candidateResult.total)!==fixture.total||number(candidateResult.printedTotal)!==fixture.printed||candidateResult.reconciliation!==fixture.reconciliation||Boolean(candidateResult.review.length)!==fixture.review)candidateFailures.push(fixture.id);
        }catch{candidateFailures.push(fixture.id);}
        let groupsMatch=false,totalMatch=false,reviewMatch=false;
        try{
          const result=summarize(doc,extractionFromPlan(doc,plan));
          const groups=result.groups.map(x=>({category:x.category,tax:x.tax,gross:number(x.gross),net:number(x.net),vat:number(x.vat),count:x.count}));
          groupsMatch=JSON.stringify(ordered(groups))===JSON.stringify(ordered(fixture.groups));
          totalMatch=number(result.total)===fixture.total&&number(result.printedTotal)===fixture.printed&&result.reconciliation===fixture.reconciliation;
          reviewMatch=Boolean(result.review.length)===fixture.review;
          results.push({id:fixture.id,description:fixture.description,pass:groupsMatch&&totalMatch&&reviewMatch,groupsMatch,totalMatch,reviewMatch,expected:fixture.groups,actual:groups,reconciliation:result.reconciliation,expectedTotal:fixture.total,actualTotal:number(result.total),expectedPrinted:fixture.printed,actualPrinted:number(result.printedTotal)});
        }catch(e){results.push({id:fixture.id,description:fixture.description,pass:false,groupsMatch,totalMatch,reviewMatch,error:e instanceof Error?e.message:"Unknown error"});}
      }finally{await loading.destroy();}
    }
    const model=JSON.stringify(training.candidate.snapshot());
    const modelBytes=Buffer.byteLength(model);
    const modelHash=createHash("sha256").update(model).digest("hex");
    const candidateReport={mode:snapshotPath?"local-approved":"synthetic-smoke",added:training.added,cases:results.length,passed:results.length-candidateFailures.length,failures:candidateFailures,phraseRegressions:training.regressions,baselineCorrect:training.phrases.filter(x=>x.expected===x.baseline).length,candidateCorrect:training.phrases.filter(x=>x.expected===x.candidate).length,weightBytes:training.candidate.weightBytes,modelBytes,modelHash};
    const report={schema:1,candidate:candidateReport,cases:results.length,passed:results.filter(x=>x.pass).length,groupsMatched:results.filter(x=>x.groupsMatch).length,totalsMatched:results.filter(x=>x.totalMatch).length,reviewMatched:results.filter(x=>x.reviewMatch).length,results};
    console.log("StaySum PDF corpus:",JSON.stringify({...report,results:undefined}));
    // Contains generated synthetic cases only. Never run this reporter on real invoices.
    if(process.env.STAYSUM_PDF_REPORT==="1"&&!snapshotPath){
      await mkdir("benchmark-report",{recursive:true});
      await writeFile("benchmark-report/pdf-corpus.json",JSON.stringify(report,null,2));
    }
    expect(results).toHaveLength(34);
    expect(results.filter(x=>!x.pass).map(x=>x.id)).toEqual([]);
    expect(candidateFailures).toEqual([]);
    expect(training.regressions).toBe(0);
    expect(modelBytes).toBeLessThan(1024*1024);
    // This private candidate is an evaluation artifact, not a released model.
    // The browser does not load it, and CI never publishes it.
    if(snapshotPath){
      await mkdir(".training-private",{recursive:true,mode:0o700});
      await writeFile(".training-private/candidate-"+modelHash+".json",model,{mode:0o600,flag:"wx"});
    }
  },120_000);
});
