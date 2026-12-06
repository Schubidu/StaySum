import type {ReactNode} from "react";
import type {ReviewEntry,QuarantineRow} from "./review.mjs";
import {canonicalExample} from "./contract.mjs";

type Status=QuarantineRow["status"];
const categories:Record<ReviewEntry["example"]["category"],string>={accommodation:"Übernachtung",breakfast:"Frühstück",lunch:"Mittagessen",dinner:"Abendessen",other_food:"Weitere Verpflegung",parking:"Parken",city_tax:"Kurtaxe / kommunale Abgaben",package:"Pauschale",other:"Sonstige Leistungen"};
const labels:Record<Status,string>={pending:"Offen",approved:"Freigegeben",rejected:"Abgelehnt"};
const statuses:Status[]=["pending","approved","rejected"];
const reasons:Record<string,string>={"repeated-token":"Wiederholte Wörter / Testmarkierung","missing-service-context":"Leistung nicht eindeutig","conflicting-labels":"Widersprüchliche Zuordnungen",rejected:"Abgelehnt"};
const style=":root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif;--surface:#fff;--line:#dce3e8;--muted:#526572;--accent:#145b73;background:#f6f8fa;color:#18242e}*{box-sizing:border-box}body{margin:0}main{max-width:760px;margin:auto;padding:clamp(16px,4vw,32px)}header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:24px}.brand{font-size:24px;font-weight:750;letter-spacing:-.04em}h1{font-size:1.75rem;margin:0}h2{font-size:1.1rem;margin:24px 0 8px}small,.muted{color:var(--muted);font-size:.875rem}.counts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:16px 0}.counts div,article{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px}.counts strong{display:block;font-size:1.5rem;font-variant-numeric:tabular-nums}article+article{margin-top:8px}article p{margin:0 0 8px;overflow-wrap:anywhere}.phrase{font-weight:650;font-size:1.1rem}.actions,nav{display:flex;flex-wrap:wrap;gap:8px;align-items:center}nav{margin:16px 0}button,a.action{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:8px 12px;border:1px solid var(--line);border-radius:8px;background:var(--surface);font:inherit;color:inherit;text-decoration:none;cursor:pointer}button.approve{background:var(--accent);color:white;border-color:var(--accent)}a[aria-current=page]{font-weight:700;border-color:var(--accent)}button:focus-visible,a:focus-visible,input:focus-visible{outline:3px solid #3997b4;outline-offset:3px}label{display:flex;align-items:flex-start;gap:8px;font-size:.875rem;margin:12px 0}input[type=checkbox]{width:20px;height:20px;flex-shrink:0}.warn{color:#80520e}footer{margin-top:24px;font-size:.8rem;color:var(--muted)}@media(prefers-color-scheme:dark){:root{background:#121b22;color:#e6edf2;--surface:#1b2832;--line:#394b56;--muted:#a7bac7;--accent:#145b73}.warn{color:#f2cc85}}";

export function isReviewStatus(value:string):value is Status{
  return Object.hasOwn(labels,value);
}

export function AdminDocument({children}:{children:ReactNode}){
  return <html lang="de"><head><meta charSet="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>StaySum Administration</title><style>{style}</style></head><body><main>{children}</main></body></html>;
}

function DecisionForm({entry,decision,children}:{entry:ReviewEntry;decision:"approved"|"rejected";children:ReactNode}){
  return <form method="post" action="/decision">
    <input type="hidden" name="example" value={canonicalExample(entry.example)}/>
    <input type="hidden" name="decision" value={decision}/>
    {children}
  </form>;
}

function ReviewCard({entry,canReview}:{entry:ReviewEntry;canReview:boolean}){
  return <article>
    <p className="phrase">{entry.example.tokens.join(" ")}</p>
    <p>{categories[entry.example.category]}</p>
    <small>{labels[entry.status]}</small>
    {entry.blockers.length>0&&<p className="warn">{entry.blockers.map(b=>reasons[b]??b).join(" · ")}</p>}
    {canReview&&entry.status==="pending"&&<div className="actions">
      {entry.blockers.length===0&&<DecisionForm entry={entry} decision="approved">
        <label><input type="checkbox" name="confirmed" value="yes" required/> Ich bestätige, dass die reduzierte Wortfolge diese Kategorie fachlich eindeutig belegt.</label>
        <button type="submit" className="approve">Freigeben</button>
      </DecisionForm>}
      <DecisionForm entry={entry} decision="rejected"><button type="submit">Ablehnen</button></DecisionForm>
    </div>}
    {canReview&&entry.status==="approved"&&<DecisionForm entry={entry} decision="rejected"><button type="submit">Freigabe widerrufen</button></DecisionForm>}
  </article>;
}

export function ReviewPage({entries,filter,notice,canReview}:{entries:ReviewEntry[];filter:Status;notice:string;canReview:boolean}){
  const count=(status:Status)=>entries.filter(e=>e.status===status).length;
  const rows=entries.filter(e=>e.status===filter);
  const max=100;
  return <>
    <header><span className="brand">StaySum</span><form method="post" action="/logout"><button type="submit">Abmelden</button></form></header>
    <h1>Lernbeispiele</h1>
    <p className="muted">Nur die reduzierte Wortfolge beurteilen. Unklare Beispiele ablehnen.</p>
    <div className="counts">{statuses.map(status=><div key={status}><small>{labels[status]}</small><strong>{count(status)}</strong></div>)}</div>
    <nav aria-label="Statusfilter">{statuses.map(status=><a key={status} className="action" href={"/?status="+status} aria-current={filter===status?"page":undefined}>{labels[status]}</a>)}</nav>
    {notice&&<p role="status">{notice}</p>}
    {rows.length?rows.slice(0,max).map(entry=><ReviewCard key={canonicalExample(entry.example)} entry={entry} canReview={canReview}/>):<p className="muted">Keine Lernbeispiele in dieser Ansicht.</p>}
    {rows.length>max&&<p className="muted">Erste {max} von {rows.length} Beispielen. Offene Beispiele können nacheinander abgearbeitet werden.</p>}
    <h2>Training vorbereiten</h2>
    <p className="muted">Die vollständige reduzierte Quarantäne für die lokale Kandidatenprüfung exportieren. Keine automatische Veröffentlichung.</p>
    <a className="action" href="/export" download>Prüfdaten exportieren</a>
    <footer>Interner PoC · Keine Rechnungsdaten · Export privat behandeln.</footer>
  </>;
}

export function SignedOutPage(){
  return <><h1>Abgemeldet</h1><a className="action" href="/">Erneut anmelden</a></>;
}
