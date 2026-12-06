import type { DocumentSource, SourceLine } from "./model";
import type { Candidate } from "./evidence-catalog";

export const isTax = (candidate: Candidate) => candidate.kind === "rate" || candidate.kind === "exempt" || candidate.kind === "outside_scope";

const legend = /(?:^|[|/;])\s*([A-Z][A-Z0-9]?)\s*[:=]\s*$/;
const vatBefore = /\b(?:vat|mwst|ust|umsatzsteuer|mehrwertsteuer|tva)(?:\s*\.?\s*(?:rate|satz|steuersatz))?\s*[.:=]?\s*$/i;
const vatAfter = /^\s*(?:vat|mwst|ust|umsatzsteuer|mehrwertsteuer|tva)\b/i;
const unrelatedRate = /\b(?:discount|rabatt|nachlass|skonto|surcharge|zuschlag|service fee|service charge|occupancy|auslastung)\s*([:=])?\s*$/i;
const unrelatedSuffix = /^\s*(?:added\s+)?(?:discount|rabatt|nachlass|skonto|surcharge|zuschlag|service fee|service charge|occupancy|auslastung)\b/i;

export function unrelatedPercentage(line: SourceLine, candidate: Candidate) {
  if (candidate.kind !== "rate") return false;
  const before = line.text.slice(0, candidate.start);
  const modifier = unrelatedRate.exec(before);
  // In "5% Added Discount 19%", the modifier already describes 5%.
  // An explicit delimiter, as in "Discount: 19%", binds the following rate.
  const bindsFollowing = modifier && (modifier[1] || !/%\s*(?:added\s+)?$/i.test(before.slice(0, modifier.index)));
  return Boolean(bindsFollowing) || unrelatedSuffix.test(line.text.slice(candidate.start + candidate.text.length));
}

export function taxLegends(doc: DocumentSource, byLine: Map<string, Candidate[]>) {
  const definitions = new Map<string, Candidate | null>();
  for (const line of doc.lines) {
    const local = byLine.get(line.id) ?? [];
    if (local.some(candidate => candidate.kind === "amount")) continue;
    for (const candidate of local.filter(isTax)) {
      const code = legend.exec(line.text.slice(0, candidate.start))?.[1];
      if (code) definitions.set(code, definitions.has(code) || unrelatedPercentage(line, candidate) ? null : candidate);
    }
  }
  return definitions;
}

export function rowTaxEvidence(line: SourceLine, local: Candidate[], definitions: Map<string, Candidate | null>, trailingRateColumn: boolean) {
  const direct = local.filter(isTax);
  const last = local.filter(candidate => candidate.kind === "amount").at(-1);
  const explicit = direct.filter(candidate => {
    if (candidate.kind !== "rate") return true;
    const before = line.text.slice(0, candidate.start);
    const after = line.text.slice(candidate.start + candidate.text.length);
    if (unrelatedPercentage(line, candidate)) return false;
    return vatBefore.test(before) || vatAfter.test(after) || (trailingRateColumn && last !== undefined &&
      candidate.start >= last.start + last.text.length &&
      /^\s*(?:EUR|€)?\s*\|?\s*$/.test(before.slice(last.start + last.text.length)) &&
      /^\s*$/.test(after));
  });
  const code = last && /^\s*([A-Z][A-Z0-9]?)\s*$/.exec(line.text.slice(last.start + last.text.length))?.[1];
  const definition = code ? definitions.get(code) : undefined;
  if (definition === null || explicit.length > 1 || (definition && explicit.length)) return undefined;
  return explicit[0]?.id ?? definition?.id;
}

export function continuationDescription(previous: SourceLine | undefined, row: SourceLine, local: Candidate[], previousCandidates: Candidate[]) {
  const amounts = local.filter(candidate => candidate.kind === "amount");
  const amount = amounts[0];
  if (!amount || amounts.length !== 1 || amount.start !== 0 || previous?.page !== row.page ||
    previousCandidates.some(candidate => candidate.kind === "amount") || !/\p{L}/u.test(previous.text)) return;
  const tail = row.text.slice(amount.text.length).trim();
  if (/^(?:[A-Z][A-Z0-9]?|EUR|€|\d{1,2}(?:[.,]\d{1,2})?\s*%)?$/.test(tail)) return previous.id;
}
