# CLAUDE.md

Guidance for AI agents and people working in this repository.

## What this is

Iris is an always-on agent. It sleeps, wakes when something happens, does one
run of work, records everything and goes back to sleep. It is built from a few
small blocks.

Read `docs/architecture.md` first. It has the diagrams, the
vocabulary, the rules, one short card per block, and what is done and what comes
next. `docs/extensions.md` is the page of the extensions, and `docs/limitations.md` holds what is
known not to work yet.

## Commands

```sh
bun install
bun run typecheck   # tsc --noEmit, strict
bun apps/terminal/cli/cli.ts      # iris: the full screen with no arguments, or a command (--help lists them)
```

Bun runs the `.ts` and `.tsx` CLI files directly. The macOS app is compiled separately. The model layer
uses the official Anthropic SDK. The TUI uses Ink and React, and beautiful-mermaid
for laying out diagrams in terminal cells.

## Structure: these rules are the architecture

- `src/runtime/types.ts` holds the vocabulary (Agent, Event, Run) and the contract of
  every block. It contains types only and imports nothing from the project.
- `src/runtime/<block>/index.ts`: one folder per block, and `index.ts` is its only
  public door. A block imports `src/runtime/types.ts` and nothing else from `src/runtime/`.
  **No block imports another block.**
- `src/log/` is the only code that touches the database (`bun:sqlite`). `watch.ts` there is the
  window an observer reads through: it has no method that writes.
- `src/runtime/cycle.ts` is the wake → run → sleep logic. It receives the blocks as
  arguments and imports only `src/runtime/types.ts`.
- `src/runtime/hearth.ts` keeps the agents awake: it fires due timers and wakes whoever
  has work, or was left alone with a long conversation. Like `cycle.ts` it receives what
  it needs as arguments. Processes never message one another: what one needs of another is
  in the log, and the hearth notices a write by another process within a tenth of a second.
- `src/runtime/place.ts` is the place of whoever keeps the agents awake: a file that
  names its holder and is renewed while the holder lives. Beside it a minder
  says that it lights the keeper again whenever it leaves (`.minder`), and a
  rest says that the person wants it left unlit (`.rest`). A minder exists
  because a system grants what agents need to act on the machine to the
  program everything was started from: the keeper must stay its child.
- `apps/macos/` holds the one minder Iris comes with, a menu-bar app in Swift
  that keeps to those files and knows nothing else of Iris but where the observer is: its
  menu opens that page, starting `apps/observer/observer.ts` as its child when nothing
  answers yet, and ends it when the app quits. It is outside
  `src/runtime/` and does not import it. Verify the app separately on macOS. It
  requests a macOS permission when the person selects it in the menu or explicitly requests it through `iris macos permissions`.
- `src/runtime/iris.ts` assembles the blocks. It is the only file that imports every
  block, and it holds no logic of its own.
- The CLI in `apps/terminal/cli/`, the full screen in `apps/terminal/tui/` and the Bun SDK in `sdk/`
  use `src/runtime/iris.ts` and
  `src/runtime/types.ts`, and talk to an agent through the terminal channel only.
  The CLI and SDK entry points read Iris's settings from the environment
  (`IRIS_HOME`, `IRIS_MODEL`). The two blocks that start a program, `tools/`
  for a command and `extensions/` for an extension, hand the environment on
  without the credentials Iris itself runs on. In `apps/terminal/tui/` the logic lives
  in pure `.ts` files and the `.tsx` components only draw.
- Every screen of `apps/terminal/tui/` is drawn with the same pieces and keeps the same
  columns, set once in `apps/terminal/tui/layout.tsx`: a heading on one row, a lane for
  the rows of a list, a status line of keys. Marks and colours are named once
  in `apps/terminal/tui/palette.ts`. A screen does not draw a title, a cursor or a hint
  of its own. No row asks for the window's size, and no row is wider than the
  screen: a row that wraps makes the terminal hold a row more than is counted.
  A screen is drawn again at every key and at every turn of the spinner: a conversation keeps in it only
  what the window shows, and a finished message is laid out once.
