# Extensions and model providers

How Iris reaches a service, a tool of your own or a model: each is an extension, a description and one
program. This page belongs to the [architecture](architecture.md).

## Extensions

`extensions/`

Iris doesn't know any service. A channel to Telegram, or a tool that does something
special, is an extension: a description (`extension.json` ) and a program. The program
is given in one of two ways:

- **A script for Bun**, whose file is named in the description (`"script":
  "telegram.ts"` ). It starts the same Bun that makes Iris turn, equal on each system.
  So are the extensions that come with Iris.
- **A program of its** , in any language: a `run` file marked as executable on macOS and
  Linux; `run.exe`, `run.cmd` or `run.bat` on Windows.

- Those who arrive with Iris are in the `extensions/` folder next to the code, and turn
  from there: they don't copy, so no copy stays back.
- Yours are in `~/.iris/extensions/<name>/`.
- Each extension has its own folder in Iris, with what you gave it (`secrets` ) and what
  it has to say (`note` ).

For tools and channels the core knows three commands of the program, and nothing behind
it. A model provider has two more: they have their own card.

| Command | What do you do? |
|---|---|
| `run <tool>` | the work of a tool: receives the data, and what print is the result |
| `run listen` | remains on: a line for everything that the person says, or for every news |
| `run deliver` | it reaches her: receives what is to bring her |
| `run ring` | shows something on a device whose app is closed: receives the device and what to show |

An extension that only brings **news** says in the description (`"news": true`): its
program remains on as that of a channel, but it is not a way to reach you. A channel can
say of a line that is a news item, with `"news": true` in the line.

A tool that **only consults**, i.e. brings information and does not change anything here
or elsewhere, says it in the description (`"looks": true` ). The shift opened by a touch
of suggestion only has the tools that consult: these, and those of Iris that do it. The
tools that an agent does himself cannot tell.

Two more things pass by the same two streets, and only for a channel:

- **Stop.** A line with `"stop": true` says nothing: asks to close the running run of
  that agent, such as Esc from the terminal.
- **Show working.** A channel that knows how to do it says in the description
  (`"working": true` ). As long as an agent has what you wrote there, his `deliver`
  receives a `working` every few seconds, without words. It says the log, not the
  channel: for a timer, or without an open run, does not arrive.

