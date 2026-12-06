import {useState} from "react";
import {beforeAll,describe,expect,it} from "vitest";
import {render,screen,fireEvent,within} from "@testing-library/react";
import {corpus} from "../benchmark/corpus";
import type {DocumentSource} from "./model";
import {analyzeDocument,extractionFromPlan} from "./poc";
import type {ReviewPlan} from "./poc";
import {summarize} from "./summary";
import InvoiceResults from "./InvoiceResults";

beforeAll(()=>{
  if(!HTMLDialogElement.prototype.showModal)Object.defineProperty(HTMLDialogElement.prototype,"showModal",{configurable:true,value:function(this:HTMLDialogElement){this.setAttribute("open","");}});
  if(!HTMLDialogElement.prototype.close)Object.defineProperty(HTMLDialogElement.prototype,"close",{configurable:true,value:function(this:HTMLDialogElement){this.removeAttribute("open");}});
});
function Harness({doc,initial}:{doc:DocumentSource;initial:ReviewPlan}){
  const [plan,setPlan]=useState(initial);
  return <InvoiceResults doc={doc} plan={plan} result={summarize(doc,extractionFromPlan(doc,plan))} pdf={null} onUpdate={row=>setPlan(p=>({...p,rows:p.rows.map(r=>r.source===row.source?row:r)}))}/>;
}
describe("group-first invoice correction",()=>{
  it("opens only the selected VAT group and moves a corrected charge on confirmation",()=>{
    const doc=corpus[0]!.document,plan=analyzeDocument(doc);
    render(<Harness doc={doc} initial={plan}/>);
    const seven=screen.getByRole("button",{name:/Frühstück 7 %/});
    const nineteen=screen.getByRole("button",{name:/Frühstück 19 %/});
    expect(seven).toHaveAttribute("aria-expanded","false");
    fireEvent.click(nineteen);
    expect(seven).toHaveAttribute("aria-expanded","false");
    const drinks=within(nineteen.parentElement!).getByRole("button",{name:/Frühstück Getränke/});
    fireEvent.click(drinks);
    const dialog=screen.getByRole("dialog");
    expect(within(dialog).getByText("Frühstück Getränke 6,00 B")).toBeVisible();
    expect(within(dialog).queryByLabelText("Zeilentyp")).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Leistung"),{target:{value:"other_food"}});
    fireEvent.click(within(dialog).getByRole("button",{name:"Übernehmen"}));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:/Weitere Verpflegung 19 %/})).toBeVisible();
    expect(screen.queryByRole("button",{name:/Frühstück 19 %/})).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:/Frühstück 7 %/})).toBeVisible();
    expect(screen.getByText("Rechnerisch stimmig · Zuordnungen prüfen")).toBeVisible();
  });
  it("preserves cancellation and displays unknown, zero, exempt and outside-scope as distinct source-backed choices",()=>{
    const doc=corpus[4]!.document,plan=analyzeDocument(doc);
    render(<Harness doc={doc} initial={plan}/>);
    fireEvent.click(within(screen.getByRole("region",{name:"Zu prüfen"})).getByRole("button",{name:/Garage Steuerzuordnung fehlt/}));
    const dialog=screen.getByRole("dialog");
    const tax=within(dialog).getByLabelText("Steuersatz / Steuerbehandlung");
    expect(within(tax).getByRole("option",{name:"Ungeklärt"})).toBeInTheDocument();
    expect(within(tax).getByRole("option",{name:/^0 %/})).toBeInTheDocument();
    expect(within(tax).getByRole("option",{name:/^Steuerfrei/})).toBeInTheDocument();
    expect(within(tax).getByRole("option",{name:/^Nicht steuerbar/})).toBeInTheDocument();
    expect(within(tax).queryByRole("option",{name:/^19 %/})).not.toBeInTheDocument();
    const zero=plan.candidates.find(c=>c.kind==="rate"&&c.text==="0%")!;
    fireEvent.change(tax,{target:{value:zero.id}});
    fireEvent.click(within(dialog).getByRole("button",{name:"Abbrechen"}));
    expect(within(screen.getByRole("region",{name:"Zu prüfen"})).getByRole("button",{name:/Garage Steuerzuordnung fehlt/})).toBeVisible();
  });
  it("does not automatically assign a monetary basis when correcting an unresolved category",()=>{
    const doc=corpus[0]!.document,plan=analyzeDocument(doc);
    const row=plan.rows.find(r=>r.source==="P1L4")!;
    row.role="review";row.category="unknown";row.gross="";
    render(<Harness doc={doc} initial={plan}/>);
    fireEvent.click(within(screen.getByRole("region",{name:"Zu prüfen"})).getByRole("button",{name:/Frühstück Getränke.*Leistung oder Betrag zuordnen/}));
    const dialog=screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Leistung"),{target:{value:"breakfast"}});
    expect(within(dialog).getByLabelText("Bruttobetrag")).toHaveValue("");
    fireEvent.click(within(dialog).getByRole("button",{name:"Übernehmen"}));
    expect(within(screen.getByRole("region",{name:"Zu prüfen"})).getByRole("button",{name:/Frühstück Getränke.*Bruttobetrag fehlt/})).toBeVisible();
  });
});

