export async function shipments(ids,base="http://erp:8080") {
  const response=await fetch(base+"/v1/shipments/lookup",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ids}),redirect:"error",signal:AbortSignal.timeout(4000)
  });
  const trace=response.headers.get("X-Request-ID");
  const {rows,code,detail}=await response.json();
  if(!response.ok)throw Object.assign(new Error(code),{status:response.status,detail,trace});
  if(rows.length!==ids.length||rows.some((row,i)=>row.id!==ids[i]))
    throw Error("Incomplete or reordered shipment selection");
  return {rows,trace,status:response.status};
}
