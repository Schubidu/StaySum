import type { Category, DocumentSource, Extraction } from "./model";
import { candidatesByLine, evidenceCatalog, decodeSelection } from "./evidence-catalog";
import type { Candidate } from "./evidence-catalog";
import { continuationDescription, rowTaxEvidence, taxLegends } from "./structure-hints";
import { currencyEvidence } from "./currency";
import { grossLabel, netLabel } from "./row-labels";
import { tableLayoutHints } from "./table-layout";
import { parseCents } from "./money";
import { trainCategoryClassifier } from "../classifier/train";

export type Role = "charge" | "total" | "ignore" | "review";
export type ReviewRow = {
  source: string; description: string; role: Role; category: Category;
  gross: string; net: string; vat: string; tax: string;
  amountIds: string[]; note?: string;
};
export type ReviewPlan = {currency:string; rows:ReviewRow[]; candidates:Candidate[]; notes:string[]};

function suspicious(text:string):boolean {
  return text.split(/\s+/).some(t=>/^[0-9OIl]+[,.][0-9OIl]{2}$/.test(t)&&/[OIl]/.test(t)&&/\d/.test(t));
}

export function analyzeDocument(doc:DocumentSource,local:Record<string,Category>={},classifier=trainCategoryClassifier()):ReviewPlan {
  const candidates=evidenceCatalog(doc);
  const table=tableLayoutHints(doc,candidates);
  const byLine=candidatesByLine(candidates);
  const byId=new Map(candidates.map(candidate=>[candidate.id,candidate]));
  const lines=new Map(doc.lines.map(line=>[line.id,line]));
  const definitions=taxLegends(doc,byLine);
  const notes:string[]=[];
  const rows:ReviewRow[]=[];
  const unassigned:ReviewRow[]=[];
  for(const [index,line] of doc.lines.entries()){
    const localEvidence=byLine.get(line.id)??[];
    const amounts=localEvidence.filter(c=>c.kind==="amount");
    if(!amounts.length&&!suspicious(line.text))continue;
    const previous=doc.lines[index-1];
    const description=continuationDescription(previous,line,localEvidence,byLine.get(previous?.id??"")??[])??line.id;
    const source=lines.get(description)!;
    const layout=table.get(line.id);
    const descriptionText=layout?.descriptionText??source.text;
    // Generic discount labels without an identifiable service are not allocated.
    const ambiguousDiscount=/\b(?:discount|rabatt|nachlass)\b/i.test(descriptionText)&&!/\b(?:room|zimmer|logis|breakfast|frühstück|parking|garage|lunch|dinner|mittagessen|abendessen)\b/i.test(descriptionText);
    const category=local[description]??(ambiguousDiscount?"unknown":classifier.classify(descriptionText).category);
    const row:ReviewRow={source:line.id,description,role:"review",category,gross:"",net:"",vat:"",tax:rowTaxEvidence(line,localEvidence,definitions,layout?.trailingRateColumn??false)??"",amountIds:amounts.map(c=>c.id)};
    rows.push(row);
    if(layout?.role){
      row.role=layout.role;row.gross=layout.gross??"";row.net=layout.net??"";row.vat=layout.vat??"";row.tax=layout.tax??row.tax;
      if(layout.note){row.note=layout.note;notes.push(layout.note);}
      if(layout.role==="charge"&&category==="unknown")row.note="Leistung nicht eindeutig zugeordnet; ausgewiesener Betrag bleibt berücksichtigt.";
      continue;
    }
    if(!amounts.length){row.note="Betrag möglicherweise unleserlich.";continue;}
    if(category==="unknown"){row.note="Leistung oder Zeilentyp nicht eindeutig erkannt.";continue;}
    if(amounts.length!==1){row.note="Mehrere Beträge: Spaltenzuordnung prüfen.";continue;}
    const gross=grossLabel.test(line.text),net=netLabel.test(line.text);
    if((gross&&net)||(layout?.basis&&(gross||net)&&layout.basis!==(gross?"gross":"net"))){
      row.note="Widersprüchliche Netto-/Bruttoangaben.";
      continue;
    }
    const basis=gross?"gross":net?"net":layout?.basis;
    if(basis){row.role="charge";row[basis]=amounts[0]!.id;continue;}
    row.note="Netto-/Bruttobasis nicht eindeutig ausgewiesen.";
    unassigned.push(row);
  }
  // An exact match is only a provisional basis suggestion, never proof.
  // Never apply it if there are other unreviewed monetary rows or net-only items.
  const totals=rows.filter(r=>r.role==="total");
  const {euros,conflict}=currencyEvidence(doc,candidates,
    new Set(rows.filter(r=>r.role!=="ignore").map(r=>r.source)),new Set(totals.map(r=>r.source)));
  if(euros.length&&totals.length===1&&unassigned.length&&rows.indexOf(unassigned.at(-1)!)<rows.indexOf(totals[0]!)&&rows.filter(r=>r.role==="review").length===unassigned.length&&rows.every(r=>r.role!=="charge"||r.gross)){
    const cents=(id:string)=>parseCents(byId.get(id)?.text??"");
    const total=cents(totals[0]!.gross);
    const grossIds=rows.filter(r=>r.role==="charge").map(r=>r.gross).concat(unassigned.map(r=>r.amountIds[0]!));
    const values=grossIds.map(cents);
    if(total!==null&&values.every(v=>v!==null)&&values.reduce<bigint>((n,v)=>n+(v??0n),0n)===total){
      for(const row of unassigned){row.role="charge";row.gross=row.amountIds[0]!;row.note="Brutto als Vorschlag aus Summenabgleich – bitte prüfen.";}
      notes.push("Bei einzelnen Positionen wurde Brutto aus dem Summenabgleich vorgeschlagen; dies ist kein Nachweis der korrekten Betragsbasis.");
    }
  }
  if(conflict)notes.push("Fremde oder gemischte Währung: EUR-Auswertung nicht zulässig.");
  return {currency:euros[0]?.id??"",rows,candidates,notes};
}

