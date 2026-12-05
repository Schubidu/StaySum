import { summarize } from "../invoice/summary";
import type { BenchmarkCase, ExpectedGroup } from "./corpus";
import type { Evidence, ExtractedItem, Extraction } from "../invoice/model";
export type BenchmarkResult = { id:string; passed:boolean; valid:boolean; groupsMatch:boolean; positionsMatch:boolean; totalMatch:boolean; reviewMatch:boolean; error?:string };
const sorted = (values: string[]) => values.sort().join("\n");
const groupKey = (g:ExpectedGroup) => JSON.stringify([g.category,g.tax,g.gross,g.net,g.vat,g.count]);
export function evaluate(test: BenchmarkCase, answer: unknown): BenchmarkResult {
  try {
    const actual = summarize(test.document, answer);
    // summarize has checked all referenced strings and monetary spans before this cast.
    const extracted = answer as Extraction;
    const evidence = (e?:Evidence) => e ? [e.line,e.text,e.start ?? test.document.lines.find(l=>l.id===e.line)?.text.indexOf(e.text)] : null;
    const positionKey = (i:ExtractedItem) => JSON.stringify([i.description.line,i.category,evidence(i.gross),evidence(i.net),evidence(i.taxAmount),i.tax.kind,evidence(i.tax.evidence)]);
    const groupsMatch = sorted(actual.groups.map(g=>groupKey({category:g.category,tax:g.tax,count:g.count,gross:g.gross?.toString()??null,net:g.net?.toString()??null,vat:g.vat?.toString()??null})))===sorted(test.expectedGroups.map(groupKey));
    const positionsMatch = sorted(extracted.items.map(positionKey))===sorted(test.expected.items.map(positionKey));
    const totalMatch = JSON.stringify(evidence(extracted.grossTotal))===JSON.stringify(evidence(test.expected.grossTotal)) && JSON.stringify(evidence(extracted.currency))===JSON.stringify(evidence(test.expected.currency));
    // Presence only, not a claim that arbitrary explanation text is semantically correct.
    const reviewMatch = (extracted.unresolved.length>0)===(test.expected.unresolved.length>0);
    return {id:test.id,passed:groupsMatch&&positionsMatch&&totalMatch&&reviewMatch,valid:true,groupsMatch,positionsMatch,totalMatch,reviewMatch};
  } catch {
    return {id:test.id,passed:false,valid:false,groupsMatch:false,positionsMatch:false,totalMatch:false,reviewMatch:false,error:"Invalid or unsupported extraction"};
  }
}
