import { describe,it,expect } from "vitest";
import { corpus } from "../benchmark/corpus";
import { rowPlans } from "./row-selection";
import { categoryRequest, extractionRequest, readExtraction, readCategory, suspiciousAmount, decodeSemanticRows } from "./semantic-selection";

describe("semantic selection",()=>{
  it("only offers tax evidence linked to the charge",()=>{
    const doc=corpus[4]!.document;
    const rows=rowPlans(doc);
    expect(extractionRequest(doc,rows[5]!).schema.properties.tax!.enum).toEqual([""]);
    expect(()=>readExtraction(doc,rows[5]!,{role:"gross_charge",description:rows[5]!.line.id,tax:"T1"})).toThrow();
    const legend=corpus[0]!.document;
    expect(extractionRequest(legend,rowPlans(legend)[3]!).schema.properties.tax!.enum).toEqual(["T2"]);
  });
  it("classifies only the selected service, not the neighboring categories",()=>{
    const doc=corpus[2]!.document,row=rowPlans(doc)[4]!;
    const req=categoryRequest(doc,row,{role:"charge",description:row.line.id})!;
    expect(req.messages[1]!.content).toContain("Kurtaxe");
    expect(req.messages[1]!.content).not.toContain("Frühstück");
    expect(categoryRequest(doc,row,{role:"ignore"})).toBeNull();
    expect(()=>readCategory({category:"made-up"})).toThrow();
  });
  it("marks a suspected OCR amount for review without inventing a charge",()=>{
    const doc=corpus[5]!.document,rows=rowPlans(doc);
    expect(rows.filter(row=>suspiciousAmount(doc,row)).map(r=>r.line.id)).toEqual(["P1L4"]);
    const decisions=rows.map(row=>{
      const properties=extractionRequest(doc,row).schema.properties;
      return Object.fromEntries(Object.entries(properties).map(([k,v])=>[k,k==="role"?(row.line.id==="P1L3"?"gross_charge":row.line.id==="P1L5"?"invoice_total":"ignore"):v.enum[0]]));
    });
    const answer=decodeSemanticRows(doc,decisions,[null,null,{category:"accommodation"},null,null]);
    expect(answer.items).toHaveLength(1);
    expect(answer.unresolved).toContain("Unclear charge: P1L4");
  });
});
