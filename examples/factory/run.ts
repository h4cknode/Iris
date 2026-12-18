/** Host launcher. Containers exchange model requests over pipes, never over a shared network. */
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import type { ModelRequest } from "../../sdk/index.ts";
import { existsSync } from "node:fs";

const scenario = process.argv[2] ?? "incident";
if (!["incident", "support", "analytics"].includes(scenario)) throw new Error("Unknown case");
const login = join(process.env.IRIS_HOME || join(homedir(), ".iris"), "models/chatgpt");
if (!existsSync(join(login, "login"))) throw new Error("Sign in to Iris with ChatGPT first.");
const limits = ["run", "--pull=never", "--rm", "-i", "--cap-drop=ALL", "--security-opt=no-new-privileges:true",
  "--read-only", "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=128m", "--pids-limit=96",
  "--cpus=1", "--memory=512m", "--log-driver=none"];
const lab = spawn("docker", [...limits, "--network=none", "iris-factory:phase1", scenario],
  { stdio: ["pipe", "pipe", "inherit"], timeout: 360000 });
const exited = once(lab, "exit");
const lines = createInterface({ input: lab.stdout });
let requests = 0;
try {
  for await (const line of lines) {
    const packet = JSON.parse(line);
    if (packet.snapshot) {
      console.log(JSON.stringify(packet.snapshot));
      continue;
    }
    if (!packet.request || ++requests > 32) throw new Error("Unexpected request or demo budget reached.");
    const { system, turns, tools }: ModelRequest = packet.request;
    if (turns.some(t => t.role === "tool" && t.results.some(r => r.pictures?.length))) {
      throw new Error("This text-only demo does not accept file references");
    }
    const provider = Bun.spawn(["docker", ...limits, "--user", `${process.getuid!()}:${process.getgid!()}`,
      "--mount", `type=bind,source=${login},target=/auth,readonly`, "-e", "EXTENSION_DIR=/auth",
      "iris-factory-provider:phase1"], {
      stdin: new Blob([JSON.stringify({ model: "gpt-6-luna", system, turns, tools })]),
      stdout: "pipe", stderr: "inherit", timeout: 90000,
    });
    const output = await new Response(provider.stdout).text();
    if (await provider.exited !== 0) throw new Error("Model failed. Check your Iris ChatGPT session.");
    const reply = JSON.parse(output.trim().split("\n").at(-1)!).reply;
    if (!reply) throw new Error("Missing provider reply");
    lab.stdin.write(JSON.stringify(reply) + "\n");
  }
  if ((await exited)[0] !== 0) throw new Error("Factory stopped before completion");
} finally {
  lab.stdin.end();
  if (lab.exitCode === null) lab.kill();
}
