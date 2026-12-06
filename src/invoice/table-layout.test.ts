import {describe,it,expect} from "vitest";
import type {DocumentSource} from "./model";
import {analyzeDocument,extractionFromPlan} from "./poc";
import {summarize} from "./summary";
import {evidenceCatalog} from "./evidence-catalog";
import {tableLayoutHints} from "./table-layout";

// Independently constructed synthetic invoice: no source invoice identifiers,
// dates, amounts, names or copied original layout geometry.
function document(lines:string[]):DocumentSource{return {pageCount:1,lines:lines.map((text,i)=>({id:"L"+i,page:1,text,box:{x:.1,y:i*.02,width:.8,height:.015}}))};}
const lines=[
  "Sample Inn",
  "Date Qty Item Tax Net Vat Total Balance",
  "15.03.2025 1 Room 7% 70,00 4,90 74,90 74,90",
  "15.03.2025 1 Breakfast Food 7% 10,00 0,70 10,70 85,60",
  "15.03.2025 Breakfast Offer Food 7% -1,00 -0,07 -1,07 84,53",
  "15.03.2025 1 Breakfast Beverage 19% 5,00 0,95 5,95 90,48",
  "15.03.2025 1 City Tax 0% 3,00 0,00 3,00 93,48",
  "15.03.2025 1 5% Added Discount 19% -0,10 -0,02 -0,12 93,36",
  "86,90 6,46 93,36 93,36",
  "Tax Net Vat Total",
  "VAT 7% 79,00 5,53 84,53",
  "VAT 19% 4,90 0,93 5,83",
  "VAT 0% 3,00 0,00 3,00 Not subject to VAT",
  "Total 86,90 6,46 93,36 EUR",
  "Payment Method",
  "VISA 93,36 EUR",
  "Date & Time: 15.03.2025 12:00:00 Total 93,36 EUR"
];
describe("explicit item table with running balance",()=>{
  it("uses net/VAT/total, not running balance, keeps tax treatments and generic discounts separate",()=>{
    const doc=document(lines),plan=analyzeDocument(doc),result=summarize(doc,extractionFromPlan(doc,plan));
    expect(plan.rows.filter(r=>r.role==="charge")).toHaveLength(6);
    expect(plan.rows.filter(r=>r.role==="total")).toHaveLength(1);
    expect(plan.rows.filter(r=>r.role==="ignore")).toHaveLength(6);
    expect(result.total).toBe(9336n);
    expect(result.reconciliation).toBe("match");
    expect(result.groups.find(g=>g.category==="accommodation")).toMatchObject({gross:7490n,net:7000n,vat:490n,tax:"7 %"});
    expect(result.groups.find(g=>g.category==="breakfast"&&g.tax==="7 %")).toMatchObject({gross:963n,net:900n,vat:63n});
    expect(result.groups.find(g=>g.category==="breakfast"&&g.tax==="19 %")).toMatchObject({gross:595n});
    expect(result.groups.find(g=>g.category==="city_tax")).toMatchObject({gross:300n,tax:"0 %"});
    expect(result.groups.find(g=>g.category==="unknown")).toMatchObject({gross:-12n,tax:"19 %"});
    expect(result.review.some(r=>r.includes("Not subject to VAT"))).toBe(true);
  });
  it("does not interpret arbitrary four amounts without the explicit header",()=>{
    const doc=document(lines.filter((_,i)=>i!==1));
    expect([...tableLayoutHints(doc,evidenceCatalog(doc)).values()].some(h=>h.role==="charge")).toBe(false);
  });
  it("abstains for inconsistent printed columns instead of repairing values",()=>{
    const doc=document(lines.map((l,i)=>i===2?l.replace("74,90 74,90","74,91 74,91"):l));
    expect(tableLayoutHints(doc,evidenceCatalog(doc)).has("L2")).toBe(false);
  });
});
