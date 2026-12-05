// Actual synthetic extraction decisions (not ground truth) from:
// https://github.com/Schubidu/StaySum/actions/runs/47534467657/artifacts/15938229865
// Qwen3.5-0.8B, commit 68602d1, contract semantic-selection-v5.
// Exact decision fields transcribed from report.json; category output stored separately.
const ignore={role:"ignore"};
const skip=(description:string)=>({role:"ignore",description,tax:""});
const charge=(description:string,tax:string)=>({role:"gross_charge",description,tax});
const total=(description:string)=>({role:"invoice_total",description,tax:""});
const columns=(description:string,tax:string,gross:string,net:string,vat:string)=>({role:"charge",description,tax,gross,net,vat});
export const replayRows = [
  [ignore,charge("P1L2","T1"),charge("P1L3","T1"),charge("P1L4","T2"),ignore,total("P1L6"),skip("P1L7")],
  [ignore,ignore,ignore,charge("P1L3","T1"),skip("P1L5"),ignore,ignore,charge("P2L2","T1"),charge("P2L4","T1"),charge("P2L5","T2"),ignore,total("P2L7"),skip("P2L8"),skip("P2L9")],
  [ignore,ignore,columns("P1L3","T1","A3","A1","A2"),columns("P1L4","T2","A6","A4","A5"),columns("P1L5","T3","A9","A7","A8"),total("P1L6")],
  [ignore,charge("P1L2",""),ignore,total("P1L4"),skip("P1L5")],
  [ignore,ignore,charge("P1L3","T1"),charge("P1L4","T2"),charge("P1L5","T3"),charge("P1L6",""),total("P1L7")],
  [ignore,ignore,charge("P1L3","T1"),ignore,total("P1L5")],
  [ignore,ignore,charge("P1L3","T2"),charge("P1L4","T1"),charge("P1L5","T2"),ignore,total("P1L7"),skip("P1L8")],
  [ignore,ignore,columns("P1L3","T1","A3","A1","A2"),columns("P1L4","T2","A6","A4","A5"),total("P1L5"),skip("P1L6"),skip("P1L7")]
] as const;
export const replayCategories = [
  [null,"accommodation","breakfast","breakfast",null,null,null],
  [null,null,null,"accommodation",null,null,null,"accommodation","accommodation","parking",null,null,null,null],
  [null,null,"breakfast","breakfast","parking",null],
  [null,"breakfast",null,null,null],
  [null,null,"parking","other","other","parking",null],
  [null,null,"accommodation",null,null],
  [null,null,"breakfast","breakfast","accommodation",null,null,null],
  [null,null,"parking","parking",null,null,null]
] as const;
