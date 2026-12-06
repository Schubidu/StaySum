import { categories } from "./model";
import type { Category, DocumentSource, Evidence } from "./model";
import { parseCents } from "./money";

type Group = { category: Category; tax: string; count: number; gross: bigint | null; net: bigint | null; vat: bigint | null; lines: string[] };
type Summary = { groups: Group[]; total: bigint | null; printedTotal: bigint | null; reconciliation: "match" | "mismatch" | "unknown"; review: string[] };

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Ungültige Modellantwort.");
  return value as Record<string, unknown>;
}
export function summarize(doc: DocumentSource, answer: unknown): Summary {
  const root = object(answer);
  if (!Array.isArray(root.items) || !Array.isArray(root.unresolved) || !root.unresolved.every(x => typeof x === "string")) throw new Error("Ungültiger Extraktionsvertrag.");
  const lines = new Map(doc.lines.map(line => [line.id, line.text]));
  if (lines.size !== doc.lines.length) throw new Error("Doppelte Quellen-ID.");
  const used = new Map<string, { start: number; end: number }[]>();
  function resolve(value: unknown): Evidence & { start: number } {
    const ref = object(value);
    if (typeof ref.line !== "string" || typeof ref.text !== "string" || !ref.text.trim()) throw new Error("Ungültige Fundstelle.");
    const source = lines.get(ref.line);
    const start = ref.start === undefined ? source?.indexOf(ref.text) ?? -1 : ref.start;
    if (source === undefined || typeof start !== "number" || !Number.isSafeInteger(start) || start < 0 || source.slice(start, start + ref.text.length) !== ref.text || (ref.start === undefined && source.indexOf(ref.text, start + 1) !== -1)) throw new Error("Fundstelle fehlt oder ist mehrdeutig.");
    return { line: ref.line, text: ref.text, start };
  }
  function amount(value: unknown): bigint | null {
    if (value === undefined) return null;
    const ref = resolve(value);
    const source = lines.get(ref.line)!;
    const end = ref.start + ref.text.length;
    // Do not accept substrings of larger amounts or silently drop a minus.
    if (/[\d.,+-]/.test(source.charAt(ref.start - 1)) || /[\d.,%]/.test(source.charAt(end))) throw new Error("Unvollständige Betragsfundstelle.");
    const cents = parseCents(ref.text);
    if (cents === null) throw new Error("Betrag nicht eindeutig lesbar.");
    const existing = used.get(ref.line) ?? [];
    if (existing.some(span => ref.start < span.end && end > span.start)) throw new Error("Betragsfundstelle mehrfach verwendet.");
    used.set(ref.line, [...existing, { start: ref.start, end }]);
    return cents;
  }
  const currency = resolve(root.currency);
  if (!/^(EUR|€)$/.test(currency.text.trim())) throw new Error("Dieser Prototyp unterstützt nur explizit ausgewiesene EUR.");
  const printedTotal = amount(root.grossTotal);
  const review = [...root.unresolved] as string[];
  const groups = new Map<string, Group>();
  const add = (a: bigint | null, b: bigint | null) => a === null || b === null ? null : a + b;
  let total: bigint | null = root.items.length ? 0n : null;
  for (const raw of root.items) {
    const item = object(raw);
    const description = resolve(item.description);
    if (!categories.includes(item.category as Category)) throw new Error("Unbekannte Kategorie.");
    const category = item.category as Category;
    const treatment = object(item.tax);
    let tax = "unknown";
    if (treatment.kind === "rate") {
      const reference = resolve(treatment.evidence);
      const source = lines.get(reference.line)!;
      if (/[\d.,+-]/.test(source.charAt(reference.start - 1))) throw new Error("Unvollständige Steuersatzfundstelle.");
      const rate = reference.text.trim();
      if (!/^\d{1,2}(?:[.,]\d{1,2})?\s*%$/.test(rate)) throw new Error("Steuersatz nicht ausdrücklich ausgewiesen.");
      const numeric = Number(rate.replace("%", "").replace(",", "."));
      tax = numeric + " %";
    } else if (treatment.kind === "exempt" || treatment.kind === "outside_scope") {
      const evidence = resolve(treatment.evidence).text;
      const pattern = treatment.kind === "exempt" ? /steuerfrei|tax exempt|vat exempt/i : /nicht steuerbar|not subject to vat|outside (the )?scope/i;
      if (!pattern.test(evidence)) throw new Error("Steuerbehandlung nicht ausdrücklich ausgewiesen.");
      tax = treatment.kind;
    } else if (treatment.kind !== "unknown") throw new Error("Ungültige Steuerbehandlung.");
    const gross = amount(item.gross), net = amount(item.net), vat = amount(item.taxAmount);
    if (gross === null && net === null) throw new Error("Position ohne eindeutig referenzierten Betrag.");
    if (category === "unknown" || tax === "unknown" || gross === null) review.push("Ungeklärte Position: " + description.text);
    if (gross !== null && net !== null && vat !== null && net + vat !== gross) review.push("Netto + Steuer weicht von Brutto ab: " + description.text);
    total = add(total, gross);
    const key = category + "|" + tax;
    const group = groups.get(key);
    groups.set(key, group ? {
      ...group, count: group.count + 1, gross: add(group.gross, gross), net: add(group.net, net), vat: add(group.vat, vat), lines: [...group.lines, description.line],
    } : { category, tax, count: 1, gross, net, vat, lines: [description.line] });
  }
  const reconciliation = total === null || printedTotal === null ? "unknown" : total === printedTotal ? "match" : "mismatch";
  return { groups: [...groups.values()], total, printedTotal, reconciliation, review };
}