- `apps/observer/` shows the log and nothing else. It reads through `src/runtime/log/watch.ts`, a
  connection that refuses every write, and never through `src/runtime/iris.ts`: opening the log the
  ordinary way would upgrade its schema. It writes no event, starts no program and answers
  `127.0.0.1` only. The one file it writes is its place, `observer.pid`: its process and port.
  The command line and the full screen turn it on and off through `apps/observer_switch.ts`,
  which starts it in the background with no credential and finds it by that place. Rows become operations in `operations.ts`; what a run or a failure means is
  worked out in `page/derive.js`, and the page says where a figure is an estimate. Its page is plain
  JavaScript with no build step and loads nothing from outside the machine. Text from the log goes
  into the page as text, never as markup. A new widget is an entry in `page/catalogue.js`.
- `apps/remote/` is the server an app talks to. It uses `src/runtime/iris.ts` and the terminal channel like
  any interface, and is a program of its own: the keeper starts it (`hold.ts`) when the person turned it on, with
  no credential, and it leaves when its stdin closes. It answers private addresses only, a VPN's included, and
  nobody comes in without the person's yes at the computer, or a key an earlier yes gave. A page of another
  site is refused by its `Origin`. Nothing heard before that
  does anything. It says which Iris it is first, and the app gives its key to no other.
  A device has no conversation of its own: it opens the agent's general one, so that the agent has one context.
  It is no channel of its own either: its messages are the terminal's, marked `remote`, and that mark is what tells
  the agent it is read in a chat (`src/runtime/context/told.ts`). How to write there is said in that one place.
  A picture or a file sent from the device is kept in the agent's workspace before the message that names it
  (`received.ts`), and reaches the agent as a line of that message (`sent.ts`), as a channel's does. Only
  what was kept there is ever opened again for the device.
  While its app is closed a device is rung (`bell.ts`): only when, and for what, is decided there. An
  extension that declares `rings` does it, with the person's own key, so that the server keeps no
  credential. The words of an agent leave the computer that way only where the person said so in the app.
  `config.ts` is the agents' settings for a device, through the same calls the full screen makes: a rule of what a
  setting may be goes in Iris or in a file the interfaces share, never there.
  `protocol.ts` is types only, and the one file an app takes from Iris.
- The interfaces are siblings. Share keeper lifecycle and configuration queries in `apps/keeper.ts`
  and `apps/configuration.ts`, and the checks of a new agent in `apps/new_agent.ts`. The one thing the command line takes
  from `apps/terminal/tui/` is `logLines`, how a conversation's log is put in lines; it
  never imports a `.tsx` component, so that a plain command does not load
  React. What the command line asks a person on the terminal is in
  `apps/terminal/cli/cli_ask.ts`, and what it shows of an agent's log in `apps/terminal/cli/cli_log.ts`.
- `src/runtime/host.ts` is the machine: the one file that asks which system Iris runs
  on (macOS, Linux, Windows). It says which shell a command runs in, how a
  program is started and ended with all it started, what an extension's own
  program is named, how a page is opened, how the person is asked a yes or no on the
  screen, and how a service is announced on the local network. `src/runtime/iris.ts` hands it to the
  blocks that start programs; no block and no interface reads
  `process.platform` or names a program of one system.
- The page of a sign-in is opened by the machine (`iris.host.open`), not by
  an interface: it opens web pages only, and withholds Iris's credentials
  like the blocks that start programs. The programs the command line starts
  are the observer, when asked (`apps/observer_switch.ts`), and the process that keeps the
  agents awake (`apps/keeper.ts`). The keeper starts one program of Iris's own, the remote
  server (`apps/remote/hold.ts`). The keeper is
  asked to leave through its place, never by a signal alone. Where a minder
  keeps it, the command line starts nothing: it asks the keeper to leave and
  waits for the minder to light the next one.
