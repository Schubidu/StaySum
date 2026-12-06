import type { DocumentSource } from "./model";
import type { Candidate } from "./evidence-catalog";
import { isNonCharge } from "./row-labels";

// Recognize printed ISO codes without treating common lowercase words as codes.
const currencyCodes = new Set(Intl.supportedValuesOf("currency"));
const codes = /\b[A-Z]{3}\b/g;
const commonCodes = /\b(?:eur|usd|gbp|chf|jpy|cad|aud|nzd|cny|hkd|sgd|sek|nok|dkk|pln|czk|huf|ron|inr|aed|zar|brl|mxn|krw|rub|ils|thb|idr|twd|isk|sar)\b/gi;
const declaration = /^(?:(?:invoice |billing |rechnung[s-]?)?(?:currency|währung)|(?:alle )?(?:beträge|preise) in|(?:all )?(?:amounts|prices) in)\b/i;
const symbol = /\p{Sc}/gu;
const paymentText = /\b(?:accept(?:s|ed)?|akzeptier\w*|zahlbar|payable|exchange rate|wechselkurs)\b/i;

function currencies(text: string) {
  return [
    ...[...text.matchAll(declaration.test(text) ? /\b[a-z]{3}\b/gi : codes)]
      .map(match => match[0].toUpperCase()).filter(code => currencyCodes.has(code) || code === "XXX"),
    ...[...text.matchAll(commonCodes)].map(match => match[0].toUpperCase()),
    ...[...text.matchAll(symbol)].map(match => match[0] === "€" ? "EUR" : match[0]),
  ];
}

function currencyHeading(text: string, values: string[]) {
  return values.length > 0 && (
    declaration.test(text) ||
    /^(?:[a-z]{3}|\p{Sc})$/iu.test(text) ||
    (/^(?:\S+\s+){0,2}(?:hotel|inn|pension|lodge|invoice|rechnung)\b/i.test(text) &&
      /(?:\b[A-Z]{3}\b|\p{Sc})$/u.test(text)) ||
    /^(?:[A-Z]{3}|\p{Sc})\s+(?:invoice|rechnung|charges|amounts|beträge|gross|net|brutto|netto)\b/u.test(text) ||
    /\b(?:[Nn]etto|[Nn]et|[Bb]rutto|[Gg]ross|[Pp]reis|[Pp]rice|[Aa]mount|[Bb]etrag)\s*\(?(?:[A-Z]{3}|\p{Sc})\)?\s*(?:\||$)/u.test(text)
  );
}

export function currencyEvidence(doc: DocumentSource, candidates: Candidate[], monetaryLines: Set<string>, totalLines: Set<string>) {
  const anchors = new Set<string>();
  const explicitRows = new Set<string>();
  let conflict = false;
  for (const line of doc.lines) {
    const text = line.text.trim();
    const selected = monetaryLines.has(line.id);
    // Footer text mentioning accepted payment currencies is never invoice
    // currency evidence. A selected payment row still cannot support EUR.
    const values = currencies(text);
    if (paymentText.test(text) || isNonCharge(text)) {
      if (selected && values.some(code => code !== "EUR")) conflict = true;
      continue;
    }
    const heading = !selected && currencyHeading(text, values);
    if (!selected && !heading) continue;
    if (values.some(code => code !== "EUR")) conflict = true;
    if (values.includes("EUR")) {
      if (heading || totalLines.has(line.id)) anchors.add(line.id);
      if (selected) explicitRows.add(line.id);
    }
  }
  const eligible = anchors.size ? anchors : monetaryLines.size > 0 && explicitRows.size === monetaryLines.size ? explicitRows : new Set<string>();
  const euros = conflict ? [] : candidates.filter(candidate => candidate.kind === "currency" &&
    /^(?:EUR|€)$/i.test(candidate.text) && eligible.has(candidate.line));
  return { euros, conflict };
}
