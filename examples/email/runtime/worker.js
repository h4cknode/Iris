// Only the isolated workload containers execute candidate code.
import {existsSync,readFileSync,lstatSync,rmSync} from "node:fs";
const staging=process.env.ROLE==="staging";
const live=process.env.ROLE==="live"||staging;
const pointer=staging?"/releases/staged":"/releases/current";
const exec=`const input=await Bun.stdin.json();
try{
  const {exportCSV}=await import("./export.js");
  const csv=await exportCSV(input.ids,input.first,input.last,"http://erp:8080");
  console.log(JSON.stringify({csv}));
}catch(error){console.log(JSON.stringify({error:String(error.message).slice(0,200)}))}`;

Bun.serve({port:8100,maxRequestBodySize:32768,idleTimeout:20,async fetch(req) {
  const path=new URL(req.url).pathname;
  if(req.method!=="POST" || !(path==="/export"||(!live&&path==="/test")))
    return new Response(null,{status:404});
  const input=await req.json();
  const version=live?(existsSync(pointer)?readFileSync(pointer,"utf8"):"base"):input.version;
  if(staging&&(version==="base"||version!==input.version))return new Response(null,{status:409});
  if(version!=="base"&&!/^[a-f0-9]{64}$/.test(version))return new Response(null,{status:400});
  const cwd=version==="base"?"/source":"/releases/"+version;
  const test=path==="/test";
  const report="/tmp/"+crypto.randomUUID()+".xml";
  const child=Bun.spawnSync([process.execPath,...(test?["test","--reporter=junit","--reporter-outfile",report,"./regression.test.js"]:["-e",exec])],{
    cwd,env:{PATH:"/usr/local/bin:/usr/bin:/bin",HOME:"/tmp",NO_COLOR:"1",BUN_CONFIG_NO_INSTALL:"1"},
    stdin:Buffer.from(JSON.stringify(input)),stdout:"pipe",stderr:"pipe",timeout:12000,maxBuffer:256*1024
  });
  if(test){
    try{
      const info=lstatSync(report,{throwIfNoEntry:false});
      const junit=info?.isFile()&&info.size<=128*1024?readFileSync(report,"utf8"):null;
      const output=child.stdout.toString()+child.stderr.toString();
      const interrupted=!!(child.signalCode||child.error)||/^# Unhandled error|^\s*[1-9]\d* errors?$/m.test(output);
      return Response.json({version,exitCode:child.exitCode,interrupted,junit,log:output.slice(-2000)});
    }finally{rmSync(report,{force:true})}
  }
  const result=JSON.parse(child.stdout.toString().trim().split("\n").at(-1));
  console.log(JSON.stringify({version,rows:input.ids.length,ok:typeof result.csv==="string"}));
  return Response.json({version,csv:result.csv,error:result.error});
}});
