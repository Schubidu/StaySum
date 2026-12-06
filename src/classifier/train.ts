import type { Category } from "../invoice/model";
import { trainingExamples } from "./training-data";

type Known = Exclude<Category,"unknown">;
type Vector = readonly (readonly [number,number])[];
type Features = Map<string,number>;

export function normalizeDescription(text:string):string {
  // Remove printed monetary/tax metadata from this classifier's input.
  // Never apply this normalization to the evidence or monetary calculation.
  return text.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase()
    .replace(/\b(?:nicht steuerbar|steuerfrei|outside (?:the )?scope|(?:tax|vat) exempt|brutto|netto|gross|net|eur)\b/g," ")
    .replace(/\b\d[\d.,]*\s*%?/g," ")
    .replace(/[^\p{L}\p{N}]+/gu," ").trim().split(/\s+/).filter(w=>w.length>1).join(" ");
}

function features(text:string):Features {
  const f:Features=new Map();
  for(const word of normalizeDescription(text).split(" ").filter(Boolean)){
    f.set("w:"+word,2);
    const bounded="^"+word+"$";
    for(let n=2;n<=4;n++)for(let i=0;i+n<=bounded.length;i++)f.set("g:"+bounded.slice(i,i+n),1);
  }
  return f;
}

export type TrainingPhrase={text:string;category:Known};
export function trainCategoryClassifier(additional:readonly TrainingPhrase[]=[]){
  const classes=Object.keys(trainingExamples) as Known[];
  const rows=classes.flatMap(category=>trainingExamples[category].flatMap(text=>
    [text,text.replace(/[oO]/,"0"),text.replace(/[iI]/,"1")].map(t=>({category,f:features(t)}))
  ));
  // Approved corrections are deliberately single-weighted; synthetic base examples retain augmentation.
  for(const example of additional)rows.push({category:example.category,f:features(example.text)});
  const vocab=new Map<string,number>();
  for(const row of rows)for(const key of row.f.keys())if(!vocab.has(key))vocab.set(key,vocab.size);
  const weights=classes.map(()=>new Float64Array(vocab.size));

  function vector(f:Features):Vector {
    const values:[number,number][]=[];
    let norm=0;
    for(const [key,value] of f){
      const index=vocab.get(key);
      if(index===undefined)continue;
      values.push([index,value]);norm+=value*value;
    }
    return values.map(([index,value])=>[index,value/Math.sqrt(norm)] as const);
  }
  function probabilities(v:Vector):number[]{
    const z=weights.map(w=>v.reduce((sum,[index,x])=>sum+w[index]!*x,0));
    const max=Math.max(...z),exp=z.map(x=>Math.exp(x-max)),sum=exp.reduce((a,b)=>a+b,0);
    return exp.map(x=>x/sum);
  }
  // Deterministic multinomial linear classifier trained on labeled examples.
  // Training is an experiment only, not part of the production app.
  const training=rows.map(row=>({y:classes.indexOf(row.category),v:vector(row.f)}));
  for(let epoch=0;epoch<150;epoch++)for(const row of training){
    const p=probabilities(row.v);
    for(let c=0;c<classes.length;c++){
      const delta=(Number(row.y===c)-p[c]!)*.15;
      const w=weights[c]!;
      for(const [i,x] of row.v)w[i]=w[i]!+delta*x;
    }
  }

  return {
    trainingExamples:rows.length,
    features:vocab.size,
    weightBytes:weights.reduce((n,w)=>n+w.byteLength,0),
    snapshot:()=>({schema:1,algorithm:"ngram-softmax-v1",classes:[...classes],vocabulary:[...vocab.keys()],weights:weights.map(w=>Array.from(w)),threshold:{score:.4,margin:.12}}),
    classify(text:string):{category:Category;score:number;margin:number}{
      const p=probabilities(vector(features(text)));
      const ranked=classes.map((category,i)=>({category,score:p[i]!})).sort((a,b)=>b.score-a.score);
      const best=ranked[0]!,margin=best.score-ranked[1]!.score;
      // Scores are not calibrated confidence estimates; abstention is a development threshold.
      return {category:best.score>=.4&&margin>=.12?best.category:"unknown",score:best.score,margin};
    }
  };
}
