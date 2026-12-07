import {createPublicKey,verify} from "node:crypto";
import {databaseId,legacyPocDatabase,productionDatabase} from "../admin/database-policy.mjs";
import {ghBase,latestAletsafStatus,previewJson,previewName,previewOrigin,repository,repositoryId,request,safeClient,safeSha,validatedAletsafClient} from "./aletsaf-preview.mjs";

// Native PR builds must never have a token for the existing production account.
const productionAccount="8887c0e8deee01a8f456a8554e5ed973";
export const isolatedAccount=id=>typeof id==="string"&&/^[a-f0-9]{32}$/.test(id)&&id!==productionAccount;
export const isolatedDatabase=id=>typeof id==="string"&&databaseId.test(id)&&id!==legacyPocDatabase&&id!==productionDatabase;
export const d1Context=n=>"staysum-admin/d1-preview/"+previewName(n);
export const trustedStatus=(status,n)=>status?.creator?.login==="github-actions[bot]"&&status.target_url===previewOrigin(n);
export const statusId=value=>Number.isSafeInteger(value)&&value>0;
export const githubHeaders=token=>({
  Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28",
  ...(token&&{Authorization:"Bearer "+token}),
});
export const matchesHead=(pr,sha,branch)=>pr?.state==="open"&&pr.base?.repo?.id===repositoryId&&pr.base.ref==="main"&&
  pr.head?.repo?.id===repositoryId&&pr.head.sha===sha&&pr.head.ref===branch;
export async function readStatuses(sha,headers,fetcher){
  const statuses=await previewJson(await request(fetcher,ghBase+"/commits/"+sha+"/statuses?per_page=100",{headers}),"Read preview handoff");
  if(!Array.isArray(statuses))throw Error("Invalid status list");
  return statuses;
}

export const handoffPayload=(account,n,sha,database,client,id)=>JSON.stringify([
  "staysum-preview-handoff-v1",account,n,sha,previewOrigin(n),database,client,id,
]);
export const compactDatabase=id=>Buffer.from(id.replaceAll("-",""),"hex").toString("base64url");
function expandDatabase(value){
  const hex=Buffer.from(value,"base64url").toString("hex");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,"$1-$2-$3-$4-$5");
}

export function verifyPreviewHandoff(description,{account,n,sha,clientId,key,expectedAuth}){
  const match=typeof description==="string"&&/^([A-Za-z0-9_-]{22})\.([1-9][0-9]*)\.([A-Za-z0-9_-]{86})$/.exec(description);
  if(!match||!safeSha(sha)||!safeClient(clientId)||!statusId(Number(match[2])))throw Error("Invalid preview D1 handoff");
  const database=expandDatabase(match[1]);
  if(!isolatedDatabase(database)||compactDatabase(database)!==match[1])throw Error("Invalid preview D1 handoff");
  if(expectedAuth!==undefined&&match[2]!==String(expectedAuth))return null;
  const payload=handoffPayload(account,n,sha,database,clientId,Number(match[2]));
  if(!verify(null,Buffer.from(payload),key,Buffer.from(match[3],"base64url")))throw Error("Invalid preview handoff signature");
  return database;
}

export async function resolveAdminPreview(sha,branch,{token,account,publicKey,fetcher=fetch,attempts=16,pause=()=>new Promise(resolve=>setTimeout(resolve,5000))}={}){
  if(!safeSha(sha)||typeof branch!=="string"||!branch||branch==="main")throw Error("Invalid preview build context");
  if(!isolatedAccount(account))throw Error("Invalid preview account");
  const key=createPublicKey(publicKey??"");
  if(key.asymmetricKeyType!=="ed25519")throw Error("Invalid preview handoff signing key");
  const deadline=AbortSignal.timeout(90_000);
  const fetchGit=(url,{signal,...init})=>fetcher(url,{...init,signal:AbortSignal.any([signal,deadline])});
  const headers=githubHeaders(token);
  const query=new URLSearchParams({head:repository.split("/")[0]+":"+branch,base:"main",state:"open",per_page:"100"});
  const response=await request(fetchGit,ghBase+"/pulls?"+query,{headers});
  const pulls=await previewJson(response,"Resolve exact preview PR");
  if(!Array.isArray(pulls)||response.headers.get("link")?.includes('rel="next"')||pulls.length!==1||!matchesHead(pulls[0],sha,branch)){
    throw Error("No unique open same-repository preview PR at this SHA");
  }
  const n=pulls[0].number;
  previewName(n);
  for(let attempt=0;attempt<attempts;attempt++){
    const current=await previewJson(await request(fetchGit,ghBase+"/pulls/"+n,{headers}),"Recheck preview PR");
    if(current.number!==n||!matchesHead(current,sha,branch))throw Error("Preview PR changed");
    const statuses=await readStatuses(sha,headers,fetchGit);
    const auth=latestAletsafStatus(statuses,n);
    const d1=statuses.find(s=>s.context===d1Context(n));
    for(const entry of [auth,d1]){
      if(entry&&(!trustedStatus(entry,n)||!["pending","success"].includes(entry.state)))throw Error("Preview handoff rejected");
    }
    if(auth?.state==="success"&&d1?.state==="success"){
      const clientId=validatedAletsafClient(auth,n);
      if(!statusId(auth.id))throw Error("Invalid preview D1 handoff");
      const database=verifyPreviewHandoff(d1.description,{account,n,sha,clientId,key,expectedAuth:auth.id});
      if(database)return {pr:n,previewName:previewName(n),origin:previewOrigin(n),clientId,database,authStatus:auth.id,provenance:sha+":"+d1.description};
      // The Aletsaf workflow can publish a new status for the same SHA.
      // Wait for the D1 status tied to that exact publication.
    }
    if(attempt+1<attempts)await pause();
  }
  throw Error("Preview handoff not ready for this SHA");
}
