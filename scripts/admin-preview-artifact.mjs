import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFile,unlink,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {assertRepo,ghBase,previewJson,previewName,repository,repositoryId,request,safeClient,safeSha} from "./aletsaf-preview.mjs";

export const positiveId=id=>Number.isSafeInteger(id)&&id>0;
export const matchesHead=(pr,{n,sha,branch})=>pr?.number===n&&pr.state==="open"&&pr.base?.repo?.id===repositoryId&&pr.base.ref==="main"&&
  pr.head?.repo?.id===repositoryId&&pr.head.sha===sha&&pr.head.ref===branch;

export function github(fetcher,token){
  if(!token)throw Error("Missing GitHub token");
  const headers={Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28",Authorization:"Bearer "+token};
  return {
    headers,fetcher,
    get:async(path,label)=>previewJson(await request(fetcher,ghBase+path,{headers}),label),
  };
}

function checkRun(run,{file,event,workflowId}){
  if(!positiveId(workflowId)||run?.path!==".github/workflows/"+file||run.workflow_id!==workflowId||run.event!==event||
    run.repository?.id!==repositoryId||run.head_repository?.id!==repositoryId||!positiveId(run.id)||
    !positiveId(run.run_attempt)||!safeSha(run.head_sha)||typeof run.head_branch!=="string"||
    run.status!=="completed"||run.conclusion!=="success"||run.pull_requests?.length!==1){
    throw Error("Unexpected preview source run");
  }
  const [pr]=run.pull_requests;
  assertRepo(pr);
  previewName(pr.number);
  if(pr.base.ref!=="main"||pr.head.sha!==run.head_sha||pr.head.ref!==run.head_branch)throw Error("Invalid preview source PR");
  return {n:pr.number,sha:run.head_sha,branch:run.head_branch};
}

export async function resolveBuild(event,env,gh){
  const source=event.workflow_run;
  if(env.GITHUB_EVENT_NAME!=="workflow_run"||env.GITHUB_REPOSITORY_ID!==String(repositoryId)||
    env.GITHUB_REF!=="refs/heads/main"||env.GITHUB_WORKFLOW_REF!==repository+"/.github/workflows/admin-preview-deploy.yml@refs/heads/main"||
    !safeSha(env.GITHUB_SHA)||event.action!=="completed"||!positiveId(source?.id))throw Error("Unexpected trusted deploy context");
  const workflow=await gh.get("/actions/workflows/ci.yml","Read Quality workflow");
  const run=await gh.get("/actions/runs/"+source.id,"Read Quality run");
  const target=checkRun(run,{file:"ci.yml",event:"pull_request",workflowId:workflow.id});
  if(run.id!==source.id||run.run_attempt!==source.run_attempt||run.head_sha!==source.head_sha)throw Error("Quality run attempt changed");
  const recheck=async()=>{
    if(!matchesHead(await gh.get("/pulls/"+target.n,"Read current preview PR"),target))throw Error("Preview PR changed or is stale");
  };
  await recheck();
  // Compare the workflow file at the tested head AND the base used for the PR
  // merge context with the trusted checkout. PR code can edit its own YAML.
  const path="/contents/.github/workflows/ci.yml?ref=";
  const trusted=await readFile(new URL("../.github/workflows/ci.yml",import.meta.url));
  const blob=createHash("sha1").update("blob "+trusted.length+"\0").update(trusted).digest("hex");
  const base=run.pull_requests[0].base.sha;
  if(!safeSha(base))throw Error("Missing trusted Quality base");
  for(const sha of [base,target.sha]){
    if((await gh.get(path+sha,"Verify Quality workflow contents")).sha!==blob)throw Error("Unreviewed Quality workflow contents");
  }
  return {...target,recheck,run};
}

async function artifact(gh,run,target,prefix,limit){
  const name=[prefix,run.id,run.run_attempt,target.n,target.sha].join("-");
  const list=await gh.get("/actions/runs/"+run.id+"/artifacts?name="+name,"Read preview artifacts");
  const [entry]=list.artifacts??[];
  if(list.total_count!==1||list.artifacts?.length!==1||entry?.name!==name||entry.expired!==false||!positiveId(entry.id)||
    !positiveId(entry.size_in_bytes)||entry.size_in_bytes>limit||!/^sha256:[a-f0-9]{64}$/.test(entry.digest??"")||
    entry.workflow_run?.id!==run.id||entry.workflow_run.repository_id!==repositoryId||
    entry.workflow_run.head_repository_id!==repositoryId||entry.workflow_run.head_sha!==target.sha||
    entry.workflow_run.head_branch!==target.branch)throw Error("Unexpected preview artifact identity");
  return entry;
}

async function download(gh,entry,limit,path,kind){
  const redirect=await gh.fetcher(ghBase+"/actions/artifacts/"+entry.id+"/zip",{
    headers:gh.headers,redirect:"manual",signal:AbortSignal.timeout(20000),
  });
  const url=new URL(redirect.headers.get("location")??"");
  if(redirect.status!==302||url.protocol!=="https:"||url.username||url.password||url.port||
    !/(?:\.blob\.core\.windows\.net|\.actions\.githubusercontent\.com)$/.test(url.hostname)){
    throw Error("Unexpected artifact download host");
  }
  const response=await request(gh.fetcher,url);
  if(!response.ok||!response.body)throw Error("Preview artifact download failed");
  let size=0;
  const chunks=[];
  for await(const chunk of response.body){
    size+=chunk.length;
    if(size>limit)throw Error("Preview artifact download exceeds size limit");
    chunks.push(chunk);
  }
  const bytes=Buffer.concat(chunks);
  if(size!==entry.size_in_bytes||"sha256:"+createHash("sha256").update(bytes).digest("hex")!==entry.digest){
    throw Error("Preview artifact integrity check failed");
  }
  const archive=path+".zip";
  await writeFile(archive,bytes,{flag:"wx",mode:0o600});
  try{
    execFileSync("/usr/bin/python3",["-I",fileURLToPath(new URL("./admin-preview-extract.py",import.meta.url)),archive,path,kind],{stdio:"ignore"});
  }catch{
    throw Error("Rejected preview archive");
  }finally{
    await unlink(archive);
  }
}

export async function stageBuild(gh,target,path){
  const entry=await artifact(gh,target.run,target,"admin-preview",16*1024*1024);
  await download(gh,entry,16*1024*1024,path,"bundle");
  return entry.digest;
}

async function clientRun(gh,target,{attempts=16,pause=()=>new Promise(resolve=>setTimeout(resolve,5000))}={}){
  const workflow=await gh.get("/actions/workflows/aletsaf-preview.yml","Read Aletsaf workflow");
  for(let i=0;i<attempts;i++){
    await target.recheck();
    const runs=await gh.get("/actions/workflows/"+workflow.id+"/runs?event=pull_request_target&head_sha="+target.sha+"&per_page=30","Read Aletsaf runs");
    // Only the newest trusted run for this exact PR/head may authorize deploy.
    const run=runs.workflow_runs?.find(entry=>entry.head_sha===target.sha&&entry.pull_requests?.some(pr=>pr.number===target.n));
    if(run?.status==="completed"){
      checkRun(run,{file:"aletsaf-preview.yml",event:"pull_request_target",workflowId:workflow.id});
      return run;
    }
    if(i+1<attempts)await pause();
  }
  throw Error("Trusted Aletsaf handoff not ready");
}

export async function stageClient(gh,target,path){
  const run=await clientRun(gh,target,{attempts:1});
  const entry=await artifact(gh,run,target,"admin-client",4096);
  await download(gh,entry,4096,path,"client");
  const client=JSON.parse(await readFile(join(path,"client.json"),"utf8"));
  if(client.pr!==target.n||client.sha!==target.sha||!safeClient(client.client))throw Error("Invalid trusted Aletsaf handoff");
  return client.client;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const gh=github(fetch,process.env.GH_TOKEN);
    const target=await resolveBuild(JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH,"utf8")),process.env,gh);
    await clientRun(gh,target);
    console.log("pr="+target.n);
  }catch(error){
    console.error(error instanceof Error?error.message:"Preview admission failed");
    process.exitCode=1;
  }
}
