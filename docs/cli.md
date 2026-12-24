# Iris command reference

Run `iris` in a terminal to open the interactive app. Use `iris help COMMAND` or `iris COMMAND --help` for one command. Arguments in angle brackets are required, square brackets mark optional arguments, and a vertical bar separates alternatives. Quote arguments containing spaces.

Use `--home DIR` or `IRIS_HOME` to select the data folder for commands that work with Iris data. Help and macOS app commands are independent of that folder. The default is `~/.iris`. Each home has its own agents, accounts and keeper. Unknown options, unused arguments and conflicting actions exit with an error. Use `--` before a positional argument that starts with a dash.

## help

`iris help [command]` · `iris [command] --help` · `iris -h`

Print the command reference or one section. Running `iris` without a terminal prints the reference.

## new

`iris new <name> "<mission>" [--workspace DIR] [--profile PROFILE] [--tools IDS]`

Create an agent. The workspace defaults to the current directory. The initial profile is `ask`, and the assigned tools default to `shell,memory`. Use comma-separated IDs or `none`. Short options are `-w` and `-p`. The built-in assistant is created separately with its own workspace and the `full-access` profile.

## agents

`iris agents`

List agents, missions, workspaces, profiles, model overrides and pending questions.

## settings

`iris settings <agent>`

Print the agent configuration as JSON, including its effective model, summarization threshold, allowed context range and tool assignments. A stored `toolAssignments` value of `null` identifies an older agent that follows the entire available catalog.

## profile

`iris profile <agent> [ask|build|full-access]`

Read or change the permission profile. `ask` requires approval for writes and shell commands, `build` for shell commands, and `full-access` uses the permissions of the Iris process. The profile applies to the tools assigned to the agent.

## folder

`iris folder <agent> [FOLDER]`

Read or change the folder the agent works in: where its tools read and write files and run commands. The folder must already exist. The change counts from the agent's next message, and no file is moved: copy what it needs into the new folder yourself. Its memory, conversations and settings stay as they are.

## tools

`iris tools <agent> [personal|assigned|available|catalog]`

`iris tools <agent> add|remove|set <ids>`

`iris tools <agent> --tools <ids>`

`iris tools <agent> drop <personal-tool-name>`

The default view lists tools the agent created. `assigned` prints selected IDs as JSON. `available` lists assignable IDs with descriptions. `catalog` shows the agent’s effective tool definitions and access. Extension IDs include their origin. `add` and `remove` change only the named IDs. `set` and `--tools` replace the entire selection atomically. Use `none` to revoke all tools. A change applies on the next run, including a run answering a pending approval. `drop` deletes a personal tool definition and stops its scheduled check. To revoke access without deleting its files, remove the `personal` assignment to disable this agent’s personal tools as a group.

```sh
iris tools scout add read,search
iris tools scout remove shell
iris tools scout assigned
iris tools scout set none
```

## model

`iris model <agent> [qualified-model-name]`

`iris model <agent> [--provider NAME] [--free] [--search TEXT] [--all]`

List usable models and the current selection, or assign one by its exact name. Selecting the startup model clears the agent override. Combine provider, free-price and case-insensitive text filters to browse the catalog. `--all` includes unavailable entries with their reason. Only usable entries can be assigned. Catalog lookups refresh configured providers and fall back to their cached entries on failure.

```sh
iris model scout --provider openrouter --free
iris model scout openrouter/openrouter/free
```

## context

`iris context <agent> [tokens]`

Read or change the conversation summarization threshold. Counts such as `80000`, `80,000` and `80k` are accepted. The command reports the range for the current model. A conversation that has gained at least a third of the threshold, and 20,000 tokens, is also summed up when it falls quiet, a minute before its model's service lets go of what it has read: after about four minutes with an Anthropic key, an hour with a Claude plan, never with the other providers. Raise the threshold to keep more of it word for word.

## identity

`iris identity <agent> [--file PATH|-]`

Print the complete agent identity as raw Markdown. Supply a file or pipe Markdown using `--file -` to replace it. To remove a passage, edit the document and write it back. An empty file explicitly clears the document.

## rules

`iris rules <agent> [--file PATH|-]`

Read or replace the agent’s own `rules.md`: what you tell this agent to keep to. No other agent reads it, and a new agent has none. Pipes preserve newlines.

## system

`iris system <agent> [--file PATH|-]`

Read or replace the agent’s own `system.md`, its system prompt. An agent you wrote none for shows the text Iris comes with, and follows it. Your text is used whole from the next run, with `{{name}}`, `{{identity}}` and `{{authority}}` filled in where you kept them. An empty file restores the text Iris comes with.

## workspace

`iris workspace <agent> [--file PATH|-]`

Read or replace the conventions of the agent’s workspace: its `AGENTS.md`, or its `CLAUDE.md` when it has only that one. Agents sharing that workspace see the same rules. The file must be regular text of at most 64 KiB. The command refuses symbolic links. Document writes check for concurrent edits made while the input is being read.

## instruct

`iris instruct <agent> "<rule>"`

Append one rule to the named agent’s rules. Use `rules` for whole-document editing.

