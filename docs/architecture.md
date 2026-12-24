# Iris Architecture

Iris is an always-on agent. It is not a program that works continuously: its identity persists, and it works when needed. It sleeps until an event wakes it, completes a run, records what happened, and goes back to sleep.

**How to read this page.** The first five sections explain the design in a few minutes. Then each module has a short reference explaining what it does and how it works. The final sections cover current status and how to keep these docs accurate. Extensions and model providers are in [extensions.md](extensions.md), and what does not work yet in [limitations.md](limitations.md).

## 1. How It Runs

The diagram shows the Iris runtime (`src/runtime/`). The terminal and macOS clients live in `apps/`; bundled providers and channels live in `extensions/`. The runtime does not import the client apps.

The optional Docker image runs the Linux keeper and BrowserOS Neo in one container.
Its browser extension calls Neo over loopback. The two processes have separate users and data volumes.
The entrypoint waits for the browser to be ready before starting the keeper and stops both on shutdown.
See the [Docker setup](../README.md#run-iris-with-browseros-neo-in-docker).

![How Iris runs](runtime-loop.png)

Everything that happens to an agent is an entry in the same event log.

1. A person writes through a channel, a timer expires, or a program reports news. It becomes an incoming event.
2. The cycle wakes the agent with the pending events and starts a run.
3. During the run, the loop lets the model use tools until it finishes or has a question. Every step is written to the event log.
4. The agent's response goes out through a channel, and the agent goes back to sleep.
5. The person's reply arrives as a new event, starting the cycle again.

An agent speaks from a run, and a run needs its model. When the model cannot answer, Iris says so itself
([Notices](#notices)), and says when the work goes on.

The five primitives are shown in brick red; the rest of the core is gray.

## 2. The Five Primitives

An always-on agent uses the same model and tool loop as other agents. Five components around the loop let it stay available.

| Primitive | Purpose | Location |
|---|---|---|
| **inbox** | Holds incoming events from any source until a run handles them | `inbox/` |
| **timers** | Schedules reminders and checks, with an optional deadline | `timers/` |
| **memory** | Keeps information that should persist across conversations | `memory/` |
| **permissions** | Determines whether each action runs automatically, needs approval, or is blocked | `permissions/` |
| **outbox** | Delivers the agent's messages and questions to the person | `outbox/` |

The diagrams reserve brick red for these five primitives.

## 3. Terminology

| Term | Meaning |
|---|---|
| **Agent** | A persistent identity with a name, mission, and workspace |
| **Event** | An event-log entry: something arriving, a step in a run, or something going out |
| **Run** | One wake-up: pick up pending events, do the work, and finish |
| **Session** | A conversation, made up of the events in one thread of work; an agent can have many |
| **Notice** | What Iris itself tells the person when an agent cannot: that agents are stopped, or that something is set aside |
| **General conversation** | The first conversation in which you wrote to the agent; events without a conversation go here |
| **Profile** | What the agent may do: `ask`, `build`, or `full-access` |
| **Instructions** | Each agent has its own identity, rules and system text. Individual workspaces can have their own conventions. |
| **Assistant** | The agent each Iris home receives once: `iris`, ready to help with whatever you need |
| **Channel** | A connection between the person and the agent, such as the terminal or Telegram |
| **News** | Information a program reports to an agent; it is not a message from the person, and no one is waiting for an answer |
| **Extension** | An extra channel or tool outside the core, defined by a manifest and a program |
| **Agent-owned tool** | A small program an agent wrote for its own use |
| **Check** | An agent-owned tool that runs on a schedule, without a model. Its output becomes news. |
| **Hearth** | The background process that keeps the agents running |

## 4. The Five Rules

1. **The event log is the only source of truth.** Nothing important lives only in process memory. You can stop the process at any time; the next wake-up resumes from where it left off.
2. **One run at a time per agent.** Events that arrive during a run wait in the inbox. When the person writes, the run ends between two steps, they are answered, and the work goes on.
3. **A run never waits.** A question, approval request, or long-running assignment ends the run. The response returns later as an event.
4. **Modules do not know about each other.** `iris.ts` assembles them, `cycle.ts` makes them work together, and the interfaces only communicate through channels.
5. **Nothing gets lost silently.** When incoming work cannot proceed or an agent's response cannot be delivered, the failure is reported to the sender, in the event log, and where the person is looking. An agent whose model does not answer cannot say so: [Iris says it](#notices). Invalid values are rejected when supplied, not discovered later.

## 5. The Modules

A module is called a block in the code. Here is how the blocks fit together:

- Each runtime module is a folder in `src/runtime/`, with `index.ts` as its only entry point.
- Each module depends only on `types.ts`, never on another module.
- Only `log/` accesses the database. `log/watch.ts` is its window for an observer: a connection that refuses every write.
- `iris.ts` is the only file that knows every module; it creates and connects them.
- Interfaces use only `iris.ts` and talk to agents through a channel. The observer is the exception:
  it talks to no agent, and reads the log through `log/watch.ts` alone.
- Service-specific channels and tools belong in extensions, not in the core.

**The runtime**

| Module | Purpose | Status |
|---|---|---|
| `types.ts` | Shared terminology and module contracts | Implemented |
| `log/` | The event log: sole storage for agents, events, and runs | Implemented |
| `cycle.ts` | Wakes agents, runs work, lets them sleep, and resumes after interruptions | Implemented |
| `loop/` | Runs the model and tools until the agent finishes or asks a question; compacts long conversations | Implemented |
| `context/` | Builds model context from the event log, starting at the last summary | Implemented |
| `models/` | Iris's default Claude model and a scripted model for examples | Implemented |
| `tools/` | What the agent does in its workspace: read, write, and run commands | Implemented |
| `channels/` | Channel adapters for the terminal and extension programs | Implemented |
| `extensions/` | Finds and runs external tools, channels, model providers, and agent-owned tools | Implemented |
| `notices/` | What Iris itself tells the person: that agents cannot work and why, that they work again, that something is set aside | Implemented |
| `hearth.ts` | Fires timers, wakes agents with pending work, listens on channels, and runs checks | Implemented |
| `place.ts` | Tracks which process owns the hearth, whether it is alive, and how to ask it to exit | Implemented |
| `host.ts` | Centralizes platform differences across macOS, Linux, and Windows | Implemented |
| `assistant.ts` | The assistant each Iris home receives once | Implemented |
| `iris.ts` | Assembles the modules | Implemented |

**The five primitives**

| Module | Purpose | Status |
|---|---|---|
| `inbox/` | Incoming events waiting to be handled | Implemented |
| `timers/` | Reminders and schedules | Implemented |
| `memory/` | Each agent's identity, rules and system text, workspace conventions, and memory across conversations: two short files always shown, topics read on demand, one search | Implemented; nothing tidies the topics |
| `permissions/` | Allows, blocks, or pauses each tool call for approval | Implemented: four profiles |
| `outbox/` | Agent messages and questions | Implemented |

**Interfaces and components outside the core**

| Module | Purpose | Status |
|---|---|---|
| `sdk/` | Typed application interface for the agent runtime, conversations and keeper | Implemented for Bun |
| `apps/terminal/cli/` | Command-line interface, event-log display, and background hearth startup | Implemented |
| `apps/terminal/tui/` | Full-screen interface for agents, conversations, and extensions | Implemented |
| `apps/observer/` | Read-only views of the local event log for individual runs and activity across agents | Implemented · [Lens and Board](guide.md#watch-what-the-agents-do) |
| `apps/remote/` | Server on the local network for an app on another device, started by the keeper when the person turns it on | Implemented; tried on macOS |
| `apps/macos/` | Mac menu bar app: keeps the hearth running so its macOS permissions apply to Iris | Implemented; manually tested |
| `extensions/telegram/` | Bundled Telegram channel, outside `src/` | Implemented; tested with a real bot |
| `models/anthropic/` | Claude with a key of the person's own, through the Anthropic API | Implemented; checked against a stand-in service |
| `models/claude-code/` | Claude with the person's Claude plan, and how much of the plan is used | Implemented; in use with a real account |
| `models/chatgpt/` | OpenAI's models with the person's ChatGPT plan, and how much of the plan is used | Implemented; in use with a real account |
| `models/openrouter/` | OpenRouter chat models, a searchable live catalog and a free-price filter | Implemented |
| `models/local/` | Bundled support for a model on your computer or network, outside `src/` | Implemented; tested with a mock server |
| `extensions/git/` | Bundled Git tools that only look: the state, history and differences of a repository in the workspace | Implemented; checked on repositories made for it |
| `extensions/azure-devops/` | Bundled Azure DevOps tools that only look: code, pull requests, work items and pipelines | Checked against a stand-in service, not a real organization |

**Verification.** Run `bun run typecheck` for the TypeScript sources. Verify changes to the CLI or bundled extensions in a disposable data directory. Build and check the macOS app separately.

## 6. Module Reference

### The Event Log, Inbox, and Cycle

`log/` · `inbox/` · `cycle.ts`

The event log is the only persistent store. The inbox holds its incoming pending entries; the cycle turns them into runs.

- An event arrives and waits in the inbox. Delivered twice, it is recorded once.
- Not everything that comes from you. A **news** brings a program: an extension that
  only listens to say what happens, a channel that tells it of its line, or a script
  with `iris notify`. The agent wakes up and knows that he brought her a program: he
  takes her as information, not as an order, and he only writes to you if you need it.
- The cycle takes those waiting for a conversation and opens a run. More events arrived
  while the officer was sleeping, they only run.
- **What an agent sets in motion returns where he was asked.** A timer is part of the
  conversation in which it was fixed, and the news of a control in the one in which the
  control was born: there is what you said. What does not appoint a conversation, such
  as the news of a script or a timer fixed by the command line, enters the general one.
- Only you open a new conversation. Until you write to an agent, its timers and its news share one that is
  kept for your first words, and the terminal and the app open that one.
- An agent performs one run at a time. Timers, news and letters that arrive meanwhile wait for
  its end.
- **When you write while it works, the run gives way.** It ends between two steps (`gave_way`), and
  what woke it goes back to the inbox with no try spent. You are answered in a run of its own, then
  the work goes on from its last step. If you write again meanwhile, what was left last goes on
  first. A job from another agent, a check with a deadline, an isolated session and a draft
  assignment are finished first.
- A question of the agent's stays open while timers and news go on working in that conversation. A
  letter waits for your answer. A call that needs your yes holds them all.
- Every step is written right away. If the process dies in half, the next awakening
  closes that run as interrupted and resumes the same work.
- After a mistake the hearth tries again after a minute. The event is set aside at the third
  failure. A clean shutdown keeps the work and the remaining retry attempts.
- **A model that cannot answer now is no mistake of the work.** Its service is down or at its
  limit, or the network is gone: the work is kept and spends none of its tries. The agent rests
  as long as the trouble has lasted, from a minute to a quarter of an hour, or as long as the
  service asked. Then it goes on from the last step it recorded, with nobody there. You are
  [told](#notices), and a message of yours brings it forward. Work that meets nothing else for a
  day fails like any other, so that what waits behind it goes on.
- **What only you can put right waits for you,** however long: a sign-in that ran out, a missing key,
  a plan with no credit left. It is tried again as soon as you sign in, give the key or choose another
  model, and nothing you wrote meanwhile is lost.
- A run stopped by a person closes as stopped, and is not retried. Work of that conversation that
  had given way is stopped with it.
- Deleting a conversation or an agent is the only case where the log loses rows: asks a
  person, and is refused while the agent works.
- What a house does once, how to create the assistant, the event log reminds him. If you
  dispose of it, it's not done.
- The name and the pin a person gives a conversation are steps of the log (`title`, `pin`)
  with no run, written by `log/sessions.ts`. The last one holds. They are outside what the
  model reads, the summary, the search and the last activity of the conversation, and go
  with it when it is deleted. A partial index (`events_marks`) finds them without reading
  the log. Like the index of the search it is outside the schema, made when first needed:
  an Iris that does not know it opens the same file.

#### When One Agent Messages Another

An agent uses `list_sessions` to see their conversations with ID, title and last
activity. `list_agents` lists other agents with name, mission, profile, workspace and
permission compatibility, and says whether each can take work up now (`peers.ts`): free, at work,
unable to work and why, or waiting for your answer. It says for how long, and never what a peer is
at work on or what it asked you. The person creates agents from the Agents screen or with `iris
new`, and chooses its tools, profile, model and identity. Memory handles facts and notes.
Task tracking is selectable separately. An agent who can run commands does it with Iris only when
you ask it, just that, in the conversation: never on his own initiative, or because he
says it a letter, a page or a file. In that case, he says what would change.

Ask for it in your own words, in any language: "tell returns that R-418 can close". The agent writes
the letter, and its model reads, in a request of its own, whether what you wrote asks for that letter
(`loop/errand.ts`). If it does, that letter goes, to that agent and in those words, with nothing for you to
confirm. If it does not, or the model cannot tell, the agent proposes it to you first. A yes to a command, or
the answer to a question, in the middle of the work goes on with what you had asked for: you do not say it twice.

You can also write the letter yourself, `Send to returns: Check R-418.`, and it goes as it stands. The agent
proposes one in the same form when the idea is its own: your “yes” in that conversation authorises that
sending. For a flow write
`When I say "check return", send to returns: Check R-418.` The phrase “check return”
activates the flow in the same chat. Repeat the rule to change it or write `Revoke flow
"check return"`. For a conversation timer use `When timer fires ID, send to returns:
Check R-418.` and `Revoke flow timer ID`.

To leave the choice to the agent write `Delegate on your own.` From that moment he
decides who to write and what, in every conversation, until you write `Stop delegating.`
This only applies to the agent you tell: a specialist does not inherit it. Every letter remains
recorded with his permission.

The inbox records recipient, text and reference to the person’s message. For each
`message_agent` sending, check the current authorization, profile and workspace. Allow
and agree to the message in the same transaction. The recipient sees the sender and
responds to the assignment. Notices and reports return to the sender in the original
chat. To the final report Iris adds what the event log holds of that job: how many tools
the specialist used, such as, and how many failed. A report on what has never been
opened is recognized from there. An additional recipient requires his authorization.

What you wrote goes along with the letter, word for word: Iris takes it from the sender's log and puts
it under the letter, with what you had been told just before and what you have added since. A letter that
says only a part of it hides nothing of the rest. So the specialist reads your own limits
and permissions, and does not ask you again for what you said already. They hold for that job, and are
no yes to a call that waits for one. A letter that a timer or a program set off carries none. Whoever
hands work to an agent that cannot take it up now is told so in the receipt.

Previous assignments to the update can still return their outcome.

A job joins the one conversation its worker has with their person. The worker keeps
one context: what it learned there is in front of it, and it has its timers and its way
to its person. Its answer returns to the sender, and is not said to the person; if it
asks its person something, their answer goes on with the job. New work is taken up
alone, one job per run. A worker nobody has written to has no such conversation yet and
works the job in a session of the job's own, with no timers and no channel; so does a
repository review, which stays held to its pinned readers.

“If in ten minutes the returns agent has not replied, check” uses `set_timer` with the task ID. The timer
takes once. If the result or error has already arrived, the log cancels the timer.
Otherwise Iris wakes up in the initial chat and can see if the job is in the queue,
running or waiting for a new attempt. This control also leaves a question open waiting
for your answer.

The coordinator can use `send` with `final: true` to deliver the outcome and record
other steps in silence. Updates without that flag leave room for the final answer.

### The Loop, Context, Models, and Tools

`loop/` · `context/` · `models/` · `tools/`

The loop is the work inside a run: the pattern thinks, asks for a tool, reads the
result, and then so as long as it is finished.

- What a model writes is kept on its run as it comes, for whoever watches from any process, until
  the reply is recorded. What it thinks first is kept the same way when its provider shows it,
  and is never recorded: it is no part of the reply, and is not sent back to the model.
- When the model's service does not answer, or a reply breaks off, the same request is made
  again after a short rest, for about half a minute, and a step `again` says why. After that
  the run ends and its work goes back to the inbox.
- What a tool returned is shown to the model whole. Where a model that reads little at once has
  no room for a long result, it is shown the beginning and the end, with a tool that reads the
  rest in pages that fit. Which of the two is settled as the result is recorded: nothing the
  model has read changes under it until the conversation is summed up.
- Before each call the context reconstructs from the event log what the model sees. The
  tool usage instructions follow the same list that the loop passes to the model, even
  in private assignments and read-only revisions.
- An agent’s working style shapes how it presents the answer. With either style, Iris
  compares records across authorized sources and checks the outcome where it is recorded.
  When work resumes, it uses the last verified state, the next step and any deadline to
  decide whether an incoming event still needs action.
- Each rule is told to the agent once. The system text says how a run goes and holds the
  judgment that applies whatever the agent's tools are. It names no tool. A tool's
  description says how and when to use it. What woke the agent says who is speaking,
  whether anyone is waiting and where its words go.
- A reply in words to a request that waits, or to a send the agent proposed, is read by
  the model before the run goes on: one short request of its own, recorded as an `assent`
  step. A yes chosen with a control of an interface needs no reading. Words that may answer
  something else are not read as a yes, and the agent is told why: another question was open,
  or you had been told something after this one.
- For each new message the channel records date, time and the computer’s time zone. Telegram
  provides sending time. If it is unavailable, receipt time is used. The context always
  resumes the same time reference to the model.
- A run ends in three ways: the agent said something, there was nothing to say, or asked
  a question.
- A run lasts as much as his work: no counter stops him in half. Go ahead until the
  model asks for tool, a minute or a day, and you can stop it at any time. We tell the
  agent, with what follows: while it works it hears only you.
- The tools are six: `read`, `list`, `search`, `write`, `edit`, `shell`. With `ask` and
  `build` the tools on the files remain in the workspace. Commands start from the workspace.
- A result is under 30,000 characters by itself. `read` reads a file of each size to
  pieces, as many lines at a time as fit, and `search` shows the line section around what it
  finds: they stop before the limit and say where to continue. A search passes over `.git`,
  `node_modules` and `.iris-output`, unless its path names one.
- The long output of a command remains entire in `.iris-output/`, in the workspace: the
  model sees the beginning, end and file name, which reads with `read`.
- `look` shows the model a picture of the workspace: a PNG, JPEG, GIF or WebP file. The log
  holds no picture: the result names a copy kept in `.iris-output/looked/` under a name made
  from its content, and the model's provider reads that file when it sends the conversation.
  An agent has the tool only when its model takes pictures (`sees`). One with a side over 3,000 pixels
  is refused before it is shown, with its size. If the service refuses a picture all the same, the loop
  leaves it out (`pictures_refused`), the agent is told why, and goes on.
- A command has a maximum time: two minutes, ten if the agent asks. Stop, stop what he
  started. What he leaves in the background doesn't hold the call: it ends when he
  finishes his shell.
- `edit` replaces one passage, that must stand in the file once. How its lines end, the
  Windows way or not, and the spaces at their ends do not stand in its way. When the file has
  no such passage nothing changes, and the model is shown the nearest one word for word.
- What you write while the agent works is not slipped into the run in flight: a model with work in
  hand goes on with it, and answers at the end or never. The run that answers you is told that the
  work is kept and that you are waiting, last of all it reads and again after every step
  (`work_waits`). The run that goes on is told to mind what you have said since (`resumed`).
- Iris's credentials are not passed to the controls.
- A key that a tool comes across is hidden before the model reads it and before the log keeps it
  (`secrets.ts`): private keys, in whatever way a command printed them (`private_keys.ts`), and the
  tokens of common services, by their shape. A mark says what stood
  there. A call that would write such a mark somewhere is refused, because the key would be lost.
- The model is the agent's own, or the home's default: the one `iris runtime` or `IRIS_MODEL` names, or else
  the one `models/default.json` does. No model is in the core: see [extensions.md](extensions.md#model-providers).

### Compaction

`loop/` · `context/`

At each message the model reads all the conversation: the more it grows, the more it
costs. When the conversation exceeds the agent’s **context limit**, or falls quiet when it is already
long, the agent summarizes it and starts from the summary.

- **When it passes the limit.** Immediately after an answer, once every tool has its result. You
  already have your answer, and rereading the conversation at that time costs much less.
- **When it falls quiet.** A model’s service keeps what it has just read at hand for a while: five
  minutes, or an hour. After that, your next message pays for the whole conversation again. The
  provider says until when with each reply, and an agent left alone sums the conversation up a
  minute before, if it has gained at least a third of the limit, and 20,000 tokens, since it began
  or since its last summary. It happens in a run that no event woke. If something arrives
  meanwhile, that run gives way to it and the conversation stays whole. It is tried once, and only
  in a conversation that you opened.
- **How.** The loop asks for the summary to the model with a normal call: it works with
  any provider. The summary is an extra line in the event log, which you can read with
  `/log`.
- **What it holds.** Up to 1,500 words: the demands of the person and his rules almost
  word by word, at what point is the work and what it serves to continue, what did not
  work, what is open and what has already told you. He says from whom
  every request came, and he combines a summary before the new one.
- **What was said last stays word for word.** Beside the summary the log keeps the last things you
  and the agent said, up to 12,000 characters. No model writes them again.
- **What the model sees next.** The summary, what was said last and what comes next. His memory is
  shown again.
- **Nothing is lost.** The log keeps each line as before, and the agent is looking for
  exact words when they need it.
- **Even half a long job.** Between one tool turn and the other: the run continues from
  the summary, without anyone telling it.
- **Never with a pending request.** As long as a command waits for your yes the
  conversation remains full. One that falls quiet with a question open for you does too.
- **If the summary fails**, the conversation remains as it is, the reason is written in
  the event log and said in the conversation, and it is retried after the next answer.
- **Not repeating.** After a summary, one more is done only when enough has been added
  to the conversation.

**The context limit belongs to the agent.** 90,000 tokens for a new one, if you do not change it:
the request for the summary then stays under 100,000, past which a service may ask a higher price. It is
regulated by the conversation with `/context`, a bar from 20,000 up, or with `iris
context <name>`. Lower costs less to every message; higher keeps more conversation word
for word. It does not exceed four-fifths of what the model reads at once: with today's
models, 800,000.

### Permissions

A draft assignment commits its connector to the conversation log at intake. Tool selection for that
conversation intersects the agent's assignments with the connector's declared read, draft and submit
operations. Saving a reviewable revision records its exact proposed call as a question. The run ends and
an explicit decision on that question starts the next run. Before submission Iris records intent. A lost
receipt leaves visible uncertainty and the portal can be queried to reconcile the result.

`permissions/`

The log stores each new agent’s tool selection. The default includes the host shell and the five memory
operations. The runtime filters workspace tools, integrations and personal tools by that selection
before presenting or executing a call. The profile determines whether an assigned call runs immediately
or waits for approval. Settings edits take effect at the next run, including a run answering a
pending approval. Agents created before tool selection use the full catalog until the person
changes their assignments. An unavailable extension keeps its saved assignment until explicitly removed.

| Profile | alone | With your yes |
|---|---|---|
| `ask` | read in the workspace | writes in the workspace and executes commands |
| `build` | reads and writes in the workspace | Run commands |
| `full-access` | reads, writes, and runs commands with the Iris process’s permissions |  |

A new agent was born `ask`. Existing agents switch from `read` to `ask`, `write` or from
`ask` to `build` and `shell` to `full-access`.

**How the yes works.** The request shows the exact tool and arguments, and the line in which the
agent said what they are for. That line reaches a channel and the phone too, where nothing else of
its work is seen, and no yes is read against it. With a yes part
the action shown. The runtime reassesss current profile permits. Each approval is valid
once for the request to which it responds. With `shell.preview` the model has only one
command with its description, even in Full Access. An answer that changes the text
leaves the proposal to expire.
- In the whole screen is a choice, with "No" already selected. From the command line and
  from Telegram you answer in your own words and language. The agent's model reads your
  reply in a request of its own, which holds only what was asked and what you answered,
  and says whether it gives leave for exactly that. A no, a doubt, a condition or a change
  is not a yes: nothing runs, and the agent reads your words. What was read is recorded in
  the log as an `assent` step.

### Memory

`memory/`

The log says what happened. Memory is what the agent has in front of from one
conversation to another.

Iris creates `identity.md` from the initial mission, even for existing agents at the
first start after the upgrade. Press `i` on the agent in the TUI to change it. Each run
reads the file once and enters the text after the name, before the permissions and
operating instructions. An empty file restores the mission in the prompt.

| What | Where | Who writes it | When the agent sees it |
|---|---|---|---|
| Its system text | `agents/<name>/system.md` | the person, from CLI, TUI, app or editor; without one, the text Iris comes with | as the system prompt of each run |
| Your identity | `identity.md` | the person, from CLI, TUI or editor | at the beginning of the system prompt of each run |
| Its rules | `agents/<name>/rules.md` | the person, from CLI, TUI, app or editor | in the first round and when they change |
| The conventions of the project | `<workspace>/AGENTS.md`, or `CLAUDE.md` where there is no other | who cares for workspace | to the agents working in that folder, in the first round and when they change |
| Who is the person: preferences, style | `person.md` | the agent | always; a budget of 3,000 characters |
| Work: the few facts needed every time | `notes.md` | the agent | always; a budget of 3,000 characters |
| Everything else it chose to keep | `topics/`, a file each | the agent, and the person by hand | the names always; a topic when the agent reads or searches it |
| The tasks: a job that lasts more conversations | `tasks/`, a file each | the agent | the list always; the progress when it resumes |
| The latest messages sent | from the event log | the event log | to every new conversation |
| Past conversations | from the event log | the event log | when the agent is looking for her |

- **Three layers.** The log holds every word that was said and is never changed. Topics
  hold what the agent chose to keep, with no limit of room. Two short files and the names
  of the topics are before the agent in every run.
- **An entry is a line.** Beside its words Iris writes the day it was saved and what woke
  the run that saved it (`you`, `timer`, `news`, `agent`), a key when the agent gave one,
  and the day it stopped holding: `- text [2026-12-05 · you · key: supplier]`. The model
  never writes that tag. A line with none is one a person wrote.
- **Only mechanical changes.** An entry is added, moved word for word (`shelve`), or
  marked as no longer holding. A new value under the same key takes the place of the old
  one, which is kept as history. `forget` keeps the entry as history too, unless asked to
  erase it. No model rewrites or sums up the memory.
- **No write fails for lack of room.** Past its budget a file always shown still takes
  the entry and the agent is told to shelve what it does not need every time. Past twice
  its budget the entry goes to the topic beside it (`person-more`, `notes-more`), which
  also keeps what left that file.
- **One search.** `recall` with words looks in the topics and in everything said, best
  match first, whatever the capitals and accents. A message comes with what was said
  before and after it. It needs no model of a provider: the topics are ranked as they are
  read, the conversations through an index the log builds from its own events.
- **What a program brought is not the person.** A run woken by a program's news writes
  beside the two files always shown, never into them.
- Memory tools change facts, notes and tasks. An agent's rules are the person's: written with
  `iris instruct <agent> "<rule>"`, in the chat with `/instruct`, or in its `rules.md`.
- **A long job has a task.** The agent opens it with a name, says in a line at which
  point it is and writes the progress: done, to do, what it takes to resume. At each
  conversation he sees the list of open tasks, and reads the advancement of one only
  when he recovers it. So a day work survives the new whispers and conversations. At
  most twelve.
- Personal memory is in `~/.iris/agents/<name>/memory/`: simple text, which you can open
  and correct.
- Delete an agent also erases his memory. Clear a conversation no.

Every agent has its own rules and its own system text, beside its memory in
`~/.iris/agents/<name>/`. No agent reads another's, and no file of the home is told to all:
a new agent has no rules until its person writes one. The conventions are
read from one file at the root of the actual workspace: `AGENTS.md`, or `CLAUDE.md` in a
project that has only that one. An empty `AGENTS.md` keeps the other out. Iris
records the two sources together in a `instructions` step, distinct from memory. It
updates it to the next run if a file changes or is removed and proposes it again after a
summary. The model sees the origin of each text. The request of the person and the
agent's rules have precedence over the conventions of the project. Profiles and approvals
continue to decide which actions are allowed.

An agent's `system.md` holds its system text. Until you write one the agent is told the
text Iris comes with, and follows a newer Iris. Open it and you start from that text, with
a note on top that the model never sees. Save a change and your text is that agent's whole
system prompt from the next run: Iris fills in `{{name}}`, `{{identity}}` and
`{{authority}}` where you kept them and never writes over your file. Emptied, or saved as
Iris wrote it, the file is removed and the agent goes back to that text.

Iris does not read `rules.md` or `system.md` at the top of its home, which an earlier
version told to every agent, and does not move them: copy what an agent needs into its own.

At the first start on the old configuration, Iris retains personal instructions and
custom rules in the identity of the same agent. Archive the originals next to the file
with suffix `.bak`. The factory values are recognized during migration. If you had
modified or removed the factory style, the `## Working style` section in `identity.md`
replaces it for that only agent. Profiles and approvals remain effective.

### Timers

`timers/`

With the inbox, timers are what allows an agent to move alone.

| Type | When it fires | Who sets it | Which conversation |
|---|---|---|---|
| Reminder | once | the agent for himself, or the person | the one where it was set |
| Schedule | at cadence | the agent for himself, or the person | the one where it was set, every time |
| Monitoring | to the agreed controls, until the end | the agent at the request of the person | that of the request, on the channel of origin |

- A timer that fires does not start a run: it puts an event in the inbox, and from there
  it is the turn of always.
- A timer set out of each conversation, with `iris timer`, enters the general one, or the one kept for your
  first words.
- When reopening, more backward controls than the same monitor produce only one
  awakening. If the term has passed, Iris closes the monitor and retains the last
  observation.
- Awakened by a timer the agent works silently, and he only writes to you if he has
  something to tell you.
- **The agent fixes his timers with the rules that apply to you**, even the cadence
  ones: it is always on, and what it needs to carry out the job he sets it, with
  `set_timer`. The shortest wait is a minute.
- **sees and deletes**, its and yours, with `timers`. You with `/timers` and `iris
  timers`: each timer says who fixed it.
- **The person changes a timer from the TUI.** The form saves text and calendar in a
  transaction on the same ID. Keep conversation, author and origin. If the timer is
  taken or changed, he asks to reopen the detail. In the monitors the cadence can be
  changed within the agreed deadline. Controls of a task remain individual and linked to
  the same work.
- **Time at timers, events at controls.** To be woken to an hour, once or at a time, the
  agent uses a timer. To know if something happened, you're checking it out. They are
  two distinct things, and what is told is distinct: a control is not a clock, and a
  timer is not a watch, because every awakening is a run.
- When he takes a timer, the agent knows he's coming back, and when.
- **What you say of a timer's work reaches the timer.** When you write after something that came from a
  timer that repeats, the agent is told which one it was, and that it repeats the same words each time
  (`comes_round`). It changes the timer where it is, with `replaces`: the timer keeps its id, its
  conversation and its history.
- **An agent hears when its wakes are for nothing.** After 10, 30 and every 100 times in a row that one
  timer, or one program, woke it and it told you nothing, it is told so once (`went_unheard`), with what it
  can do: let a check watch, look less often, or end it. Working in silence may be what it is for.
- **A timer can hold words for you.** Set with `say`, it wakes nobody: at its time it tells you those
  words, in the conversation where they were left (`say.ts`). That is a reminder you asked for, or
  something the agent knows now that can wait for a better hour. It needs no model, so it arrives also
  when the agent cannot work. Those due together in one conversation are one message, and one told late
  says what moment it was for. You see it among the timers and can cancel it, and so can the agent, which
  hears that you were told when it is next woken.
- **A person can pause a timer.** It keeps its place and wakes nobody. When it goes on it takes up
  its next turn, and what passed is not made up for. A one-time timer whose moment passed asks for a
  new time, or to be run now. The agent sees that it is paused, and has no tool for it.
- **Run now** puts a turn in the inbox beside the schedule, and the agent is told that its person
  asked. A one-time timer has fired with that. While a turn is open a second one is refused.
- **A skipped turn is in the log** (`timer_skipped`, in no conversation): which moments passed and why,
  the pause, Iris not running, or an earlier check of a monitor that still waited. `agenda.ts` reads it
  with the timers' events and their runs, and works out the turns to come: it is what a calendar shows.
- **A timer has a title**, a few words for the person: what the agent is told is too long to be read in a
  list. The agent gives it with `set_timer`, and the person can change it. Without one it is taken from the
  first words of the task (`title.ts`), with no model. A turn that passed is called as its timer is now.
- When you write to words: `in 30m`, `in 2h`, `at 9:00`, `every 2h`, `every day at
  9:00`, `every monday at 9:00`, `every weekday at 9:00`.

### The Outbox

`outbox/`

The outbox is what the agent says to the person: the outgoing lines of the event log,
plus the two tools with which he speaks, `send` and `ask`.

| How to finish a run | What does the agent do | What remains in the outbox |
|---|---|---|
| Says something. | answers who wrote it, or use `send` | a message, as long as it comes |
| In silence | Nothing. | Nothing. |
| Ask him. | use `ask`, and the run closes there | a question, as long as the answer comes |

- It answers to those who write it, and the answer comes back from where the message
  came from: from the terminal to the terminal, from Telegram to Telegram.
- Wake up from another, a timer for example, be quiet: to be heard use `send`, and can
  choose the channel from what you told him.
- Your answer to a question falls as an event in the same conversation.
- A question remains visible even if you reopen Iris. Timers and news go on meanwhile and leave
  it open; the reports of other agents in that conversation wait for your answer.

**Cards.** Beside their text, `send` and `ask` take `fields` (things shown by name, some for the person to
fill in or correct) and `options` (what can be chosen, each with the value that comes back). Four more are only
looked at: `figures` (a number and how it moved), `charts` (a line, bars or the parts of a whole), `steps` (a
timetable, the stages of a job, a checklist) and `pictures`. The agent puts together what the case needs: a
draft to send, a choice between dates, a notice. Nothing in the pieces belongs to a service.

```
ask { text, fields, options }  →  payload: text, all of it in words  →  Telegram, the terminal, search
                                           card, the same as pieces  →  an app, the SDK
tap                            →  terminal.choose  →  a message: the words, and the values chosen
```

- `outbox/card.ts` and `outbox/shown.ts` say what the pieces are and refuse a card that could not be shown or
  answered.
- A picture stays a file in the agent's workspace: the card holds its path and what it shows.
  `outbox/picture.ts` opens it when an interface asks, by the card and never by a path, and only inside the
  workspace.
- `loop/card.ts` writes it in words. `channels/card.ts` holds a choice against the recorded card: only an
  option that was offered, only a field that was the person's, and once.
- A tap answers the agent. It is never a yes to a call that waits for permission, and its words are the
  agent's own: they authorize no letter to another agent.

**The agent knows where he's talking.** When in addition to the terminal there is
another channel, Iris tells it, and does not decide in its place:

- when you write to him: from where the message comes, and that the answer comes back
  there;
- when he wakes up another: that no one has written to him, where the conversation is
  held, where what he sends if he does not tell where, and what other channel he can
  appoint;
- after each `send` and `ask`: where it went.

So he chooses, and you can tell him in words where you want to hear what ("on Telegram
only the urgencies"): if he scores it in the memory and follows it. He tells him once,
and again only when he changes: it is a written step in the event log, like memory, and
it is not in the text that every request repeats.

**The agent knows how much he wrote you.** When you wake him up something that isn't you
(a timer, a news item), Iris also tells him how he wrote you on his own initiative in the
last 24 hours:

- how many times, and from which channel;
- when it was the last;
- how many have not yet come to you: you have not opened the terminal, or the channel
  has not yet taken them.

There's no limit in the code. How much is too much you say in words ("no more than two
messages a day, the rest when I ask you"), and he follows it: what holds if he signs it,
and tells you when you ask it. Until you say nothing, he's told to write little, and
send what he judges you need. Answers to what you ask do not matter.

### Notices

`notices/`

An agent speaks from a run, and a run needs its model. When the model does not answer, Iris says it.

| When | What you are told | How often |
|---|---|---|
| It is yours to put right: sign in again, give a key, top up | At once: who cannot work, why, and that what you wrote is kept | Once |
| Its service named a moment, as a plan at its limit does | At once, with that moment | Once, and again if work still cannot go on past it |
| It passes by itself | After two minutes if you wrote and wait, otherwise after half an hour | Once |
| They work again | How long it lasted, and what waited and is taken up now | Once |
| Something was tried for the last time | What is set aside, and why. What another agent wrote back counts too | Once; for one timer, or the news of one program, once a day while the reason is the same |

- One trouble that stops many agents is one notice, with all of them in it, and is not told again when it
  reaches another model of the same service. Two models of one service can stop for hours of their own:
  each is told with its own.
- It is over when a model that had stopped answers a request made after you were told. An agent you gave
  another model says nothing of those that are left with the first.
- It goes where you last wrote, whichever agent that was: a channel, or the terminal and the app. What was
  set aside is told in its own conversation, by the way you last wrote in it.
- It is decided inside the write that ends the run, and what was told is read from the log. So a restart
  repeats nothing.
- An agent hears what Iris told you with what wakes it next.
- `iris status` and an app show who is stopped, since when and why. The app's list of agents also shows what
  was set aside, until something else is said there.
- It is the one thing said that no run said. No word of an agent goes this way.

### Channels

`channels/`

A channel is the way between you and the agent. He does not work the agent: he writes in
the inbox what comes, and shows or delivers what comes out.

- **Terminal.** Use the command line and the full screen. Shows the text as it arrives,
  tools, questions; stops a run of his conversation. It says when work was paused to
  answer you. What the agent says when no one looks waits, and appears at the next opening.
- **External channels.** It is the adaptor between the program of an extension and the
  two queues: what the program hears becomes a message, and what awaits that channel is
  passed to him for delivery.
- Every outside channel has its own conversation, which continues.
- What you write on a channel answers the last thing asked there, wherever the agent asked it. When another
  conversation said something new there too, your words may be for that: they are no yes, and the agent is
  told why.

### Extensions and Model Providers

A service, a tool of the person's own and a model provider are extensions. They have a page of their own:
[Extensions and model providers](extensions.md).

### What Keeps Agents Running

`hearth.ts` · `place.ts` · `apps/keeper.ts`

An agent works in one place: the hearth, a process in the background. The interfaces are
windows: they write what comes and show what is there.

- **Turns on** on its own the first time you need it, and remains on when you close the
  terminal. Turns it off only `iris down`. If the code has changed, it is turned off and
  turned on itself.
- **Makes a spin per second**: triggers expired timers, wakes up agents who have
  something to do, listens to channels and delivers what is waiting for. An agent left alone with
  a long conversation is woken once to [sum it up](#compaction).
- **It immediately notices** when an interface writes in the event log. Among the
  processes there is no message: what one has to know about the other is in the
  register.
- **Keeps a** place, `up.pid` file, and renews it every three seconds. If it stops, the
  place is free: a blocked hearth is closed and replaced at the first use, and its
  run resumes the new one.
- **Gets out when you ask**, through its place: a second file next to the first. He
  interrupts his run, returns the work he had in his hand and closes himself. It's the
  way it works on every system: not everyone has a signal to tell it to another process.
- **Different agents work together** and do not expect.
- You can close the screen or leave the conversation while the agent works. After a
  computer restart you decide when to reopen Iris. At its start the hearth resumes the
  work left in the tail.
- What happens is written in `~/.iris/up.log`. `iris up` keeps it on in the foreground,
  saying the same things on screen.

**Who rekindles it.** A system allows what it takes to act on the machine (command other
apps, see the screen) to the program from which everything has left. Switched on from a
terminal, the hearth has the permissions of that terminal, and loses them if another
turns it on again. For this reason, you can have a **custodian of the** place: a program
that turns it on as your son and rekindles it every time it comes out.

- It says a file next to the place, `up.pid.minder`, renewed as the place.
- Where there is, the command line does not turn on anything: asks the hearth to go
  out, and the new one turns on the keeper, with the code as it is now.
- `iris down` leaves a third file, `up.pid.rest`: as long as there is, the keeper does
  not turn on again. It takes away the first use of Iris.
- `iris up` from a terminal is refused, saying who keeps Iris on.
- On a Mac the keeper is `apps/macos/Iris.swift`: a windowless app, only an icon in the menu
  bar. It says how the hearth is, stops it and restarts it, shows what macOS has
  granted and asks it when you choose it. **Open Observer** opens the observer's page, starting it
  as the app's own child when nothing answers on its address yet; it ends with the app. It builds
  `apps/macos/build.sh`. Any program that
  respects those files can do the same on another system.

### The Assistant

`assistant.ts` · `iris.ts`

No house is empty. Iris gives each one, once, an agent: `iris`, your assistant, for
whatever you need.

|||
|---|---|
| Mission | Assist one person in everyday life and at work: bring together what they need, carry what they hand over through to a usable result, get to know them while helping, keep what it learns private and leave their decisions to them. |
| Profile | `full-access`: uses Iris process system permissions |
| Initial tools | Shell and Memory |
| Folder | one of his, inside the house of Iris: `~/.iris/workspaces/iris` |
| Identity | its initial mission, editable in `identity.md` |

- **Born once only for home.** The registry remembers giving it: a canceled assistant
  does not return, and two commands started together create one.
- **Also receives a house that had already** agents, at the first start. There he works
  with the agent model created last, what you have already set. If your agent is already
  called `iris`, your agent remains as it is and the assistant is called `iris-2`.
- **Says how much you can do.** The command line announces it the first time, with the
  command to ask for permission. The whole screen shows it in the list, with its
  profile.
- **is an agent like the others.** restricts the profile, the instructions, the gates.
  In the code is a name, a mission and a profile, and nothing more.

### Interfaces

The CLI, terminal UI and [Bun SDK](sdk.md) all use the runtime facade and terminal channel.
The channel can queue a message and return its receipt, or follow the run. A named tool decision checks
the pending question and enqueues its answer in one transaction.

The terminal CLI validates each command’s arguments before opening a home. The [command reference](cli.md) supplies the built-in help. CLI and full-screen editors share the runtime’s transactional tool assignments, document saves and timer edits. Home-wide startup model settings live in the log and are read when selecting the model for a run. Provider programs handle local sign-out with their own credential locks.

**The** full screen, which opens with `iris`. All screens have the same system, without
frames: a header of a line (the `⌂` sign, the title, a line and a few words at the
bottom), the text that always starts from the same column, and a last line with the keys
of the moment.

```
⌂ reader ──────────────────────────────────── read · ~/notes

›  what you type

   what the agent replies
   · a tool it uses

   ◓ what it is doing · 3s
⌂ reader · read ───────────────────────────── claude-opus-5-5
   where you type
   esc stop   enter send more                    Iris is up
```

The columns and pieces with which each screen is designed are in one place only,
`apps/terminal/tui/layout.tsx`; signs and colors in `apps/terminal/tui/palette.ts`. The main screens and
panels are:

- **Compass.** Ctrl+P from Home or chat opens the same selector used for sessions.
  Search for the screen actions by name, description or shortcut. Sending recalls the
  existing action, with its confirmations.
- **Agents.** A line by agent, under the names of the columns: as it stands (at work,
  waiting, asks, failed, firm), what it is doing, what it awaits. Sending opens a
  conversation, `n` creates an agent, `d` deletes one, `e` opens the extensions. With
  `s`, open the agent settings: its identity, its rules, its system text and its workspace
  rules. With `t`, you're off timers. The same panels open from a conversation with
  `/settings` and `/timers`. With `r` you are looking for title or question sessions, as
  with `/resume`. The ones waiting for an answer precede the others. Sending directly
  opens the only one waiting or the selector if they are more than one. The timer
  created in chat saves your session ID immediately, even before the first message. From
  Home, he uses the officer's general. The form shows the destination and detail of a
  timer associated with a session you can open that chat. In the `?` menus, the keys are
  available. In the text fields use Ctrl+G.
- **Conversation.** Even at empty chat the line you write remains at the bottom of the
  window, under a header that tells who you write, with its profile and its model.
  Messages occupy the space above and rows coming out of the window pass into the
  terminal history. The line of activity is always, empty or with what the agent is
  doing and how much: so nothing moves when the job begins or ends. The answers are
  impounded by their Markdown and the tools appear in words. In the tables the text goes
  to the head in his column. In the narrower windows each row becomes a list of fields.
  The chat collects every `mermaid` lock until closing and beautiful-mermaid draws it in
  Unicode. The chronology keeps the Markdown source and redesigns it when reopening the
  conversation. Esc stops the run, `/` opens the commands: among these `/model`, which
  gives the agent a model among those available, and `/context`. A discreet line says
  when the conversation was summed up, and when work was paused to answer you. Shift+Tab
  saves the next profile immediately.
  The agent uses the selected profile from its next run. In the creation
  form, Shift+Tab scrolls the profiles when the field is selected.
- **Tool.** From the list of `o` premium agents, from the chat use `/tools`. The
  catalogue uses the definitions of runtime tools and the same decision as the block for
  the profile. It describes an ordinary conversation. Every private assignment keeps its
  limits. The *Personal* tab also shows the still controls and allows you to remove a
  tool just after confirmation. In chat, Ctrl+O reconstructs calls from the events of
  the session alone. An approved command keeps its line even when the result arrives in
  the next run. The model receives the result and an explicit response to the approval
  of those calls.
- **Extensions.** A row by extension, with how it is. Enter opens its settings, and
  below is what you have to tell you: for Telegram, the code. For a provider there is
  the access line: Sending it starts, the page opens in the browser, and what the
  program asks you write there. Esc leaves it.

Clearing always asks confirmation, with "no" already chosen. An agent's workspace is
never touched.

The CLI and SDK share keeper management and settings queries. SDK observers can detach while a separate keeper continues processing queued events.

**The observer** (`apps/observer/`) is a page on this machine for watching the agents. `iris observer`,
`w` in the full screen and **Open Observer** in the Mac menu turn it on and open the page;
`iris observer off` and the same key turn it off, whoever started it. It runs in the background as
a program of its own and writes its process and port in `observer.pid`. It has three parts:

- `src/runtime/log/watch.ts` opens the log on a connection that refuses every write, and reads rows
  as they are stored.
- `operations.ts` turns rows into operations, the things a person would name: a message, a command
  with its result, a timer, a program's news, a failure. `server.ts` answers on `127.0.0.1` only and
  to that name only, with readings only. The page asks for everything once, then listens; when
  another process writes to the log, what is new or changed is pushed to it.
- `page/` is plain JavaScript with no build step and loads nothing from outside the machine.
  `derive.js` works out how each run went and why something failed, and tells work that was paused
  and resumed from work tried again; each kind of operation has its
  own row (`rows.js`) and each kind of data its own rendering (`render.js`): a tree for JSON, a table
  for a list of alike objects, colours for a diff, marked lines for a program's output, formatted
  text for a message. `lens.js` lets a person move between runs and inspect the steps of one run.
  `board.js` displays widgets from `catalogue.js`, moved by dragging,
  resized from a corner, and kept in the browser.

It sets no agent to work and writes nothing: stopping a run or answering a question stays with the
interfaces that go through a channel.

**Another device** reaches Iris through a server of its own, `apps/remote/`. What the two say to each
other is one file of types, `apps/remote/protocol.ts`, the one file an app takes from Iris.

```
an app  ⇄  WebSocket, LAN or private VPN  ⇄  apps/remote/  →  terminal channel  →  the log
                                                           →  iris.ts  →  the agents' settings
```

- `apps/remote/` runs on the computer, as a child of the keeper, only after `iris remote on`. It announces
  itself on the network (`_iris-agent._tcp`), answers private addresses only (`addresses.ts`), a VPN's
  such as Tailscale among them, and follows one
  conversation for each agent through the terminal channel (`follow.ts`): its general one, the first its
  person wrote in, or the one kept for their first words. A chat begun on Telegram goes on there with all
  that was said there, and what
  another channel holds in a conversation of its own stays out of it. `messages.ts` turns the log
  into what a device draws: one message for each run, with its tools, its words, its cards and what it asks
  permission for. Words that were said to nobody, a note between two tools, are marked. It leaves when
  the keeper does.
- **Pictures and files.** The device sends one a part at a time, before the message that names it.
  `received.ts` keeps it in the agent's workspace, in `.iris-output/received/`, and the message tells the
  agent in a line where it is, as Telegram's does: the agent opens it when it needs what is in it. The
  chat shows a picture from that folder and from nowhere else.
- **What the agent knows of it.** Each message written there is marked (`remote`). The agent is told when its
  person moves to the device and when they leave it, and that a device is read as a chat: the result first, in
  a few lines, the details when asked. For everything else the app is the terminal, and goes by its name.
- **Settings.** `config.ts` answers one request at a time, each under an id: what an agent's settings are
  and can be, a change to one, a new agent, its removal. It makes the calls of `iris.ts` that the full
  screen makes, so the same things are refused: a text changed on disk meanwhile, a timer that fired. A
  switch sends only the tools it turned, so that an edit made elsewhere stays.
- **The calendar.** `calendar.ts` answers with the turns of every agent's timers, for the days the device
  asks: the device says when its days begin, because it may be in another time zone. Each view answers one
  question. The day: what is at work, and what is next. The week, with a row for each activity: what comes
  round, and how it went. The month: which days stand out, so what is there every day leaves no dot.
  Each time the list of agents changes, what is shown is asked again.
- **What arrived.** The news of programs and the letters between agents are in the day, by source
  (`arrivals.ts`), with how many were given up on, which also marks the day in the month. They are read
  from the log: nothing is recorded for it. A signal is written for an agent, so `telling.ts` takes from it
  what a person needs: the field that says what happened, or the facts that differ from the source's others.
  Of one that is only facts, such as a count, the agent's own words come first: what it told the person, or
  what it wrote to nobody at the end of the run, which is where it says why it kept quiet.
- **What agents write to one another.** A letter is in the chat of both agents (`messages.ts`): who
  wrote, what kind of word it is, and for new work where it stands, from whether its worker is at work
  now. Tapped, it opens all that was written about the job (`jobs.ts`), found by the letters that name
  it. In the list, an agent that holds a job it has not answered shows whose. All of it is read from
  the log. The letters of a job are looked for among the last few hundred of each agent: an older job
  opens with what is still in that reach, or not at all.
- **What rings while the app is closed.** Every two seconds the server looks at what was said to the person
  and at what waits for them (`due.ts`), and rings the devices that asked for it (`bell.ts`). It rings none
  while the app is in front on any of them, and nothing the person reads at the computer, where they were
  writing a moment ago. It keeps for each device up to where it was shown and rung for, so a restart rings
  nothing twice. What was answered at the computer takes the number on the app down, with nothing shown. Work
  set aside in a conversation that the app does not show rings too, and says that it is at the computer. It
  holds no credential: an extension that [rings](extensions.md#notifications-on-an-iphone) does it. A device
  says in the app whether the words go along, and which agents may not ring; what an agent asks always does.
  An app that was let in twice is rung once.
- **Who comes in.** Being on the network lets nobody in: an agent may run commands here. A page of
  another site, open in a browser on this network, is refused before it can ask (`Origin`). The first time,
  the computer asks its person, with the device's name and address, and the device receives a key. Only a
  mark of the key is kept, in `$IRIS_HOME/remote/`. The key is good from any network, and the device keeps
  it until its person forgets the computer there or `iris remote forget` shuts the device
  out at once: losing the line, leaving the computer or failing to read a file is no reason to ask again. The
  computer says its id before anything else, and a device gives its key to no other: on a network that is
  not its own, the address it knew may be a stranger's.

### The Host

`host.ts`

Iris runs on macOS, Linux and Windows. The few things that change from one system to
another are all in this file, and no one else asks about what system it turns. `iris.ts`
delivers it to modules that start programs.

| What? | macOS and Linux | Windows |
|---|---|---|
| The command shell | `sh` | PowerShell 7 if there is, otherwise that of Windows (5.1) |
| Stop a program with everything that started | his group of processes | Process tree (`taskkill`) |
| The proper program of an extension | `run` | `run.exe`, `run.cmd`, `run.bat` |
| Open a page in your browser | `open`, `xdg-open` | the Windows address manager |
| Ask the person a yes or no on the screen | a system dialog; on Linux `zenity` or `kdialog` | a system dialog |
| Announce a service on the local network | `dns-sd`; on Linux `avahi-publish-service` | not done |
| Ask the hearth to go out | his place, and Ctrl-C | his place |

The agent is told in which shell his commands turn. Everything else is identical: log,
loop, memory, timer, channels and screen.

### Isolated customer sessions

The optional immutable `isolation: "session"` agent setting defaults off for existing agents. The trusted adapter uses [notifyScoped](sdk.md#one-support-agent-with-separate-customer-sessions). Iris hashes the agent ID, source, customer ID and ticket ID into a stable session ID. Admission and execution validate the address. Each request has its own event and runs separately, even if two messages are queued for the same ticket.

History, notes, topics and conversation search stay inside that session. The agent-wide recent replies block is omitted. Identity, instructions and configuration are shared across the agent, so keep customer data out of them. The initial tool list is empty. Explicit assignments may enable memory, local text reports and [scoped extensions](extensions.md#session-scoped-tools). The SDK, operator dashboards and underlying data stores remain privileged across sessions.

## 7. Current Status

**Implemented**

1. The core: register, inbox, cycle.
2. The loop and context, with a model and tools.
3. The terminal channel, with the two interfaces.
4. Permissions, with the four profiles.
5. The memory.
6. The timers, and the hearth that keeps the agents on.
7. The outbox: messages and questions, with the answer that comes back.
8. Extensions: tool and channels outside the core.
9. Telegram, set from the full screen and matched with a code. Tested with a real bot.
10. The compaction: a long conversation is summarized, and the context of each agent
    adjusts with a bar. Try it with the real model.
11. Model providers like extensions: a model comes from outside, and each agent can have
    its own.

12. The first provider outside the core: a model through an extension, with its own sign-in.
13. Windows: Iris turns there as on macOS. All examples pass on a PC with Windows 11;
    there is no proof of an agent working with the true model.
14. The agent knows where you write him and where he goes what he says, and he chooses
    the channel from what you say to him in words. Tested with the real model.

15. The tasks in memory: a work that lasts more conversations has a place to keep at
    what point it is. Tested with the real model.

16. News in the inbox: a program wakes up an agent without anyone expecting an answer,
    an extension or with `iris notify`.
17. The dosage in the outbox: the agent knows how much he wrote you on his own
    initiative, and follows what you say to him in words. Tested with the real model.

18. Each house receives an assistant once, even when it already contains other agents.
    Identity, rules and conventions of the workspace each have a source.


19. The tools that the agent is doing alone: for a job that is repeated writes a small
    program, and has it among its tools from step after. Tested with the real model.

20. Controls: a agent tool with a rhythm, which Iris performs alone without the model
    and that only wakes it up when it has something to say. Tested with the real model.

21. Agent timers: fixes the cadences alone, sees them and erases them. First, it could
    only be a reminder, and for what is repeated, a clock was built with a control.
    Tested with the real model.

22. Your model, the second provider: a model on your computer or network, behind a
    server that speaks the "chat completions" format. Tested against a mock server, not
    yet on a real one.

23. A roofless run: first it stopped after forty calls to the model and waited for your
    "continuous", even if you were not there. Now take the job to the bottom. Tested with
    a fake model, not the real one.

24. Git and Azure DevOps, to look only: two extensions whose tools read and never
    change, assigned to an agent one by one. Git is checked on repositories made for it.
    Azure DevOps is checked against a stand-in service, not a real organization.

25. You are heard while an agent works: it answers between two steps and goes on. An open
    question no longer holds up timers and news. Tested with the real model.

**Next steps**

26. Permissions: "Always agree" for a command, and yes for changes to files.
27. Tell the officer where and when he heard you last time.

### Who Decides the Next Check

| Request | Current behaviour |
|---|---|
| "Prepare me a draft." | Iris delivers the draft. The house rule asks him to get your yes before planning a later check. |
| "Follow the R-418 return to Friday." | The request authorizes R-418 controls. Iris indicates the term and keeps in the same chat the work done. Contacting the courier requires an explicit assignment. |

The timer keeps the person’s message ID, goal, source and term. “Through Friday”
includes the whole Friday in the computer’s time zone at the time of activation. 'Friday at 5
p.m.' ends at 5 p.m. The expiration remains the same instant even if the time zone changes. On a
new request of the person Iris can replace the term, keeping the last outcome and
withdrawing together the old controls.

The awakening enters the inbox. The task to the specialist and his report brings the
monitor ID. Upon expiration or cancellation Iris collects the pending events and
interrupts the work in progress. If you open it on Thursday, resume the next control due
in the same chat. If you open it on Saturday, `/timers` shows the last five monitors
closed in that chat and `/timers <id>` recovers even older ones. Iris closes first when
checking the target. [Timer](../src/runtime/timers/index.ts)

**Proposal still open for drafts.** A `activate <id>` command may bind consent to a
specific recontrol offer. Today consent passes through the conversation.

## 8. How to Add a Module

1. Write your contract in `src/runtime/types.ts`: few functions, with a line of explanation
   each.
2. Create `src/runtime/<module>/index.ts` that realizes it by importing only `types.ts`.
3. Verify the new module in isolation and through the entry point that uses it.
4. Create it in `iris.ts` and pass it to those who use it.
5. Update this page: the module table, its tab, and diagram if the design has changed.

## 9. How to Keep the Documentation Accurate

1. The README introduces Iris. The [CLI reference](cli.md) contains every command and supplies terminal help.
   `CLAUDE.md` records the project conventions. This page describes the architecture.
2. **Upgrade to the same commit as the change.** Each commit that changes how Iris
   works, or how it is used, updates the affected documents and diagrams.
3. **Problems Write down.** If a change brings a limit or a problem, it ends in "Limites
   known" in the same commit: it does not hide.
4. **They read quickly.** Simple words, short sentences, a short tab per module. Here is
   what a module does and how. Keep implementation details in the code.
5. **The diagrams count as the text.** A look must be enough to see all modules and how
   they speak.

Before each commit, four questions:

| He's changed... | So you're updating... |
|---|---|
| what a module does | its card and the module table, here |
| an SDK method or event | `docs/sdk.md` |
| a CLI command or flag | `docs/cli.md` |
| a button or screen | `README.md` |
| a code rule | `CLAUDE.md` |
| the design, or there is a new limit | the diagram, and "Limits known" |
