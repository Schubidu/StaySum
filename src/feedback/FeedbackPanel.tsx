import { useState } from "react";
import type { Category, DocumentSource } from "../invoice/model";
import type { ReviewPlan } from "../invoice/poc";
import { corrections, selectedExamples } from "./qualify";
import { modelVersion, previewOrigin, uploadUrl, validateContribution } from "./contract.mjs";
import { rememberCategory } from "./memory";

export default function FeedbackPanel({doc,initial,plan,labels,qualified,demo}:{doc:DocumentSource;initial:ReviewPlan;plan:ReviewPlan;labels:Record<Category,string>;qualified:boolean;demo:boolean}){
  const [verified,setVerified]=useState(false);
  const [selected,setSelected]=useState<string[]>([]);
  const [sending,setSending]=useState(false);
  const [status,setStatus]=useState("");
  const rows=corrections(doc,initial,plan);
  const examples=selectedExamples(rows,selected);
  const canUpload=!demo&&location.origin===previewOrigin;
  if(demo||!rows.length)return null;
  async function remember(){
    setSending(true);setStatus("");
    try{for(const r of rows)if(selected.includes(r.id))await rememberCategory(r.text,r.category);setStatus("Korrekturen lokal gespeichert. Sie werden bei derselben normalisierten Leistungsbeschreibung berücksichtigt.");}
    catch{setStatus("Lokales Speichern fehlgeschlagen.");}
    finally{setSending(false);}
  }
  async function send(){
    const payload={schema:1,model:modelVersion,examples};
    if(!qualified||!verified||!canUpload||!validateContribution(payload))return;
    setSending(true);setStatus("");
    try{
      const response=await fetch(uploadUrl,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
      if(response.status!==202)throw Error("rejected");
      const data=await response.json();
      if(!Number.isInteger(data.stored)||!Number.isInteger(data.notStored))throw Error("invalid response");
      setStatus(data.stored+" Beispiel(e) zur Prüfung eingereicht. "+data.notStored+" bereits vorhanden oder PoC-Limit erreicht.");
    }catch{setStatus("Übertragung fehlgeschlagen. Es wird nicht automatisch erneut gesendet.");}
    finally{setSending(false);}
  }
  return <section className="feedback-panel">
    <h2>StaySum verbessern</h2>
    {!qualified?<p>Erst alle Positionen, Steuerzuordnungen und die Rechnungssumme prüfen. Ungeklärte Rechnungen werden nicht als Trainingsdaten freigegeben.</p>:<>
      <label className="check-label"><input type="checkbox" checked={verified} onChange={e=>{setVerified(e.target.checked);setSelected([]);setStatus("");}} disabled={sending}/> Ich habe die Zuordnungen anhand der Rechnung geprüft.</label>
      {verified&&<>
        <p>Wähle die bestätigten Korrekturen aus. Nur die angezeigte reduzierte Wortfolge und Kategorie können geteilt werden; prüfe, ob die Zuordnung auch für diese Wortfolge stimmt.</p>
        {rows.map(r=><label key={r.id} className="feedback-example"><input type="checkbox" checked={selected.includes(r.id)} disabled={sending} onChange={e=>setSelected(s=>e.target.checked?[...s,r.id]:s.filter(id=>id!==r.id))}/><span><small>Lernbeispiel auswählen</small><strong>{r.example?r.example.tokens.join(" ")+" → "+labels[r.category]:"Nur lokal lernbar → "+labels[r.category]}</strong><small>Originalfundstelle (bleibt lokal): {r.text}</small></span></label>)}
        <p className="notice">Freiwillig. Keine PDF, Originalzeilen, Beträge, Rechnungsnummern oder Nutzerkennungen im Upload. Maximal 10 Beispiele pro Upload. Cloudflare verarbeitet technisch Verbindungsdaten; Beiträge bleiben bis zur Prüfung in Quarantäne.</p>
        <div className="actions">
          <button disabled={sending||!selected.length} onClick={()=>void remember()}>Auswahl lokal merken</button>
          {canUpload&&<button disabled={sending||!examples.length} onClick={()=>void send()}> {examples.length} Lernbeispiel(e) freigeben</button>}
        </div>
        {!canUpload&&<small>Upload nur in der vorgesehenen PoC-Preview verfügbar.</small>}
      </>}
    </>}
    {status&&<p role="status">{status}</p>}
  </section>;
}
