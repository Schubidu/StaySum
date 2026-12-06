import { categories } from "./model";
import type { Category, DocumentSource, Evidence, Extraction, Tax } from "./model";
import { parseCents } from "./money";

type Kind = "amount" | "currency" | "rate" | "exempt" | "outside_scope";
export type Candidate = Evidence & { id: string; kind: Kind; start: number; ambiguous?: true };

// Lexical candidates only, not invoice positions. Every source line remains visible.
// Never normalize OCR errors or infer a tax rate from the category.
export function candidatesByLine(candidates: Candidate[]): Map<string, Candidate[]> {
  const index = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    const group = index.get(candidate.line);
    if (group) group.push(candidate);
    else index.set(candidate.line, [candidate]);
  }
  return index;
}

export function evidenceCatalog(document: DocumentSource): Candidate[] {
  const candidates: Candidate[] = [];
  const pattern = /(?<![\p{L}\d.,+−-])(?:\d{1,2}(?:[.,]\d{1,2})?\s*%|(?:[+−-]\s*)?(?:\d{1,3}(?:[., \u00a0\u202f]\d{3})+|\d+)[.,]\d{2})(?![\p{L}\d.,%])|(?:\bEUR\b|€)|\bnicht steuerbar\b|\bnot subject to vat\b|\boutside (?:the )?scope\b|\bsteuerfrei\b|\b(?:tax|vat) exempt\b/giu;
  const counts: Record<string, number> = {};
  function add(line: string, text: string, start: number, kind: Kind, ambiguous?: true) {
    const prefix = kind === "amount" ? "A" : kind === "currency" ? "C" : "T";
    counts[prefix] = (counts[prefix] ?? 0) + 1;
    candidates.push({ id: prefix + counts[prefix], kind, line, text, start, ...(ambiguous && { ambiguous }) });
  }
  for (const line of document.lines) {
    for (const m of line.text.matchAll(pattern)) {
      const text = m[0], lower = text.toLowerCase();
      let kind: Kind;
      if (text.toUpperCase() === "EUR" || text === "€") kind = "currency";
      else if (text.endsWith("%")) kind = "rate";
      else if (/nicht steuerbar|not subject to vat|outside (the )?scope/.test(lower)) kind = "outside_scope";
      else if (/steuerfrei|(?:tax|vat) exempt/.test(lower)) {
        if (/\b(?:nicht|not|non|kein(?:e|en|er|es|em)?)\s*[- ]?\s*$/i.test(line.text.slice(0,m.index))) continue;
        kind = "exempt";
      }
      else if (parseCents(text) !== null) kind = "amount";
      else continue;
      // Flattened text can represent either a grouped amount or a quantity
      // followed by an amount. Keep both exact spans for manual review.
      const split = kind === "amount" ? /^[+−-]? *\d{1,3} +/.exec(text)?.[0].length : undefined;
      if (split !== undefined && parseCents(text.slice(split)) !== null) {
        add(line.id, text, m.index, kind, true);
        add(line.id, text.slice(split), m.index + split, kind, true);
      } else add(line.id, text, m.index, kind);
    }
  }
  return candidates;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Expected an object");
  return value as Record<string, unknown>;
}
export function decodeSelection(document: DocumentSource, value: unknown): Extraction {
  const root = record(value);
  const candidates = new Map(evidenceCatalog(document).map(c => [c.id, c]));
  const lines = new Map(document.lines.map(l => [l.id, l]));
  const resolve = (id: unknown, kinds: Kind[]): Candidate | undefined => {
    if (id === "") return undefined;
    if (typeof id !== "string") throw Error("Reference must be a string ID");
    const c = candidates.get(id);
    if (!c || !kinds.includes(c.kind)) throw Error("Unknown or wrong-type reference: " + id);
    return c;
  };
  const evidence = (c: Candidate | undefined): Evidence | undefined => c ? {line:c.line,text:c.text,start:c.start} : undefined;
  const amount = (id: unknown) => evidence(resolve(id,["amount"]));
  const currency = evidence(resolve(root.currency,["currency"]));
  if (!currency) throw Error("Currency evidence required");
  if (!Array.isArray(root.items) || !Array.isArray(root.unresolved) || !root.unresolved.every(x=>typeof x==="string" && x.trim())) throw Error("Invalid selection arrays");
  const items = root.items.map(raw=>{
    const i=record(raw);
    const line=typeof i.line==="string" ? lines.get(i.line) : undefined;
    if (!line || !categories.includes(i.category as Category)) throw Error("Unknown line or category");
    const t=resolve(i.tax,["rate","exempt","outside_scope"]);
    const tax: Tax=t ? {kind:t.kind as Exclude<Tax["kind"],"unknown">,evidence:evidence(t)} : {kind:"unknown"};
    return {description:{line:line.id,text:line.text,start:0},category:i.category as Category,gross:amount(i.gross),net:amount(i.net),taxAmount:amount(i.vat),tax};
  });
  return {items,currency,grossTotal:amount(root.total),unresolved:root.unresolved as string[]};
}

export const selectionSchema = {
  type:"object",additionalProperties:false,required:["currency","total","items","unresolved"],
  properties:{
    currency:{type:"string"},total:{type:"string"},
    items:{type:"array",items:{type:"object",additionalProperties:false,required:["line","category","gross","net","vat","tax"],properties:{
      line:{type:"string"},category:{type:"string",enum:categories},gross:{type:"string"},net:{type:"string"},vat:{type:"string"},tax:{type:"string"}
    }}},
    unresolved:{type:"array",items:{type:"string"}}
  }
};
