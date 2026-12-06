import { useEffect, useMemo, useRef, useState } from "react";
import type { DocumentSource } from "./invoice/model";
import type { LoadedInvoice } from "./invoice/pdf";
import type { ReviewPlan, ReviewRow } from "./invoice/poc";
import { extractionFromPlan } from "./invoice/poc";
import { analyzeLocally } from "./invoice/run-poc";
import { summarize } from "./invoice/summary";
import InvoiceResults from "./invoice/InvoiceResults";
import { labels } from "./invoice/review-view";
import FeedbackPanel from "./feedback/FeedbackPanel";
import { eligiblePlan } from "./feedback/qualify";
import { clearLearning, learningEnabled, setLearningEnabled } from "./feedback/memory";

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
  const [demo,setDemo]=useState(false);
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
    setDoc(null);setPdf(null);setPlan(null);setInitial(null);setRevision(0);setError("");setDemo(false);setBusy(false);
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
        if(controller.signal.aborted)return;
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
  const result=calculation?.result;
  return <main>
    <header><span className="brand">StaySum</span><span className="tag">Browser-PoC · lokal</span></header>
    {!doc&&<><h1>Hotelrechnung aufschlüsseln</h1><p>Leistungen und Steuersätze getrennt summieren.</p></>}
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
      <InvoiceResults doc={doc} plan={plan} result={result} pdf={pdf} onUpdate={row=>update(row.source,row)}/>
      {initial&&result&&<FeedbackPanel key={revision} doc={doc} initial={initial} plan={plan} qualified={eligiblePlan(plan,result.reconciliation)} labels={labels} demo={demo}/>}
      <details><summary>Erkannte Textzeilen</summary><pre>{doc.lines.map(l=>l.text).join("\n")}</pre></details>
    </section>}
    <details><summary>Lokales Lernen</summary><label className="check-label"><input type="checkbox" checked={learn} onChange={e=>{try{setLearningEnabled(e.target.checked);setLearn(e.target.checked);setLearningStatus("Gilt für die nächste Analyse.");}catch{setLearningStatus("Einstellung konnte nicht gespeichert werden.");}}}/> Gespeicherte lokale Korrekturen berücksichtigen</label><button onClick={()=>void clearLearning().then(()=>setLearningStatus("Lokale Lernerfahrungen gelöscht.")).catch(()=>setLearningStatus("Löschen fehlgeschlagen."))}>Lokale Lernerfahrungen löschen</button>{learningStatus&&<p role="status">{learningStatus}</p>}</details>
    <footer>Rechnungen bleiben auf diesem Gerät. Freiwillige, reduzierte Trainingsbeispiele nur nach ausdrücklicher Freigabe. Keine Buchungs- oder Erstattungsberechnung.</footer>
  </main>;
}
export default App;
