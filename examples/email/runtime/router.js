// Only forward the three test-lab operations. Workers have no route to Iris.
const routes={"/live":"relay:8100/export","/preview":"preview:8100/export","/test":"preview:8100/test"};
if(process.env.TEAM_LAB==="1")routes["/staging"]="staging:8100/export";
Bun.serve({port:8090,maxRequestBodySize:32768,idleTimeout:25,async fetch(req) {
  const path=new URL(req.url).pathname;
  if(req.method!=="POST" || !Object.hasOwn(routes,path))return new Response(null,{status:404});
  const res=await fetch("http://"+routes[path],{method:"POST",body:await req.text(),
    redirect:"error",signal:AbortSignal.timeout(18000)});
  return new Response(res.body,{status:res.status});
}});
