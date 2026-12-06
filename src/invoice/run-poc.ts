import type { DocumentSource } from "./model";
import type { ReviewPlan } from "./poc";
import { localCategories } from "../feedback/memory";
export async function analyzeLocally(doc:DocumentSource,signal:AbortSignal):Promise<ReviewPlan>{
  const local=await localCategories(doc);
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new DOMException("Abgebrochen","AbortError"));return;}
    const worker=new Worker(new URL("./poc.worker.ts",import.meta.url),{type:"module"});
    const clean=()=>{worker.terminate();signal.removeEventListener("abort",abort);};
    const abort=()=>{clean();reject(new DOMException("Abgebrochen","AbortError"));};
    signal.addEventListener("abort",abort,{once:true});
    worker.onmessage=(event:MessageEvent<{plan?:ReviewPlan;error?:string}>)=>{
      clean();
      if(event.data.plan)resolve(event.data.plan);else reject(Error(event.data.error??"Analyse fehlgeschlagen."));
    };
    worker.onerror=()=>{clean();reject(Error("Lokale Analyse konnte nicht gestartet werden."));};
    worker.postMessage({doc,local});
  });
}
