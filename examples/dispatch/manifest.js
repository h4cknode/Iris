const tools = [
  ["order_audit","Read pending orders with committed stock and compare counts."],
  ["delivery_log","Read the order and warehouse logs of the affected order."],
  ["queue_depth","Read live RabbitMQ depths and the active consumer count."],
  ["open_incident","Open one ticket for the affected order. Only after investigation.", {
    priority:"P1, P2, P3 or P4", owner:"Responsible service", category:"Incident category",
    diagnosis:"Public cause and evidence in plain English", recommendation:"Safe next steps, no execution",
  }],
].map(([name, about, input]) => ({name, about, input, needs:input?"write":"read", looks:!input}));
await Bun.write("./connectors/dispatch/extension.json", JSON.stringify({script:"tool.js",tools}));
await Bun.write("./connectors/dispatch/tool.js", 'import "../../tool.js";');