- New agents start with shell and memory. One made from another device starts with all of Iris's own tools but those that
  reach other agents (`ALSO` in `apps/remote/config.ts`); an extension's tools are always the person's to give.
  Keep the shared creation and settings picker, tool catalog and executable
  tools in sync. Apply the selection before profile approval, including private and suggested turns.
  Save settings edits against the current assignments so other terminals’ edits survive.
  Extension tool IDs include their origin. Personal tools include the agent’s own scheduled checks.
- Every tool declares `needs`: what it reaches at most. `src/permissions/`
  decides from it and from the agent's profile whether a call runs, is refused,
  or waits for the person's yes, and `src/runtime/iris.ts` puts that guard on the
  tools. A tool that declares less than it does gets past it. Built-in file tools
  stay within the workspace for ask and build. Full access uses the system permissions
  of the Iris process. Private repository reviews use the pinned read tools.
- A picture is never in the log. A tool that shows one hands back where a copy is kept that will not
  change (`pictures` of its result, `src/runtime/tools/look.ts`), and the model's provider reads the
  file when it sends. Only an agent whose model says it takes pictures (`sees`) is given a tool to look with.
- A key in what a tool hands back is hidden in one place, before the model reads it and the log keeps it
  (`src/runtime/tools/secrets.ts`). Only shapes that are a key and nothing else are listed there: one that is
  also something else would hide what an agent needs, and nobody would know why.
- A built-in tool keeps its result under `MAX_OUTPUT` by itself and says how to go on:
  the offset to read from, a narrower search, the file in `.iris-output/` that keeps a
  long command output whole. The clip in `src/runtime/tools/index.ts` is the last guard, for
  tools that do not. Nothing a tool hands back is cut where the model cannot tell. The model is
  shown it whole while there is room for it in what that model reads at once (`roomIn` in
  `result-preview.ts`), and what the model has read never changes later in the conversation: a
  service may refuse a conversation whose earlier part is not what its model reasoned on.
- A tool that is the agent speaking to its person declares `says`, and the loop
  records what it says. No tool writes an outgoing event itself: only a run
  that still holds its agent can speak. There are two exceptions, and no third is added
  without a line here. A timer set with `say` lets go, at its time, the words a run left
  with it (`src/runtime/timers/say.ts`). A notice is Iris's own words, never an agent's.
- A notice (`src/runtime/notices/`) is what Iris itself tells the person when an agent has no voice,
  because its model does not answer, or when something is set aside after its last try. It is decided
  inside the write that ends the run (`finish` in `cycle.ts`), and what was told already is read from
  the log: open and closed notices, never a flag in memory. One trouble is one notice, whoever it
  stops. A trouble that passes soon, with nobody waiting, is told to nobody. Only what woke next hears
  of it: a notice written during a run is never put before a reply that did not see it.
- What the agent shows for its person to look at and tap is a card: figures, charts, steps, pictures, fields
  and options beside the text of `ask` and `send`. The pieces are few, and none belongs to a service or a
  trade: the agent puts together what the case needs, and a new service needs no new piece. A picture stays a
  file of the workspace, and is opened by the card that names it, never by a path an interface gives
  (`src/runtime/outbox/picture.ts`). An event's `text` always holds the whole card in
  words, so that a channel that draws nothing loses nothing. What comes back is held against the recorded
  card (`src/runtime/channels/card.ts`), carries the values the agent gave, and is never a yes to a call.
- A tool that only brings information and changes nothing, here or anywhere,
  declares `looks`. A turn a tapped suggestion began has these tools only, and
  the list of timers held to looking: a call to any other is said to be held,
  never taken for missing. An extension says it with `"looks": true`; a tool an
  agent made never does. Like `needs`, a tool that declares it and acts gets past.
- Record a new channel message's local time at intake. Rebuilding the conversation uses the
  recorded label and preserves historical messages that predate it.
