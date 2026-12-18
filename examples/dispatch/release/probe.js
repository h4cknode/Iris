/** Run inside the store network. No host ports, management API or queue purges. */
import { broker, queue, failed } from "./store.js";
const [mode, raw] = process.argv.slice(2);
const id = Number(raw);
const {conn,channel} = await broker();
const depth = async name => (await channel.checkQueue(name)).messageCount;

async function publish(replay) {
  channel.sendToQueue(queue, Buffer.from(String(id)), {
    persistent:true, messageId:`reserve-${id}`, contentType:"text/plain", headers:{replay},
  });
  await channel.waitForConfirms();
}

try {
  if (mode === "inspect") {
    const q = await channel.checkQueue(queue);
    console.log(`waiting=${q.messageCount} consumers=${q.consumerCount} dead=${await depth(failed)}`);
  } else if (!Number.isSafeInteger(id) || id<1) {
    throw new Error("Expected order ID");
  } else if (mode === "exercise" && process.env.ISOLATED_TEST === "yes") {
    await publish(false);
  } else if (mode === "recover") {
    if (await depth(failed)!==1) throw new Error("Expected exactly one failed delivery");
    const msg = await channel.get(failed,{noAck:false});
    const death = msg && msg.properties.headers["x-death"]?.[0];
    if (!msg || msg.content.toString()!==String(id) || msg.properties.messageId!==`reserve-${id}`
      || death?.queue!==queue || death.reason!=="rejected") {
      throw new Error("Unexpected delivery, leaving it in the queue");
    }
    // Retain the original message ID and body. Never repeat the fault injection.
    channel.sendToQueue(queue, msg.content, {
      persistent:true, messageId:msg.properties.messageId, contentType:"text/plain", headers:{replay:true},
    });
    await channel.waitForConfirms();
    channel.ack(msg);
    await channel.checkQueue(failed);
    console.log(`Broker confirmed replay of ${msg.properties.messageId} from ${death.queue}`);
  } else throw new Error("Unknown operation");
} finally {
  await conn.close();
}
