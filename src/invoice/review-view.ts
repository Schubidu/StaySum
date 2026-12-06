import type { Category, DocumentSource, SourceLine } from "./model";
import { candidatesByLine } from "./evidence-catalog";
import type { Candidate } from "./evidence-catalog";
import type { ReviewPlan, ReviewRow } from "./poc";
import { parseCents, formatEuroCents } from "./money";

export const labels:Record<Category,string>={accommodation:"Übernachtung",breakfast:"Frühstück",lunch:"Mittagessen",dinner:"Abendessen",other_food:"Weitere Verpflegung",parking:"Parken",city_tax:"Kurtaxe / kommunale Abgaben",package:"Pauschale",other:"Sonstige Leistungen",unknown:"Nicht zugeordnet"};
export const money=(value:bigint|null)=>value===null?"—":formatEuroCents(value);
export const taxLabel=(tax:string)=>({unknown:"Ungeklärt",exempt:"Steuerfrei",outside_scope:"Nicht steuerbar"} as Record<string,string>)[tax]??tax;
export function taxKey(c?:Candidate):string{
  if(!c)return "unknown";
  if(c.kind==="rate")return Number(c.text.replace("%","").replace(",","."))+" %";
  return c.kind==="exempt"||c.kind==="outside_scope"?c.kind:"unknown";
}
const inventories=new WeakMap<Candidate[],{byId:Map<string,Candidate>;byLine:Map<string,Candidate[]>;taxes:Candidate[]}>();
function inventory(plan:ReviewPlan){
  let index=inventories.get(plan.candidates);
  if(!index){
    index={byId:new Map(plan.candidates.map(c=>[c.id,c])),byLine:candidatesByLine(plan.candidates),taxes:plan.candidates.filter(c=>taxKey(c)!=="unknown")};
    inventories.set(plan.candidates,index);
  }
  return index;
}
const sourceIndexes=new WeakMap<DocumentSource,Map<string,SourceLine>>();
export function sourceLine(doc:DocumentSource,id:string){
  let index=sourceIndexes.get(doc);
  if(!index){index=new Map(doc.lines.map(line=>[line.id,line]));sourceIndexes.set(doc,index);}
  return index.get(id);
}
export const candidate=(plan:ReviewPlan,id:string)=>inventory(plan).byId.get(id);
export const cents=(plan:ReviewPlan,id:string)=>parseCents(candidate(plan,id)?.text??"");
export const displayAmount=(plan:ReviewPlan,id:string)=>plan.currency?money(cents(plan,id)):candidate(plan,id)?.text??"—";
export const rowTax=(plan:ReviewPlan,row:ReviewRow)=>taxKey(candidate(plan,row.tax));
export function reviewReason(plan:ReviewPlan,row:ReviewRow):string|undefined{
  if(row.role==="review")return row.amountIds.length?"Leistung oder Betrag zuordnen":"Betrag nicht eindeutig lesbar";
  if(row.role!=="charge")return;
  if(row.category==="unknown")return "Leistung zuordnen";
  if(!row.gross)return "Bruttobetrag fehlt";
  if(rowTax(plan,row)==="unknown")return "Steuerzuordnung fehlt";
  const values=[row.gross,row.net,row.vat].filter(Boolean);
  const spans=values.map(id=>candidate(plan,id)).filter(c=>c!==undefined).sort((a,b)=>a.start-b.start);
  if(spans.some((span,index)=>index>0&&spans[index-1]!.start+spans[index-1]!.text.length>span.start))return "Beträge mehrfach zugeordnet";
  const g=cents(plan,row.gross),n=cents(plan,row.net),v=cents(plan,row.vat);
  if(g!==null&&n!==null&&v!==null&&n+v!==g)return "Netto und Steuer stimmen nicht mit Brutto überein";
}
export function lineDescription(doc:DocumentSource,plan:ReviewPlan,row:ReviewRow):string{
  const line=sourceLine(doc,row.description);
  if(!line)return "Position";
  // Remove only catalogued monetary/tax spans from the display label.
  // Never alter evidence itself.
  let text="",end=0;
  for(const c of inventory(plan).byLine.get(line.id)??[]){
    if(c.start>=end){text+=line.text.slice(end,c.start)+" ";end=c.start+c.text.length;}
  }
  text+=line.text.slice(end);
  return text.replace(/\s+/g," ").replace(/[\s|:]+$/,"").trim()||line.text;
}
export function taxOptions(plan:ReviewPlan,row:ReviewRow){
  // Offer each actual source occurrence; same rates may have different contexts.
  const local:Candidate[]=[],other:Candidate[]=[];
  for(const c of inventory(plan).taxes)(c.line===row.source?local:other).push(c);
  return local.concat(other);
}
