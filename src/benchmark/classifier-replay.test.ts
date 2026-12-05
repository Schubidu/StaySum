import { describe,it,expect } from "vitest";
import { corpus,challengeCorpus } from "./corpus";
import { evaluate } from "./evaluate";
import { replayRows,replayCategories } from "./v5-replay";
import { trainCategoryClassifier } from "../classifier/train";
import { decodeSemanticRows } from "../invoice/semantic-selection";

describe("compact classifier experiment: V5 synthetic inference replay",()=>{
  const classifier=trainCategoryClassifier();
  it("compares the same real extraction decisions against the unchanged oracle",()=>{
    const results=[...corpus,...challengeCorpus].map((test,index)=>{
      const rows=replayRows[index]!;
      const baseline=decodeSemanticRows(test.document,rows,replayCategories[index]!.map(c=>c===null?null:{category:c}));
      const decisions=rows.map(row=>{
        if(row.role!=="charge"&&row.role!=="gross_charge"&&row.role!=="net_charge")return null;
        if(!("description" in row))throw Error("Missing description");
        const line=test.document.lines.find(l=>l.id===row.description);
        if(!line)throw Error("Unknown description");
        return {category:classifier.classify(line.text).category};
      });
      const replay=decodeSemanticRows(test.document,rows,decisions);
      return {id:test.id,baseline:evaluate(test,baseline),replay:evaluate(test,replay),categories:replay.items.map(i=>i.category)};
    });
    console.info(JSON.stringify({features:classifier.features,weightBytes:classifier.weightBytes,trainingExamples:classifier.trainingExamples,baselinePassed:results.filter(x=>x.baseline.passed).length,replayPassed:results.filter(x=>x.replay.passed).length,results},null,2));
    expect(results.filter(x=>x.baseline.passed)).toHaveLength(4);
    // Development regression measurement only. Known abstention is not counted as success.
    expect(results.filter(x=>x.replay.passed)).toHaveLength(7);
    expect(results.find(x=>x.id==="challenge-reordered-codes")!.replay.passed).toBe(false);
  });
  it("abstains for a wholly unknown string",()=>{
    expect(classifier.classify("zzzz qqqq").category).toBe("unknown");
  });
});
