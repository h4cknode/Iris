#!/bin/sh
# Independent operator check. No Iris session, customer data or model calls.
set -eu
cd "$(dirname "$0")"
docker compose exec -T erp bun - <<'JS'
import assert from "node:assert/strict";
import {shipments} from "/app/shipments.js";
import {exportCSV} from "/app/export.js";
import {createStore} from "/app/erp/server.js";
const db=createStore();
console.log(db.query("SELECT sqlite_version() AS version").get(),
  db.query("PRAGMA compile_options").all().find(row=>row.compile_options.startsWith("MAX_COMPOUND_SELECT=")));
db.close();
const ids=Array.from({length:2000},(_,i)=>2000-i);
await assert.rejects(exportCSV(ids),/Export limit exceeded/);
for (const count of [499,500,501,2000]){
  const result=await shipments(ids.slice(0,count)).catch(error=>error);
  console.log({count,status:result.status,trace:result.trace,detail:result.detail});
  assert.ok(result.trace);
  if(count<=500){
    assert.equal(result.status,200);
    assert.deepEqual(result.rows.map(row=>row.id),ids.slice(0,count));
  }else{
    assert.equal(result.status,422);
    assert.equal(result.detail,"too many terms in compound SELECT");
  }
}
const collected=[];
for (const first of [1,501,1001,1501]){
  const csv=await exportCSV(ids,first,first+499);
  collected.push(...csv.split("\n").slice(1).map(row=>Number(row.split(",")[0])));
}
assert.deepEqual(collected,ids);
console.log("Four exports returned all 2,000 shipment IDs in selection order.");
JS