export function extractionFromPlan(doc:DocumentSource,plan:ReviewPlan):Extraction {
  const totals=plan.rows.filter(r=>r.role==="total");
  const unresolved=[...plan.notes];
  if(totals.length!==1||!totals[0]?.gross)unresolved.push("Rechnungssumme nicht eindeutig ausgewählt.");
  const items=[];
  const lines=new Map(doc.lines.map(line=>[line.id,line]));
  const {euros}=currencyEvidence(doc,evidenceCatalog(doc),
    new Set(plan.rows.filter(row=>row.role!=="ignore").map(row=>row.source)),
    new Set(totals.length===1&&totals[0]?.gross?[totals[0].source]:[]));
  if(!euros.some(candidate=>candidate.id===plan.currency))throw Error("Keine eindeutige EUR-Angabe für die ausgewählten Beträge.");
  for(const row of plan.rows){
    const text=lines.get(row.source)?.text??row.source;
    if(row.role==="review"){unresolved.push("Nicht zugeordnet: "+text);continue;}
    if(row.role!=="charge")continue;
    if(!row.gross&&!row.net){unresolved.push("Betragsbasis fehlt: "+text);continue;}
    // All amount selections must originate from the exact selected monetary row.
    for(const id of [row.gross,row.net,row.vat])if(id&&!row.amountIds.includes(id))throw Error("Betragsfundstelle gehört nicht zur Position.");
    items.push({line:row.description,category:row.category,gross:row.gross,net:row.net,vat:row.vat,tax:row.tax});
  }
  if(totals.length===1&&totals[0]!.gross&&!totals[0]!.amountIds.includes(totals[0]!.gross))throw Error("Rechnungssumme gehört nicht zur ausgewählten Zeile.");
  return decodeSelection(doc,{currency:plan.currency,total:totals.length===1?totals[0]!.gross:"",items,unresolved});
}
