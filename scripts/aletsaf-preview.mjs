/* global process, fetch, URL, console, AbortSignal */
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

export const repository="Schubidu/StaySum";
export const repositoryId=1484417083;
export const issuer="https://auth.schult.dev";
export const parent="u7xQwxtLY7P9uPmnn4ZklSZS";
export const callbackPath="/api/auth/aletsaf/callback";
const actions=["opened","reopened","synchronize","ready_for_review","closed"];
export const previewName=n=>{
  if(!Number.isSafeInteger(n)||n<1||n>2147483647)throw Error("Invalid PR number");
  return "pr-"+n;
};
export const previewOrigin=n=>"https://"+previewName(n)+".staysum-admin.schult.dev";
export const statusContext=n=>"staysum-admin/aletsaf-preview/"+previewName(n);
const safeSha=s=>typeof s==="string"&&/^[a-f0-9]{40}$/.test(s);
const safeClient=s=>typeof s==="string"&&/^prv_[A-Za-z0-9_-]{22}$/.test(s);
const ghBase="https://api.github.com/repos/"+repository;
function assertRepo(pr){
  if(pr?.head?.repo?.id!==repositoryId||pr?.base?.repo?.id!==repositoryId)throw Error("Unexpected PR repository");
}
async function request(fetcher,url,init={}){
  return fetcher(url,{...init,redirect:"error",signal:AbortSignal.timeout(20000)});
}
async function json(response,label){
  if(!response.ok)throw Error(label+" failed (HTTP "+response.status+")");
  return response.json();
}
export async function reconcile(event,env,fetcher=fetch){
  const n=event?.number;
  previewName(n);
  if(env.GITHUB_EVENT_NAME!=="pull_request_target"||env.GITHUB_REPOSITORY_ID!==String(repositoryId)||env.GITHUB_REF!=="refs/heads/main"||env.GITHUB_WORKFLOW_REF!==repository+"/.github/workflows/aletsaf-preview.yml@refs/heads/main"||!actions.includes(event.action))throw Error("Unexpected trusted workflow context");
  assertRepo(event.pull_request);
  if(event.pull_request.number!==n||event.pull_request.base.ref!=="main"||!env.GH_TOKEN)throw Error("Invalid PR event");
  const ghHeaders={Authorization:"Bearer "+env.GH_TOKEN,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"};
  const current=await json(await request(fetcher,ghBase+"/pulls/"+n,{headers:ghHeaders}),"Read current PR");
  assertRepo(current);
  if(current.number!==n||!safeSha(current.head.sha))throw Error("Invalid current PR");
  const cleanup=event.action==="closed";
  // Stale events must not reactivate closed clients or revoke reopened PRs.
  if(cleanup ? current.state!=="closed" : current.state!=="open"||current.base.ref!=="main"||current.head.sha!==event.pull_request.head.sha)return {skipped:true};
  const idTokenUrl=new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL??"");
  if(idTokenUrl.protocol!=="https:"||!env.ACTIONS_ID_TOKEN_REQUEST_TOKEN)throw Error("Missing GitHub workload identity");
  idTokenUrl.searchParams.set("audience",issuer+"/api/ci");
  const token=await json(await request(fetcher,idTokenUrl,{headers:{Authorization:"Bearer "+env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}}),"Workload identity");
  if(typeof token.value!=="string"||!token.value)throw Error("Missing workload token");
  const headers={Authorization:"Bearer "+token.value,"Content-Type":"application/json"};
  const endpoint=issuer+"/api/ci/clients/"+parent+"/previews/"+n;
  const status=async(state,description)=>{
    const r=await request(fetcher,ghBase+"/statuses/"+current.head.sha,{method:"POST",headers:{...ghHeaders,"Content-Type":"application/json"},body:JSON.stringify({state,context:statusContext(n),description,target_url:previewOrigin(n)})});
    if(!r.ok)throw Error("Commit status failed (HTTP "+r.status+")");
  };
  if(cleanup){
    const r=await request(fetcher,endpoint,{method:"DELETE",headers});
    // A missing policy is not proof of cleanup; surface it to the operator.
    if(r.status!==204)throw Error("Aletsaf cleanup failed (HTTP "+r.status+")");
    await status("failure","Preview client disabled");
    return {disabled:true,pr:n};
  }
  await status("pending","Provisioning preview client");
  const redirectUri=previewOrigin(n)+callbackPath;
  try{
    const r=await request(fetcher,endpoint,{method:"PUT",headers,body:JSON.stringify({redirectUri})});
    const result=await json(r,"Aletsaf provision");
    // Never log a response body or export secrets. The first implementation
    // supports public PKCE clients only. Confidential children require a
    // separate protected delivery mechanism and must not be left active.
    if(result?.clientAuthMethod!=="none"||Object.hasOwn(result,"clientSecret"))throw Error("Unsupported client mode");
    if(!safeClient(result.clientId)||result.redirectUri!==redirectUri)throw Error("Unexpected provision response");
    // Verify current lifecycle again before publishing the handoff.
    const latest=await json(await request(fetcher,ghBase+"/pulls/"+n,{headers:ghHeaders}),"Recheck PR");
    assertRepo(latest);
    if(latest.state!=="open"||latest.base.ref!=="main"||latest.head.sha!==current.head.sha){
      throw Error("PR changed during provisioning");
    }
    await status("success","client_id="+result.clientId);
    return {pr:n,clientId:result.clientId,redirectUri};
  }catch{
    // A PUT can commit even when its response is lost. After any failed
    // provisioning attempt, revoke once and report only verified safe state.
    let revoked=false;
    try{revoked=(await request(fetcher,endpoint,{method:"DELETE",headers})).status===204;}catch{/* outcome not confirmed */}
    const diagnostic=revoked?"Provision failed; child disabled":"Provision failed; cleanup UNCONFIRMED";
    // Status publication itself may fail. Keep the cleanup outcome visible
    // in the runner diagnostic regardless of GitHub API availability.
    try{await status("failure",diagnostic);}catch{/* status publication not confirmed */}
    throw Error(diagnostic);
  }
}

