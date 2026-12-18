/** Only the fixed operations in this extension are available to the triage agent. */
import { db } from "./store.js";
import { queues, events, stuck, summary } from "./evidence.js";

async function run(action) {
  const order = await stuck();
  if (!order) throw new Error("No order in conflict");
  switch (action) {
    case "order_audit": {
      const counts = await summary();
      return `PostgreSQL orders: ${counts.total} total, ${counts.ready} ready, ${counts.pending} pending.
Order ${order.id} created ${order.created.toISOString()} · ${order.sku} x ${order.quantity} · ${order.status}.
Reservation: ${order.reserved} units at ${order.reserved_at.toISOString()}. One reservation per order.`;
    }
    case "delivery_log":
      return (await events(order.id)).map(r =>
        `${r.at.toISOString()} ${r.service} order=${order.id} ${r.message}`).join("\n");
    case "queue_depth": {
      const q = await queues();
      return `RabbitMQ · warehouse.reserve: ${q.ready} waiting, ${q.consumers} consumers.
warehouse.failed (dead letters): ${q.dead} waiting. This is a passive queue check.`;
    }
    case "open_incident": {
      const {priority,owner,category,diagnosis,recommendation} = JSON.parse(await Bun.stdin.text());
      const fields = [priority,owner,category,diagnosis,recommendation];
      if (!fields.every(v => typeof v === "string" && v.trim() && v.length <= 1000)) {
        throw new Error("All ticket fields must be short, nonempty strings");
      }
      const [ticket] = await db`INSERT INTO tickets(order_id,priority,owner,category,diagnosis,recommendation)
        VALUES (${order.id},${priority},${owner},${category},${diagnosis},${recommendation})
        ON CONFLICT (order_id) DO NOTHING RETURNING id`;
      if (!ticket) return "Existing ticket retained. No duplicate created.";
      return `PostgreSQL committed INC-${ticket.id} for order ${order.id}. Status open.`;
    }
    default: throw new Error("Unknown tool");
  }
}

try {
  console.log(await run(process.argv[2]));
} finally {
  await db.close();
}