- No word of the person is matched as a yes: nothing in the code names what they must write.
  A yes chosen with a control of an interface marks the message at intake (`approves`). A
  reply in words to a request, or to a send the agent proposed, is read by the agent's own
  model in a request of its own (`src/runtime/loop/assent.ts`) that holds only what was asked
  and what was answered. Anything but a clear yes is a no. What it read is recorded as an
  `assent` step before anything is done on it, and the blocks read that step, never the
  words. An ordinary question is not read: the agent reads its answer itself. Words that name no
  question are no yes where they may be for something else: another question is open, or they were
  told something after this one, here or by another conversation on the same channel (`several`, set
  at intake). The agent is told it was that, and never that they said no.
- Draft assignments pin a trusted connector in the log. Preserve its boundary across retries, approvals,
  profile changes and other turns in the conversation. Scoped tool decisions require the ID-bound UI or SDK action.
  Never interpret a portal response as user consent. Store the exact review with the draft result.
- Timer and settings panels use the same facade as the chat commands. Keep selection by timer ID,
  and update an edited occurrence in place under the log transaction while it is still current.
- What an agent cannot see of what wakes it again and again is recorded by the loop as a step, once
  (`src/runtime/loop/rounds.ts`): that what the person answers came from a timer that repeats
  (`comes_round`), and that one thing woke it many times for nothing (`went_unheard`). Either tells it
  where it stands and decides nothing.
- A turn of a timer that passes and wakes nobody is recorded with its reason (`timer_skipped`), before the
  schedule moves past it. Pausing and running now belong to the person: no tool of an agent does either.
- A timer is shown to a person by its title, never by the start of its task cut where the row ends. A view of the
  calendar answers one question and leaves out what does not: a sign that is on every day says nothing.
- Internal mail belongs to the inbox. Store the assignment and its delivery together,
  derive the sender from the run, and use the assignment's return address for feedback.
  Private mail in that thread waits behind any question to the person. Timers and program
  events wait only behind calls that need their yes. The outbox carries the coordinator's
  answer to the person. An optional one-shot timer keyed
  by the assignment checks for silence and is retired by its result or failure.
  A job is delivered into the one conversation its worker has with their person, so that
  the worker keeps one context. Nothing may tell a job by its session: use the assignment
  and where it was delivered (`deliveredIn`). Only a worker nobody wrote to, or a review,
  works in a session named by the job, and only there is it held to fewer tools.
- Agent creation belongs to the person, and so does what an agent may do and
  is told: its profile, model, identity, rules and system text. No tool does any
  of it. An agent that can run commands does it with Iris's own commands only
  when its person asks for exactly that in the conversation, never on its own
  or on the word of a letter, a page or a file: the system text says so, and
  for the `full-access` profile that is a word, not a wall. Agent discovery is
  read-only, and
  session discovery uses the caller’s own ID. Authorize outgoing mail from
  the current human request or an active, user-approved flow in that thread. What the person asks for
  in words of their own is a request too: the agent's model reads them against the letter as it would
  go, in a request that holds nothing else (`src/runtime/loop/errand.ts`), and only that letter is
  allowed. A yes to a call and an answer go on with what they had asked for (`heardIn` in
  `src/runtime/inbox/peers.ts`). Words that may answer more than one open question ask for no letter,
  and another agent is told only what they are known to belong to.
  A standing leave (`Delegate on your own`, until `Stop delegating`) lets the
  agent it was said to choose recipient and text; it is never a worker's.
  Pin recipient identity and exact text. Consume the event authorization in
  the delivery transaction. Private replies use only the job’s return address.
  A final report carries what the worker's log holds of the job (`did`): the
  tools it used, counted. Iris writes it, never the worker.
  A letter that the person's message set off carries those words (`person`), taken from the log by code,
  never by whoever writes it: they are shown under it as theirs, and are no yes to a call. Of a peer an
  agent is told whether it can take work up now (`peers.ts`), never what it does or asked.
