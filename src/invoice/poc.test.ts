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

describe("conservative invoice evidence",()=>{
  function invoice(...texts:string[]){
    return {pageCount:1,lines:texts.map((text,i)=>({id:"R"+i,page:1,text,box:{x:0,y:0,width:1,height:1}}))};
  }
  it.each([
    ["Zimmer 1 200,00","200,00",20000n],
    ["Zimmer 1 200,00","1 200,00",120000n],
    ["Zimmer - 1 200,00","- 1 200,00",-120000n],
  ])("exposes exact alternative spans for %s", (text,chosen,cents)=>{
    const doc=invoice("EUR","Brutto",text,"Gesamt brutto 200,00");
    const plan=analyzeDocument(doc),row=plan.rows[0]!;
    expect(row).toMatchObject({role:"review",gross:""});
    const options=plan.candidates.filter(c=>row.amountIds.includes(c.id));
    expect(options).toHaveLength(2);
    for(const c of options)expect(c.text).toBe(text.slice(c.start,c.start+c.text.length));
    row.role="charge";row.gross=options.find(c=>c.text===chosen)!.id;
    expect(summarize(doc,extractionFromPlan(doc,plan)).total).toBe(cents);
    row.net=options.find(c=>c.id!==row.gross)!.id;
    expect(()=>summarize(doc,extractionFromPlan(doc,plan))).toThrow(/mehrfach verwendet/);
  });
  it("uses unambiguous grouped amounts and preserves signed credits",()=>{
    const doc=invoice("EUR","Brutto","Zimmer 1.234,56 MwSt. 7%","Zimmer - 10,00 MwSt. 7%","Parken 1\u202f000,00 USt. 19%","Gesamt brutto 2.224,56");
    const plan=analyzeDocument(doc);
    expect(plan.rows.filter(row=>row.role==="charge")).toHaveLength(3);
    const result=summarize(doc,extractionFromPlan(doc,plan));
    expect(result.groups.map(group=>[group.category,group.tax,group.gross])).toEqual([
      ["accommodation","7 %",122456n],["parking","19 %",100000n],
    ]);
    expect(result.reconciliation).toBe("match");
    const extracted=extractionFromPlan(doc,plan);
    const credit=extracted.items[1]!.gross!;
    extracted.items[1]!.gross={...credit,text:"10,00",start:credit.start!+2};
    expect(()=>summarize(doc,extracted)).toThrow(/Unvollständige Betragsfundstelle/);
  });
  it("uses only a VAT label, a current rate column or an unambiguous legend",()=>{
    const doc=invoice("EUR","Gross | VAT rate","Room 10.00 7%","Breakfast Food 20.00 10% surcharge","Parking 30.00 VAT 19%",
      "Room 40.00 occupancy 80%","Room 50.00 5% surcharge VAT 7%","Room 60.00 A","A: not subject to VAT | A: 7%","Invoice gross 210.00");
    const plan=analyzeDocument(doc);
    const result=summarize(doc,extractionFromPlan(doc,plan));
    expect(result.groups.map(group=>[group.category,group.tax,group.gross])).toEqual([
      ["accommodation","7 %",6000n],["breakfast","unknown",2000n],
      ["parking","19 %",3000n],["accommodation","unknown",10000n],
    ]);
    const row=plan.rows.find(row=>row.source==="R5")!;
    expect(row.tax).toBe("");
    row.tax=plan.candidates.find(c=>c.line==="R4"&&c.text==="19%")!.id;
    expect(summarize(doc,extractionFromPlan(doc,plan)).groups.find(g=>g.category==="accommodation"&&g.tax==="19 %")?.gross).toBe(4000n);
  });
  it.each([
    ["Currency: CHF","Invoice total 100.00 EUR"],
    ["Währung: EUR","Invoice total 100.00 GBP"],
    ["EUR","Invoice total 100.00 BAR$"],
    ["We also accept EUR","Invoice total 100.00"],
    ["Payment: EUR 100.00","Invoice total 100.00"],
    ["Währung: EUR","Invoice total 100.00 EUR","Currency: NOK"],
  ])("blocks ambiguous or foreign currency context %s",(...texts)=>{
    const doc=invoice("Room gross 100.00",...texts);
    const plan=analyzeDocument(doc);
    expect(plan.currency).toBe("");
    plan.currency=plan.candidates.find(c=>c.kind==="currency")?.id??"";
    expect(()=>extractionFromPlan(doc,plan)).toThrow(/EUR-Angabe/);
  });
  it("does not apply an unrelated EUR row to a second currency-unknown charge",()=>{
    const doc=invoice("Room gross 100.00 EUR","Parking gross 10.00");
    expect(analyzeDocument(doc).currency).toBe("");
    const explicit=invoice("Room gross 100.00 EUR","Parking gross 10.00 €");
    expect(summarize(explicit,extractionFromPlan(explicit,analyzeDocument(explicit))).total).toBe(11000n);
  });
});
