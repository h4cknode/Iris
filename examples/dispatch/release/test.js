/** End-to-end checks in a different Compose project. Never seed test rows in the live store. */
import { sql, lab, probe, until, deploy, expect, docker } from "./commands.js";

const query = q=>sql(lab,q);
const status = id=>query(`SELECT status FROM orders WHERE id=${id};`);
const row = id=>query(`SELECT xmin,ctid,created,sku,quantity FROM reservations WHERE order_id=${id};`);
const processed = id=>query(`SELECT count(*) FROM activity WHERE order_id=${id} AND message LIKE 'Ready%';`);
const waitReady = id=>until(async()=>await status(id)==="ready","warehouse ready for "+id);

export async function test(image) {
  const [id] = (await query("SELECT id FROM discrepancies ORDER BY id LIMIT 1;")).split("\n").map(Number);
  expect(id===78422 && await probe(lab,"inspect")==="waiting=0 consumers=1 dead=1","Expected failed original");
  const original = await row(id);
  expect(original && await query(`SELECT count(*) FROM activity WHERE order_id=${id}
    AND message LIKE '%23505%';`)==="1","Missing regression in old image");
  console.error("RED: original rejected a real redelivery");
  const digest=await deploy(lab,image);
  await probe(lab,"recover",id);
  await waitReady(id);
  expect(await row(id)===original,"Changed the original reservation");
  for (let i=0;i<2;i++) await probe(lab,"exercise",id);
  await until(async()=>await processed(id)==="3","two duplicate deliveries acknowledged");
  expect(await row(id)===original,"Duplicate delivery changed stock");
  const fresh = Number(await docker([...lab,"exec","-T","orders","bun","-e",
    'console.log(await (await fetch("http://localhost:3000/orders",{method:"POST"})).text())']));
  expect(Number.isSafeInteger(fresh) && fresh>id,"No new order");
  await waitReady(fresh);
  expect(await query(`SELECT count(*) FROM orders o JOIN reservations r ON o.id=r.order_id
    AND o.quantity=r.quantity AND o.sku=r.sku WHERE o.id=${fresh};`)==="1","Bad new order");
  expect(await probe(lab,"inspect")==="waiting=0 consumers=1 dead=0","Backlog after positive checks");

  for (const [sku,qty] of [["BAG-24",2],["MUG-12",3]]) {
    const wrong=Number(await query("INSERT INTO orders(sku,quantity) VALUES ('BAG-24',3) RETURNING id;"));
    await query(`INSERT INTO reservations(order_id,sku,quantity) VALUES (${wrong},'${sku}',${qty});`);
    const before=await row(wrong);
    await probe(lab,"exercise",wrong);
    await until(async()=>await query(`SELECT count(*) FROM activity WHERE order_id=${wrong}
      AND message LIKE 'Reservation mismatch%';`)==="1","mismatch refused");
    expect(await status(wrong)==="pending" && await row(wrong)===before,"Unsafe mismatch");
  }
  expect(await probe(lab,"inspect")==="waiting=0 consumers=1 dead=2","Expected two quarantined mismatches");
  return digest;
}
