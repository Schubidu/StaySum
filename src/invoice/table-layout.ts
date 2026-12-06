import type {DocumentSource} from "./model";
import type {Candidate} from "./evidence-catalog";
import {parseCents} from "./money";

type Hint={role:"charge"|"ignore"|"total";gross?:string;net?:string;vat?:string;tax?:string;descriptionText?:string;note?:string};
const clean=(s:string)=>s.toLowerCase().replace(/[|]/g," ").replace(/\s+/g," ").trim();
const date=/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\s+/;
const tableHeader=/^(?:date|datum)\s+(?:(?:quan\.?|qty\.?|quantity|menge|anzahl)\s+)?(?:item|description|leistung|beschreibung)\s+(?:tax|vat rate|ust|mwst|steuersatz)\s+(?:net|netto)\s+(?:vat|tax|ust|mwst)\s+(?:total|gross|brutto)\s+(?:balance|saldo|running total)$/;
const summaryHeader=/^(?:tax|vat rate|steuersatz|ust|mwst)\s+(?:net|netto)\s+(?:vat|tax|ust|mwst)\s+(?:total|gross|brutto)$/;
const amountIds=(values:Candidate[])=>({net:values[0]!.id,vat:values[1]!.id,gross:values[2]!.id});
const value=(c:Candidate)=>parseCents(c.text);
function consistent(a:Candidate[]):boolean{
  if(a.length<3)return false;
  const n=value(a[0]!),v=value(a[1]!),g=value(a[2]!);
  return n!==null&&v!==null&&g!==null&&n+v===g;
}
function gap(text:string,left:Candidate,right:Candidate){return /^\s*$/.test(text.slice(left.start+left.text.length,right.start));}
function consecutive(text:string,values:Candidate[]){return values.slice(1).every((c,i)=>gap(text,values[i]!,c));}

/** A conservative, explicit column contract, independent of hotel/vendor.
 * Recognize a dated item table with a running balance. Never infer a tax
 * from the service or use a balance as a charge. Unsupported layouts fall
 * through to the normal reviewable extractor.
 */
export function tableLayoutHints(doc:DocumentSource,candidates:Candidate[]):Map<string,Hint>{
  const hints=new Map<string,Hint>();
  let section:"none"|"items"|"summary"|"payment"="none";
  let page=0,recognized=false;
  for(const line of doc.lines){
    if(line.page!==page){page=line.page;section="none";}
    const t=clean(line.text),local=candidates.filter(c=>c.line===line.id);
    const amounts=local.filter(c=>c.kind==="amount");
    const taxes=local.filter(c=>c.kind==="rate"||c.kind==="exempt"||c.kind==="outside_scope");
    if(tableHeader.test(t)){section="items";recognized=true;continue;}
    if(recognized&&summaryHeader.test(t)){section="summary";continue;}
    if(recognized&&/^(?:payment method|zahlungsart|zahlungsmethode)$/.test(t)){section="payment";continue;}
    if(!amounts.length)continue;
    if(section==="items"){
      if(date.test(line.text)&&amounts.length===4&&consecutive(line.text,amounts)&&consistent(amounts)){
        // Tax must be the printed value immediately before the first
        // monetary column, not a percent inside the service description.
        const tax=taxes.find(c=>gap(line.text,c,amounts[0]!)&&c.start<amounts[0]!.start);
        if(tax){
          const descriptionText=line.text.slice(0,tax.start).replace(date,"").replace(/^\d+\s+/,"").trim();
          if(descriptionText){
            hints.set(line.id,{role:"charge",...amountIds(amounts),tax:tax.id,descriptionText});
            continue;
          }
        }
      }
      // Unlabelled footer with three totals and a duplicate running balance.
      if(amounts.length===4&&consistent(amounts)&&consecutive(line.text,amounts)&&!line.text.slice(0,amounts[0]!.start).trim()&&!line.text.slice(amounts[3]!.start+amounts[3]!.text.length).trim()&&value(amounts[2]!)===value(amounts[3]!)){
        hints.set(line.id,{role:"ignore"});section="none";continue;
      }
    }
    if(section==="summary"){
      if(/^(?:vat|tax|ust|mwst)\s/.test(t)&&amounts.length===3&&consistent(amounts)&&consecutive(line.text,amounts)){
        hints.set(line.id,{role:"ignore",note:taxes.some(c=>c.kind==="outside_scope")?"Steuerübersicht: "+line.text:undefined});continue;
      }
      if(/^(?:total|gesamt|summe)\s/.test(t)&&amounts.length===3&&consistent(amounts)&&consecutive(line.text,amounts)&&/^(?:total|gesamt|summe)$/i.test(line.text.slice(0,amounts[0]!.start).trim())){
        hints.set(line.id,{role:"total",gross:amounts[2]!.id});section="none";continue;
      }
    }
    if(section==="payment"&&(/^(?:visa|mastercard|amex|cash|barzahlung|kreditkarte|ec[- ]karte)\b/.test(t)||/^(?:date\s*&\s*time|trans\.\s*num\.|merchant\s*num\.|location\s*id)\b/.test(t))){
      hints.set(line.id,{role:"ignore"});continue;
    }
  }
  return hints;
}
