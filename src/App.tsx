import { useEffect, useRef, useState } from "react";
import type { DocumentSource, Category } from "./invoice/model";
import type { LoadedInvoice } from "./invoice/pdf";
import { sample, sampleAnswer } from "./invoice/fixture";
import { summarize } from "./invoice/summary";
import { formatEuroCents } from "./invoice/money";
import PdfPreview from "./invoice/PdfPreview";

const labels: Record<Category, string> = { accommodation: "Übernachtung", breakfast: "Frühstück", lunch: "Mittagessen", dinner: "Abendessen", other_food: "Weitere Verpflegung", parking: "Parken", city_tax: "Kommunale Abgaben", package: "Pauschale", other: "Sonstige Leistungen", unknown: "Nicht zugeordnet" };
const money = (value: bigint | null) => value === null ? "—" : formatEuroCents(value);
const taxLabels: Record<string, string> = { unknown: "Ungeklärt", exempt: "Steuerfrei", outside_scope: "Nicht steuerbar" };
const taxLabel = (tax: string) => taxLabels[tax] ?? tax;
function App() {
  const [doc, setDoc] = useState<DocumentSource | null>(null);
  const [pdf, setPdf] = useState<LoadedInvoice["pdf"] | null>(null);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<ReturnType<typeof summarize> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [active, setActive] = useState<string | null>(null);
  const [demo, setDemo] = useState(false);
  const task = useRef<AbortController | null>(null);
  const currentPdf = useRef<LoadedInvoice["pdf"] | null>(null);
  useEffect(() => () => { task.current?.abort(); void currentPdf.current?.loadingTask.destroy().catch(() => undefined); }, []);
  function clear() {
    task.current?.abort();
    task.current = null;
    void currentPdf.current?.loadingTask.destroy().catch(() => undefined);
    currentPdf.current = null;
    setDoc(null); setPdf(null); setAnswer(""); setResult(null); setError(""); setActive(null); setPage(1); setDemo(false); setBusy(false);
  }
  async function load(file: File) {
    clear();
    if (!/\.pdf$/i.test(file.name) || !file.size || file.size > 50 * 1024 * 1024) { setError("Bitte eine PDF bis 50 MB auswählen."); return; }
    const controller = new AbortController();
    task.current = controller;
    setBusy(true);
    try {
      const { loadInvoicePdf } = await import("./invoice/pdf");
      const loaded = await loadInvoicePdf(file, controller.signal);
      if (controller.signal.aborted) { void loaded.pdf.loadingTask.destroy().catch(() => undefined); return; }
      currentPdf.current = loaded.pdf;
      setPdf(loaded.pdf); setDoc(loaded.document);
      if (!loaded.document.lines.length) setError("Kein Text erkannt. OCR ist noch nicht integriert.");
    } catch { if (!controller.signal.aborted) setError("PDF konnte nicht gelesen werden."); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  function showDemo() {
    clear(); setDemo(true); setDoc(sample); setAnswer(JSON.stringify(sampleAnswer, null, 2)); setResult(summarize(sample, sampleAnswer));
  }
  function calculate() {
    if (!doc) return;
    setResult(null); setError("");
    try { setResult(summarize(doc, JSON.parse(answer))); }
    catch (e) { setError(e instanceof Error ? e.message : "Auswertung fehlgeschlagen."); }
  }
  return <main>
    <header><span className="brand">StaySum</span><span className="tag">Lokaler Prototyp</span></header>
    <h1>Hotelrechnung aufschlüsseln</h1>
    <p>Leistungen und Steuersätze getrennt summieren.</p>
    <div className="actions">
      <label className="picker">PDF auswählen<input type="file" accept=".pdf,application/pdf" onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void load(file); }}/></label>
      <button onClick={showDemo}>Beispiel ansehen</button>
    </div>
    {busy && <p role="status">PDF wird lokal gelesen …</p>}
    {error && <p role="alert">{error}</p>}
    {doc && <section>
      {demo ? <p>Fiktive Rechnung · fest hinterlegte Extraktionsantwort, keine KI-Inferenz</p> : <p>PDF lokal gelesen. Automatische Modell-Extraktion ist noch nicht integriert.</p>}
      {result && <>
        <h2>Gruppierte Beträge</h2>
        <div className="summary">
          {result.groups.map(group => <div className="group" key={group.category + group.tax}>
            <div><strong>{labels[group.category]}</strong><small>{taxLabel(group.tax)} · {group.count} Position(en)</small></div>
            <strong>{money(group.gross)}</strong>
            <small>Netto: {money(group.net)} · Steuer: {money(group.vat)}</small>
            {pdf && <button onClick={() => { const line = doc.lines.find(x => x.id === group.lines[0]); if (line) { setPage(line.page); setActive(line.id); } }}>Fundstelle</button>}
          </div>)}
          <div className="group"><strong>Erkannte Bruttosumme</strong><strong>{money(result.total)}</strong></div>
        </div>
        <p>Rechnungssumme: {money(result.printedTotal)} · {result.reconciliation === "match" ? "Rechnerisch stimmig" : result.reconciliation === "mismatch" ? "Abweichung" : "Nicht abgleichbar"}. Vollständigkeit und Zuordnung sind separat zu prüfen.</p>
        {result.review.map((message, i) => <p key={i} role="status">{message}</p>)}
      </>}
      <details><summary>Extraktions-Testmodus</summary>
        <pre>{doc.lines.map(line => line.id + " " + line.text).join("\n")}</pre>
        <label htmlFor="answer">Strukturierte Modellantwort (JSON)</label>
        <textarea id="answer" value={answer} onChange={event => { setAnswer(event.target.value); setResult(null); }} rows={9}/>
        <button onClick={calculate}>Antwort prüfen</button>
      </details>
      {pdf && <PdfPreview pdf={pdf} pageNumber={page} onPageChange={setPage} evidence={doc.lines} activeEvidenceId={active}/>}
    </section>}
    <footer>Rechnungen bleiben auf diesem Gerät. Keine Buchungs- oder Erstattungsberechnung.</footer>
  </main>;
}
export default App;
