# Iris

**A local runtime for AI agents that work in the background.**

A service alert, a scheduled check or an incoming message can wake an agent while your
terminal is closed. You choose its model, workspace and tools. **Observer** shows what
triggered each run, which actions the agent took and where it needs your input.

[Explore use cases](#use-cases) · [Get started](#get-started) · [Open Observer](#watch-what-the-agents-do) · [Read the guide](docs/guide.md)

[![Iris Observer in Lens view showing a completed run, its release checks and the files the agent read](docs/observer.png)](docs/observer.png)

*In Observer, use **Lens** to inspect one run and **Board** to follow work across agents.*

## Use cases

Select a use case for its guide. Select a duration to watch a recorded run with real models
and synthetic data. **CC** links to English captions.

| Use case and outcome | Watch or run a check |
| --- | --- |
| **[Incident investigation](examples/factory/README.md)** — Iris traces 12 failed requests to a retired pricing route. After the fix, all 48 requests pass. | [0:41](docs/demo.mp4) · [CC](docs/demo.en.srt) |
| **[Data analysis](examples/factory/README.md#analytics)** — Iris compares 60,000 checkout attempts. An independent calculation catches an error in the agent’s report. | [0:41](docs/demo-analytics.mp4) · [CC](docs/demo-analytics.en.srt) |
| **[Warehouse recovery](examples/dispatch/README.md)** — RabbitMQ redelivers a message. Two agents unblock the order without duplicating its stock reservation. | [Audit the order](examples/dispatch/README.md#inspect-a-running-lab) |
| **[Customer support](examples/factory/README.md#support)** — Iris distinguishes a card hold from a charge. In a [second case](examples/email/README.md), two copies of one request get a single reply. | [0:41](docs/demo-support.mp4) · [CC](docs/demo-support.en.srt)<br>[0:32](docs/iris-email-demo.mp4) · [CC](docs/iris-email-demo.en.srt) |
| **[Scheduled reviews](#try-it)** — A timer wakes an agent to reread two files. It identifies the new rollback owner and cites the changed line. | [Try the review](docs/recipes.md#release-review) |
| **[Software delivery](examples/email/TEAM.md)** — Seven agents investigate a failed export and test a fix in staging. A human approves the build before the lab deploys it locally. | [0:40](docs/iris-intro.mp4) · [CC](docs/iris-intro.en.srt)<br>[2:52](docs/iris-team-demo.mp4) · [CC](docs/iris-team-demo.en.srt) |

**Iris** routes events to sessions, schedules work, checks tool permissions and records
each run. **The Docker labs** supply the services, datasets and workflows for each example,
including any approval rules and usage limits. You can start with one agent and a timer.

## Get started

### Check the runtime without an account

With [Bun](https://bun.sh) and Git installed, run two local tests. They use a scripted model
and temporary directories. No provider credentials, Docker or running Iris service are required.

```sh
git clone https://github.com/h4cknode/Iris.git
cd Iris
bun test src/runtime/isolation.test.ts
```

Both tests should pass. One checks that a support agent keeps customer histories, memory and tool
access separate across a restart. The other revokes a tool during a run and checks that Iris
refuses the next call. [Inspect the assertions](src/runtime/isolation.test.ts).

### Connect a model

Run `bun setup.ts` from the checkout in an interactive terminal. Setup has been tested on macOS.
Linux and Windows are less tested.

> [!WARNING]
> On a new Iris home, starting the CLI directly creates a **full-access** assistant.
> It can change files outside its workspace and run commands without asking.
> Choose **Ask first** during setup. Review [Security](SECURITY.md) before connecting a model.

Choose a provider or **Later** to skip sign-in. Setup installs dependencies in this checkout and
leaves existing homes alone. For an existing installation or an interrupted setup, see
[setup and recovery](docs/setup.md).

### Try it

**Can one agent catch a change while your terminal is closed?** With a provider connected,
create a reviewer that can read files, set timers and report back. It gets no shell or file-writing
tools. From the checkout, run these commands once in a macOS or Linux shell.

```sh
sample=$(mktemp -d)
printf '%s\n' 'Migration pending. Rollback owner: TBD.' > "$sample/checklist.md"
printf '%s\n' 'Migration passed on staging.' > "$sample/update.md"
bun run iris new release-check "Check the release notes" \
  --workspace "$sample" --tools read,set_timer,timers,send
bun run iris
```

Select **release-check**, choose a model with `/model` and send this request.

> Read checklist.md and update.md now. Who owns the rollback? In two minutes, read both
> files again and report what changed. Cite the file and line for the new owner.

Confirm the timer with `/timers`. Exit Iris with `/quit` and immediately run this in the same shell.

```sh
printf '%s\n' 'Rollback owner: Sam.' >> "$sample/update.md"
```

You can close the terminal. Keep the computer awake and the Iris background process running.
After two minutes, reopen `bun run iris` from the checkout and return to the same conversation.
The first answer should say the owner is unknown. The follow-up should cite **Sam in `update.md:2`**.
In Observer, look for the timer and the second pair of file reads.

## Watch what the agents do

```sh
bun run iris observer
```

**Lens** follows one run. Click the dial to inspect each tool call and its result.
**Board** shows activity across agents, including failures and questions waiting for you.

You can write while an agent works. It stops between two steps, answers you and goes on, and the
conversation says so. **Esc** while it answers stops the work too.

When a model's service is down or at its limit, the agent keeps its work and goes on by itself once
the service answers again. The conversation says when it tries next.

Each agent has a configured workspace, assigned tools and permission profile. The event log stays on
your machine. A remote provider receives the context Iris sends, including tool results.
Approved shell commands run with your account's permissions. See [known limitations](docs/limitations.md).

Use `bun run iris status` to check the background process, `bun run iris observer off` to close
the dashboard and `bun run iris down` to stop the background process.

## Run the Docker examples

**Offline checks.** The [incident checks](examples/factory/README.md#run-the-checks-offline)
run without a model account once the Docker image is built. With Bun alone, run
`bun test examples/email/export.test.js` to reproduce the [export and ERP limits](examples/email/README.md).

**Live runs.** The incident, analytics and payment support labs use ChatGPT with access to
`gpt-6-luna`. The warehouse, [duplicate delivery](examples/email/README.md) and
[release team](examples/email/TEAM.md#follow-the-recorded-run) labs use Claude Code with Opus 5.5.
Use synthetic inputs. Live runs consume your provider quota and may produce different results.

## Build with Iris

Send an event from your service through the [Bun SDK](docs/sdk.md#api-reference) and
expose the actions the agent needs through an [extension](docs/extensions.md).
The [architecture guide](docs/architecture.md) explains the inbox, memory, permissions,
timers and delivery. For a multi-agent example, see how the [release team](examples/email/team.js)
assigns tools and passes work between roles.

### Run Iris with BrowserOS Neo in Docker

The [browser setup](docs/guide.md#run-iris-with-browseros-neo-in-docker) runs Iris and a persistent
browser together in one container.

[Using Iris](docs/guide.md) · [Reusable prompts](docs/recipes.md) · [Command reference](docs/cli.md) · [MIT license](LICENSE) · Created by Ordis Hysa.
