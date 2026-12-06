import { useEffect,useId,useMemo,useRef,useState } from "react";
import type { Category,DocumentSource } from "./model";
import { categories } from "./model";
import type { ReviewPlan,ReviewRow,Role } from "./poc";
import type { LoadedInvoice } from "./pdf";
import { candidate,displayAmount,labels,reviewReason,sourceLine,taxKey,taxLabel,taxOptions } from "./review-view";
import PdfPreview from "./PdfPreview";

const roles:Record<Role,string>={charge:"Rechnungsposition",total:"Rechnungssumme",ignore:"Nicht als Leistung zählen",review:"Ungeklärt"};
export default function PositionEditor({doc,plan,row,pdf,onSave,onClose}:{doc:DocumentSource;plan:ReviewPlan;row:ReviewRow;pdf:LoadedInvoice["pdf"]|null;onSave:(row:ReviewRow)=>void;onClose:()=>void}){
  const [draft,setDraft]=useState({...row});
  const [advanced,setAdvanced]=useState(false);
  const [source,setSource]=useState(row.source);
  const [page,setPage]=useState(sourceLine(doc,row.source)?.page??1);
  const dialog=useRef<HTMLDialogElement>(null);
  const heading=useId();
  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    return ()=>{if(element?.open)element.close();};
  },[]);
  const line=sourceLine(doc,row.source)!;
  const description=sourceLine(doc,row.description)!;
  const selectedTax=candidate(plan,draft.tax);
  const issue=draft.role==="review"?draft.note??reviewReason(plan,draft):reviewReason(plan,draft);
  const taxes=useMemo(()=>taxOptions(plan,row).map(c=>{
    const evidence=sourceLine(doc,c.line);
    const context=c.line===row.source?"diese Zeile":"S. "+(evidence?.page??"?")+" · "+(evidence?.text??c.text);
    return {id:c.id,label:taxLabel(taxKey(c))+" · "+context};
  }),[doc,plan,row]);
  function showSource(id:string){
    const l=sourceLine(doc,id);
    if(l){setSource(id);setPage(l.page);}
  }
  function changeRole(role:Role){
    setDraft(d=>({...d,role,...(role==="ignore"||role==="review"?{gross:"",net:"",vat:""}:{})}));
  }
  function changeCategory(category:Category){
    // Selecting a service explicitly makes an unresolved row a charge, but
    // does not infer a gross/net basis or tax rate.
    setDraft(d=>({...d,category,role:"charge"}));
  }
  const amountField=(field:"gross"|"net"|"vat",label:string)=><label>{label}<select value={draft[field]} onChange={e=>setDraft(d=>({...d,[field]:e.target.value}))}><option value="">Nicht zugeordnet</option>{draft.amountIds.map((id,i)=><option key={id} value={id}>{displayAmount(plan,id)}{draft.amountIds.length>1?" · Betrag "+(i+1):""}</option>)}</select></label>;
  return <dialog ref={dialog} className="position-dialog" aria-labelledby={heading} onCancel={e=>{e.preventDefault();onClose();}}>
    <div className="dialog-heading"><h2 id={heading}>Position korrigieren</h2><button className="quiet" onClick={onClose} aria-label="Korrektur abbrechen">Schließen</button></div>
    <div className="editor-body">
      <div className="editor-fields">
        <div className="source-card"><small>Original · Seite {line.page}</small>{description.id!==line.id&&<div>{description.text}</div>}<div><mark>{line.text}</mark></div></div>
        {row.role!=="charge"&&<label>Was ist diese Zeile?<select value={draft.role} onChange={e=>changeRole(e.target.value as Role)}>{Object.entries(roles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
        {(draft.role==="charge"||draft.role==="review")&&<>
          <label>Leistung<select value={draft.category} onChange={e=>changeCategory(e.target.value as Category)}>{categories.map(c=><option key={c} value={c}>{labels[c]}</option>)}</select></label>
          <label>Steuersatz / Steuerbehandlung<select value={draft.tax} onChange={e=>{const id=e.target.value;setDraft(d=>({...d,tax:id}));const c=candidate(plan,id);if(c)showSource(c.line);else showSource(row.source);}}><option value="">Ungeklärt</option>{taxes.map(option=><option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
          {selectedTax&&<div className="tax-source"><small>Steuerfundstelle: {sourceLine(doc,selectedTax.line)?.text}</small>{pdf&&<button className="quiet" onClick={()=>showSource(selectedTax.line)}>Anzeigen</button>}</div>}
          {draft.gross?<div className="amount-readout"><span>Brutto</span><strong>{displayAmount(plan,draft.gross)}</strong></div>:amountField("gross","Bruttobetrag")}
          {draft.amountIds.length===1&&!draft.gross&&draft.role==="charge"&&<small>Nur als Brutto auswählen, wenn die Rechnung dies belegt.</small>}
        </>}
        {draft.role==="total"&&amountField("gross","Rechnungssumme")}
        {issue&&<p className="issue-note">{issue}</p>}
        <button className="quiet advanced-toggle" aria-expanded={advanced} onClick={()=>setAdvanced(v=>!v)}>{advanced?"Weitere Angaben ausblenden":"Weitere Angaben korrigieren"}</button>
        {advanced&&<div className="fields">
          {row.role==="charge"&&<label>Zeilentyp<select value={draft.role} onChange={e=>changeRole(e.target.value as Role)}>{Object.entries(roles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
          {draft.role==="charge"&&<>{draft.gross&&amountField("gross","Brutto")}{amountField("net","Netto")}{amountField("vat","Steuerbetrag")}</>}
        </div>}
      </div>
      {pdf&&<div className="editor-document"><button className="quiet" onClick={()=>showSource(row.source)}>Zur Position auf Seite {line.page}</button><PdfPreview pdf={pdf} pageNumber={page} onPageChange={setPage} evidence={doc.lines} activeEvidenceId={source}/></div>}
    </div>
    <div className="dialog-actions"><button onClick={onClose}>Abbrechen</button><button className="primary" onClick={()=>onSave(draft)}>Übernehmen</button></div>
  </dialog>;
}
