import type {DocumentSource} from "./model";
import type {Candidate} from "./evidence-catalog";
import {candidatesByLine} from "./evidence-catalog";
import {continuationDescription,isTax,unrelatedPercentage} from "./structure-hints";
import {isNonCharge,isTotalLabel,netLabel} from "./row-labels";
import {parseCents} from "./money";

type Hint={basis?:"gross"|"net";trailingRateColumn?:boolean;role?:"charge"|"ignore"|"total"|"review";gross?:string;net?:string;vat?:string;tax?:string;descriptionText?:string;note?:string};
const clean=(s:string)=>s.toLowerCase().replace(/[|]/g," ").replace(/\s+/g," ").trim();
const date=/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\s+/;
const tableHeader=/^(?:date|datum)\s+(?:(?:quan\.?|qty\.?|quantity|menge|anzahl)\s+)?(?:item|description|leistung|beschreibung)\s+(?:tax|vat rate|ust|mwst|steuersatz)\s+(?:net|netto)\s+(?:vat|tax|ust|mwst)\s+(?:total|gross|brutto)\s+(?:balance|saldo|running total)$/;
const summaryHeader=/^(?:tax|vat rate|steuersatz|ust|mwst)\s+(?:net|netto)\s+(?:vat|tax|ust|mwst)\s+(?:total|gross|brutto)$/;
const reversedHeader=/^(?:item|description|leistung|beschreibung)\s+(?:gross|brutto)\s+(?:net|netto)\s+(?:vat|ust|mwst|tax)\s+(?:rate|satz|steuersatz)$/;
const quantityHeader=/^(?:date |datum )?(?:item|description|leistung|beschreibung)\s+(?:unit price|e-preis|einzelpreis|ep)\s+(?:qty\.?|quantity|menge|anzahl)\s+(?:vat|tax|mwst\.?|ust\.?|steuersatz)\s+(?:total|gross|brutto|gesamt)$/;
const netQuantityHeader=/^(?:item|description|leistung|beschreibung)\s+(?:unit price|einzelpreis|ep)\s+(?:qty\.?|quantity|menge|anzahl)\s+(?:vat|tax|mwst\.?|ust\.?|steuersatz)\s+(?:net amount|netto(?:betrag)?)$/;
const grossTotalLabel=/^(?:invoice total|invoice gross|grand total|rechnungsbetrag incl(?:usive|\.)? umsatzsteuer|rechnungsbetrag inkl(?:usive|\.)? umsatzsteuer|gesamt brutto|total incl(?:usive|\.)? vat|gesamtrechnungsbetrag)\s*:?$/i;
const simpleHeader=/^(?:(?:leistung|description|betrag|amount|preis|price) )?(brutto|gross|netto|net)(?: (?:charges|amount|price|betrag|leistungen))?(?: \/ tax code| (vat rate|tax rate|mwst\.? satz|ust\.? satz|steuersatz))?(?: \(?eur\)?| €)?$/;
const tripleHeader=/^(?:(?:leistung|item|description|beschreibung) )?(?:netto|net) (?:vat|ust|mwst|tax) (?:brutto|gross)(?: (satz|rate|vat rate|tax rate|steuersatz))?$/;
const columnWords=/\b(?:price|preis|amount|betrag|total|gesamt|net|netto|gross|brutto|discount|rabatt|vat|mwst|ust|tax|balance|saldo|qty|menge|quantity)\b/g;
const newSection=/[:：]$|\b(?:section|abschnitt|übersicht|breakdown|adjustments|discounts|rabatte)\b/i;
const layoutReview:Hint={role:"review",note:"Tabellenspalten oder Betragsbasis nicht eindeutig."};
const amountIds=(values:Candidate[])=>({net:values[0]!.id,vat:values[1]!.id,gross:values[2]!.id});
const value=(c:Candidate)=>parseCents(c.text);
function consistent(a:Candidate[]):boolean{
  if(a.length<3)return false;
  const n=value(a[0]!),v=value(a[1]!),g=value(a[2]!);
  return n!==null&&v!==null&&g!==null&&n+v===g;
}
function gap(text:string,left:Candidate,right:Candidate){return /^(?:\s|€|\bEUR\b)*$/.test(text.slice(left.start+left.text.length,right.start));}
function consecutive(text:string,values:Candidate[]){return values.slice(1).every((c,i)=>gap(text,values[i]!,c));}

