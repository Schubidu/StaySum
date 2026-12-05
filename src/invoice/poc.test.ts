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
