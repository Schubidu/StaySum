import type { DocumentSource } from "./model";
import { analyzeDocument } from "./poc";
self.onmessage=(event:MessageEvent<DocumentSource>)=>{
  try{self.postMessage({plan:analyzeDocument(event.data)});}
  catch{self.postMessage({error:"Lokale Analyse fehlgeschlagen."});}
};