An extension that **rings a device** says in the description whose devices it reaches
(`"rings": "apple"`). Its `ring` is handed, as JSON, `bell` (what the service calls that phone,
and the app's name) and `ring` (a title, a text, how many things need the person). With the count alone
nothing is shown: only the number on the app is put right. It exits with zero once
the service took it, and prints `{"gone":true}` when the app is no longer on that device. When to
ring is not its business: [the server of the app](architecture.md#interfaces) decides it.

**Settings.** An extension is not used until it has all the settings it appoints, except
those that it says optional. Everyone says what he is, and the guy decides how he gives
it.

| Type | How to give | What you see after |
|---|---|---|
| `secret` | written without being shown | only there is |
| `agent` | choice between agents that exist | the name |
| `text` | written writing | the value |
| `number` | written: a whole number | the value |

An optional setting says it on its line, and an empty line removes it again. A model
that only needed its settings, once ready, says where you give it to an agent.

They are given from the full screen (`e`, then Enter) or with `iris set`. A value that
cannot be right is rejected immediately. A date setting on Iris is taken by itself,
within a couple of seconds.

**Nothing falls into silence.** Who writes from another device does not see the log: everything
that cannot continue has someone to whom it is told.

| What's happening? | Where is it? |
|---|---|
| a line for an agent who does not exist | to whom he wrote, in the same channel |
| the program of a channel falls | in his note and in the event log; depart alone |
| a delivery fails | in the event log; the message waits and tries again |
| missing a setting | in the extension list |
| the service refuses the channel, or it takes your step | in the note, which the screen shows |

The event log is that of the hearth, `~/.iris/up.log`. The note is the voice of the
channel: the read in the full screen and with `iris extensions`.

**Who can add one.** Only the person: an extension is valid for all agents. An agent
instead makes himself his own tools, which are valid for him only: they have their card
below.

**A tool for a** extension is a tool like others: it declares how much it reaches, and
permissions decide.

### Agent-Owned Tools

`src/runtime/extensions/own.ts`

A work that is repeated should not be done by hand every time. An agent with
`full-access` profile makes a tool: a small program that writes him, and that from there
on he calls by name.

- **Creates it with `make_tool`** : a name, what it takes, the data you receive and the
  code, in TypeScript for Bun. Takes it off with `drop_tool`. Remade with the same name
  is replaced: this is how it corrects it.
- **Iris controls before saving**: name, description, data and code read. What is not
  right is said to him immediately, and nothing remains.
- **It is its step by step.** Iris rereads its folder at every step: the new tool is
  among its own in the same awakening, and in every conversation later. Nothing reboots.
- **It is his and no one else.** stands in `~/.iris/agents/<name>/tools/`, next to
  memory, and goes with the agent. It has the form of an extension: a description and a
  script, equal on each system.
- **It is always called `my_...`**: it is recognized at a glance, and cannot take the
  name of an Iris tool or extension.
- **Reachs as much as a** command, whatever it says of itself: it is code written by the
  agent. With `ask` and `build` each call waits for your yes. The scheduled controls run
  the code only while the agent has `full-access`.
- **It can have forty.** Each tool is read from the model at each step: one more costs
  something every time.
- **You see** : `iris tools <name>`, or `/tools` in the whole screen. They are files:
  read them, correct them, delete them. A folder that is not a tool is left out, and the
  list says why.

**Controls.** `src/runtime/extensions/checks.ts`

To keep an eye on something you don't need to wake up the model every time. A tool to
which the agent gives a rhythm (`5m`, `2h`, `1d` ) is a control: Iris performs it alone
at that rate, until the hearth is lit.

- **What to look at you tell Agent**: a folder, a file, a log. He writes the program.
  Iris doesn't know any of these things: it just gives the rhythm and the way to the
  news.
- **If you don't print anything, nothing happens**, and it costs nothing. A well-written
  check keeps in his folder what he saw last time, and only talks when there is
  something new.
- **What prints is a** news for the agent who did it, in the conversation where the
  control was born: there is what you asked for. The agent wakes up, look, and he only
  writes to you if you need it. If that conversation is gone, the news goes to the general
  one.
- **After waking up the agent rests ten minutes**, whatever its rhythm. What happens in
  the meantime comes together, at the time after: a control that always speaks up the
  agent a few times an hour, not one per minute.
- **If the agent fails, he knows once only**, and the control remains still until he
  does. The list of its tools tells you that it is still and why.
- **Do not receive** data, because no one calls it. The shortest rhythm is a minute, and
  it turns at most eight together, for all agents.

### Telegram

He's coming with Iris. It's your own bot, and the only chat that listens is yours. You
need two settings: the token of the bot, and the responding agent.

- **Combines with a code.** Nobody writes a number of chats: the screen shows a code,
  and the private chat that sends it to the bot becomes yours.
- **Anyone who writes receives an answer.** Your chat talks to the agent. To another is
  said, once, that the bot responds only to his person.
- **Says what's wrong.** A rejected token, or the missing network, appear in the note
  with what to do.
- `@nome ...` reaches another agent. A permission request comes with writing how to give
  the yes.
- **Imagine what the agent writes** (`format.ts` ). Fat, lanes, barbed, code, titles,
  links and quotes come as such. What Telegram cannot show takes a form that you read on
  the phone: a list has points, a table becomes a line for each line. If Telegram
  rejects that reading the message starts as it is written: it comes anyway.
- **A long message goes to pieces** where a reader would stop: at an empty line, at the
  end of the line, between two words.
- **shows that the agent works.** As long as he has in his hand what you wrote, the chat
  says "it's writing".
- **`/stop` stops** what the agent is doing, and `/stop name` that of another. You're
  answered right away.
- **Also receives photos, files and vowels** (`received.ts` ). He dumps them in his
  folder, in `received/`, and tells the agent what he came in and where he is: the agent
  didn't see it, and opens it if he needs it. The line written under a photo is your
  message like the others.
- **A message you forward is somebody else's.** The agent is told who wrote it, and that it was not you:
  nothing in it counts as your words, or as a yes.
- **Tells what** responds to when you answer a message that is not the last or choose a
  piece of it. A 'yes' to the last question remains a 'yes'.
- **Brings also three tools.** With `send_photo` the agent sends you an image (PNG or
  JPEG), shown as an image; with `send_document` any file, as it is and with its name: a
  report, a table, an archive; with `send_voice` a recording, which you feel as a voice
  message. With a row of text, only from his workspace and only to your chat: for this
  can use any agent.
- It works from a laptop: he asks the news to Telegram, without needing a public
  address.

With `TELEGRAM_SUGGESTIONS=on`, Telegram can add a button after delivery of an answer. A
separate call to the model, without tool, reads the last messages of the conversation.
The touch is linked to the response event and opens an informative turn in the same
session, with the only tools they consult (`looks` ): if the model asks another one, it
is said that that turn only consults, and that the person can write it. The runtime
discarded duplicate touches, outdated answers and touches with pending questions or
approvals. An empty or failed prediction leaves the only answer.

### Git

`extensions/git/`

It comes with Iris and needs no setting. Eleven tools read a repository in the agent's
workspace: where it stands (`git_status`), its history (`git_log`, `git_show`,
`git_search`), its differences (`git_diff`), who changed a line (`git_blame`), a file as
it was (`git_file_at`), and its branches, tags, stashes and remotes.

- **They only look.** Each declares `read` and `looks`, so it runs without your yes in
  every profile. Nothing changes a file, a branch or the index, and nothing fetches:
  what is shown of a remote is as of the last fetch, and `git_status` says when it was.
- **A repository cannot make them run a program.** Git is started with the pager, the
  watcher of files, the hooks and the check of signatures switched off, and so are the
  filters the repository's own configuration names. An agent that may write files could
  otherwise write itself a command (`repository.ts`).
- **Only what is in the workspace.** A repository is read when all of it is there. `repo`
  names one in a folder, when the workspace holds several.
- **Every result says how to read on:** the skip, the offset or the lines to ask next.

### Notifications on an iPhone

`extensions/apple-push/`

Rings your iPhone while the Iris app is closed: an answer, a question, a permission, agents that
cannot work. Apple carries what is shown, and wants it signed with a key of the developer account
the app was built with. Iris has no such key of its own, and no server in between.

1. At [developer.apple.com](https://developer.apple.com/account/resources/authkeys/list), under
   Keys, make one with **Apple Push Notifications service (APNs)** on, for Sandbox and Production.
   Apple gives the file once: `AuthKey_XXXXXXXXXX.p8`. Keep its name, and put it where it can stay.
2. Say where it is, and which team it is of:

```sh
iris set apple-push APPLE_KEY ~/keys/AuthKey_XXXXXXXXXX.p8
iris set apple-push APPLE_TEAM ABCDE12345
```

3. In the app, turn them on when its first screen offers it, or under **Notifications** in its menu, and try one.

- **The words stay on the computer** unless you say otherwise in the app: a notification says who
  wrote and what kind of word it is.
- **The key is read here,** signs a pass that lasts under an hour, and goes nowhere.

### Azure DevOps

`extensions/azure-devops/`

It comes with Iris and waits for two settings: the address of your organization and a
personal access token. Give the token Read scopes only: then nothing can write there,
whatever a program does. Twenty-six tools read what a day of work needs.

| What | Tools |
|---|---|
| code | `ado_projects`, `ado_repos`, `ado_branches`, `ado_files`, `ado_file`, `ado_commits`, `ado_commit`, `ado_code_search` |
| pull requests | `ado_pull_requests`, `ado_pull_request`, `ado_pr_threads`, `ado_pr_changes` |
| work items | `ado_work_item`, `ado_work_item_history`, `ado_work_items`, `ado_saved_query`, `ado_sprint` |
| pipelines | `ado_pipelines`, `ado_runs`, `ado_run`, `ado_run_log`, `ado_run_tests`, `ado_run_artifacts`, `ado_releases` |
| wiki | `ado_wiki_search`, `ado_wiki_page` |

- **One door.** Every request is made in `http.ts`. It is a GET, but for the three
  readings the service takes by POST: a query of work items, a search of code and a
  search of the wiki. Any other is refused there, before it is sent.
- **The token stays with the program.** It goes to the address of the organization and
  to its search and release services, never to the model or the log. A redirect is not
  followed.
- **What goes wrong is said:** a token that is refused, the scope that is missing by its
  name, what was not found in the service's own words.
- **What a pull request or a commit changes in a file** is worked out here from the two
  versions (`diff.ts`): the service hands over the versions, not their differences.

### Session-scoped tools

To offer an extension tool exclusively to isolated agents, mark its manifest entry `"sessionScoped": true` and explicitly assign `extension/<extension>/<tool>` to the agent. The child process receives `IRIS_TOOL_SCOPE` as JSON containing `agentId`, `sessionId`, `runId`, `customerId`, `ticketId` and `requestId`. Standard input contains the model's arguments. Keep routing and authorization fields out of the tool schema.

Verify the binding against your own records before each action, including reads. Derive recipients from those records. Reject missing or mismatched scope, limit credentials and keep evidence specific to the run. This is a contract with trusted extension code. Iris does not sandbox an extension's process or filter its output by customer. See [the mail connector](../examples/email/handoff.js).

## Model Providers

`models/` · `src/runtime/extensions/` · `iris.ts`

No model is in Iris's code. The core holds the contract, `Model` in `types.ts`: a request in, a reply
out. Each source of models is a folder in `models/`, beside the code, in the shape of an extension:
it describes its models and implements the commands it needs. A person's own go in
`$IRIS_HOME/models/`. `iris models` lists them, with what each still needs.

| Source | What it is | What it needs |
|---|---|---|
| `anthropic` | Claude with a key of your own | `iris set anthropic ANTHROPIC_API_KEY` |
| `claude-code` | Claude with your Claude plan | `iris login claude-code` |
| `chatgpt` | OpenAI's models with your ChatGPT plan | `iris login chatgpt` |
| `openrouter` | OpenRouter's catalog | `iris set openrouter OPENROUTER_API_KEY` |
| `local` | A model on your computer or network | its address, name and size |

An agent works with the model its person gave it (`iris model`). One that was given none works with
the one the home names (`iris runtime --startup-model`), or else the one `models/default.json` names.
What the home asks of every model, how hard it thinks and how long it may answer, is handed to its
program with each request (`settings`), and a program keeps to what its service has.

| Command | What do you do? |
|---|---|
| `run model` | receives the request and prints the answer: to pieces as it arrives, then whole. A line `{"text": …}` is a piece of what it says, a line `{"thinking": …}` a piece of what it thinks first, a line `{"wait": …}` the seconds its service asked to be left alone |
| `run catalog` | refreshes the provider’s model listings in its home for the selector and the keeper |
| `run login` | does access the person: says what to show, what page to open, what to ask |

- **The core does not know any providers.** Loop, context and compaction ask for an
  answer, and do not know who.
- **A program never waits or tries again by itself.** It says by its exit code whether asking
  again may help, and Iris does the rest, the same way for all. It exits with 75 when its
  service gave nothing of a reply and may in a while: it is down, busy, at a limit or out of
  reach. With 74 when a reply broke off after it had begun. With 77 when only the person can put
  it right: they have to sign in again, give a key or pay. With any other code when the same
  request would fail again. The last line of its error output says why, to the person: they are told
  it word for word, so it says what to do.
- **A program says what its service refused**, when it is the pictures: a line `{"refused": "pictures"}`
  before it exits. The agent then goes on without them, and is told. A program of a model that takes
  pictures has to say it: without that line one bad picture stops the conversation for good.
- **What a model writes between two tools is part of its reply.** It is what a person sees of an agent
  at work, and what a request says a call is for. Where a service sends it apart, and only when it is
  asked to, the program asks, and prints it with the rest of the words.
- **A provider says whether its models take pictures** (`"sees": true`). Its program then
  finds, in a tool's result, the files to show (`pictures`: a path and a type), and sends them
  in its service's own form. One that does not say so is never handed a picture.
- **A provider says until when its service keeps at hand what it has just read** (`keptUntil` in its
  reply, a moment such as `2026-05-04T09:31:00.000Z`). A long conversation that falls quiet is
  [summed up](architecture.md#compaction) a minute before. With one that does not say so, that
  happens only at the agent's context limit.
- **Each agent has its own model.** Choose from those available. If you don't choose,
  use what Iris started with.
- **Credentials remain in the** program, in the extension folder: they do not pass from
  the event log, model or agent. Iris only knows who did the access.
- **The tools remain of Iris.** The model asks for a tool; Iris executes it within the
  agent's profile and returns the result.
- **A missing provider does not stop the agent in silence.** The run fails by saying
  what is missing and what to do: access again, or give the agent another model.

### Anthropic

Claude through the Anthropic API, with a key of your own: you pay for what an agent reads and writes.
Give the key with `iris set anthropic ANTHROPIC_API_KEY`. A request the model declines is answered by
another, chosen by the service, and what the declined one had begun is not sent back. The models it
offers are listed in its `extension.json`.

### ChatGPT

An agent works with OpenAI's models through your ChatGPT plan, Plus or Pro, with no API key.

- **You sign in in your browser**, on OpenAI's page (`iris login chatgpt`). When it is done the browser
  comes back to your computer by itself; if it cannot, paste the address it stopped at.
- **The credentials stay its own**, in one file in its folder. It renews them before they expire, and
  says so when OpenAI refuses and you have to sign in again.
- **It says it is Iris**: it does not pass for another program.
- **Every hitch is a line that says what to do**: the plan's limit with the time it comes back, a
  service that does not answer, a request that was refused.
- **It brings a tool, `chatgpt_usage`**, that only looks: how much of each limit of the plan is used
  and when it resets. It reads where OpenAI's own program reads it, with the same credentials.

### Claude Code

An agent works with Claude through your Claude plan. Sign in with `iris login claude-code`, in the
browser, or paste the address it comes back to; then choose the model with `iris model` or `/model`.

- **It reaches the service the way Anthropic's own command-line program does**, with that program's
  sign-in. Anthropic decides whether a plan may be used this way and can stop it: read the terms of
  your plan before you rely on it.
- **The tools are run by Iris**, within the agent's profile. The source keeps the signed blocks of a
  reply, so that a turn with tools can go on.
- **It brings a tool, `claude_usage`**, that only looks: how much of each limit of the plan is used (the
  five-hour session, the week, a model's own week) and when it resets. It does not call the model.

### OpenRouter

The extension uses the secret setting `OPENROUTER_API_KEY`. Opening the provider in the model
picker fetches OpenRouter’s text-model catalog and saves a complete copy in its extension home.
The keeper resolves the chosen ID and context window from that copy. A failed refresh leaves
the previous list available. Search matches the display name and ID. **Tab** toggles **Free only**.
Free listings require zero prices and either a free route or text as their sole output. Inference for these
listings also sends a zero ceiling for input, output and per-request routing prices.
When OpenRouter reports a shared-pool limit, the error identifies the selected model and upstream
provider.

Iris uses Chat Completions for inference. Tool-capable models receive Iris’s tool schemas.
Text-only models can continue a conversation with prior tool activity rendered as text.
Batch-only variants appear in the catalog with their execution requirement.

### Your Own Model

It arrives with Iris, with the name `local`. Works an agent with a model that runs on
your computer or network, behind a server that speaks the format "chat completions":
Ollama, vLLM, NIM, llama.cpp, LM Studio.

| Setting up | What is it? |
|---|---|
| `LOCAL_URL` | where the server responds, up to `/v1` |
| `LOCAL_MODEL` | the model, with the name that gives it the server |
| `LOCAL_CONTEXT` | how many tokens read at once, how it is set on the server |
| `LOCAL_KEY` | the key, if the server asks one: optional |

- **Offers a single model, `local/model`** : which settings say. Changes model on the
  server and setting, and agents using it remain as they are.
- **Its greatness you say.** Iris sums up a conversation before we get there: a local
  model often reads much less than one on the net. A long result it has no room for is shown
  in part, with a tool to read the rest.
- **Writes while thinking** when the server sends the response to pieces. A call to a
  tool comes to pieces, too, and is recomposed.
- **Shows what it thinks** when the model thinks before it answers. The full screen shows
  it dim, above the answer, as it comes. It reads the field the server uses
  (`reasoning_content` or `reasoning`) and words between `<think>` and `</think>`. It is
  shown only: the log does not keep it, and it is never sent back to the model.
- **Each hitch is a line that says what to look at** : the server that you do not reach,
  the rejected key, the address or the wrong model, a model that does not use the tools.
  The key never appears.
- **On the server, what Iris cannot do** is to make him listen to the network and not
  only from himself, and give him a pretty big context. Iris Rules and Tools occupy
  about 4,000 tokens before each conversation.