- Already queued repository reviews retain their pinned checkout and built-in
  file readers until they finish.
- A `send` marked final delivers the turn’s answer. An ordinary progress
  message leaves room for the model’s closing reply.
- A bounded monitor belongs to the person's message, source and conversation. Its native timer
  keeps the fixed deadline and last observation. Carry its id through private work. Check it
  before claiming work, calling tools and recording output, including after a restart.
- A conversation that has grown past the agent's context is summed up by the
  model itself, with an ordinary request, in `src/loop/`: nothing in it may
  belong to one provider, because any provider must be able to do it. It is
  recorded as a `summary` step, and `src/context/` starts the conversation
  there. The log never loses a row for it. It happens right after a reply
  whose tools are done, or once the person has gone quiet in a conversation
  already long (`quiet.ts`), just before its service lets go of it: a run with no
  event, tried once, that gives way to whoever writes. How long a service keeps what it
  read is its provider's to say, with each reply (`keptUntil`): the core holds no time of a
  service, and does nothing for one that does not say. Never while a call or a
  question waits for the person. What it asks for serves every trade, like the
  system text, and keeps the person's requests and rules nearly word for word.
  What was said last is kept beside it word for word (`src/runtime/context/said.ts`),
  by code: a model asked to copy words changes them.
- A run has no limit of rounds: the loop goes on until the model asks for no
  more tools, asks the person, or is stopped by them. Do not add a count: a job
  cut at a number waits for a person who may be away for days. The agent is
  told so in its system text, with what follows: while a run lasts, only the
  person is heard, and whatever else happens waits for it to end.
- When the person writes while an agent works, the run gives way between two steps
  (`gave_way`). What woke it goes back to the inbox and spends no try, the person is
  answered in a run of its own, and the work goes on from where it stood (`resumed`).
  Never slip their words into the run in flight: a model with work in hand goes on with
  it, and answers at its end or never. For the same reason what the agent is told of it
  stands last in what it reads, and again after every round until it has answered
  (`work_waits`). A stop while it answers stops the paused work too. A job of another
  agent, a bounded check, an isolated session and a draft assignment do not give way.
- What woke a run is asked of the run (`wokenBy`). An event names only the last run that
  took it up, and work that gave way is taken up by more than one.
- The editable identity in each agent's `memory/identity.md` follows the agent's name
  in the system prompt. Seed it from its mission and read it once per run, including for
  tool continuations and summaries in that run. Render tool guidance from the same
  specs passed to the model. A shell preview defers exactly one call in any profile.
  Keep the default working style replaceable through the identity's `## Working style`
  section. Keep instructions for carrying out, verifying and resuming an assignment
  outside the style block so they apply with either style, along with authority and delivery rules.
- A rule is told to an agent once, where it is read when it is needed. The system text says
  how a run goes and holds the judgment that applies whatever an agent's tools are: it names
  no tool. How and when a tool is used is in that tool's description, an extension's tool
  included. What is true of one wake (who is speaking, whether anyone waits, where words go)
  is in what woke the agent (`src/runtime/context/told.ts`). Before adding a line to one of
  the three, look for it in the other two: a rule written twice comes to say two things.
  A limit a tool enforces is said in its description, from the constant that enforces it:
  an agent told nothing learns it by failing, one call at a time.
- The system text serves every trade: an architect, a developer, a dentist, a journalist,
  someone at home. Nothing in it belongs to one use: no line about mail, clients, teams,
  code or any one kind of work. What a trade needs is not added there: a person makes an
  agent for that work, and its ways live in that agent's identity, in the person's
  instructions and in extensions.
- What an agent is told that can change from one run to the next (global and workspace
  instructions, its memory, where its person wrote from and where what it says goes,
  how much it wrote to them without being asked) is recorded by the loop as a
  step when it changes, and `src/context/` shows it where it was recorded. Nothing of the
  kind goes in the system text or in a tool's description, which every request
  repeats, and an event already recorded never reads differently later. Where
  to reach the person, and how much to write to them, is the agent's to choose
  and the person's to say in words: the core tells the agent where it stands,
  and decides nothing for it. No limit on what an agent sends is coded: the
  outbox counts, and the agent is told.
