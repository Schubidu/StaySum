import type { DocumentSource } from "../invoice/model";
import type { ReviewPlan } from "../invoice/poc";
import { publicTokens, validExample, maxExamples } from "./contract.mjs";
import type { Example } from "./contract.mjs";
import { parseCents } from "../invoice/money";

export function eligiblePlan(plan:ReviewPlan,reconciliation:string):boolean{
  const cents=(id:string)=>parseCents(plan.candidates.find(c=>c.id===id&&c.kind==="amount")?.text??"");
  return reconciliation==="match"&&plan.rows.some(r=>r.role==="charge")&&plan.rows.every(r=>{
    if(r.role==="review")return false;
    if(r.role!=="charge")return true;
    if(r.category==="unknown"||!r.gross||!r.tax)return false;
    const gross=cents(r.gross),net=cents(r.net),vat=cents(r.vat);
    if(gross===null||(r.net&&net===null)||(r.vat&&vat===null))return false;
    return net===null||vat===null||net+vat===gross;
  });
}
export function corrections(doc:DocumentSource,initial:ReviewPlan,plan:ReviewPlan){
  return plan.rows.flatMap(row=>{
    const before=initial.rows.find(r=>r.source===row.source);
    if(!before||row.role!=="charge"||row.category==="unknown"||(before.role==="charge"&&before.category===row.category))return [];
    const text=doc.lines.find(l=>l.id===row.description)?.text;
    if(!text)return [];
    const possible={tokens:publicTokens(text),category:row.category};
    return [{id:row.source,text,category:row.category,example:validExample(possible)?possible:undefined}];
  });
}
export function selectedExamples(rows:ReturnType<typeof corrections>,ids:readonly string[]):Example[]{
  const unique=new Map<string,Example>();
  for(const row of rows)if(ids.includes(row.id)&&row.example)unique.set(JSON.stringify(row.example),row.example);
  return [...unique.values()].slice(0,maxExamples);
}
