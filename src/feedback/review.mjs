import {canonicalExample,validExample,modelVersion} from "./contract.mjs";

// Operator-side quality screen. Never a source of approval. Input must be a
// complete quarantine snapshot (including pending and rejected rows).
const statuses=new Set(["pending","approved","rejected"]);
export const isReviewStatus=value=>statuses.has(value);
const generic=new Set("discount rate rental stay night meal morning food beverages coffee buffet service business standard access connection fee gebühr speisen getränke kaffee mit und and with inklusive including hotelangebot".split(" "));
export const phraseKey=tokens=>tokens.join(" ").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().trim().replace(/\s+/g," ");
export function reviewSnapshot(input){
  if(!Array.isArray(input)||input.length>5000)throw Error("Invalid quarantine snapshot");
  const seen=new Set(),entries=[];
  for(const row of input){
    if(!row||typeof row!=="object"||Array.isArray(row)||Object.keys(row).sort().join(",")!=="example,received_day,status"||typeof row.example!=="string"||row.example.length>1024||!isReviewStatus(row.status)||typeof row.received_day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(row.received_day))throw Error("Invalid quarantine row");
    let parsed;
    try{parsed=JSON.parse(row.example);}catch{throw Error("Invalid stored example");}
    if(!parsed||Object.keys(parsed).sort().join(",")!=="category,model,schema,tokens"||parsed.schema!==1||parsed.model!==modelVersion)throw Error("Invalid stored example version");
    const example={tokens:parsed.tokens,category:parsed.category};
    if(!validExample(example)||canonicalExample(example)!==row.example||seen.has(row.example))throw Error("Invalid or duplicate stored example");
    seen.add(row.example);
    const key=phraseKey(example.tokens);
    const blockers=[];
    if(example.tokens.length!==new Set(example.tokens).size)blockers.push("repeated-token");
    if(example.tokens.every(t=>generic.has(t)))blockers.push("missing-service-context");
    if(row.status==="rejected")blockers.push("rejected");
    entries.push({example,key,status:row.status,blockers});
  }
  const labels=new Map();
  for(const entry of entries){
    if(entry.status==="rejected")continue;
    const set=labels.get(entry.key)??new Set();
    set.add(entry.example.category);labels.set(entry.key,set);
  }
  for(const entry of entries)if((labels.get(entry.key)?.size??0)>1)entry.blockers.push("conflicting-labels");
  return entries;
}
export function approvedExamples(input){
  const entries=reviewSnapshot(input);
  const approved=entries.filter(e=>e.status==="approved");
  if(approved.some(e=>e.blockers.length))throw Error("Approved example failed quality screen");
  if(approved.length>100)throw Error("Candidate batch exceeds 100 examples");
  const counts=new Map();
  for(const entry of approved){
    const category=entry.example.category;
    counts.set(category,(counts.get(category)??0)+1);
    if(counts.get(category)>20)throw Error("Candidate class exceeds 20 examples");
  }
  // Sorting avoids dependence on database row ordering.
  return approved.map(e=>e.example).sort((a,b)=>{const x=canonicalExample(a),y=canonicalExample(b);return x<y?-1:x>y?1:0;});
}