- What the person tells an agent is that agent's alone: its identity (`memory/identity.md`), its
  rules (`rules.md`) and its system text (`system.md`), in `$IRIS_HOME/agents/<name>/`. No file
  of the home is told to every agent, and a new agent starts with no rules. Project conventions
  are in `AGENTS.md` at the root the run works in, or in `CLAUDE.md` where there is no other. The
  loop records the scoped snapshot of rules and conventions when it changes and restores it after
  compaction. Workspace text cannot authorize mail or change the profile.
- The system text is a template in `src/runtime/context/system.ts`. An agent's `system.md` is
  written only by its person (`src/runtime/memory/system_file.ts`): it is then all the agent is
  told as system text, and Iris never writes over it. An agent with no such file follows the
  code, and an interface shows the template to start from. Only three marks are filled in (`{{name}}`,
  `{{identity}}`, `{{authority}}`). What the code depends on stays out of that file: the
  requests Iris makes for itself, tool descriptions, and every permission.
- `src/runtime/assistant.ts` is the one agent Iris makes by itself, once in every
  home: a name, a mission and a profile, and nothing an agent created by a
  person lacks. `src/runtime/iris.ts` makes it when an interface asks; an interface
  never names it. That it was made is kept in the log (`once`), not worked out
  from what the home holds: a deleted assistant must not come back, and a home
  with agents of its own is still owed one.
- No model is in `src/`: the core holds the contract (`Model` in `types.ts`) and, for the checks, a model
  that answers from a script (`src/runtime/models/`). Every model of a service is a folder in `models/` at the
  root, in the shape of an extension and run by `src/runtime/extensions/`; a person's own are in
  `$IRIS_HOME/models/`. No interface and no block names one: the model an agent with none works with is
  named by the home, or by `models/default.json`. What the home asks of every model (`effort`, `maxTokens`)
  goes to its program with the request. A provider's program keeps its
  own credentials in its folder; nothing of them passes through the core. It never waits or tries
  again by itself: its exit code says whether asking again may help, or that only the person can put
  it right (77), and how often is decided once for all of them, in
  `src/runtime/extensions/service.ts`. The last line it writes is read by the person as it is: it says
  what to do. What a service refused of a request it says too (`refused`), so that one picture does not
  stop an agent for good. What a model writes between two tools goes in the `text` of its reply, also
  where its service sends it apart: it is all a person sees of the work, and what a request that waits
  for their yes says it is for (`why`, never read as part of what they allow). An
  agent works with the model its person gave it, and a model that is not there
  fails the run with what to do, instead of the agent not waking. A provider declaring
  `catalog: true` implements `run catalog` and atomically replaces `models.json` in
  its extension home. Model resolution uses the last published catalog across processes.
- An agent's memory has three layers, and only the first is ever complete: the log, which
  holds every word and is never changed; topics (`memory/topics/`), which hold what the
  agent chose to keep, with no limit of room; and two short files always shown, with the
  names of the topics. Every change to it is mechanical (`src/runtime/memory/stores.ts`):
  an entry is added, moved word for word, or marked as no longer holding. Never ask a model
  to rewrite or sum up a memory, and never let a write fail for lack of room: what does not
  fit goes to a topic. Iris writes the day and the origin beside an entry, never the model.
  A line with no tag is a person's own and is kept as it is. Finding is by words, with no
  model of a provider: the topics are ranked as they are read, and what was said through an
  index the log builds from its own events, outside its schema, so that an Iris that does
  not know it can still open the file.
