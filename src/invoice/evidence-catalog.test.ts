import { describe, expect, it } from "vitest";
import { corpus } from "../benchmark/corpus";
import { evaluate } from "../benchmark/evaluate";
import type { Evidence } from "./model";
import { decodeSelection, evidenceCatalog } from "./evidence-catalog";

function goldenSelection(test: typeof corpus[number]) {
  const candidates=evidenceCatalog(test.document);
  const id=(e?: Evidence)=>{
    if(!e)return "";
    const start=e.start??test.document.lines.find(l=>l.id===e.line)?.text.indexOf(e.text);
    const c=candidates.find(c=>c.line===e.line&&c.text===e.text&&c.start===start);
    if(!c)throw Error("Missing candidate: "+JSON.stringify(e));
    return c.id;
  };
  return {currency:id(test.expected.currency),total:id(test.expected.grossTotal),unresolved:test.expected.unresolved,items:test.expected.items.map(i=>({line:i.description.line,category:i.category,gross:id(i.gross),net:id(i.net),vat:id(i.taxAmount),tax:id(i.tax.evidence)}))};
}
describe("lexical evidence catalog and selection contract",()=>{
  for(const test of corpus)it("round-trips gold evidence: "+test.id,()=>{
    expect(evaluate(test,decodeSelection(test.document,goldenSelection(test))).passed).toBe(true);
  });
  it("rejects generated numeric values and wrong reference kinds",()=>{
    const test=corpus[0]!,selection=goldenSelection(test);
    expect(()=>decodeSelection(test.document,{...selection,total:102})).toThrow();
    expect(()=>decodeSelection(test.document,{...selection,total:"T1"})).toThrow();
    expect(()=>decodeSelection(test.document,{...selection,total:"A999"})).toThrow();
  });
  it("keeps all repeated amount spans distinct",()=>{
    const c=evidenceCatalog(corpus[2]!.document).filter(c=>c.line==="P1L5"&&c.text==="5,00");
    expect(c.map(c=>c.start)).toEqual([8,18]);
    expect(new Set(c.map(c=>c.id)).size).toBe(2);
  });
  it("does not turn unreadable OCR into a number",()=>{
    expect(evidenceCatalog(corpus[5]!.document).filter(c=>c.line==="P1L4"&&c.kind==="amount")).toEqual([]);
  });
});
