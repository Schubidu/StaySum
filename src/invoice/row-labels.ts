export const netLabel = /\b(?:netto|net)\b/i;
export const grossLabel = /\b(?:brutto|gross)\b/i;

export function isTotalLabel(text: string): boolean {
  const label=text.trim();
  return /^(?:rechnungsbetrag|gesamtrechnungsbetrag|endbetrag|rechnungsendbetrag|invoice (?:gross|total|net)|grand total|(?:net|gross) total|nettosumme|bruttosumme)\b/i.test(label) ||
    /^(?:rechnung|gesamt(?:betrag|summe)?|summe|summen|total)\b(?=\s*:?\s*(?:(?:netto|net|brutto|gross|incl(?:usive)?|inkl(?:usive)?)\b|(?:(?:[a-z]{3}\b|\p{Sc})\s*)?[+−-]?\s*\d))/iu.test(label);
}

export function isNonCharge(text: string): boolean {
  return /^(?:kreditkarte|ec[- ]karte|visa|mastercard|amex|kartenzahlung|kreditkartenzahlung|barzahlung|bezahlt|zahlung|payment|card payment|paid|deposit|anzahlung|balance due|restbetrag|page subtotal|subtotal|zwischensumme|seiten(?:zwischen)?summe|übertrag|tax summary|steuerübersicht|mwst[- ]?übersicht|ust[- ]?übersicht)\b/i.test(text.trim());
}