## memory

`iris memory <agent>`

Print the memory folder, notes about the person and their work, and any indexed topics or tracked tasks. Use `iris identity` to read the separate identity document.

## runtime

`iris runtime [--startup-model NAME] [--effort LEVEL] [--max-tokens N] [--window N] [--reset]`

Read stored and effective defaults as JSON. Set what this Iris home asks of its models. `--startup-model` names the model an agent with none of its own works with, as `iris models` lists it; a name with no source before it is of the default's own source. Effort levels are `low`, `medium`, `high`, `xhigh` and `max`. `--max-tokens` limits reply tokens and `--window` specifies the model’s context window. Use `iris context` for an individual agent’s summarization threshold. `--reset` clears stored overrides before applying any values supplied with it. The keeper reads these settings for subsequent runs. `IRIS_MODEL` supplies a fallback model if the home has no stored model. Extension providers use their own settings.

The Claude Code provider forwards an explicit `--effort` for Sonnet 5.5 and Opus 5.5. With no stored effort, the provider chooses its default. To try medium effort in a benchmark home, run

```sh
iris runtime --startup-model claude-code/claude-sonnet-5-5 --effort medium
```

This setting persists across runs in that home. Check the current values with `iris runtime`. The optional `--max-tokens` limits each model response. A run can make many requests, so track cumulative usage separately.

## extensions

`iris extensions`

List installed extensions (the sources of models are under `iris models`), their configuration keys, sign-in state and setup requirements. Secrets are masked. Bundled keys are listed below.

| Extension | Configuration |
| --- | --- |
| azure-devops | `AZURE_DEVOPS_URL`, `AZURE_DEVOPS_TOKEN`, optional `AZURE_DEVOPS_PROJECT`, `AZURE_DEVOPS_TEAM` |
| git | None |
| telegram | `TELEGRAM_AGENT`, `TELEGRAM_TOKEN`, optional `TELEGRAM_SUGGESTIONS` (`on` or `off`) |

`git` and `azure-devops` bring tools that only read. Give `AZURE_DEVOPS_TOKEN` a personal access token with Read scopes only: Code, Work Items, Build, Release, Test Management, Wiki, Project and Team. Their tools are assigned to an agent like any other, by IDs such as `extension/git/git_status`: see `iris tools`.

## models

`iris models`

List the sources of models, which are in `models/` beside Iris's code and in the home: whether each is ready, the models it brings, and what it still needs. Give a key with `iris set`, sign in with `iris login`.

| Source | Configuration |
| --- | --- |
| anthropic | `ANTHROPIC_API_KEY` |
| chatgpt, claude-code | Browser sign-in with `iris login` |
| local | `LOCAL_URL`, `LOCAL_MODEL`, `LOCAL_CONTEXT`, optional `LOCAL_KEY` |
| openrouter | `OPENROUTER_API_KEY` |

## set

`iris set <extension> <key> [value]`

Set a declared extension setting. Omit the value to use a prompt or stdin. Secrets use a hidden terminal prompt. To avoid shell history and process listings, provide secrets through the prompt or a pipe. An empty value clears an optional setting.

## unset

`iris unset <extension> <key>`

Remove one stored setting, including a required value such as an API key. An extension missing a required value becomes unavailable until it is configured again.

## login

`iris login <extension>`

Start the provider’s sign-in flow. The provider can open a browser and ask for a redirect URL or code. Credentials belong to this Iris home.

## logout

`iris logout <extension>`

Remove the local sign-in and stored OAuth credentials for an extension or a source of models supporting logout, such as `chatgpt` and `claude-code`. Provider-side account sessions are managed by the provider. For an API-key connection use `iris unset`.

## chat

`iris chat <agent> [--continue|-c | --session ID]`

Start a terminal conversation or read messages from stdin. `--continue` uses the latest run’s session. `--session` addresses an existing conversation of this agent. With neither option, a pending question takes precedence over starting a new conversation. A line typed while the agent works is sent when it has finished. Ctrl-C stops the run and Ctrl-D leaves.

## send

`iris send <agent> "<message>" [--continue|-c | --session ID] [--request-id KEY]`

Send one message, wait for the run and print the answer. Session selection follows `chat`. Sent while the agent is at work, the message is answered between two steps. In the conversation of that work, the command then follows it to its end. A run that ends in error gives a nonzero exit status.

A repeated `--request-id` delivers the same message once within the selected session. Without
`--session`, the key selects a stable thread. Use `/draft CONNECTOR assignment` to start a scoped
draft. Use the question's `/approve ID` or `/deny ID` in that thread to decide.

## sessions

`iris sessions <agent>`

`iris sessions <agent> --delete ID --yes`

List conversation IDs as JSON, including conversations with scheduled timers. Deletion removes that agent’s conversation history. Its memories survive. `-y` is the short form of `--yes`.

## log

`iris log <agent> [--session ID] [--ids | --since WHEN]`

Read the latest conversation’s events, or choose an existing session. `--ids` prints one JSON record per event, with its ID, sequence, kind, type and time. A monitor uses an incoming message event as its request. `--since` shows messages across conversations unless a session is selected. Examples include `90m`, `2h`, `3d`, `today`, `yesterday` and an ISO date.

