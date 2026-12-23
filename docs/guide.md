# Using Iris

Run commands from the checkout. Here, `iris` stands for `bun run iris`.
The terminal screenshots use sample conversations and timers.

To see what happens without a chat, [watch the 40-second replay](iris-intro.mp4).
The [team lab](../examples/email/TEAM.md) shows how to inspect each agent’s work and try
the staged build before you approve a local release.

## Try it

For a first run with a limited set of tools, follow the [two-minute release check](../README.md#try-it).
You can also [test session isolation](../README.md#check-the-runtime-without-an-account) without a provider.

![Checkout build #482: a receipt is missing the $5 shipping fee](tui-chat.png)

See [reusable prompts](recipes.md) for sample inputs and expected results.

### Leave a task running

> In two minutes, remind me to review the release checklist.

Check `/timers`, then leave the interface with `/quit`. Keep the computer awake. Reopen Iris with
`bun run iris` after two minutes and return to the same conversation to see the reminder.
Use `iris status` to check the background process (the keeper) and `iris down` to stop it.
An action that needs the keeper can start it again.

![Example timers for checkout, payments and delayed shipments](tui-timers.png)

### Carry a decision into a new conversation

> Remember that our release notes should start with changes users can see.

Start a new conversation with `/new` and ask: **How should we open the release notes?**
Use `/rename Release notes` to name the conversation. In `/resume`, **Tab** pins or unpins a conversation
and **Ctrl-R** renames it. Pinned conversations appear first.

### Compare two documents

Put two non-sensitive files named `checklist.md` and `update.md` in the agent’s folder. For the built-in
assistant, the default folder is `~/.iris/workspaces/iris/`. You can change it in **Settings → Folder**.
Enable Read and Search in **Settings → Assigned tools** for this exercise.

> Compare checklist.md with update.md. List completed items and open questions. Cite the file and line
> for each answer. If something is missing, say so. Don’t edit either file.

The composer starts at two rows and grows as you type. Under it you’ll see the Git branch of the folder
where you launched Iris and how close the conversation is to its summarization threshold. With
Claude, a long conversation is also summed up some time after you stop writing, minutes with an API
key and an hour with a plan, so that coming back to it costs little. The last things said stay word
for word, and everything stays in the log.

## Watch what the agents do

![Observer Lens showing the final notification from the Docker incident](observer.png)

```sh
iris observer        # open the local dashboard
iris observer off    # stop the dashboard
```

You can also press **w** in the agent list or choose **Open Observer** in the macOS menu bar.
The [local dashboard](http://127.0.0.1:4180/) shows a live, read-only view of the log. Follow a run
from the first message to the last tool result, inspect a failure, or see which questions need you.

**Lens** opens on the latest matching run. Drag around the dial or use **← / →** to read older and newer
runs. Each mark represents a run; length compares durations within the displayed group. Click the dial’s
center to explore the matching steps with the same controls. Click again to return to the run.
Select the headline or a step for details. **Follow live** returns to the newest run.

Choose **Board** for your saved layout. Priority shows pending work and issues first. Otherwise, open the latest matching reply with **View reply**.
Choose **All filters** for event types and silent runs. A check mark indicates a successful run.
**Paused** marks work that stopped to answer you, and **resumed** the run that went on with it.
Press **/** to search. The counts include matches beyond the first page. Expand a run and select a step
for its result. Use **j** and **k** to move between steps, and **Esc** to close the panel.

**Customize → Overview** puts activity beside agent status and metrics. **Analytics** keeps the earlier
chart-first layout. Your browser remembers the widgets you add, move and resize. The default view
loads seven days of data with a 24-hour filter; use `iris observer --days 2` for a shorter window.

## Set up another agent

Press **n** in the agent list. Choose a profile, then press **Enter** to select tools. Shell and Memory
start selected. Use **↑/↓** to move, **Space** to toggle and **Enter** to create the agent.
For an agent that reviews notes without a shell, run:

```sh
bun run iris new scout "Review project notes" --tools read,search,memory
```

- **Tools:** change them in **Settings → Assigned tools**. The next run uses the saved selection.
  Use `--tools none` to start with an empty selection.
- **Folder:** choose **Settings → Folder → Work here** or run `iris folder scout ~/work/notes`.
  Changing folders does not move files.
- **Permissions:** new agents start with `ask`. **Shift+Tab** changes the profile for the next run.
- **Instructions:** use `/instructions` for rules. Under **Settings**, edit identity, rules or system text.
  A custom system text replaces the default. Clear it to restore the default.

## Connect your tools

- [Git](extensions.md#git) reads repository status, history and diffs without fetching or changing
  branches. For example: `iris tools scout add extension/git/git_status,extension/git/git_diff`.
- [Azure DevOps](extensions.md#azure-devops) reads work items, pull requests, pipelines and the wiki.
  Use a token with read scopes only.
- [Telegram](extensions.md#telegram) lets you talk to an agent through your own bot.

Run `iris tools scout available` to see tool IDs. Other services, such as email, need a connector.

To prepare a case on a configured forms portal, start a chat with
`/draft forms Prepare case R-418`. Iris shows the exact recipient, content and revision for approval.
The [SDK reference](sdk.md#draft-assignments) describes connector setup and the portal API.

## Reach your agents from another device

`iris remote on` starts a small server on this computer, for an app on another device: a phone, a tablet, a
page of your own. It answers your own network and a private VPN such as [Tailscale](https://tailscale.com)
only, never the open internet.

- The first time a device connects, the computer asks you on its screen whether to let it in. From then on
  that device comes in by itself, from any network the computer answers on.
- `iris remote status` says where it answers and lists the devices you let in. `iris remote forget NAME`
  shuts one out, and `iris remote off` turns the server off.
- A device opens the conversation you already have with each agent, and can change an agent's settings.
- Iris comes with the server, not with an app. What an app and the computer say to each other is in
  [`apps/remote/protocol.ts`](../apps/remote/protocol.ts): write one for any device.

## Run Iris with BrowserOS Neo in Docker

From this checkout, start the agent and its private browser in one container:

```sh
docker compose up -d --build --wait
docker compose exec iris iris
```

Open [the local browser viewer](http://localhost:6080) to watch or take over, including signing in to a
site. Choose a model provider in the Iris terminal settings. For example, to configure OpenRouter, run
`docker compose exec iris iris set openrouter OPENROUTER_API_KEY` and enter the key at the hidden prompt.
Then use `/model` to select a model. A fresh assistant can list tabs, open pages, read and interact with
them. Additional BrowserOS tools are selectable in the agent settings.

Compose publishes the viewer on loopback. Iris connects to Neo inside the container. The named volumes
`iris-home` and `browser-profile` keep agent data and browser logins through container replacements.
Use `docker compose stop` to stop Iris and Neo and `docker compose up -d --wait` to resume them.
Set `IRIS_VIEWER_PORT` if port 6080 is occupied. Logins and model credentials stay here.

After building the image, `python3 tests/docker_smoke.py` exercises the packaged CLI, browser interaction,
memory and profile persistence using a local test page and a scripted model in a separate Compose project.

## Build with Iris

Import `createIris` from `iris/sdk` in a Bun project to use the same agents, conversations, tools and
approvals as the CLI. See the [SDK reference](sdk.md) or [write an extension](extensions.md).

## How it works

A message, a timer or an event from an integration enters the **inbox**. The agent uses **memory**
for context. **Permissions** govern tool calls. The **outbox** delivers results and questions.
**Timers** can wake the agent again later.

![Iris routes messages and timers through the inbox, a run and the outbox](runtime-loop.png)

## Data and permissions

Iris stores data under `~/.iris` unless you set `IRIS_HOME`. Each agent has its own files under
`agents/<name>/`: `memory/identity.md`, `rules.md` and `system.md`. You can also edit them with
`iris identity`, `iris rules` and `iris system`. Older installations are not migrated automatically.

Review [Security](../SECURITY.md) and [Known limitations](limitations.md) before granting access to
sensitive data or connecting another device.

[Architecture](architecture.md) · [CLI reference](cli.md) · [MIT license](../LICENSE) ·
Created by Ordis Hysa.
