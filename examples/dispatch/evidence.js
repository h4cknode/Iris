import { db } from "./store.js";

export async function queues() {
  const res = await fetch("http://orders:3000/queues", { signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error("Queue probe unavailable");
  const [ready, consumers, dead] = (await res.text()).split(" ").map(Number);
  if (![ready, consumers, dead].every(Number.isInteger)) throw new Error("Invalid queue probe");
  return { ready, consumers, dead };
}

export async function stuck() {
  return (await db`SELECT * FROM discrepancies ORDER BY created LIMIT 1`)[0];
}

export async function events(id) {
  return db`SELECT at,service,message FROM activity WHERE order_id=${id} ORDER BY seq`;
}

export async function summary() {
  return (await db`SELECT count(*)::int AS total,
    count(*) FILTER (WHERE status='ready')::int AS ready,
    count(*) FILTER (WHERE status='pending')::int AS pending FROM orders`)[0];
}