/** A conservative, explicit column contract, independent of hotel/vendor.
 * Recognize a dated item table with a running balance. Never infer a tax
 * from the service or use a balance as a charge. Unsupported layouts fall
 * through to the normal reviewable extractor.
 */
export function tableLayoutHints(doc:DocumentSource,candidates:Candidate[]):Map<string,Hint>{
  const hints=new Map<string,Hint>();
  let section:"none"|"items"|"summary"|"payment"|"reversed"|"quantity"|"netQuantity"|"gross"|"net"|"triple"|"unsupported"="none";
  let trailingRateColumn=false;
  const byLine=candidatesByLine(candidates);
  let printedTotal:bigint|null=null;
  let page=0;
  for(const [index,line] of doc.lines.entries()){
    if(line.page!==page){page=line.page;section="none";trailingRateColumn=false;}
    const t=clean(line.text),local=byLine.get(line.id)??[];
    const amounts=local.filter(c=>c.kind==="amount");
    const taxes=local.filter(isTax);
    if(tableHeader.test(t)){section="items";continue;}
    if(reversedHeader.test(t)){section="reversed";continue;}
    if(quantityHeader.test(t)){section="quantity";continue;}
    if(netQuantityHeader.test(t)){section="netQuantity";continue;}
    if(summaryHeader.test(t)||/^aufteilung der netto- und ust-beträge:\s*netto\s+mwst\.?\s+brutto$/.test(t)){section="summary";continue;}
    if(/^(?:payment method|zahlungsart|zahlungsmethode)$/.test(t)){section="payment";continue;}
    if(!amounts.length){
      const simple=simpleHeader.exec(t),triple=tripleHeader.exec(t);
      if(simple){section=/^(?:gross|brutto)$/.test(simple[1]!)?"gross":"net";trailingRateColumn=Boolean(simple[2]);continue;}
      if(triple){section="triple";trailingRateColumn=Boolean(triple[1]);continue;}
      // Strict layouts end at any new textual heading. Simple amount headers
      // still allow a description on its own line before a wrapped amount.
      const next=doc.lines[index+1];
      const simpleSection=section==="gross"||section==="net"||section==="triple";
      const wrapped=simpleSection&&next&&continuationDescription(line,next,byLine.get(next.id)??[],local);
      const legend=taxes.length>0&&/^[A-Z][A-Z0-9]?\s*[:=]/.test(line.text.trim());
      if(t&&!legend&&((section!=="none"&&(!wrapped||newSection.test(t)))||(t.match(columnWords)?.length??0)>=2)){
        section="unsupported";trailingRateColumn=false;
      }
      continue;
    }
    const prefix=line.text.slice(0,amounts[0]!.start).trim();
    if(isNonCharge(line.text)){
      hints.set(line.id,{role:"ignore"});continue;
    }
    if(amounts.some(c=>c.ambiguous)){
      hints.set(line.id,{role:"review",note:"Betrag kann eine Tausendergruppe oder eine getrennte Mengenspalte sein."});
      if(isTotalLabel(line.text))section="none";
      continue;
    }
    if(isTotalLabel(line.text)&&netLabel.test(line.text)){
      hints.set(line.id,{role:"review",note:"Nettosumme ist keine Bruttorechnungssumme."});section="none";continue;
    }
    if(amounts.length===1&&isTotalLabel(line.text)){
      // An unlabeled total in a net or unsupported table supplies no gross basis.
      if((section==="net"||section==="netQuantity"||section==="unsupported")&&!grossTotalLabel.test(prefix)&&!/\b(?:gross|brutto)\b/i.test(line.text)){
        hints.set(line.id,layoutReview);
      }else{
        printedTotal=value(amounts[0]!);
        hints.set(line.id,{role:"total",gross:amounts[0]!.id});
      }
      section="none";continue;
    }
    if(isTotalLabel(line.text)&&section!=="summary"){hints.set(line.id,layoutReview);section="none";continue;}
    if(section==="unsupported"){hints.set(line.id,layoutReview);continue;}
    if(section==="triple"){
      if(amounts.length===3&&consecutive(line.text,amounts)&&consistent(amounts)){
        hints.set(line.id,{role:"charge",...amountIds(amounts),trailingRateColumn});
      }else hints.set(line.id,layoutReview);
      continue;
    }
    if(section==="gross"||section==="net"){
      hints.set(line.id,amounts.length===1?{basis:section,trailingRateColumn}:layoutReview);continue;
    }
    if(section==="reversed"&&amounts.length===3&&consecutive(line.text,amounts)){
      const [gross,net,vat]=amounts;
      const tax=taxes.find(c=>c.start>vat!.start&&gap(line.text,vat!,c));
      if(tax&&!unrelatedPercentage(line,tax)&&consistent([net!,vat!,gross!])&&prefix){
        hints.set(line.id,{role:"charge",gross:gross!.id,net:net!.id,vat:vat!.id,tax:tax.id,descriptionText:prefix});continue;
      }
    }
    if((section==="quantity"||section==="netQuantity")&&amounts.length===2){
      const [unit,total]=amounts;
      const tax=taxes.find(c=>c.start>unit!.start&&c.start<total!.start&&gap(line.text,c,total!));
      const quantity=tax?line.text.slice(unit!.start+unit!.text.length,tax.start).match(/^\s*(?:€|EUR)?\s*(\d{1,6})\s*$/)?.[1]:undefined;
      const u=value(unit!),g=value(total!);
      if(tax&&!unrelatedPercentage(line,tax)&&quantity&&BigInt(quantity)>0n&&u!==null&&g!==null&&u*BigInt(quantity)===g&&prefix){
        const descriptionText=prefix.replace(date,"").trim();
        hints.set(line.id,{role:"charge",...(section==="netQuantity"?{net:total!.id}:{gross:total!.id}),tax:tax.id,descriptionText});continue;
      }
    }
    if(section==="reversed"||section==="quantity"||section==="netQuantity"){
      // Do not fall back to treating a unit price as the extended total.
      hints.set(line.id,{role:"review",note:"Tabellenspalten oder Mengenangabe nicht eindeutig."});continue;
    }
    if(section==="items"){
      if(date.test(line.text)&&amounts.length===4&&consecutive(line.text,amounts)&&consistent(amounts)){
        // Tax must be the printed value immediately before the first
        // monetary column, not a percent inside the service description.
        const tax=taxes.find(c=>gap(line.text,c,amounts[0]!)&&c.start<amounts[0]!.start);
        if(tax&&!unrelatedPercentage(line,tax)){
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
      hints.set(line.id,layoutReview);continue;
    }
    if(section==="summary"){
      if(/^(?:(?:vat|tax|ust|mwst)\s|beträge mit\s)/.test(t)&&taxes.length>0&&amounts.length===3&&consistent(amounts)&&consecutive(line.text,amounts)){
        hints.set(line.id,{role:"ignore",note:taxes.some(c=>c.kind==="outside_scope")?"Steuerübersicht: "+line.text:undefined});continue;
      }
      if(/^(?:total|gesamt|summe|summen)\s/.test(t)&&amounts.length===3&&consistent(amounts)&&consecutive(line.text,amounts)&&/^(?:total|gesamt|summe|summen)$/i.test(prefix)){
        const gross=value(amounts[2]!);
        if(printedTotal!==null)hints.set(line.id,printedTotal===gross?{role:"ignore"}:{role:"review",note:"Abweichende Gesamtsumme in der Steuerübersicht."});
        else {hints.set(line.id,{role:"total",gross:amounts[2]!.id});printedTotal=gross;}
        section="none";continue;
      }
      hints.set(line.id,layoutReview);continue;
    }
    if(section==="payment"&&(/^(?:visa|mastercard|amex|cash|barzahlung|kreditkarte|ec[- ]karte)\b/.test(t)||/^(?:date\s*&\s*time|trans\.\s*num\.|merchant\s*num\.|location\s*id)\b/.test(t))){
      hints.set(line.id,{role:"ignore"});continue;
    }
    if(section==="payment")hints.set(line.id,layoutReview);
  }
  return hints;
}
