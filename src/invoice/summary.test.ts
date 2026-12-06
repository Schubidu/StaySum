import { describe, expect, it } from "vitest";
import { sample, sampleAnswer } from "./fixture";
import { summarize } from "./summary";

describe("evidence-backed grouping", () => {
  it("keeps breakfast tax rates separate and excludes payments", () => {
    const result = summarize(sample, sampleAnswer);
    expect(result.groups.filter(g => g.category === "breakfast").map(g => [g.tax, g.gross])).toEqual([["7 %", 1000n], ["19 %", 500n]]);
    expect(result.total).toBe(11500n);
    expect(result.reconciliation).toBe("match");
    expect(result.groups.every(g => g.net === null)).toBe(true);
  });
  it("rejects invented or duplicated amount references", () => {
    const invented = structuredClone(sampleAnswer);
    invented.items[0]!.gross!.text = "999,00";
    expect(() => summarize(sample, invented)).toThrow();
    expect(() => summarize(sample, {...sampleAnswer, items: [...sampleAnswer.items, sampleAnswer.items[0]]})).toThrow();
  });
  it("keeps unknown tax separate and reports incomplete totals", () => {
    const answer = structuredClone(sampleAnswer);
    answer.items[1]!.tax = { kind: "unknown" };
    answer.items.pop();
    const result = summarize(sample, answer);
    expect(result.groups[1]!.tax).toBe("unknown");
    expect(result.reconciliation).toBe("mismatch");
    expect(result.review).toHaveLength(1);
  });
  it("rejects partial amounts and invented tax rates", () => {
    const answer = structuredClone(sampleAnswer);
    answer.items[0]!.gross!.text = "00,00";
    expect(() => summarize(sample, answer)).toThrow();
    const tax = structuredClone(sampleAnswer);
    tax.items[0]!.tax.evidence!.text = "19%";
    expect(() => summarize(sample, tax)).toThrow();
  });
  it("does not claim completeness from matching totals alone", () => {
    const result = summarize(sample, {...sampleAnswer, unresolved: ["Review package allocation"]});
    expect(result.reconciliation).toBe("match");
    expect(result.review).toHaveLength(1);
  });
});

it("rejects a caller's attempts to select a negated exemption or a net invoice total",()=>{
  const doc=structuredClone(sample);
  doc.lines[1]!.text="Zimmer 100,00 nicht steuerfrei";
  doc.lines[5]!.text="Gesamt 115,00 netto";
  const answer=structuredClone(sampleAnswer);
  expect(()=>summarize(doc,answer)).toThrow(/Nettosumme/);
  delete answer.grossTotal;
  answer.items[0]!.tax={kind:"exempt",evidence:{line:"L1",text:"steuerfrei"}};
  expect(()=>summarize(doc,answer)).toThrow(/Steuerbehandlung/);
});
