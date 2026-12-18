import { SQL } from "bun";
import amqp from "amqplib";

export const db = new SQL(`postgres://${process.env.DB_USER}:${process.env.DB_PASS}@db:5432/store`);
export const queue = "warehouse.reserve";
export const failed = "warehouse.failed";

export async function broker() {
  const conn = await amqp.connect(`amqp://dispatch:${process.env.BROKER_PASS}@broker:5672?heartbeat=15`);
  const channel = await conn.createConfirmChannel();
  await channel.assertQueue(failed, { durable: true });
  await channel.assertQueue(queue, {
    durable: true, deadLetterExchange: "", deadLetterRoutingKey: failed,
  });
  return { conn, channel };
}

export async function record(id, message) {
  const service = process.env.DB_USER;
  await db`INSERT INTO activity(order_id,service,message) VALUES (${id},${service},${message})`;
  console.log(`order=${id} ${message}`);
}
