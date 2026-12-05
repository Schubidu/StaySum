import type { Category, DocumentSource } from "../invoice/model";
import { categories } from "../invoice/model";
import { normalizeDescription } from "../classifier/train";

const dbName="staysum-local-learning-v1";
const disabledKey="staysum-local-learning-disabled";
type Memory={key:string;category:Category};
async function db():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(dbName,1);
    req.onupgradeneeded=()=>{req.result.createObjectStore("corrections",{keyPath:"key"});};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(Error("Lokaler Lernspeicher nicht verfügbar."));
    req.onblocked=()=>reject(Error("Lokaler Lernspeicher ist blockiert."));
  });
}
async function keyFor(text:string):Promise<string>{
  const normalized=normalizeDescription(text);
  const bytes=new TextEncoder().encode("v1:"+normalized);
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  return Array.from(digest,x=>x.toString(16).padStart(2,"0")).join("");
}
export function learningEnabled():boolean{
  try{return localStorage.getItem(disabledKey)!=="1";}catch{return false;}
}
export function setLearningEnabled(enabled:boolean){localStorage.setItem(disabledKey,enabled?"0":"1");}
async function transact<T>(mode:IDBTransactionMode,run:(store:IDBObjectStore,done:(value:T)=>void)=>void):Promise<T>{
  const database=await db();
  try{return await new Promise<T>((resolve,reject)=>{
    const tx=database.transaction("corrections",mode);
    let value:T;
    tx.oncomplete=()=>resolve(value);
    tx.onerror=tx.onabort=()=>reject(Error("Lokaler Lernspeicher konnte nicht aktualisiert werden."));
    run(tx.objectStore("corrections"),v=>{value=v;});
  });}finally{database.close();}
}
export async function rememberCategory(text:string,category:Category){
  if(category==="unknown"||!categories.includes(category)||!normalizeDescription(text))return;
  const key=await keyFor(text);
  await transact<void>("readwrite",(store,done)=>{
    const request=store.get(key);
    request.onsuccess=()=>{
      const old=request.result as Memory|undefined;
      // Conflicting confirmations abstain rather than silently overwrite.
      store.put({key,category:old&&old.category!==category?"unknown":category});
      done(undefined);
    };
  });
}
export async function clearLearning(){await transact<void>("readwrite",(store,done)=>{store.clear();done(undefined);});}
export async function localCategories(doc:DocumentSource):Promise<Record<string,Category>>{
  if(!learningEnabled())return {};
  try{
    const rows=await transact<Memory[]>("readonly",(store,done)=>{const req=store.getAll();req.onsuccess=()=>done(req.result as Memory[]);});
    if(!rows.length)return {};
    const byKey=new Map(rows.filter(r=>r.category!=="unknown"&&categories.includes(r.category)).map(r=>[r.key,r.category]));
    const out:Record<string,Category>={};
    for(const line of doc.lines){
      const category=byKey.get(await keyFor(line.text));
      if(category)out[line.id]=category;
    }
    return out;
  }catch{return {};}
}
