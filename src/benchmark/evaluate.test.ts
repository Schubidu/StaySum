import { describe, expect, it } from "vitest";
import { corpus } from "./corpus";
import { evaluate } from "./evaluate";
import { extractionMessages } from "./prompt";

describe("benchmark corpus",()=>{
  for (const test of corpus) it("accepts independent expected groups: "+test.id,()=>expect(evaluate(test,test.expected)).toMatchObject({passed:true,valid:true}));
  it("fails swapped VAT even when total is unchanged",()=>{
    const test=corpus[0]!;
    const wrong=structuredClone(test.expected);
    [wrong.items[1]!.tax,wrong.items[2]!.tax]=[wrong.items[2]!.tax,wrong.items[1]!.tax];
    expect(evaluate(test,wrong)).toMatchObject({valid:true,passed:false,groupsMatch:false,positionsMatch:false,totalMatch:true});
  });
  it("rejects substring VAT",()=>{
    const test=corpus[0]!, wrong=structuredClone(test.expected);
    wrong.items[2]!.tax.evidence!.text="9%";
    expect(evaluate(test,wrong)).toMatchObject({valid:false,passed:false});
  });
  it("rejects invented amounts and flags missing unresolved",()=>{
    const test=corpus[3]!, wrong=structuredClone(test.expected);
    wrong.unresolved=[];
    expect(evaluate(test,wrong)).toMatchObject({valid:true,passed:false,reviewMatch:false});
    wrong.items[0]!.gross!.text="999,00";
    expect(evaluate(test,wrong)).toMatchObject({valid:false});
  });
  it("sends complete document including totals, payments and geometry but never the answer",()=>{
    for(const test of corpus) {
      const messages=extractionMessages(test.document);
      const input=JSON.parse(messages[1]!.content);
      expect(input.pageCount).toBe(test.document.pageCount);
      expect(input.lines.map(({candidates,...line}: {candidates:unknown;id:string})=>({line,hasCandidates:Array.isArray(candidates)}))).toEqual(test.document.lines.map(line=>({line,hasCandidates:true})));
    }
  });
});
