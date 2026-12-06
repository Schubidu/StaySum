import {describe,it,expect} from "vitest";
import {canonicalExample} from "./contract.mjs";
import type {Example} from "./contract.mjs";
import {reviewSnapshot,approvedExamples} from "./review.mjs";
import type {QuarantineRow} from "./review.mjs";
import {buildCandidate} from "../classifier/candidate";

const row=(tokens:string[],category:Example["category"],status:QuarantineRow["status"]="pending"):QuarantineRow=>({example:canonicalExample({tokens,category}),received_day:"2025-01-01",status});
describe("quarantine review",()=>{
  it("blocks context-free discounts, reserved smoke marker and conflicting normalized labels",()=>{
    const entries=reviewSnapshot([row(["discount"],"breakfast"),row(Array(6).fill("zimmer"),"accommodation"),row(["chambre"],"accommodation"),row(["chambre"],"breakfast"),row(["parking","garage"],"parking")]);
    expect(entries.map(x=>x.blockers)).toEqual([["missing-service-context"],["repeated-token"],["conflicting-labels"],["conflicting-labels"],[]]);
    expect(approvedExamples([row(["parking","garage"],"parking")])).toEqual([]);
  });
  it("fails closed even when a blocked example was manually marked approved",()=>{
    expect(()=>approvedExamples([row(["discount"],"breakfast","approved")])).toThrow();
    expect(()=>approvedExamples([row(["chambre"],"accommodation","approved"),row(["chambre"],"breakfast")])).toThrow();
    expect(()=>reviewSnapshot([{...row(["zimmer"],"accommodation"),raw:"not permitted"}])).toThrow();
    expect(()=>reviewSnapshot([{...row(["zimmer"],"accommodation"),example:'{"schema":1,"model":"ngram-v6","tokens":["private"],"category":"accommodation"}'}])).toThrow();
  });
  it("excludes rejected and pending examples and rejects contradictory base labels",()=>{
    const input=[row(["parking","garage"],"parking","approved"),row(["breakfast","coffee"],"breakfast","pending"),row(["discount"],"breakfast","rejected")];
    expect(approvedExamples(input)).toEqual([{tokens:["parking","garage"],category:"parking"}]);
    expect(()=>buildCandidate([row(["zimmer"],"breakfast","approved")])).toThrow("contradicts base labels");
    expect(()=>buildCandidate([row(["zimmer"],"accommodation","approved")])).toThrow("No new approved");
  });
  it("trains a deterministic candidate without modifying the baseline",()=>{
    const input=[row(["parking","garage"],"parking","approved")];
    const a=buildCandidate(input),b=buildCandidate(input);
    expect(a.added).toBe(1);
    expect(a.candidate.snapshot()).toEqual(b.candidate.snapshot());
    expect(a.baseline.snapshot()).toEqual(b.baseline.snapshot());
    expect(a.candidate.snapshot()).not.toEqual(a.baseline.snapshot());
    expect(a.regressions).toBe(0);
  });
});
