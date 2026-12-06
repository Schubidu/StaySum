export type SourceBox = { x: number; y: number; width: number; height: number };
export type SourceLine = { id: string; page: number; text: string; box: SourceBox };
export type DocumentSource = { lines: SourceLine[]; pageCount: number };
export const categories = ["accommodation", "breakfast", "lunch", "dinner", "other_food", "parking", "city_tax", "package", "other", "unknown"] as const;
export type Category = typeof categories[number];
// A reference must resolve to one exact occurrence; offsets disambiguate repeated text.
export type Evidence = { line: string; text: string; start?: number };
export type Tax = { kind: "rate" | "exempt" | "outside_scope" | "unknown"; evidence?: Evidence };
export type ExtractedItem = {
  description: Evidence;
  category: Category;
  gross?: Evidence;
  net?: Evidence;
  taxAmount?: Evidence;
  tax: Tax;
};
export type Extraction = {
  items: ExtractedItem[];
  currency: Evidence;
  grossTotal?: Evidence;
  unresolved: string[];
};
export interface InvoiceExtractor {
  extract(document: DocumentSource, signal: AbortSignal): Promise<unknown>;
}
