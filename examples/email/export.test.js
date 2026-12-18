import {afterAll,test,expect} from "bun:test";
import {createStore,lookup,serveERP} from "./source/erp/server.js";
import {shipments} from "./source/shipments.js";
import {exportCSV} from "./source/export.js";

const db=createStore();
const server=serveERP(db,0,"127.0.0.1");
const base=server.url.origin;
afterAll(()=>{server.stop(true); db.close()});
const ids=n=>Array.from({length:n},(_,i)=>i+1);
const csvIDs=csv=>csv.split("\n").slice(1).map(row=>Number(row.split(",")[0]));

test("623 shipments fit two inclusive selections, each ID exactly once",async()=>{
  const selection=ids(623);
  await expect(exportCSV(selection,1,623,base)).rejects.toThrow("Export limit exceeded");
  const first=await exportCSV(selection,1,500,base);
  const last=await exportCSV(selection,501,623,base);
  expect([...csvIDs(first),...csvIDs(last)]).toEqual(selection);
  await expect(exportCSV(selection,0,1,base)).rejects.toThrow("Invalid shipment range");
});

test("direct lookup fails in SQLite before HTTP translation, independently of the UI",async()=>{
  expect(lookup(db,ids(500))).toHaveLength(500);
  for(const n of [501,2000]){
    expect(()=>lookup(db,ids(n))).toThrow("too many terms in compound SELECT");
    await expect(shipments(ids(n),base)).rejects.toMatchObject({status:422,message:"BATCH_QUERY_TOO_LARGE"});
  }
  await expect(shipments([0],base)).rejects.toMatchObject({status:400,message:"INVALID_SELECTION"});
  await expect(shipments([1,9999],base)).rejects.toThrow("Incomplete");
});

test("same engine and ledger support 2000 rows with a VALUES table, retaining order and repeats",()=>{
  const selection=ids(2000).reverse();
  selection[1999]=selection[0];
  const values=selection.map((_,i)=>`(${i},?)`).join(",");
  const result=db.query(`WITH selection(pos,id) AS (VALUES ${values})
    SELECT s.id,s.tracking FROM selection q JOIN shipments s ON s.id=q.id ORDER BY q.pos`).all(...selection);
  expect(result.map(row=>row.id)).toEqual(selection);
  const batches=[0,500,1000,1500].flatMap(start=>lookup(db,selection.slice(start,start+500)));
  expect(batches).toEqual(result);
});
