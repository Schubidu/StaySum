import type { DocumentSource, SourceLine } from "./model";
import type { Candidate } from "./evidence-catalog";
import { evidenceCatalog } from "./evidence-catalog";
import { parseCents } from "./money";

export type RowHints = { role?: "ignore" | "invoice_total"; tax?: string; description?: string; amounts?: {net:string;vat:string;gross:string} };

// Intentionally narrow label rules. They apply only to explicit source text,
// never to the service category or a country-specific VAT assumption.
function labelRole(text:string):RowHints["role"] {
  const t=text.trim();
  if(/^(?:kartenzahlung|kreditkartenzahlung|barzahlung|bezahlt|zahlung erhalten|payment received|card payment|paid|deposit paid|anzahlung erhalten|balance due|restbetrag|page subtotal|zwischensumme|seiten(?:zwischen)?summe)\b/i.test(t)) return "ignore";
  if(/^(?:rechnungsbetrag(?: brutto)?|rechnung brutto|rechnung(?=\s+[+-]?\d)|gesamt(?:betrag)? brutto|invoice gross|invoice total|grand total|total invoice(?: amount)?)\b/i.test(t)) return "invoice_total";
}
const taxEvidence = (c:Candidate) => c.kind==="rate"||c.kind==="exempt"||c.kind==="outside_scope";

export function structureHints(doc:DocumentSource,line:SourceLine):RowHints {
  const catalog=evidenceCatalog(doc);
  const local=catalog.filter(c=>c.line===line.id);
  const amounts=local.filter(c=>c.kind==="amount");
  const hint:RowHints={};
  if(amounts.length===1) hint.role=labelRole(line.text);
  // Only an unambiguous, immediately adjacent printed tax code may be resolved
  // automatically. Conflicting definitions must not be resolved arbitrarily.
  const direct=local.filter(taxEvidence);
  if(direct.length===1){
    const candidate=direct[0]!;
    // A percentage explicitly tied to a discount is not a VAT rate.
    const nearby=line.text.slice(Math.max(0,candidate.start-24),candidate.start+candidate.text.length+24);
    if(candidate.kind!=="rate"||!/\b(?:discount|rabatt|nachlass|skonto)\s*[:=]?\s*\d|\d\s*%\s*(?:discount|rabatt|nachlass|skonto)\b/i.test(nearby))hint.tax=candidate.id;
  }
  else if(direct.length===0&&amounts.length){
    const last=amounts.at(-1)!;
    const code=line.text.slice(last.start+last.text.length).trim().match(/^([A-Z][A-Z0-9]?)$/)?.[1];
    if(code){
      const matches=catalog.filter(c=>{
        if(!taxEvidence(c))return false;
        const source=doc.lines.find(l=>l.id===c.line)!;
        const prefix=source.text.slice(0,c.start);
        return new RegExp("(?:^|[|/;])\\s*"+code+"\\s*[:=]\\s*$").test(prefix);
      });
      if(matches.length===1) hint.tax=matches[0]!.id;
    }
  }
  // An amount-only continuation can be associated with the previous source
  // line only within the same page. Other wrapping remains a model decision.
  const previous=doc.lines[doc.lines.indexOf(line)-1];
  const tail=amounts.length===1?line.text.slice(amounts[0]!.start+amounts[0]!.text.length).trim():"";
  const amountOnly=/^(?:[A-Z][A-Z0-9]?|(?:EUR|€)|\d{1,2}(?:[.,]\d{1,2})?\s*%)?$/.test(tail);
  if(amounts.length===1&&amounts[0]!.start===0&&amountOnly&&previous?.page===line.page&&!catalog.some(c=>c.line===previous.id&&c.kind==="amount")&&/\p{L}/u.test(previous.text))hint.description=previous.id;
  // Respect an explicitly printed, ordered set of columns. Do not derive missing
  // values or use a header from another page. Require a consistent printed sum.
  if(amounts.length===3){
    const preceding=doc.lines.slice(0,doc.lines.indexOf(line)).filter(l=>l.page===line.page);
    const header=preceding.reverse().find(l=>/\b(?:netto|net)\b.*\b(?:ust|mwst|vat|tax)\b.*\b(?:brutto|gross)\b/i.test(l.text)&&!catalog.some(c=>c.line===l.id&&c.kind==="amount"));
    if(header){
      const [net,vat,gross]=amounts;
      const n=parseCents(net!.text),v=parseCents(vat!.text),g=parseCents(gross!.text);
      if(n!==null&&v!==null&&g!==null&&n+v===g)hint.amounts={net:net!.id,vat:vat!.id,gross:gross!.id};
    }
  }
  return hint;
}
