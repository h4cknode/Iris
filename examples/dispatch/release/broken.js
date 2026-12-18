import { broker, db, queue, record } from "./store.js";

async function consume() {
  const { conn, channel } = await broker();
  await channel.prefetch(1);
  await channel.consume(queue, async message => {
    if (!message) return;
    const id = Number(message.content.toString());
    const again = message.fields.redelivered;
    await record(id, `AMQP ${message.properties.messageId} · redelivered=${again}`);
    try {
      // Fault in this consumer: a repeated delivery attempts a second insert.
      await db`INSERT INTO reservations(order_id,sku,quantity)
        SELECT id,sku,quantity FROM orders WHERE id=${id}`;
      await record(id, "Stock reservation committed");
      if (message.properties.headers.disconnect && !again) {
        await record(id, "Connection interrupted before order update and ACK");
        await conn.close();
        await Bun.sleep(650);
        await consume();
        return;
      }
      await db`UPDATE orders SET status='ready' WHERE id=${id}`;
      await record(id, "Ready for packing");
      channel.ack(message);
    } catch (error) {
      if (error.errno !== "23505" && error.code !== "23505") throw error;
      await record(id, "PostgreSQL 23505 · duplicate reservation key · reject without requeue");
      channel.nack(message, false, false);
    }
  });
  console.log("Waiting for reservations");
}

await consume();