## timer

`iris timer <agent> "<when>" "<task>" [--title "<name>"] [--session ID]`

`iris timer <agent> "<recurrence>" "<task>" --session ID --request EVENT --source RESOURCE --until DEADLINE [--replaces ID]`

Schedule a one-time or recurring wake-up. Examples of timing include `in 30m`, `at 09:00`, `every 2h` and `every monday at 09:00`. With no session, the timer joins the agent’s general conversation, or the one kept for your first words when you never wrote to it. A title is what the calendar of the iPhone app calls it, in at most 60 characters. Without one, the first words of the task are used.

A bounded monitor needs a recurring schedule, a source identifying the resource and item, and a deadline such as `2027-01-31` or `friday at 17:00`. Use the ID of the person’s actual request from `iris log <agent> --session ID --ids`. A date without a time includes that entire local day. Use `--replaces` when changing the agreed term of an existing monitor for that source.

## timers

`iris timers <agent> [--session ID | --status ID | --cancel ID]`

`iris timers <agent> --edit ID [--when "<schedule>"] [--text "<task>"] [--title "<name>"]`

List timers, inspect a timer or monitor, cancel it, or edit it in place. An edit needs a schedule, a text or a title. The ID and conversation survive. Monitors and assignment checks keep their agreed task and enforce their scheduling constraints.

## notify

`iris notify <agent> "<news>" [--from NAME]`

Queue news from a script and return immediately. `--from` names the source. The agent wakes in the background.

## up

`iris up`

Run the keeper in the foreground. Ctrl-C stops it. Normal interactive use, messaging, scheduling and setting an extension can start the keeper in the background. When the macOS app manages it, use the app’s Start control.

## down

`iris down`

Stop the keeper for this home and leave it resting. A subsequent use that needs it will wake it again.

## observer

`iris observer [on|off|status] [--days N]`

Turn on the observer, the page that shows what the agents did and are doing, and open it in the browser. It stays on in the background when the terminal closes. `off` turns it off, whoever started it, and `status` says whether it is on and where. `--days` sets how many days of the log it shows, from 1 to 60, seven by default.

## remote

`iris remote [on|off|status|allow|forget NAME]`

Let an app on another device reach your agents over the local network or a private VPN such as Tailscale. `on`, the default, turns the service on, wakes the keeper and prints the addresses it answers at. It stays on until `off`. The first time a device connects, this computer asks you on its screen whether to let it in. `allow` lets in the next device that asks within two minutes, for a computer with no screen. `status` says whether the service answers, at which addresses, with the one that works from any network marked, and which devices were let in. `forget` shuts out the devices with that name.

## status

`iris status`

Print keeper, minder and resting state as JSON. `stopped` lists the agents that cannot work now: since when, why, when they go on if that is known, and `yours` when it is for you to put right.

## delete

`iris delete <agent> [--yes|-y]`

Delete an agent, its conversations and its memories. Its workspace survives. In a terminal Iris asks for confirmation. Scripts must pass `--yes`.

## macos

`iris macos login [on|off]`

`iris macos permissions [accessibility|screen|system-events|chrome]`

Read or change the installed menu-bar app’s Open at Login setting. Read privacy access or request a named permission from macOS under Iris.app’s identity. macOS handles the approval. These are app-wide settings. The default bundle is `~/Applications/Iris.app`. Set `IRIS_APP` to a different bundle or build it with `sh apps/macos/build.sh`.

## Interactive chat commands

Enter these in the full-screen chat. Arguments containing spaces can be typed directly in the composer.

| Command | Arguments | Action |
| --- | --- | --- |
| `/new` | | Start a new conversation with this agent. |
| `/resume` | | Reopen a previous conversation. In the list, Tab pins one to the top or unpins it, and Ctrl-R renames it. |
| `/rename` | `[title]` | Name this conversation. Without a title, its name is removed. |
| `/clear` | | Delete this conversation and start a new one. |
| `/memory` | | Show the agent’s memory and its location. |
| `/instruct` | `<text>` | Append a rule to this agent’s rules. |
| `/instructions` | | Open this agent’s rules as a table, with the conventions of its workspace: add, edit or delete a rule. |
| `/tools` | | Inspect tool access, tool calls and personal tools. |
| `/profile` | `[name]` | Choose or set a permission profile. |
| `/model` | `[name]` | Browse models or select one by name. |
| `/context` | `[tokens]` | Choose or set the summarization threshold. |
| `/settings` | | Open the agent and workspace settings. |
| `/timer` | `[when, task]` | Open the scheduling panel or schedule the given task. |
| `/timers` | `[id]` or `cancel <id>` | Open the timer list, inspect a timer or cancel it. |
| `/log` | | Show events for the current conversation. |
| `/draft` | `CONNECTOR assignment` | Restrict this conversation to the connector and review submission. |
| `/agents` | | Return to the agents list. |
| `/help` | | Show commands and keyboard shortcuts. |
| `/quit` | | Leave the interface. |
