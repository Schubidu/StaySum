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
    expect(tableLayoutHints(doc,evidenceCatalog(doc)).get("L2")?.role).toBe("review");
  });
});

describe("current table boundaries",()=>{
  it.each(["Net | VAT | Gross","Gross","Date Qty Item Tax Net Vat Total Balance","Tax Net Vat Total"])(
    "ends %s when a new unsupported table starts",(header)=>{
      const doc=document(["EUR",header,"Price | Discount | Net","Room 100.00 -20.00 80.00","Invoice gross 80.00"]);
      const plan=analyzeDocument(doc);
      expect(plan.rows[0]).toMatchObject({role:"review",gross:"",net:"",vat:""});
      expect(summarize(doc,extractionFromPlan(doc,plan)).printedTotal).toBe(8000n);
    });
  it("does not promote a single amount from a new price table through reconciliation",()=>{
    const doc=document(["EUR","Gross","Price | Discount | Net","Room 80.00","Invoice gross 80.00"]);
    const plan=analyzeDocument(doc);
    expect(plan.rows[0]).toMatchObject({role:"review",gross:""});
    expect(summarize(doc,extractionFromPlan(doc,plan)).reconciliation).toBe("unknown");
  });
  it("clears the dated and summary contracts at a new section",()=>{
    const doc=document(["EUR","Date Qty Item Tax Net Vat Total Balance","Extras",
      "15.03.2025 1 Room 7% 70,00 4,90 74,90 74,90","Tax Net Vat Total","Adjustments","VAT 7% 70,00 4,90 74,90","Total 70,00 4,90 74,90"]);
    expect(analyzeDocument(doc).rows.map(row=>row.role)).toEqual(["review","review","review"]);
  });
  it("excludes settlements and negated VAT exemptions inside explicit layout paths",()=>{
    const doc=document(["EUR","Gross | VAT rate","Payment: Room 10.00","Zahlung: Zimmer 10,00",
      "Room 20.00 nicht steuerfrei","Invoice total 20.00 net"]);
    const plan=analyzeDocument(doc);
    expect(plan.rows.map(row=>row.role)).toEqual(["ignore","ignore","charge","review"]);
    expect(plan.rows[2]!.tax).toBe("");
    expect(summarize(doc,extractionFromPlan(doc,plan)).printedTotal).toBeNull();
  });
  it("does not reuse basis or rate columns across pages",()=>{
    const doc=document(["EUR","Gross | VAT rate","Room 50.00 7%","Room 20.00 19%"]);
    doc.lines[3]!.page=2;doc.pageCount=2;
    const plan=analyzeDocument(doc);
    expect(plan.rows[0]).toMatchObject({role:"charge",tax:expect.any(String)});
    expect(plan.rows[0]!.tax).not.toBe("");
    expect(plan.rows[1]).toMatchObject({role:"review",tax:""});
  });
});

it("does not mistake an invoice identifier for a conflicting gross total",()=>{
  const doc=document(["EUR","Rechnung Nr. 100.00","Room gross 80.00","Invoice gross 80.00"]);
  const plan=analyzeDocument(doc);
  expect(plan.rows.filter(row=>row.role==="total")).toHaveLength(1);
  expect(summarize(doc,extractionFromPlan(doc,plan)).printedTotal).toBe(8000n);
});

describe("percentage semantics in recognized columns",()=>{
  it.each([
    {
      layout:"reversed",
      header:"Item Gross Net VAT Rate",
      conflicting:"Room 107.00 100.00 7.00 10% discount",
      valid:"Room 107.00 100.00 7.00 7%",
      gross:10700n,net:10000n,vat:700n,
    },
    {
      layout:"dated with running balance",
      header:"Date Qty Item Tax Net Vat Total Balance",
      conflicting:"15.03.2025 1 Room discount 10% 100.00 7.00 107.00 107.00",
      valid:"15.03.2025 1 Room 7% 100.00 7.00 107.00 107.00",
      gross:10700n,net:10000n,vat:700n,
    },
    {
      layout:"gross quantity",
      header:"Description Unit price Quantity VAT Total",
      conflicting:"Room 50.00 2 10% surcharge 100.00",
      valid:"Room 50.00 2 7% 100.00",
      gross:10000n,net:null,vat:null,
    },
    {
      layout:"net quantity",
      header:"Item Unit price Quantity VAT Net amount",
      conflicting:"Room 50.00 2 occupancy 10% 100.00",
      valid:"Room 50.00 2 7% 100.00",
      gross:null,net:10000n,vat:null,
    },
  ])("rejects contradictory percentages and recognizes genuine VAT in the $layout layout",({header,conflicting,valid,gross,net,vat})=>{
    const disputed=document(["EUR",header,conflicting,"Invoice gross 107.00"]);
    const plan=analyzeDocument(disputed);
    expect(plan.rows[0]).toMatchObject({role:"review",tax:""});
    const rejected=summarize(disputed,extractionFromPlan(disputed,plan));
    expect(rejected.groups).toEqual([]);
    expect(rejected.printedTotal).toBe(10700n);

    const accepted=document(["EUR",header,valid,"Invoice gross 107.00"]);
    const result=summarize(accepted,extractionFromPlan(accepted,analyzeDocument(accepted)));
    expect(result.groups.map(({category,tax,count,gross,net,vat})=>({category,tax,count,gross,net,vat})))
      .toEqual([{category:"accommodation",tax:"7 %",count:1,gross,net,vat}]);
  });
});
