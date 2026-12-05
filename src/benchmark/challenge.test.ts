import { describe,it,expect } from "vitest";
import { challengeCorpus } from "./corpus";
import { evaluate } from "./evaluate";
import { evidenceCatalog } from "../invoice/evidence-catalog";
describe("additional challenge oracle",()=>{
  for(const test of challengeCorpus)it(test.id,()=>{
    expect(evaluate(test,test.expected).passed).toBe(true);
    const catalog=evidenceCatalog(test.document);
    for(const item of test.expected.items)for(const e of [item.gross,item.net,item.taxAmount,item.tax.evidence]){
      if(e)expect(catalog.some(c=>c.line===e.line&&c.text===e.text&&(e.start===undefined||e.start===c.start))).toBe(true);
    }
  });
});
