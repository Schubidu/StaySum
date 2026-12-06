import type { Category, DocumentSource, Extraction } from "./model";
import { evidenceCatalog, decodeSelection } from "./evidence-catalog";
import type { Candidate } from "./evidence-catalog";
import { structureHints } from "./structure-hints";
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

function explicitBasis(doc:DocumentSource,index:number):"gross"|"net"|undefined {
  const row=doc.lines[index]!;
  // A single amount explicitly labeled on the row, or a preceding amount
  // header with exactly one basis. Never use a tax rate as a basis.
  const text=row.text;
  const gross=/\b(?:brutto|gross)\b/i.test(text),net=/\b(?:netto|net)\b/i.test(text);
  if(gross!==net)return gross?"gross":"net";
  if(gross&&net)return;
  for(let i=index-1;i>=0;i--){
    const line=doc.lines[i]!;
    if(line.page!==row.page)break;
    if(/^(?:(?:leistung|description|betrag|amount|preis|price)\s*[|:/-]?\s*)?(?:brutto|gross|netto|net)(?:\s+(?:charges|amount|price|betrag|leistungen|\/ tax code))?\s*$/i.test(line.text.trim())){
      return /\b(?:brutto|gross)\b/i.test(line.text)?"gross":"net";
    }
  }
}

function nonCharge(text:string):boolean {
  return /^(?:kreditkarte|ec[- ]karte|visa|mastercard|zahlung|payment|deposit|anzahlung|subtotal|übertrag|tax summary|steuerübersicht|mwst[- ]?übersicht|ust[- ]?übersicht)\b/i.test(text.trim());
}
function totalLabel(text:string):boolean {
  return /^(?:gesamt(?:betrag|summe)?|summe|total|endbetrag|rechnungsendbetrag)\s*:?\s*(?:EUR|€)?\s*[+-]?\d/i.test(text.trim());
}
function suspicious(text:string):boolean {
  return text.split(/\s+/).some(t=>/^[0-9OIl]+[,.][0-9OIl]{2}$/.test(t)&&/[OIl]/.test(t)&&/\d/.test(t));
}

