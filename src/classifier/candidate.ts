import {approvedExamples} from "../feedback/review.mjs";
import {normalizeDescription,trainCategoryClassifier} from "./train";
import type {TrainingPhrase} from "./train";
import {trainingExamples} from "./training-data";
import type {Category} from "../invoice/model";

// Authored evaluation phrases, not user data. A development guard, NOT a
// blind holdout. The test corpus is never ingested as training input.
export const phraseChecks:readonly {text:string;category:Category}[]=[
  {text:"nightly room charge",category:"accommodation"},
  {text:"frühstück speisen",category:"breakfast"},
  {text:"midday buffet",category:"lunch"},
  {text:"evening supper",category:"dinner"},
  {text:"minibar beverages",category:"other_food"},
  {text:"car parking fee",category:"parking"},
  {text:"municipal tourist tax",category:"city_tax"},
  {text:"room and breakfast bundle",category:"package"},
  {text:"wireless internet access",category:"other"},
  {text:"discount",category:"unknown"},
  {text:"adjustment",category:"unknown"},
  {text:"unidentified charge",category:"unknown"},
];
export function buildCandidate(input:unknown){
  const base=new Map<string,Set<string>>();
  for(const [category,phrases] of Object.entries(trainingExamples))for(const text of phrases){
    const key=normalizeDescription(text),set=base.get(key)??new Set<string>();
    set.add(category);base.set(key,set);
  }
  const evaluation=new Set(phraseChecks.map(e=>normalizeDescription(e.text)));
  const extra:TrainingPhrase[]=[];
  const seen=new Map<string,string>();
  for(const example of approvedExamples(input)){
    const text=example.tokens.join(" "),key=normalizeDescription(text);
    if(!key||evaluation.has(key))throw Error("Candidate overlaps a fixed evaluation phrase");
    const labels=base.get(key);
    if(labels){
      if(labels.size!==1||!labels.has(example.category))throw Error("Candidate contradicts base labels");
      continue;
    }
    const before=seen.get(key);
    if(before&&before!==example.category)throw Error("Candidate has conflicting normalized labels");
    if(!before){extra.push({text,category:example.category});seen.set(key,example.category);}
  }
  if(!extra.length)throw Error("No new approved examples available");
  const baseline=trainCategoryClassifier(),candidate=trainCategoryClassifier(extra);
  const phrases=phraseChecks.map(({text,category})=>({expected:category,baseline:baseline.classify(text).category,candidate:candidate.classify(text).category}));
  const regressions=phrases.filter(p=>(p.baseline===p.expected&&p.candidate!==p.expected)||(p.baseline!==p.candidate&&p.candidate!==p.expected&&p.candidate!=="unknown")).length;
  return {baseline,candidate,added:extra.length,phrases,regressions};
}
