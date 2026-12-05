import { describe, expect, it } from "vitest";
import { corpus } from "../benchmark/corpus";
import { evaluate } from "../benchmark/evaluate";
import type { Evidence } from "./model";
import { evidenceCatalog } from "./evidence-catalog";
import { decodeRows, rowPlans, rowRequest } from "./row-selection";

function goldRows(test:typeof corpus[number]){
  const catalog=evidenceCatalog(test.document);
  const id=(e?:Evidence)=>{
    if(!e)return "";
    const start=e.start??test.document.lines.find(l=>l.id===e.line)?.text.indexOf(e.text);
    const c=catalog.find(c=>c.line===e.line&&c.text===e.text&&c.start===start);
    if(!c)throw Error("Missing evidence");
    return c.id;
  };
  return rowPlans(test.document).map(row=>{
    const defaults={category:"unknown",description:row.line.id,tax:"",gross:"",net:"",vat:""};
    if(test.expected.grossTotal?.line===row.line.id)return {...defaults,role:"invoice_total",gross:id(test.expected.grossTotal)};
    const item=test.expected.items.find(i=>(i.gross??i.net)?.line===row.line.id);
    if(item)return {...defaults,role:row.amounts.length===1?(item.gross?"gross_charge":"net_charge"):"charge",category:item.category,description:item.description.line,tax:id(item.tax.evidence),gross:id(item.gross),net:id(item.net),vat:id(item.taxAmount)};
    return {...defaults,role:test.id==="ocr-like-incomplete"&&row.line.id==="P1L4"?"unresolved":"ignore"};
  });
}
describe("row-local extraction",()=>{
  for(const test of corpus)it("keeps all gold evidence: "+test.id,()=>{
    expect(evaluate(test,decodeRows(test.document,goldRows(test))).passed).toBe(true);
  });
  it("includes every document line and constrains amount references to the target",()=>{
    const test=corpus[0]!,rows=rowPlans(test.document);
    expect(rows).toHaveLength(test.document.lines.length);
    const req=rowRequest(test.document,rows[2]!);
    expect(JSON.parse(req.messages[1]!.content).lines.map((l:{id:string})=>l.id)).toEqual(test.document.lines.map(l=>l.id));
    expect(req.schema.properties.role!.enum).toContain("gross_charge");
    expect(req.schema.properties.gross).toBeUndefined();
  });
  it("fails closed on missing decisions or invented tax evidence",()=>{
    const test=corpus[0]!,rows=goldRows(test);
    expect(()=>decodeRows(test.document,rows.slice(1))).toThrow();
    rows[2]!.tax="T999";
    expect(()=>decodeRows(test.document,rows)).toThrow();
  });
});
