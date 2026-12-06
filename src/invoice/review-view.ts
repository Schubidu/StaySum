import type { Category, DocumentSource } from "./model";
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
export const candidate=(plan:ReviewPlan,id:string)=>plan.candidates.find(c=>c.id===id);
export const cents=(plan:ReviewPlan,id:string)=>parseCents(candidate(plan,id)?.text??"");
export const rowTax=(plan:ReviewPlan,row:ReviewRow)=>taxKey(candidate(plan,row.tax));
export function reviewReason(plan:ReviewPlan,row:ReviewRow):string|undefined{
  if(row.role==="review")return row.amountIds.length?"Leistung oder Betrag zuordnen":"Betrag nicht eindeutig lesbar";
  if(row.role!=="charge")return;
  if(row.category==="unknown")return "Leistung zuordnen";
  if(!row.gross)return "Bruttobetrag fehlt";
  if(rowTax(plan,row)==="unknown")return "Steuerzuordnung fehlt";
  const values=[row.gross,row.net,row.vat].filter(Boolean);
  if(new Set(values).size!==values.length)return "Beträge mehrfach zugeordnet";
  const g=cents(plan,row.gross),n=cents(plan,row.net),v=cents(plan,row.vat);
  if(g!==null&&n!==null&&v!==null&&n+v!==g)return "Netto und Steuer stimmen nicht mit Brutto überein";
}
export function lineDescription(doc:DocumentSource,plan:ReviewPlan,row:ReviewRow):string{
  const line=doc.lines.find(l=>l.id===row.description);
  if(!line)return "Position";
  // Remove only catalogued monetary/tax spans from the display label.
  // Never alter evidence itself.
  let text=line.text;
  for(const c of plan.candidates.filter(c=>c.line===line.id).sort((a,b)=>b.start-a.start)){
    text=text.slice(0,c.start)+" "+text.slice(c.start+c.text.length);
  }
  return text.replace(/\s+/g," ").replace(/[\s|:]+$/,"").trim()||line.text;
}
export function taxOptions(plan:ReviewPlan,row:ReviewRow){
  // Offer each actual source occurrence; same rates may have different contexts.
  return plan.candidates.filter(c=>taxKey(c)!=="unknown").sort((a,b)=>Number(b.line===row.source)-Number(a.line===row.source));
}
