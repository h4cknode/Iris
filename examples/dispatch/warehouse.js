import { broker, db, queue, record } from "./store.js";

// Both prepared statements take the order ID as their only parameter.
const reserve = await Bun.file("reserve.sql").text();
const complete = await Bun.file("complete.sql").text();

async function consume() {
  const { conn, channel } = await broker();
  await channel.prefetch(1);
  await channel.consume(queue, async message => {
    if (!message) return;
    const id = Number(message.content.toString());
    const again = message.fields.redelivered;
    if (!Number.isSafeInteger(id) || message.properties.messageId !== `reserve-${id}`) {
      channel.nack(message, false, false);
      return;
    }
    try {
      await record(id, `AMQP reserve-${id} · redelivered=${again} · replay=${!!message.properties.headers.replay}`);
      const rows = await db.unsafe(reserve, [id]);
      if (rows.length) {
        await record(id, "Stock reservation committed");
        if (message.properties.headers.disconnect && !again) {
          await record(id, "Connection interrupted before order update and ACK");
          await conn.close();
          await Bun.sleep(650);
          return consume();
        }
      } else {
        await record(id, "No new reservation · checking existing stock");
      }
      // The order can advance only if the committed reservation matches it.
      const ready = await db.unsafe(complete, [id]);
      if (ready.length !== 1 || ready[0].id !== id) {
        await record(id, "Reservation mismatch · manual review required");
        channel.nack(message, false, false);
        return;
      }
      await record(id, rows.length ? "Ready for packing" : "Ready for packing · reused original reservation");
      channel.ack(message);
    } catch (e) {
      console.error("Warehouse failed", e.errno ?? e.code);
      channel.nack(message, false, false);
    }
  });
  console.log("Waiting for reservations");
}

await consume();
