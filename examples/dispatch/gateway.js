/** Forward only the two local UI ports. All credentials and the model network stay off this service. */
import { createServer, connect } from "node:net";
for (const port of [4187, 4188]) {
  createServer(client => {
    const upstream = connect({ host: port === 4187 ? "board" : "iris", port });
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => client.destroy());
    client.pipe(upstream).pipe(client);
  }).listen(port,"0.0.0.0");
}
