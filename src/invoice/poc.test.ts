import { describe,it,expect } from "vitest";
import { corpus,challengeCorpus } from "../benchmark/corpus";
import { summarize } from "./summary";
import { analyzeDocument, extractionFromPlan } from "./poc";

describe("local browser PoC",()=>{
  it("automatically separates breakfast rates and excludes card payment",()=>{
    const doc=corpus[0]!.document,plan=analyzeDocument(doc);
    const result=summarize(doc,extractionFromPlan(doc,plan));
    expect(result.groups.filter(g=>g.category==="breakfast").map(g=>[g.tax,g.gross])).toEqual([["7 %",1200n],["19 %",600n]]);
    expect(result.total).toBe(10200n);
    expect(result.reconciliation).toBe("match");
    expect(plan.rows.some(r=>r.role==="ignore")).toBe(true);
    expect(plan.notes.length).toBeGreaterThan(0);
  });
  it("keeps explicitly labeled columns and identical amounts separate",()=>{
    const doc=corpus[2]!.document,plan=analyzeDocument(doc),result=summarize(doc,extractionFromPlan(doc,plan));
    expect(result.groups.find(g=>g.category==="city_tax")).toMatchObject({gross:500n,net:500n,vat:0n,tax:"outside_scope"});
    expect(result.total).toBe(2760n);
  });
  it("does not invent unreadable OCR amounts or borrow a tax rate",()=>{
    const doc=corpus[5]!.document,plan=analyzeDocument(doc);
    expect(plan.rows.find(r=>r.source==="P1L4")).toMatchObject({role:"review",amountIds:[]});
    const result=summarize(doc,extractionFromPlan(doc,plan));
    expect(result.total).toBe(8000n);
    expect(result.reconciliation).toBe("mismatch");
    const another=analyzeDocument(corpus[4]!.document);
    expect(another.rows.find(r=>r.source==="P1L6")!.tax).toBe("");
  });
  it("allows explicit local correction without changing original evidence",()=>{
    const doc=challengeCorpus[0]!.document,plan=analyzeDocument(doc);
    const row=plan.rows.find(r=>r.source==="P1L5")!;
    row.role="charge";row.category="accommodation";row.gross=row.amountIds[0]!;
    const result=summarize(doc,extractionFromPlan(doc,plan));
    expect(result.total).toBe(7200n);
    expect(result.reconciliation).toBe("match");
    row.gross="A999";
    expect(()=>extractionFromPlan(doc,plan)).toThrow();
  });
});


describe("review regressions: source-backed amounts and tax treatment",()=>{
  function invoice(lines:string[]){
    return {pageCount:1,lines:lines.map((text,i)=>({id:"L"+i,page:1,text,box:{x:0,y:0,width:1,height:1}}))};
  }
  it("preserves spaced and Unicode minus signs on printed credits",()=>{
    for(const text of ["Zimmer brutto - 10,00","Zimmer brutto −10,00"]){
      const doc=invoice(["Hotel EUR",text,"Gesamt brutto -10,00"]);
      const plan=analyzeDocument(doc);
      expect(summarize(doc,extractionFromPlan(doc,plan)).total).toBe(-1000n);
    }
  });
  it("excludes payment labels followed by a colon and space",()=>{
    for(const text of ["Payment: Room 10.00","Zahlung: Zimmer 10,00"]){
      const plan=analyzeDocument(invoice(["Hotel EUR","Brutto",text]));
      expect(plan.rows[0]?.role).toBe("ignore");
    }
  });
  it("does not use a net total as a gross total",()=>{
    expect(analyzeDocument(invoice(["Hotel EUR","Zimmer brutto 100,00","Summe 100,00 netto"])).rows.find(r=>r.source==="L2")?.role).toBe("review");
  });
  it("blocks foreign amounts even with a EUR reference in the footer",()=>{
    expect(analyzeDocument(invoice(["Room gross USD 100.00","Invoice total USD 100.00","We also accept EUR"])).currency).toBe("");
  });
  it("leaves negated exemption, discount rates and conflicting tax legends unresolved",()=>{
    for(const lines of [
      ["Hotel EUR","Zimmer brutto 100,00 nicht steuerfrei"],
      ["Hotel EUR","Zimmer 90,00 brutto (10% Rabatt)"],
      ["Hotel EUR","Zimmer 100,00 A","A: 7% | A: steuerfrei"]
    ]){
      expect(analyzeDocument(invoice(lines)).rows.find(r=>r.source==="L1")?.tax).toBe("");
    }
  });
  it("does not borrow a previous description when an amount precedes a service",()=>{
    const plan=analyzeDocument(invoice(["Hotel EUR","Frühstück","80,00 Zimmer brutto"]));
    expect(plan.rows[0]?.description).toBe("L2");
  });
});
