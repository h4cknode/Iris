// Loopback-only Tailscale Serve backend. No arbitrary proxy targets or forwarded credentials.
import {createHash} from "node:crypto";
const {OWNER_DIGEST,REVIEW_HOST}=process.env;
if(!/^[a-f0-9]{64}$/.test(OWNER_DIGEST)||!REVIEW_HOST)throw Error("Missing owner or hostname");
const reads=new Set(["/staging","/staging/","/staging/app.js","/staging/style.css","/staging/status"]);
const actions=new Set(["/staging/export","/staging/decision"]);
Bun.serve({port:14391,maxRequestBodySize:8192,idleTimeout:50,async fetch(req){
  const url=new URL(req.url),path=url.pathname,post=req.method==="POST";
  const identity=req.headers.get("tailscale-user-login");
  const deny=()=>new Response("Private review",{status:403});
  if(!identity||createHash("sha256").update(identity).digest("hex")!==OWNER_DIGEST||
     req.headers.get("host")!==REVIEW_HOST||url.search)return deny();
  if(path==="/"&&req.method==="GET")return Response.redirect("https://"+REVIEW_HOST+"/staging",302);
  if(!(post?actions.has(path):req.method==="GET"&&reads.has(path)))return deny();
  const headers={host:"127.0.0.1:4391"};
  if(post){
    if(req.headers.get("origin")!=="https://"+REVIEW_HOST||req.headers.get("content-type")!=="application/json")return deny();
    headers.origin="http://127.0.0.1:4391";
    headers["content-type"]="application/json";
  }
  const response=await fetch("http://gateway:4291"+path,{
    method:req.method,headers,body:post?await req.text():undefined,
    redirect:"error",signal:AbortSignal.timeout(45000),decompress:false
  });
  const out=new Headers(response.headers);
  for(const k of ["content-length","content-encoding","transfer-encoding","connection"])out.delete(k);
  const page=path==="/staging"||path==="/staging/";
  const body=page?(await response.text()).replace("<nav>","<nav hidden aria-hidden=\"true\">"):
    path==="/staging/style.css"?(await response.text())+"\nnav[hidden]{display:none}":response.body;
  return new Response(body,{status:response.status,headers:out});
}});
