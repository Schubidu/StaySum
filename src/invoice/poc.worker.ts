import type { Category, DocumentSource } from "./model";
import { analyzeDocument } from "./poc";
self.onmessage=(event:MessageEvent<{doc:DocumentSource;local:Record<string,Category>}>)=>{
  try{self.postMessage({plan:analyzeDocument(event.data.doc,event.data.local)});}
  catch{self.postMessage({error:"Lokale Analyse fehlgeschlagen."});}
};