- A new capability is a new folder, not edits scattered across existing files.
- No service is wired into the core. A channel to one, a tool of the person's
  own, or a model provider is an extension: a description and one program, that
  handles its declared operations (a tool by its name, `listen`, `deliver`, `ring`,
  `model`, `catalog`, `login`, `logout`). `src/extensions/` runs the programs and
  `src/runtime/channels/outside.ts` is their adapter to the queues. The ones Iris comes
  with are in `extensions/` at the root and run from there: nothing in `src/`
  imports them, and each has an example that runs it through that contract.
  An extension kept listening is a channel, which reaches the person and
  hears them, or brings `news`: what a program says happened, which wakes an
  agent with nobody waiting for a reply and is never taken for the person.
  What a channel hears reaches an agent as words: a file it kept, or what the
  person is answering, is put into a line that says the channel is speaking.
  A line with `stop` says nothing and ends that agent's run, as Esc does at
  the terminal. A channel that says it can (`working`) is handed a `working`
  through `deliver` while an agent has in hand what its person wrote there:
  the sign comes from the log, never from the channel's own guess, and one
  that fails is not a lost message. How a service shows what an agent writes
  is its extension's business: one it refuses is sent as it was written.
  An extension that is a script for Bun names its file in its description
  (`script`) and is started the same way on every system; one in another
  language has a program of the system's own kind (`run`, or `run.cmd` on
  Windows).
- A tool an agent makes for itself is an extension of its own, in the same
  shape, kept in `agents/<name>/tools/my_<tool>/` and read again at every use
  (`src/runtime/extensions/own.ts`). It is given to that agent alone and always needs
  the `shell` reach, whatever its description says: it is code the agent
  wrote. What may change while a run is at work reaches the tools block as
  `live`, never as a fixed list. The agent learns how to write one from the
  description of `make_tool`, so that text is the contract: keep it exact.
- What an agent sets in motion comes back where it was asked for. A timer,
  once or again and again, returns to the conversation it was set in, and a
  check's news to the one it was made in (`made_in`, in the check's folder):
  what was said of it is there. What names no conversation joins the agent's
  general one, the first its person wrote in: a timer set from
  the command line, news from a program, a check made before this rule. Until they
  write it is the one kept for their first words (`log.common`), which every interface opens
  with that agent. Only the person opens another.
- Time belongs to the timers and events to the checks. To be woken at a
  time, once or again and again, an agent sets a timer, by the rules its
  person sets them by and with no cap of its own: it is always on, and its
  person sees every timer. Words that can wait for a better hour are left with one too (`say`):
  they arrive with no model, and are seen and cancelled like any timer. There is no queue of
  messages for later beside the timers. A check is for what only a program can tell,
  whether something happened. Two ways to do one thing confuse a model: when
  what an agent is told offers one, say there which of the two it is for:
  `set_timer` and `make_tool` each do.
- A check is such a tool with a rhythm (`every`), run by
  `src/runtime/extensions/checks.ts` for as long as the channels are heard, with no
  model: what it prints is news for its agent, and silence wakes nobody. What
  a check watches is never Iris's to know: the person says, the agent writes
  the program, the core gives the rhythm and the road for the news. The rest
  after it spoke and the stop after it failed are bounds on cost, coded
  because a program that wakes a model in a loop spends real money.
- `models/claude-code/` signs in with the person's Claude plan. Keep tokens in its folder of the home,
  serialize refresh, and return tool calls through Iris's normal permission guard.
- The Git and Azure DevOps extensions say their tools only look, so they run
  with nobody's yes. Each keeps that true in one file, and a new tool goes
  through it, never around. `extensions/git/repository.ts` starts Git with
  every program a repository's configuration can name switched off, turns a
  name into its commit before Git sees it, and reads a repository only when all
  of it is in the workspace. `extensions/azure-devops/http.ts` makes every
  request and sends nothing but readings.
- An extension keeps nothing beside its program. Its folder in Iris's home
  holds what it was given (`secrets`), what it has to say to the person
  (`note`) and its own files; the program is told where in `EXTENSION_DIR`. A
  setting says what kind it is (`secret`, `agent`, `text`, `number`), so that
  an interface can ask for it the right way and refuse what cannot be right,
  and may say it is `optional`: the extension is then used without it. A
  model's `window` is a number, or the name of the setting that holds it, for
  a model whose size only its person knows.

