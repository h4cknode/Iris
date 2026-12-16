# Iris

**Spend less time piecing together what happened.**

Iris is a personal AI assistant that runs on a computer you control. It brings together information from the places you let it access, so you don’t have to rebuild the picture across several apps.

**Iris gathers the context. You decide what to do next.**

## Try one task

> Read these notes and the latest update. Tell me **what changed**, **what’s still open**, and **where you found each answer**. If anything is missing, say so. Don’t change the files.

Start with two files you already use. After a week, compare **how many places you had to check** and **how long it took** to get the context you needed.

**Let an event start the work.** With an email integration, an incoming message can start a run. For example:

> When a new email arrives, sort it by what needs my attention, suggest a next step, and draft a reply if needed. Don’t send it.

Other connected events can trigger permitted actions, such as writing a file or running a command. Email is an example of an integration you can add, not a bundled connector.

> **Before you start.** Iris is an early, personal project. An agent can read and write files and run
> commands on the computer it runs on, and the built-in assistant starts with `full-access`: nothing asks
> you first. Run it on a machine and an account you are ready to give it, and read
> [Security](SECURITY.md). It is used every day on macOS; Linux and Windows are supported and less tried.

## Get started

Install [Bun](https://bun.sh), then run these commands from this checkout:

```sh
bun install --frozen-lockfile
bun run iris --help
bun run iris
```

The help command needs no account or key. For a conversation Iris needs a model, and comes with five ways to
get one, in [`models/`](models/): none is built in.

```sh
bun run iris models                                # what there is, and what each still needs
bun run iris set anthropic ANTHROPIC_API_KEY       # Claude with a key of your own, or
bun run iris login claude-code                     # Claude with your Claude plan, or
bun run iris login chatgpt                         # OpenAI's models with your ChatGPT plan
```

OpenRouter and a model on your own computer are there too. An agent with no model of its own works with
`anthropic/claude-opus-5-5`; give it another with `iris model NAME MODEL`. More in
[Model providers](docs/extensions.md#model-providers).

### Run Iris with BrowserOS Neo in Docker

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
Set `IRIS_VIEWER_PORT` if port 6080 is occupied. Browser logins and model credentials belong to this installation.

After building the image, `python3 tests/docker_smoke.py` exercises the packaged CLI, browser interaction,
memory and profile persistence using a local test page and a scripted model in a separate Compose project.

The chat composer starts at two rows and grows as your message wraps. The line under it shows the Git branch
of the folder you opened Iris in and how full the conversation is, as a percentage of the length at which
Iris sums it up. `/rename` gives the conversation a name, and `/resume` lists the earlier ones, pinned first.

To use **OpenRouter**, run `bun run iris set openrouter OPENROUTER_API_KEY` and enter your key at the hidden prompt. Open `/model` in a conversation or **Settings → Model**, choose **openrouter**, and type part of a model name. **Tab** toggles **Free only** while keeping your search. Press **Enter** to use the highlighted chat model from the agent’s next run.

See the [CLI command reference](docs/cli.md) for scriptable agent settings, tools, models, documents, timers and provider accounts. Use `iris help <command>` in the terminal.

## Watch what the agents do

```sh
iris observer        # turns it on and opens the page
iris observer off    # turns it off
```

In the full screen, `w` on the list of agents does the same.

It opens a page on this machine (`http://127.0.0.1:4180/`) that shows the log live: what needs you, when each
agent was awake, every run with its commands, tool results and messages, what failed and why, the timers
still due. Search, pick a period, filter by kind, and click anything for its detail. **Personalizza** lets you
compose your own board: drag widgets by their handle, resize them from the corner, add them from the tray.
On a Mac, **Open Observer** in Iris's menu-bar menu starts it and opens the page.
The page only reads: it never writes to the log and sets no agent to work. `--days` (7 by default) says how far
back it reads.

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
  [`apps/remote/protocol.ts`](apps/remote/protocol.ts): write one for any device.

## Use Iris from an app

Import `createIris` from `iris/sdk` in a Bun project to use the same agents, tools, conversations and approvals as the CLI. Installation, examples and the full API are in the [SDK reference](docs/sdk.md).

## What to know

Press **n** in the agent list to create an agent. After choosing its profile, press **Enter** to select tools.
**Shell** and **Memory** start selected. Move with **↑/↓**, toggle with **Space**, and press **Enter** to create.
Memory includes recall, remember, revise, forget and shelve. You can also start with an empty selection.
From the command line, use `iris new scout "Review project notes" --tools read,search,memory` or `--tools none`.

For an existing agent, open **Settings → Assigned tools**. Toggle tools with **Space**, then press **Enter**
to save or **Esc** to discard your edits. The next run uses the saved selection.

To give an agent another folder to work in, open **Settings → Folder**, go to the folder and choose
**Work here**, or run `iris folder scout ~/work/other`. Its files are not moved.

Two extensions bring tools that only read, so they run without asking in every profile. Assign the ones an
agent needs, for example `iris tools scout add extension/git/git_status,extension/git/git_diff`;
`iris tools scout available` lists every ID.

- **Git** needs no setup. Its tools read the state, history and differences of a repository inside the
  agent's workspace. They never fetch, commit or switch branches.
- **Azure DevOps** reads code, pull requests, work items, pipelines, releases and the wiki. Run
  `bun run iris set azure-devops AZURE_DEVOPS_URL https://dev.azure.com/your-organization`, then
  `bun run iris set azure-devops AZURE_DEVOPS_TOKEN` and enter a personal access token at the hidden prompt.
  Create the token with Read scopes only: Code, Work Items, Build, Release, Test Management, Wiki, Project and Team.

- **Available today:** the terminal, an app of your own through `iris remote`, and Telegram. Other systems need an integration.
- **Permissions:** the built-in assistant starts with `full-access`. Agents you create start with `ask`, which requires approval for shell commands. In chat, **Shift+Tab** changes the profile for the next run. Each profile applies to the tools assigned to that agent.
- **Data:** Iris stores its files in `~/.iris` unless you set `IRIS_HOME`. A remote model provider can receive the task context Iris sends. Older installations are not migrated automatically.
- **What an agent is told:** each agent has three texts of its own, in `~/.iris/agents/<name>/`, and shares none with another. `memory/identity.md` says who it is. `rules.md` holds what you tell it to keep to: a new agent has none. `system.md` is its system text: until you write one, the agent follows the text Iris comes with; change it and only your text is used, empty it to go back. Edit them under **Settings** in the full screen and in the app, or with `iris identity`, `iris rules` and `iris system`.

To prepare a case on a configured forms portal, start a chat with
`/draft forms Prepare case R-418`. Iris shows the exact recipient, content and revision for approval.
The [SDK reference](docs/sdk.md#draft-assignments) describes connector setup and the portal API.

## How it works

A message, a timer, or an event from an integration can start a run. Iris reads the event from its **inbox**, uses **memory** and **permissions** to carry out the task, and returns a result or question through the **outbox**. **Timers** can bring it back later, as long as the computer running Iris stays available.

![How Iris runs: messages and timers enter the inbox, start a run, and produce results through the outbox](docs/runtime-loop.png)

[Architecture](docs/architecture.md) · [Extensions](docs/extensions.md) · [Known limitations](docs/limitations.md) · [Security](SECURITY.md) · [MIT license](LICENSE) · Created by Ordis Hysa.
