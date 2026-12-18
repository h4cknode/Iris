// Trusted checks run in the desk, never in the container executing the proposed code.
import {createHash,randomInt} from "node:crypto";
import {existsSync,mkdirSync,writeFileSync,readFileSync,renameSync,unlinkSync} from "node:fs";
import assert from "node:assert/strict";
const root="/releases/";
export const files=["export.js","shipments.js","regression.test.js"];
export const active=()=>existsSync(root+"current")?readFileSync(root+"current","utf8"):"base";
export const ids=n=>Array.from({length:n},(_,i)=>i+1);
export function original(){
  return Object.fromEntries(files.slice(0,2).map(f=>[f,readFileSync("/source/"+f,"utf8")]));
}
export function snapshot(code){
  const digest=createHash("sha256").update(JSON.stringify(code)).digest("hex");
  const dir=root+digest;
  mkdirSync(dir,{recursive:true});
  for(const f of files)if(code[f]!==undefined)writeFileSync(dir+"/"+f,code[f]);
  return digest;
}
export async function call(target,payload){
  const response=await fetch("http://export-router:8090/"+target,{method:"POST",
    body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error("Export service unavailable");
  const result=await response.json();
  assert.equal(result.version,target==="live"?active():payload.version,"Unexpected deployed version");
  return result;
}
export function matches(csv,expected){
  const lines=csv.split("\n");
  return lines.shift()==="shipment_id,tracking" && lines.length===expected.length &&
    lines.every((row,i)=>row===expected[i]+",TRK-"+String(expected[i]).padStart(6,"0"));
}
export async function sample(count){
  const result=await call("live",{ids:ids(count)});
  const rows=(result.csv??"").split("\n").slice(1);
  return {version:result.version,count,rows:rows.length,uniqueIDs:new Set(rows.map(s=>s.split(",")[0])).size,
    complete:matches(result.csv??"",ids(count)),error:result.error};
}

export async function acceptance(target,version){
  // All ordinals are checked. The live selection changes independently of the preview.
  const start=randomInt(1,2501);
  const order=ids(2000).map(i=>1+(start+997*i)%2500);
  const checks=[
    {ids:[1]},{ids:[19,7,19,5]},{ids:ids(500)},{ids:ids(501)},
    {ids:order,first:12,last:987},{ids:order},{ids:ids(2000)},
  ];
  for(const check of checks){
    const result=await call(target,{version,...check});
    const want=check.ids.slice((check.first??1)-1,check.last);
    if(!matches(result.csv??"",want))throw Error("CSV mismatch on "+want.length+" rows. "+(result.error||"Check order, tracking and header."));
  }
  for(const check of [{ids:[5],first:0,last:1},{ids:[1,9999,2]},{ids:[2,3],first:2,last:1}]){
    const result=await call(target,{version,...check});
    if(!result.error||result.csv!=null)throw Error("Invalid or incomplete selection did not fail closed");
  }
  return "10 checks passed. 2,000 exact shipment IDs and tracking codes in one CSV. Order, duplicates, range, invalid input and missing records verified.";
}

export function regressionReport(result,expectedNames){
  const baseline=expectedNames===undefined;
  const reject=()=>{
    const why=baseline?"The suite must run on the original and reproduce its export error. Use only the original public API and await the requested export directly.":
      "The same tests must all pass on the candidate.";
    throw Error(why+" "+result.log);
  };
  if(result.interrupted!==false||result.exitCode!==(baseline?1:0)||!result.junit)reject();
  const parsed=Bun.spawnSync(["python3","-I",import.meta.dir+"/regression.py"],{
    stdin:Buffer.from(result.junit),timeout:3000
  });
  if(parsed.exitCode!==0)reject();
  const report=JSON.parse(parsed.stdout.toString());
  if(baseline){
    if(!report.reproduced)reject();
  }else if(report.failed||JSON.stringify(report.names)!==JSON.stringify(expectedNames))reject();
  return report;
}

export async function testCandidate(code){
  const test=code["regression.test.js"];
  if(!test)throw Error("Supply regression.test.js first");
  const baseline=snapshot({...original(),"regression.test.js":test});
  const red=await call("test",{version:baseline});
  const before=regressionReport(red);
  const originalExport=await call("preview",{version:baseline,ids:ids(2000)});
  if(originalExport.error!=="Export limit exceeded"||originalExport.csv!=null)
    throw Error("Original did not reproduce the requested export failure");
  const version=snapshot(code);
  const green=await call("test",{version});
  const after=regressionReport(green,before.names);
  const proof=await acceptance("preview",version);
  const regression={tests:before.names.length,failedBefore:before.failed,reproduced:before.reproduced,failedAfter:after.failed};
  return {version,proof,regression,baseline:red.log,candidate:green.log};
}
export async function promote(version){
  if(active()!=="base"||!/^[a-f0-9]{64}$/.test(version))throw Error("Unexpected live revision");
  writeFileSync(root+"pending",version);
  renameSync(root+"pending",root+"current");
  try{return await acceptance("live",version)}
  catch(error){unlinkSync(root+"current");throw Error("Rolled back. "+error.message)}
}
