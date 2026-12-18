import { db } from "./store.js";
if (!(await db`SELECT to_regclass('orders') AS existing`)[0].existing) {
  await db.begin(async tx => {
    for (const [role, key] of [["sales","API_PASS"],["warehouse","WORKER_PASS"],["triage","IRIS_PASS"]]) {
      const password = process.env[key];
      if (!/^[a-f0-9]{48}$/.test(password)) throw new Error("Run init.sh first");
      await tx.unsafe(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
    }
    await tx.unsafe(await Bun.file("schema.sql").text()).simple();
  });
}
await db.unsafe(await Bun.file("ticket.sql").text()).simple();
await db.close();
