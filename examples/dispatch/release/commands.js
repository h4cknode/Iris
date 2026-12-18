/** Only fixed commands from this trusted controller can reach Docker. */
import { mkdtempSync, copyFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
export const dir = join(import.meta.dir,"..");
export const live = ["compose","-p","iris-dispatch","-f","compose.yaml"];
export const lab = ["compose","-p","iris-warehouse-check","-f","compose.yaml","-f","release/lab.yaml"];
const probeCode = await Bun.file(join(dir,"release/probe.js")).text();

export async function docker(args, stdin="", env={}) {
  const child = Bun.spawn(["docker",...args],{cwd:dir,env:{...process.env,...env},
    stdin:new Blob([stdin]),stdout:"pipe",stderr:"pipe",timeout:100_000});
  const [out,err,code] = await Promise.all([new Response(child.stdout).text(),
    new Response(child.stderr).text(),child.exited]);
  if (code !== 0) throw Error(err.slice(-600) || "Docker command failed");
  return out.trim();
}

export function sql(stack,text) {
  return docker([...stack,"exec","-T","db","psql","-XqAt","-v","ON_ERROR_STOP=1","-U","postgres","store"],text);
}

export function probe(stack,mode,id=0) {
  const flags = stack===lab?["-e","ISOLATED_TEST=yes"]:[];
  return docker([...stack,"exec","-T",...flags,"orders","bun","-e",probeCode,"probe",mode,String(id)]);
}

export function expect(ok,text) {
  if (!ok) throw Error(text);
}
export async function until(check,description) {
  const start = Date.now();
  do {
    if (await check()) return;
    await Bun.sleep(700);
  } while (Date.now()-start<18000);
  throw Error("Timed out: "+description);
}

export async function deploy(stack,image,entry="warehouse.js") {
  expect(["warehouse.js","broken.js"].includes(entry),"Unexpected worker entrypoint");
  await docker([...stack,"-f","release/worker.yaml","up","-d","--no-deps","--no-build",
    "--pull","never","--force-recreate","warehouse"],"",{RELEASE_IMAGE:image,WORKER_COMMAND:entry});
  const container = await docker([...stack,"ps","-q","warehouse"]);
  const expected = await docker(["image","inspect",image,"--format","{{.Id}}"]);
  const running = await docker(["inspect",container,"--format","{{.Image}}"]);
  expect(expected===running,"Running warehouse is not the tested image");
  await until(async()=> (await probe(stack,"inspect")).includes("consumers=1"),"one active warehouse consumer");
  return running;
}

// Never pass arbitrary model output to a shell, image build instruction, or administrative query.
// The worker receives only two parameterized DML statements under its restricted Postgres role.
export function validate(input) {
  const clean = (value,words) => {
    expect(typeof value==="string" && value.length<1500,"Expected a short SQL statement");
    const s=value.trim().replace(/;$/,"");
    const tokens=s.toLowerCase().match(/[a-z_]+|\$1|'ready'|[(),.=]|\S/g) ?? [];
    const allowed=new Set((words+" orders reservations order_id sku quantity id o r as $1 ( ) , . = returning").split(" "));
    expect(tokens.length>0 && tokens.every(t=>allowed.has(t)),"Only the specified SQL vocabulary is allowed");
    return s;
  };
  const reserve=clean(input.reserve,"insert into select from where on conflict do nothing");
  const complete=clean(input.complete,"update set status 'ready' from where and");
  // Only the order bound by the worker may be readied or reserved.
  const compact = s=>s.toLowerCase().replace(/\s+/g,"");
  expect(/^insertintoreservations\(order_id,sku,quantity\)select(?:o\.|orders\.)?id,(?:o\.|orders\.)?sku,(?:o\.|orders\.)?quantityfromorders(?:(?:as)?o)?where(?:o\.|orders\.)?id=\$1onconflict\(order_id\)donothingreturning(?:reservations\.)?order_id$/.test(compact(reserve)),
    "Reserve only the row WHERE id=$1 with ON CONFLICT (order_id) DO NOTHING RETURNING order_id");
  const match=compact(complete).match(/^updateorders(?:as)?osetstatus='ready'fromreservations(?:as)?rwhere(.+)returningo\.id$/);
  expect(match && complete.includes("'ready'"),"Use aliases o and r and return o.id");
  const comparisons=match[1].split("and").map(c=>c.split("=").sort().join("="));
  const required=["$1=o.id","o.id=r.order_id","o.sku=r.sku","o.quantity=r.quantity"];
  expect(comparisons.length===required.length && required.every(c=>comparisons.includes(c)),
    "Require o.id=$1 and equality on order ID, SKU and quantity");
  return {reserve,complete};
}

export async function build({reserve,complete}) {
  const context=mkdtempSync(join(tmpdir(),"warehouse-build-"));
  try {
    const worker=await Bun.file(join(dir,"warehouse.js")).text();
    const version=createHash("sha256").update([worker,reserve,complete].join("\n")).digest("hex").slice(0,16);
    const image="iris-dispatch-worker:"+version;
    copyFileSync(join(dir,"release/candidate.Dockerfile"),join(context,"Dockerfile"));
    writeFileSync(join(context,"warehouse.js"),worker);
    writeFileSync(join(context,"reserve.sql"),reserve+"\n");
    writeFileSync(join(context,"complete.sql"),complete+"\n");
    await docker(["build","--network=none","--build-arg","BASE=iris-dispatch-worker:base","-t",image,context]);
    return {version,image};
  } finally { rmSync(context,{recursive:true,force:true}); }
}
