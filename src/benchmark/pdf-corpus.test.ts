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

const require=createRequire(import.meta.url);
const fontDir=join(dirname(require.resolve("pdfjs-dist/package.json")),"standard_fonts")+sep;
const ordered=<T,>(v:T[])=>v.map(x=>JSON.stringify(x)).sort();
const number=(n:bigint|null)=>n===null?null:Number(n);
describe("PDF corpus: real PDF.js text extraction, then local PoC",()=>{
  it("measures 30 fixed synthetic cases and preserves the report",async()=>{
    expect(pdfFixtures).toHaveLength(30);
    expect(new Set(pdfFixtures.map(c=>c.id)).size).toBe(30);
    const results=[];
    for(const fixture of pdfFixtures){
      const loading=getDocument({data:fixturePdf(fixture.pages),standardFontDataUrl:fontDir,useSystemFonts:true});
      const pdf=await loading.promise;
      try{
        const doc=await readPdfText(pdf,Util.transform);
        expect(doc.pageCount).toBe(fixture.pages.length);
        const plan=analyzeDocument(doc);
        if(fixture.unsupported){
          results.push({id:fixture.id,description:fixture.description,pass:!plan.currency,unsupported:true,groupsMatch:!plan.currency,totalMatch:!plan.currency,reviewMatch:!plan.currency});
          continue;
        }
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
    const report={schema:1,cases:results.length,passed:results.filter(x=>x.pass).length,groupsMatched:results.filter(x=>x.groupsMatch).length,totalsMatched:results.filter(x=>x.totalMatch).length,reviewMatched:results.filter(x=>x.reviewMatch).length,results};
    console.log("StaySum PDF corpus:",JSON.stringify({...report,results:undefined}));
    // Contains generated synthetic cases only. Never run this reporter on real invoices.
    if(process.env.STAYSUM_PDF_REPORT==="1"){
      await mkdir("benchmark-report",{recursive:true});
      await writeFile("benchmark-report/pdf-corpus.json",JSON.stringify(report,null,2));
    }
    expect(results).toHaveLength(30);
    // Freeze known failures from the initial measured baseline, not just a score.
    const knownFailures=new Set(["11-reordered-columns","12-unit-price-quantity","26-separate-tax-summary"]);
    expect(results.filter(x=>!x.pass&&!knownFailures.has(x.id)).map(x=>x.id)).toEqual([]);
  },120_000);
});
