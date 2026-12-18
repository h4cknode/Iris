# From a 502 to a verified release

A local gateway, an orders service and a rates service serve 48 HTTP requests in Docker.
A retired API breaks the EU route. Three events wake one Iris agent. No one types into chat.

| Event | Iris owns | The lab owns |
| --- | --- | --- |
| Error rate crosses 10% | Trace the requests, group retries, open a local JSON ticket | Send traffic and record the service logs |
| Ticket opens | Change the routing function and write a regression case | Run that case on both releases and check the unaffected regions |
| Release report arrives | Check the results, update the ticket and report the outcome | Switch the local gateway, run four canaries and replay the batch |

The original route returns 502 for EU orders. A valid fix must make EU, US and AP return HTTP 200
with the expected quote. An unknown code pattern stops the run. A bad canary or replay switches the
gateway back. Nothing is deployed outside the disposable container.

[Watch the incident replay](../../docs/demo.mp4) · [English captions](../../docs/demo.en.srt)

Each animation follows one recorded run. The example below runs the
agent again with fresh inputs. Choices, wording, timing and tool counts vary between runs.

## Run the checks offline

From the repo root with Docker Desktop running, build the lab. The build downloads Bun and locked
dependencies. The checks use no account and run without external networking.

```sh
docker build -f examples/factory/Dockerfile -t iris-factory:phase1 .
docker run --rm --network none --cap-drop ALL --read-only \
  --security-opt no-new-privileges:true --tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m \
  --entrypoint bun iris-factory:phase1 test examples/factory/gates.test.ts
```

## Run the agent

Use a trusted checkout on macOS or Linux with Bun, Docker and an Iris ChatGPT sign-in
with access to `gpt-6-luna`. All three scenarios use this model.
Run `bun run iris login chatgpt` if needed. This demo uses your plan and sends the synthetic
incident, instructions and tool results to the model. The provider cannot refresh its read-only
session here. If it expires, reconnect in Iris before trying again.

Build both images from the repository root. The first command reuses the cached lab image
if you ran the offline checks.

```sh
docker build -f examples/factory/Dockerfile -t iris-factory:phase1 .
docker build -f examples/factory/Dockerfile --target provider -t iris-factory-provider:phase1 .
umask 077
bun examples/factory/run.ts > incident.json
```

Progress appears in the terminal. Wait for the exit status and **Lab closed**. The JSON file
keeps the Observer operations and the lab's receipts. Treat it as a private log. To inspect it:

```sh
bun -e 'const x = await Bun.file("incident.json").json()
for (const s of x.receipts) console.log(new Date(s.at).toISOString(), s.stage)
for (const op of x.ops) if (op.kind === "message_out" || op.error) console.log(op.text, op.output ?? "")'
```

Check the unique trace IDs in `alert.log`, the open ticket, the actual patch, the red and green
tests, the canary and replay responses and the final ticket. A completed run can still contain
individual tool errors. A missing closure receipt or a nonzero exit means the cycle is incomplete.

## Read the report

Use the same image to turn a **completed** run into a private HTML file. The example renders a
snapshot of Observer operations plus evidence recorded by the lab. The regular Observer stays live
and read-only. Do not publish these files or commit them.

```sh
docker run --rm -i --network none --read-only --cap-drop ALL --memory 512m \
  --security-opt no-new-privileges:true --entrypoint bun iris-factory:phase1 \
  examples/factory/replay.ts < incident.json > incident.html
```

Open `incident.html` locally. Compare Triage, Change and Release. Expand **Source** under a panel
and use **Operation log** to check what the agent did. The timeline shows the entire completed run.
The lab asks Iris to order two to four panels per stage in `view.json`. A missing, invalid or
premature selection gets a default layout. The agent cannot supply code or database queries.
This is a demo of a possible interface. It does not change the runtime or the live dashboard.

## Support

[Watch the support replay](../../docs/demo-support.mp4) · [English captions](../../docs/demo-support.en.srt)

After building both images, run `bun examples/factory/run.ts support > support.json`. Use the
report command with `support.json` and `support.html`. The completion line is **Lab reviewed**.

A customer reports two €89 charges. Compare the capture and the authorization on NQ-912.
Check that Iris chooses CS-817, the harness reopens only that case and the reply remains a draft.
Check the policy against the actual wording in the log. No payment or email service is connected.

## Analytics

[Watch the analytics replay](../../docs/demo-analytics.mp4) · [English captions](../../docs/demo-analytics.en.srt)

Run `bun examples/factory/run.ts analytics > analytics.json` with the same images. Wait for
**Lab reviewed** and use the report command with `analytics.json` and `analytics.html`.

A local SQLite database aggregates 60,000 synthetic checkout attempts. Iris reads the aggregate.
Check iOS at 09:00 against the same hour in the previous four weeks. Wallet errors rise from a mean
of (28 + 56 + 42 + 28) / 4 = 38.5 to 938. Bank declines stay at 98. The harness checks the platform,
hour and error category. The report shows an independent calculation next to the agent’s words.
These checks do not establish a root cause or validate every number in the model’s explanation.

## Boundaries

- The lab runs as an unprivileged user with no external network, no host mount and no Docker socket.
  Three HTTP listeners use loopback inside the same container. The agent can read and write its
  temporary workspace and report to the local conversation. It has no shell.
- The launcher runs on the host. It carries text between Docker processes over pipes and caps model
  requests at 32. A separate networked provider container reads only the Iris ChatGPT sign-in directory
  from the host, mounted read-only. It has no lab filesystem access. Protect the provider image as
  you would a program that can use your account. No ports are published.
- The ticket and release are local. The lab interprets a small routing grammar without executing
  arbitrary generated JavaScript. It tests an agent-authored JSON case against HTTP responses.
  It does not require a Git host, issue tracker, Kubernetes cluster or production credentials.
- Containers are disposable. Images and your chosen output file remain. The example has no
  recurring schedule. A second invocation starts a fresh incident.
