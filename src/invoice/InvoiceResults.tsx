import {useState} from "react";
import type { DocumentSource } from "./model";
import type { LoadedInvoice } from "./pdf";
import type { ReviewPlan,ReviewRow } from "./poc";
import type { summarize } from "./summary";
import { displayAmount,labels,lineDescription,money,reviewReason,rowTax,sourceLine,taxLabel } from "./review-view";
import PositionEditor from "./PositionEditor";
import PdfPreview from "./PdfPreview";

type Result=ReturnType<typeof summarize>;
export default function InvoiceResults({doc,plan,result,pdf,onUpdate}:{doc:DocumentSource;plan:ReviewPlan;result?:Result;pdf:LoadedInvoice["pdf"]|null;onUpdate:(row:ReviewRow)=>void}){
  const [editing,setEditing]=useState<string|null>(null);
  const [expanded,setExpanded]=useState<string[]>([]);
  const [page,setPage]=useState(1);
  const [showOriginal,setShowOriginal]=useState(false);
  const [notice,setNotice]=useState("");
  const selected=plan.rows.find(r=>r.source===editing);
  const issues=plan.rows.filter(r=>reviewReason(plan,r));
  const totals=plan.rows.filter(r=>r.role==="total");
  const ignored=plan.rows.filter(r=>r.role==="ignore");
  const charges=plan.rows.filter(r=>r.role==="charge");
  const groups=result?.groups??[];
  const diff=result?.total!=null&&result.printedTotal!==null?result.printedTotal-result.total:null;
  function edit(row:ReviewRow){setEditing(row.source);setNotice("");}
  function save(row:ReviewRow){
    onUpdate(row);
    setExpanded(keys=>[...new Set([...keys,row.category+"|"+rowTax(plan,row)])]);
    setEditing(null);setNotice("Position aktualisiert. Summen neu berechnet.");
  }
  function rowButton(row:ReviewRow){
    const amount=row.gross?displayAmount(plan,row.gross):null;
    const reason=reviewReason(plan,row);
    const fallback=row.amountIds.length===1?displayAmount(plan,row.amountIds[0]!):null;
    return <button className="position-button" key={row.source} onClick={()=>edit(row)}>
      <span className="position-label"><strong>{lineDescription(doc,plan,row)}</strong><small>{reason??(row.role==="charge"?taxLabel(rowTax(plan,row)):"Seite "+(sourceLine(doc,row.source)?.page??"?"))}</small></span>
      <span className="position-amount">{amount!==null?amount:fallback!==null?<>{fallback}<small>Betrag offen</small></>:"—"}</span><span className="chevron" aria-hidden="true">›</span>
    </button>;
  }
  return <section className="invoice-results">
    <div className="result-heading"><h2>Übersicht</h2>{pdf&&<button className="quiet" onClick={()=>setShowOriginal(v=>!v)} aria-expanded={showOriginal}>{showOriginal?"Original ausblenden":"Original ansehen"}</button>}</div>
    {showOriginal&&pdf&&<PdfPreview pdf={pdf} pageNumber={page} onPageChange={setPage} evidence={doc.lines} activeEvidenceId={null}/>}
    <div className="total-card">
      <small>Erkannte Bruttosumme</small><strong className="total-value">{money(result?.total??null)}</strong>
      <div className="total-line"><span>Rechnungssumme</span><strong>{money(result?.printedTotal??null)}</strong></div>
      {diff!==null&&diff!==0n&&<div className="total-line difference"><span>Differenz (Rechnung − erkannt)</span><strong>{money(diff)}</strong></div>}
      <p className={result?.reconciliation==="match"?"status-ok":"status-review"}>{result?.reconciliation==="match"?"Rechnerisch stimmig · Zuordnungen prüfen":result?.reconciliation==="mismatch"?"Summen stimmen noch nicht überein":"Rechnungssumme noch nicht abgleichbar"}</p>
    </div>
    {issues.length>0&&<section className="issue-section" aria-label="Zu prüfen"><h3>Zu prüfen <span className="count">{issues.length}</span></h3><div className="position-list">{issues.map(rowButton)}</div></section>}
    <h3>Leistungen</h3>
    {groups.length===0&&<p className="muted">Noch keine auswertbaren Gruppen. Prüfe die erkannten Positionen.</p>}
    <div className="group-list">
      {groups.map(g=>{
        const key=g.category+"|"+g.tax;
        const rows=charges.filter(r=>r.category===g.category&&rowTax(plan,r)===g.tax&&(r.gross||r.net));
        const open=expanded.includes(key);
        return <article className="result-group" key={key}>
          <button className="group-toggle" aria-expanded={open} onClick={()=>setExpanded(old=>open?old.filter(k=>k!==key):[...old,key])}>
            <span className="position-label"><strong>{labels[g.category]}</strong><small>{taxLabel(g.tax)} · {g.count} {g.count===1?"Position":"Positionen"}</small></span><strong className="position-amount">{money(g.gross)}</strong><span className="chevron" aria-hidden="true">{open?"⌄":"›"}</span>
          </button>
          {(g.net!==null||g.vat!==null)&&<div className="net-vat">{g.net!==null&&<span>Netto {money(g.net)}</span>}{g.vat!==null&&<span>Steuer {money(g.vat)}</span>}</div>}
          {open&&<div className="position-list group-positions">{rows.map(rowButton)}</div>}
        </article>;
      })}
    </div>
    <details className="secondary-details"><summary>Rechnungssumme & nicht berücksichtigte Zeilen ({totals.length+ignored.length})</summary><div className="position-list">{totals.map(rowButton)}{ignored.map(rowButton)}</div></details>
    <details className="secondary-details"><summary>Alle erkannten Positionen ({plan.rows.length})</summary><div className="position-list">{plan.rows.map(rowButton)}</div></details>
    {result&&result.review.length>0&&<details className="secondary-details"><summary>Weitere Prüfhinweise ({result.review.length})</summary>{result.review.map((message,i)=><p key={i}>{message}</p>)}</details>}
    {notice&&<p role="status" className="muted">{notice}</p>}
    {selected&&<PositionEditor key={selected.source} doc={doc} plan={plan} row={selected} pdf={pdf} onSave={save} onClose={()=>setEditing(null)}/>}
  </section>;
}
