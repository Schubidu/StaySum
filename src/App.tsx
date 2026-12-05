import { useEffect, useMemo, useRef, useState } from "react";
import type { Category, DocumentSource } from "./invoice/model";
import { categories } from "./invoice/model";
import type { LoadedInvoice } from "./invoice/pdf";
import type { ReviewPlan, ReviewRow, Role } from "./invoice/poc";
import { extractionFromPlan } from "./invoice/poc";
import { analyzeLocally } from "./invoice/run-poc";
import { summarize } from "./invoice/summary";
import { formatEuroCents } from "./invoice/money";
import PdfPreview from "./invoice/PdfPreview";
import FeedbackPanel from "./feedback/FeedbackPanel";
import { eligiblePlan } from "./feedback/qualify";
import { clearLearning, learningEnabled, setLearningEnabled } from "./feedback/memory";

const labels: Record<Category,string>={accommodation:"Übernachtung",breakfast:"Frühstück",lunch:"Mittagessen",dinner:"Abendessen",other_food:"Weitere Verpflegung",parking:"Parken",city_tax:"Kommunale Abgaben",package:"Pauschale",other:"Sonstige Leistungen",unknown:"Nicht zugeordnet"};
const roles: Record<Role,string>={charge:"Leistung",total:"Rechnungssumme",ignore:"Nicht als Leistung zählen",review:"Ungeklärt"};
const money=(value:bigint|null)=>value===null?"—":formatEuroCents(value);
const taxLabel=(tax:string)=>({unknown:"Ungeklärt",exempt:"Steuerfrei",outside_scope:"Nicht steuerbar"} as Record<string,string>)[tax]??tax;
function App(){
  const [doc,setDoc]=useState<DocumentSource|null>(null);
  const [pdf,setPdf]=useState<LoadedInvoice["pdf"]|null>(null);
  const [plan,setPlan]=useState<ReviewPlan|null>(null);
  const [initial,setInitial]=useState<ReviewPlan|null>(null);
  const [revision,setRevision]=useState(0);
  const [learn,setLearn]=useState(learningEnabled);
  const [learningStatus,setLearningStatus]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [page,setPage]=useState(1);
  const [active,setActive]=useState<string|null>(null);
  const [demo,setDemo]=useState(false);
  const [showRows,setShowRows]=useState(false);
  const task=useRef<AbortController|null>(null);
  const currentPdf=useRef<LoadedInvoice["pdf"]|null>(null);
  useEffect(()=>()=>{task.current?.abort();void currentPdf.current?.loadingTask.destroy().catch(()=>undefined);},[]);
  const calculation=useMemo(()=>{
    if(!doc||!plan)return null;
    if(!plan.currency)return {error:"Keine eindeutige EUR-Angabe gefunden. Andere Währungen werden noch nicht unterstützt."};
    try{return {result:summarize(doc,extractionFromPlan(doc,plan))};}
    catch(e){return {error:e instanceof Error?e.message:"Auswertung fehlgeschlagen."};}
  },[doc,plan]);
  function clear(){
    task.current?.abort();task.current=null;
    void currentPdf.current?.loadingTask.destroy().catch(()=>undefined);currentPdf.current=null;
    setDoc(null);setPdf(null);setPlan(null);setInitial(null);setRevision(0);setError("");setActive(null);setPage(1);setDemo(false);setBusy(false);setShowRows(false);
  }
  async function load(file?:File){
    clear();
    if(file&&(!/\.pdf$/i.test(file.name)||!file.size||file.size>50*1024*1024)){setError("Bitte eine PDF bis 50 MB auswählen.");return;}
    const controller=new AbortController();task.current=controller;setBusy(true);
    try{
      let document:DocumentSource;
      if(file){
        const {loadInvoicePdf}=await import("./invoice/pdf");
        const loaded=await loadInvoicePdf(file,controller.signal);
        if(controller.signal.aborted){void loaded.pdf.loadingTask.destroy().catch(()=>undefined);return;}
        currentPdf.current=loaded.pdf;setPdf(loaded.pdf);document=loaded.document;
      }else{
        const {sample}=await import("./invoice/fixture");
        document=sample;setDemo(true);
      }
      if(controller.signal.aborted)return;
      setDoc(document);
      if(!document.lines.length){setError("Kein Text erkannt. OCR ist noch nicht integriert.");return;}
      const next=await analyzeLocally(document,controller.signal);
      if(!controller.signal.aborted){setPlan(next);setInitial(next);}
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Lokale Analyse fehlgeschlagen.");}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  function update(source:string,patch:Partial<ReviewRow>){
    setPlan(p=>p?{...p,rows:p.rows.map(r=>r.source===source?{...r,...patch}:r)}:p);
    setRevision(r=>r+1);
  }
  function jump(id:string){
    const line=doc?.lines.find(l=>l.id===id);
    if(line){setPage(line.page);setActive(line.id);}
  }
  const result=calculation?.result;
  return <main>
    <header><span className="brand">StaySum</span><span className="tag">Browser-PoC · lokal</span></header>
    <h1>Hotelrechnung aufschlüsseln</h1>
    <p>Leistungen und Steuersätze getrennt summieren.</p>
    <div className="actions">
      <label className="picker">PDF auswählen<input type="file" accept=".pdf,application/pdf" onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value="";if(file)void load(file);}}/></label>
      <button onClick={()=>void load()}>Beispiel ansehen</button>
      {doc&&<button onClick={clear}>Schließen</button>}
    </div>
    {busy&&<p role="status">Rechnung wird lokal analysiert …</p>}
    {error&&<p role="alert">{error}</p>}
    {calculation?.error&&<p role="alert">{calculation.error}</p>}
    {doc&&plan&&<section>
      {demo&&<p>Fiktive Beispielrechnung</p>}
      <p className="notice">Automatische Vorschläge – bitte vor der Weiterverwendung prüfen.</p>
      {result&&<>
        <h2>Gruppierte Beträge</h2>
        <div className="summary">
          {result.groups.map(group=><div className="group" key={group.category+"|"+group.tax}>
            <div><strong>{labels[group.category]}</strong><small>{taxLabel(group.tax)} · {group.count} Position(en)</small></div>
            <strong>{money(group.gross)}</strong>
            <small>Netto: {money(group.net)} · Steuer: {money(group.vat)}</small>
            {pdf&&<button onClick={()=>jump(group.lines[0]!)}>Fundstelle</button>}
          </div>)}
          <div className="group"><strong>Erkannte Bruttosumme</strong><strong>{money(result.total)}</strong></div>
        </div>
        <p>Rechnungssumme: {money(result.printedTotal)} · {result.reconciliation==="match"?"Rechnerisch stimmig":result.reconciliation==="mismatch"?"Abweichung":"Nicht abgleichbar"}</p>
        {result.review.length>0&&<details className="notice"><summary>{result.review.length} Prüfhinweis(e)</summary>{result.review.map((message,i)=><p key={i}>{message}</p>)}</details>}
      </>}
      <button className="review-button" aria-expanded={showRows} onClick={()=>setShowRows(v=>!v)}>{showRows?"Positionen ausblenden":"Positionen prüfen und korrigieren"} ({plan.rows.length})</button>
      {showRows&&<div className="review-list">{plan.rows.map(row=>{
        const line=doc.lines.find(l=>l.id===row.source)!;
        const description=doc.lines.find(l=>l.id===row.description)!;
        const amountSelect=(field:"gross"|"net"|"vat",label:string)=><label>{label}<select value={row[field]} onChange={e=>update(row.source,{[field]:e.target.value})}><option value="">Nicht ausgewiesen</option>{row.amountIds.map(id=><option value={id} key={id}>{plan.candidates.find(c=>c.id===id)?.text} ({row.amountIds.indexOf(id)+1})</option>)}</select></label>;
        return <article className="review-row" key={row.source}>
          <div className="source-text">{description.id!==line.id&&<small>{description.text}</small>}{line.text}</div>
          {row.note&&<small>{row.note}</small>}
          <div className="fields">
            <label>Zeilentyp<select value={row.role} onChange={e=>update(row.source,{role:e.target.value as Role})}>{Object.entries(roles).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
            {row.role==="charge"&&<>
              <label>Leistung<select value={row.category} onChange={e=>update(row.source,{category:e.target.value as Category})}>{categories.map(c=><option key={c} value={c}>{labels[c]}</option>)}</select></label>
              {amountSelect("gross","Brutto")}{amountSelect("net","Netto")}{amountSelect("vat","Steuerbetrag")}
              <label>Steuersatz / Behandlung<select value={row.tax} onChange={e=>update(row.source,{tax:e.target.value})}><option value="">Ungeklärt</option>{plan.candidates.filter(c=>c.kind!=="amount"&&c.kind!=="currency").map(c=><option value={c.id} key={c.id}>{c.text} · {doc.lines.find(l=>l.id===c.line)?.text}</option>)}</select></label>
            </>}
            {row.role==="total"&&amountSelect("gross","Rechnungssumme")}
          </div>
          {pdf&&<button onClick={()=>jump(row.source)}>Fundstelle</button>}
        </article>;
      })}</div>}
      {initial&&result&&<FeedbackPanel key={revision} doc={doc} initial={initial} plan={plan} qualified={eligiblePlan(plan,result.reconciliation)} labels={labels} demo={demo}/>}
      <details><summary>Erkannte Textzeilen</summary><pre>{doc.lines.map(l=>l.text).join("\n")}</pre></details>
    </section>}
    {doc&&pdf&&<PdfPreview pdf={pdf} pageNumber={page} onPageChange={setPage} evidence={doc.lines} activeEvidenceId={active}/>}
    <details><summary>Lokales Lernen</summary><label className="check-label"><input type="checkbox" checked={learn} onChange={e=>{try{setLearningEnabled(e.target.checked);setLearn(e.target.checked);setLearningStatus("Gilt für die nächste Analyse.");}catch{setLearningStatus("Einstellung konnte nicht gespeichert werden.");}}}/> Gespeicherte lokale Korrekturen berücksichtigen</label><button onClick={()=>void clearLearning().then(()=>setLearningStatus("Lokale Lernerfahrungen gelöscht.")).catch(()=>setLearningStatus("Löschen fehlgeschlagen."))}>Lokale Lernerfahrungen löschen</button>{learningStatus&&<p role="status">{learningStatus}</p>}</details>
    <footer>Rechnungen bleiben auf diesem Gerät. Freiwillige, reduzierte Trainingsbeispiele nur nach ausdrücklicher Freigabe. Keine Buchungs- oder Erstattungsberechnung.</footer>
  </main>;
}
export default App;
