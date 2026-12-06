import { describe,it,expect } from "vitest";
import { publicTokens,validateContribution,modelVersion,canonicalExample } from "./contract.mjs";
import { corrections,eligiblePlan,selectedExamples } from "./qualify";
import { corpus } from "../benchmark/corpus";
import { analyzeDocument } from "../invoice/poc";

describe("training disclosure boundary",()=>{
  it("only transmits fixed vocabulary and confirmed labels, not arbitrary invoice text",()=>{
    const tokens=publicTokens("Max Mustermann · Hotel Acme · Frühstück Getränke · 12,00 EUR · ID 2026-14782 · max@example.org");
    expect(tokens).toEqual(["frühstück","getränke"]);
    const good={schema:1,model:modelVersion,examples:[{tokens,category:"breakfast"}]};
    expect(validateContribution(good)).toBe(true);
    expect(validateContribution({...good,invoice:"secret"})).toBe(false);
    expect(validateContribution({...good,examples:[{tokens:["mustermann"],category:"breakfast"}]})).toBe(false);
    expect(validateContribution({...good,examples:[{tokens:["frühstück"],category:"unknown"}]})).toBe(false);
    expect(validateContribution({...good,examples:Array(11).fill(good.examples[0])})).toBe(false);
    expect(canonicalExample(good.examples[0]! as Parameters<typeof canonicalExample>[0])).not.toContain("12,00");
  });
  it("blocks missing tax and inconsistent printed net/VAT/gross even if the total matches",()=>{
    const plan=analyzeDocument(corpus[2]!.document);
    expect(eligiblePlan(plan,"match")).toBe(true);
    const row=plan.rows.find(r=>r.role==="charge")!;
    const original=row.tax;row.tax="";
    expect(eligiblePlan(plan,"match")).toBe(false);
    row.tax=original;
    row.vat=row.gross;
    expect(eligiblePlan(plan,"match")).toBe(false);
  });
  it("does not qualify an unchanged or unreconciled document",()=>{
    const doc=corpus[0]!.document,initial=analyzeDocument(doc),plan=structuredClone(initial);
    expect(corrections(doc,initial,plan)).toEqual([]);
    expect(eligiblePlan(plan,"mismatch")).toBe(false);
    const row=plan.rows.find(r=>r.source==="P1L3")!;
    row.category="other";
    const rows=corrections(doc,initial,plan);
    expect(rows).toHaveLength(1);
    expect(selectedExamples(rows,[])).toEqual([]);
    expect(selectedExamples(rows,[row.source])).toEqual([{tokens:["frühstück","speisen"],category:"other"}]);
  });
});
