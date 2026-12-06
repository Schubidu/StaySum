import { describe,expect,it } from "vitest";
import { corpus } from "../benchmark/corpus";
import { structureHints } from "./structure-hints";
import { evidenceCatalog } from "./evidence-catalog";

describe("explicit document structure",()=>{
  it("resolves separate breakfast rates using printed codes",()=>{
    const doc=corpus[0]!.document;
    const candidates=evidenceCatalog(doc);
    expect(structureHints(doc,doc.lines[2]!).tax).toBe(candidates.find(c=>c.kind==="rate"&&c.text==="7%")!.id);
    expect(structureHints(doc,doc.lines[3]!).tax).toBe(candidates.find(c=>c.kind==="rate"&&c.text==="19%")!.id);
    expect(structureHints(doc,doc.lines[5]!).role).toBe("invoice_total");
    expect(structureHints(doc,doc.lines[6]!).role).toBe("ignore");
  });
  it("uses explicit column order and verifies the printed arithmetic",()=>{
    const doc=corpus[2]!.document;
    expect(structureHints(doc,doc.lines[2]!).amounts).toEqual({net:"A1",vat:"A2",gross:"A3"});
    const changed=structuredClone(doc);
    changed.lines[2]!.text="Frühstück 10,00 0,70 11,70 7%";
    expect(structureHints(changed,changed.lines[2]!).amounts).toBeUndefined();
  });
  it("does not infer tax from a category or silently resolve a conflict",()=>{
    const doc=structuredClone(corpus[0]!.document);
    doc.lines[1]!.text="Zimmer 84,00";
    expect(structureHints(doc,doc.lines[1]!).tax).toBeUndefined();
    doc.lines[1]!.text="Zimmer 84,00 A";
    doc.lines[4]!.text="A = 7% | A = 19%";
    expect(structureHints(doc,doc.lines[1]!).tax).toBeUndefined();
  });
  it("does not apply role matching to an incidental word",()=>{
    const doc=structuredClone(corpus[0]!.document);
    doc.lines[1]!.text="Zimmer Zahlung später 84,00 A";
    expect(structureHints(doc,doc.lines[1]!).role).toBeUndefined();
  });
});