// Non-secret, SHA-bound handoff for native Workers Builds. No deployment
// credential, GitHub token, workload token or secret is passed to the build.
export async function resolvePreview(sha,branch,fetcher=fetch){
  if(!safeSha(sha)||typeof branch!=="string"||!branch||branch==="main")throw Error("Invalid preview build context");
  const headers={Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"};
  const result=await request(fetcher,ghBase+"/commits/"+sha+"/pulls?per_page=100",{headers});
  const pulls=await json(result,"Resolve PR");
  if(!Array.isArray(pulls)||result.headers.get("link")?.includes('rel="next"'))throw Error("Ambiguous PR lookup");
  const matches=pulls.filter(p=>p.state==="open"&&p.base?.ref==="main"&&p.base?.repo?.id===repositoryId&&p.head?.repo?.id===repositoryId&&p.head?.sha===sha&&p.head?.ref===branch);
  if(matches.length!==1)throw Error("Expected exactly one open same-repository PR for this SHA and branch");
  const n=matches[0].number;
  previewName(n);
  const statuses=await json(await request(fetcher,ghBase+"/commits/"+sha+"/statuses?per_page=100",{headers}),"Read client handoff");
  if(!Array.isArray(statuses))throw Error("Invalid status list");
  // Statuses are newest first. Never fall back to an older successful status.
  const s=statuses.find(x=>x.context===statusContext(n));
  const clientId=s?.description?.match(/^client_id=(prv_[A-Za-z0-9_-]{22})$/)?.[1];
  if(s?.state!=="success"||s.creator?.login!=="github-actions[bot]"||!safeClient(clientId)||s.target_url!==previewOrigin(n))throw Error("Aletsaf handoff not ready for this SHA");
  return {pr:n,previewName:previewName(n),origin:previewOrigin(n),clientId,redirectUri:previewOrigin(n)+callbackPath,issuer};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    if(process.argv[2]==="resolve"){
      const config=await resolvePreview(process.env.WORKERS_CI_COMMIT_SHA,process.env.WORKERS_CI_BRANCH);
      console.log(JSON.stringify(config));
    }else{
      const event=JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH,"utf8"));
      const result=await reconcile(event,process.env);
      // Only safe client metadata can reach logs.
      console.log(JSON.stringify(result));
    }
  }catch(error){
    console.error(error instanceof Error&&["Provision failed; child disabled","Provision failed; cleanup UNCONFIRMED"].includes(error.message)?error.message:"Preview lifecycle/configuration failed; check trusted context, policy, client mode and current status.");
    process.exitCode=1;
  }
}
