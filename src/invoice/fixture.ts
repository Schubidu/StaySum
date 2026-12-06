import type { DocumentSource, Extraction } from "./model";
const texts = ["Hotel Beispiel EUR", "Zimmer 100,00 MwSt. 7%", "Frühstück Speisen 10,00 A", "Breakfast drinks 5,00 B", "A = 7% | B = 19%", "Gesamt 115,00", "Kreditkarte 115,00"];
export const sample: DocumentSource = { pageCount: 1, lines: texts.map((text, i) => ({ id: "L" + i, page: 1, text, box: { x: 0, y: i / 10, width: 1, height: .05 } })) };
export const sampleAnswer: Extraction = {
  currency: { line: "L0", text: "EUR" },
  items: [
    { description: { line: "L1", text: "Zimmer" }, category: "accommodation", gross: { line: "L1", text: "100,00" }, tax: { kind: "rate", evidence: { line: "L1", text: "7%" } } },
    { description: { line: "L2", text: "Frühstück Speisen" }, category: "breakfast", gross: { line: "L2", text: "10,00" }, tax: { kind: "rate", evidence: { line: "L4", text: "7%" } } },
    { description: { line: "L3", text: "Breakfast drinks" }, category: "breakfast", gross: { line: "L3", text: "5,00" }, tax: { kind: "rate", evidence: { line: "L4", text: "19%" } } },
  ],
  grossTotal: { line: "L5", text: "115,00" },
  unresolved: [],
};
