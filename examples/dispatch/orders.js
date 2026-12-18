import { broker, db, queue, failed, record } from "./store.js";
const { channel } = await broker();

async function place(sku, quantity, disconnect = false) {
  const [{ id }] = await db`INSERT INTO orders(sku,quantity) VALUES (${sku},${quantity}) RETURNING id`;
  await record(id, "Order accepted · waiting for warehouse");
  channel.sendToQueue(queue, Buffer.from(String(id)), {
    persistent: true, messageId: `reserve-${id}`, contentType: "text/plain",
    headers: { disconnect },
  });
  await channel.waitForConfirms();
  return id;
}

Bun.serve({
  port: 3000,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/queues" && req.method === "GET") {
      const main = await channel.checkQueue(queue);
      const dead = await channel.checkQueue(failed);
      return new Response(`${main.messageCount} ${main.consumerCount} ${dead.messageCount}`);
    }
    if (path === "/orders" && req.method === "POST") {
      if ((await db`SELECT count(*)::int AS n FROM orders`)[0].n >= 200) {
        return new Response("Demo order limit reached", { status: 429 });
      }
      const id = await place("BAG-24", 1);
      return new Response(String(id), { status: 201 });
    }
    return new Response(null, { status: 404 });
  },
});

// The only injected fault is a lost connection after one stock commit.
if (!(await db`SELECT id FROM orders LIMIT 1`).length) {
  for (const [sku, units, drop] of [
    ["MUG-12", 2], ["CAP-05", 1], ["BAG-24", 3, true], ["MUG-12", 4], ["CAP-05", 2],
  ]) await place(sku, units, drop);
}
