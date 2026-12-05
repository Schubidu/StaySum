import type { DocumentSource } from "../invoice/model";
import type { ReviewPlan } from "../invoice/poc";
import { publicTokens, validExample, maxExamples } from "./contract.mjs";
import type { Example } from "./contract.mjs";

export function eligiblePlan(plan:ReviewPlan,reconciliation:string):boolean{
  return reconciliation==="match"&&plan.rows.some(r=>r.role==="charge")&&plan.rows.every(r=>r.role!=="review"&&(r.role!=="charge"||(r.category!=="unknown"&&!!r.gross&&!!r.tax)));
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