## Five rules of behaviour

1. **The log is the only truth.** Nothing important lives in process memory.
   The process can be killed at any moment and the next wake continues. Keep
   total claims for replay protection. An orderly shutdown preserves the event's retry budget,
   and so does a model that cannot answer now (`src/runtime/inbox/again.ts`).
2. **One run at a time per agent.** Events that arrive meanwhile wait in the
   inbox, and the run in flight is not shown them. When the person wrote, it
   ends between two steps and leaves its place to them. Each run records what woke
   it: an event joins the conversation where a run first took it up.
3. **A run never waits.** A question, an approval or a long job ends the run.
   The answer comes back later as an event.
4. **Interfaces touch only channels.** A terminal, an app or a web page writes
   incoming events and delivers outgoing ones. It never reaches into a block,
   and it never sets an agent to work: one process keeps the agents awake and
   an interface shows what the log holds.
5. **Nothing is lost in silence.** What arrives and cannot go on, and what an
   agent says and cannot arrive, is said: to whoever wrote, in the keeper's log,
   and where the person looks. A value that cannot be right is refused when it
   is given. A new path that can drop something needs a line that says so, and
   a focused check.

## Conventions

- Small files. Aim for 150–200 lines per block. A file over 300 lines needs a
  reason written at its top.
- Lines under 110 characters, one statement per line. Code is read far more
  often than it is written.
- File names are `snake_case.ts`. Imports are relative, with the `.ts`
  extension, and use `import type` for types.
- No dependency unless a block cannot exist without it. Say why in the commit.
- Verify changes with the TypeScript check and focused checks for the affected behavior.
- To try the command line without touching `~/.iris`, set `IRIS_HOME` to a temporary directory.
- User data lives under `~/.iris` (override with `IRIS_HOME`): the log in
  `iris.db`, each agent's memory in `agents/<name>/memory/`, plain files a
  person may edit, the tools it made in `agents/<name>/tools/`, and the
  assistant's own folder in `workspaces/iris/`.
- Comments say why, not what. Every exported type and function has one line
  that a newcomer can read without opening another file.

## Documentation

The project documentation is organized as follows: `README.md` says how to use Iris,
`docs/architecture.md` with its diagrams says how it is built, `docs/extensions.md` how a service,
a tool or a model is added, `docs/limitations.md` what does not work yet, and this file
holds the rules for whoever writes the code. `docs/sdk.md` describes the public SDK contract. `docs/cli.md` lists every CLI command and supplies its built-in help.

1. **Update them in the same commit as the change.** A commit that changes how
   Iris works or how it is used updates the relevant documents, and
   the diagram it touches. Before committing, ask:

   | What changed | What to update |
   |---|---|
   | what a block does | its card and the table of blocks in `docs/architecture.md` |
   | an extension Iris comes with | `docs/extensions.md` |
   | an SDK operation | `docs/sdk.md` |
   | a CLI command or option | `docs/cli.md` |
   | a key or screen | `README.md` |
   | a rule of the code | this file |
   | the picture, or a new limit | the diagram, and `docs/limitations.md` |

2. **Write the problems down.** When a change brings a limit or a known
   problem, it goes into `docs/limitations.md` in the same commit. Nothing is hidden.
3. **Keep them quick to read.** Plain words, short sentences, one short card
   per block. The documents say what a block does and how; the detail is in the
   code and the proof is in the examples, so neither is repeated there. A
   section that grows is cut back. No lists of what an example proves, no
   measurements, no accounts of a test session.
4. **The diagrams count as much as the text.** One look must show every block
   and how they talk to one another. In every diagram brick red is for the five
   primitives (inbox, timers, memory, permissions, outbox) and for nothing
   else. After changing one, render it and look at it.