export function analyzeDocument(doc:DocumentSource,local:Record<string,Category>={},classifier=trainCategoryClassifier()):ReviewPlan {
  const candidates=evidenceCatalog(doc);
  const table=tableLayoutHints(doc,candidates);
  const notes:string[]=[];
  const rows:ReviewRow[]=[];
  const unassigned:ReviewRow[]=[];
  for(const [index,line] of doc.lines.entries()){
    const amounts=candidates.filter(c=>c.line===line.id&&c.kind==="amount");
    if(!amounts.length&&!suspicious(line.text))continue;
    const hint=structureHints(doc,line);
    const description=hint.description??line.id;
    const source=doc.lines.find(l=>l.id===description)!;
    const layout=table.get(line.id);
    const descriptionText=layout?.descriptionText??source.text;
    // Generic discount labels without an identifiable service are not allocated.
    const ambiguousDiscount=/\b(?:discount|rabatt|nachlass)\b/i.test(descriptionText)&&!/\b(?:room|zimmer|logis|breakfast|frühstück|parking|garage|lunch|dinner|mittagessen|abendessen)\b/i.test(descriptionText);
    const category=local[description]??(ambiguousDiscount?"unknown":classifier.classify(descriptionText).category);
    const row:ReviewRow={source:line.id,description,role:"review",category,gross:"",net:"",vat:"",tax:hint.tax??"",amountIds:amounts.map(c=>c.id)};
    rows.push(row);
    if(layout){
      row.role=layout.role;row.gross=layout.gross??"";row.net=layout.net??"";row.vat=layout.vat??"";row.tax=layout.tax??"";
      if(layout.note){row.note=layout.note;notes.push(layout.note);}
      if(layout.role==="charge"&&category==="unknown")row.note="Leistung nicht eindeutig zugeordnet; ausgewiesener Betrag bleibt berücksichtigt.";
      continue;
    }
    if(!amounts.length){row.note="Betrag möglicherweise unleserlich.";continue;}
    if(hint.role==="ignore"||nonCharge(line.text)){row.role="ignore";continue;}
    if(amounts.length===1&&(hint.role==="invoice_total"||totalLabel(line.text))){
      if(/\b(?:netto|net)\b/i.test(line.text)){row.note="Nettosumme ist keine Bruttorechnungssumme.";continue;}
      row.role="total";row.gross=amounts[0]!.id;continue;
    }
    // A printed tax summary is not a service, but do not silently drop it.
    if(category==="unknown"){row.note="Leistung oder Zeilentyp nicht eindeutig erkannt.";continue;}
    if(hint.amounts){row.role="charge";Object.assign(row,hint.amounts);continue;}
    if(amounts.length!==1){row.note="Mehrere Beträge: Spaltenzuordnung prüfen.";continue;}
    const basis=explicitBasis(doc,index);
    if(basis){row.role="charge";row[basis]=amounts[0]!.id;continue;}
    row.note="Netto-/Bruttobasis nicht eindeutig ausgewiesen.";
    unassigned.push(row);
  }
  // An exact match is only a provisional basis suggestion, never proof.
  // Never apply it if there are other unreviewed monetary rows or net-only items.
  const totals=rows.filter(r=>r.role==="total");
  if(totals.length===1&&unassigned.length&&rows.every(r=>r.role!=="review"||unassigned.includes(r))&&rows.every(r=>r.role!=="charge"||r.gross)){
    const cents=(id:string)=>parseCents(candidates.find(c=>c.id===id)?.text??"");
    const total=cents(totals[0]!.gross);
    const grossIds=rows.filter(r=>r.role==="charge").map(r=>r.gross).concat(unassigned.map(r=>r.amountIds[0]!));
    const values=grossIds.map(cents);
    if(total!==null&&values.every(v=>v!==null)&&values.reduce<bigint>((n,v)=>n+(v??0n),0n)===total){
      for(const row of unassigned){row.role="charge";row.gross=row.amountIds[0]!;row.note="Brutto als Vorschlag aus Summenabgleich – bitte prüfen.";}
      notes.push("Bei einzelnen Positionen wurde Brutto aus dem Summenabgleich vorgeschlagen; dies ist kein Nachweis der korrekten Betragsbasis.");
    }
  }
  // EUR-only PoC: never relabel an explicitly foreign or mixed-currency
  // monetary row (including totals) as euros. Ambiguous documents stay blocked.
  const foreignCurrency=/\b(?:USD|GBP|CHF|JPY|CAD|AUD|NZD|CNY|HKD|SGD|SEK|NOK|DKK|PLN|CZK|HUF|RON|TRY|INR|AED|ZAR|BRL|MXN|KRW|RUB|ILS|THB|IDR|TWD|ISK|SAR)\b|[$£¥₹₽₩₺]/i;
  const conflict=rows.some(r=>r.role!=="ignore"&&foreignCurrency.test(doc.lines.find(l=>l.id===r.source)?.text??""));
  if(conflict)notes.push("Fremde oder gemischte Währung: EUR-Auswertung nicht zulässig.");
  return {currency:conflict?"":candidates.find(c=>c.kind==="currency")?.id??"",rows,candidates,notes};
}

export function extractionFromPlan(doc:DocumentSource,plan:ReviewPlan):Extraction {
  const totals=plan.rows.filter(r=>r.role==="total");
  const unresolved=[...plan.notes];
  if(totals.length!==1||!totals[0]?.gross)unresolved.push("Rechnungssumme nicht eindeutig ausgewählt.");
  const items=[];
  for(const row of plan.rows){
    const text=doc.lines.find(l=>l.id===row.source)?.text??row.source;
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