it("mounts tax options only for the open editor on a 320-row invoice",()=>{
  const texts=["EUR","Gross | VAT rate",...Array.from({length:320},()=> "Room 10.00 7%"),"Invoice total 3200.00"];
  const doc:DocumentSource={pageCount:1,lines:texts.map((text,index)=>({
    id:String(index),page:1,text,box:{x:0,y:0,width:1,height:1}
  }))};
  const plan=analyzeDocument(doc);
  const {container}=render(<Harness doc={doc} initial={plan}/>);
  expect(container.querySelectorAll("select")).toHaveLength(0);
  const group=screen.getByRole("button",{name:/Übernachtung 7 % · 320 Positionen/});
  fireEvent.click(group);
  const first=group.parentElement!.querySelector<HTMLButtonElement>(".position-button")!;
  fireEvent.click(first);
  const editor=screen.getByRole("dialog");
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(within(editor).getByLabelText("Steuersatz / Steuerbehandlung").querySelectorAll("option")).toHaveLength(321);
  fireEvent.click(within(editor).getByRole("button",{name:"Abbrechen"}));
  expect(container.querySelectorAll("select")).toHaveLength(0);
});

it("shows source amounts without labeling an unsupported currency as EUR",()=>{
  const doc:DocumentSource={pageCount:1,lines:["Currency: USD","Room gross 100.00","Invoice total 100.00"].map((text,index)=>({
    id:String(index),page:1,text,box:{x:0,y:0,width:1,height:1}
  }))};
  const plan=analyzeDocument(doc);
  const {container}=render(<InvoiceResults doc={doc} plan={plan} pdf={null} onUpdate={()=>{}}/>);
  const button=container.querySelector<HTMLButtonElement>(".position-button")!;
  fireEvent.click(button);
  expect(within(screen.getByRole("dialog")).getByText("100.00",{exact:true})).toBeVisible();
  expect(container.textContent).not.toContain("€");
});

it("shows both exact-span amount choices with a review explanation",()=>{
  const doc:DocumentSource={pageCount:1,lines:["EUR","Gross","Room 1 200,00","Invoice total 200,00"].map((text,index)=>({
    id:String(index),page:1,text,box:{x:0,y:0,width:1,height:1}
  }))};
  const plan=analyzeDocument(doc);
  render(<Harness doc={doc} initial={plan}/>);
  fireEvent.click(within(screen.getByRole("region",{name:"Zu prüfen"})).getByRole("button",{name:/Room/}));
  const editor=screen.getByRole("dialog");
  expect(within(editor).getByText(/Tausendergruppe oder eine getrennte Mengenspalte/)).toBeVisible();
  fireEvent.change(within(editor).getByLabelText("Was ist diese Zeile?"),{target:{value:"charge"}});
  const amount=within(editor).getByLabelText("Bruttobetrag");
  expect(within(amount).getByRole("option",{name:/1\.200,00/})).toBeInTheDocument();
  const smaller=within(amount).getByRole<HTMLOptionElement>("option",{name:/^200,00/});
  fireEvent.change(amount,{target:{value:smaller.value}});
  fireEvent.click(within(editor).getByRole("button",{name:"Übernehmen"}));
  expect(screen.getByText("Rechnerisch stimmig · Zuordnungen prüfen")).toBeVisible();
});
