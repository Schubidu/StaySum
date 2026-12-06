import {readFile} from "node:fs/promises";
import {reviewSnapshot} from "../src/feedback/review.mjs";

try{
  const path=process.argv[2];
  if(!path)throw Error("Provide a local quarantine snapshot JSON path");
  const rows=reviewSnapshot(JSON.parse(await readFile(path,"utf8")));
  // Local operator terminal only. Do not pipe this into public CI logs.
  console.log(JSON.stringify({total:rows.length,pending:rows.filter(r=>r.status==="pending").length,approved:rows.filter(r=>r.status==="approved").length,rejected:rows.filter(r=>r.status==="rejected").length,entries:rows.map(r=>({example:r.example,status:r.status,blockers:r.blockers,decision:r.blockers.length?"blocked":r.status==="pending"?"manual-review-required":"already-approved"}))},null,2));
}catch(e){
  console.error(e instanceof Error&&e.message==="Provide a local quarantine snapshot JSON path"?e.message:"Training snapshot rejected; check local input and schema.");
  process.exitCode=1;
}
