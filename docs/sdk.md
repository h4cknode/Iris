# Iris SDK for Bun

Import `iris/sdk` to use local Iris agents from a TypeScript or JavaScript application running on Bun. The package ships the CLI, runtime and bundled providers together. It uses Bun’s SQLite driver and the filesystem of the machine running Iris.

## Install

From an application with a `package.json`, install the checkout or an archive built from it.

```sh
bun add /absolute/path/to/iris
```

To distribute a snapshot, run `npm pack --ignore-scripts` in the Iris checkout. Install the resulting `iris-<version>.tgz` in the application with `bun add /absolute/path/to/iris-<version>.tgz`. TypeScript applications should include Bun’s type declarations (`bun add -d @types/bun`). The import path is the same in either case.

## Talk to an agent

```ts
import { createIris } from "iris/sdk";

const iris = createIris();
try {
  const chat = iris.createSession("iris", {
    onEvent(event) {
      if (event.kind === "typing") process.stdout.write(event.text);
    },
  });
  const turn = await chat.send("What do you remember about my project?");
  console.log({ sessionId: chat.id, answer: turn.text, outcome: turn.runs.at(-1)?.outcome });
} finally {
  iris.close();
}
```

`createIris()` opens `IRIS_HOME` or `~/.iris` and ensures the built-in assistant exists once per home. Pass `{ home: "/path/to/data" }` for an independent installation. Agent names address existing agents such as `igli`. A new session gets an ID immediately and becomes durable when it receives its first event.

`onEvent` receives a `typing` event for each piece of the reply as it is written. A `thinking` event is a piece of what the model thinks before it answers, when its provider shows it: it is not part of the reply and is not stored. A `paused` event says that the agent left its work to answer a message sent meanwhile, and goes on with it afterwards. A `stopped` event has `work: true` when that work was stopped too.

`send()` follows the session to a resting point. Its result includes the runs observed, their outgoing message events, their last message text, and outstanding questions. Check `run.outcome` and `run.error` for a failed turn. A question or silent run can end with empty text. Validation, I/O and configuration errors can throw. When multiple clients send concurrently to one session, their input can be handled together. A message sent while the agent is at work there is answered between two steps, then the work goes on. Every `send()` that is waiting resolves when both are done: `messages` holds both replies in order, and `text` the last one.

When the model's service is down or at its limit, `send()` resolves with the failed run, and the `failed` event carries `again`, the time of the next try. What you sent is kept, and goes on by itself while the background process runs: `startBackground()`, or `up()` in your own process. Without it, call `retry()`. An `again` event is another thing: within one run the reply is being asked for anew, and what was typed of it so far is void.

## Approve or decline a tool

```ts
import { createIris } from "iris/sdk";

export async function decide(agent: string, sessionId: string, questionId: string, allow: boolean) {
  const iris = createIris();
  try {
    const chat = iris.resumeSession(agent, sessionId);
    return await (allow ? chat.approve(questionId) : chat.deny(questionId));
  } finally {
    iris.close();
  }
}
```

Display the pending question and its calls to the person before passing their decision. The live `question` event includes its ID, session ID and a `yes` flag for tool approvals. `chat.pending()` also returns the stored questions after reopening the app. Use `answer(id, text)` for a written reply. When the event's payload has a `card`, the agent gave fields and options to show: draw them, and send what the person did with `choose(id, { options: [value], fields: { label: text } })`. The payload's `text` says the same in words, for an app that draws no cards. A choice answers the agent and approves no tool. A decision for an answered or foreign question is rejected. Revoking an assigned tool takes effect even if an earlier run requested approval for it.

## Submit work and disconnect

```ts
import { createIris } from "iris/sdk";

const iris = createIris();
try {
  await iris.startBackground();
  const chat = iris.createSession("iris");
  const receipt = chat.post("Summarize the open items in my workspace.");
  console.log({ sessionId: chat.id, messageId: receipt.id });
} finally {
  iris.close();
}
```

`post()` returns when Iris has recorded the message. The keeper processes it independently. Timers, incoming channel messages and personal checks also need a running keeper. Use `status()` to inspect it and `await stopBackground()` to stop it. Closing a client releases its own observers and database connection. Finish pending SDK calls before closing. Use `post()` when the client needs to exit immediately.

For a keeper embedded in your application, call `up({ signal })`, abort the signal when shutting down and await its promise before closing Iris. `startBackground()` starts the packaged CLI or uses the keeper managed by Iris.app. A keeper in a separate process uses its own provider configuration. To execute an injected model or host, run the keeper in the application that owns it. With an existing keeper, clients submit to that keeper.

## One support agent with separate customer sessions

Create the agent once with `isolation: "session"`. Only a trusted application should call `notifyScoped`. Authenticate the customer and check ticket ownership before routing each message. Use stable IDs from the application database and keep the source name fixed.

```ts
const desk = iris.agent("support") ?? iris.createAgent({
  name: "support", mission: "Handle support requests", workspace: process.cwd(),
  isolation: "session", toolAssignments: ["memory", "send"],
});
const event = iris.notifyScoped(desk, {
  from: "support-inbox", text: "How can I rename a folder?",
  scope: { customerId: "customer-17", ticketId: "case-24", requestId: "mail-1" },
});
console.log(event.id, event.sessionId);
```

Run the normal keeper with `iris.up`. Reuse the customer and ticket IDs for a follow-up with a new request ID. A repeated request ID in that session returns the existing event. The ordinary chat and unscoped notification paths reject this agent. Here `send` records a local message. Use a [scoped extension](extensions.md#session-scoped-tools) for delivery to a verified recipient. The [support example](../examples/email/README.md) demonstrates this with a mail server.

## Keyed messages

Pass `{ requestId: "case-418-start" }` as the second argument of `post` or `send`.
Save the conversation ID before submitting and reuse it after reconnecting. Within that conversation the key
identifies one input for as long as its event exists. Different text or connector with the same key is an error.
Repeating a completed `send` returns its recorded run. Independent submissions can use the same text with new keys.

## Draft assignments

Configure the bundled `forms` connector with `iris set forms FORMS_URL https://portal.example/api`.
An optional `FORMS_TOKEN` supplies a bearer token. Assign `extension/forms/case_read`,
`extension/forms/case_draft` and `extension/forms/case_submit` to the agent. For example:

```sh
iris tools scout add extension/forms/case_read,extension/forms/case_draft,extension/forms/case_submit
```

Start the assignment with `/draft forms Prepare case R-418`, or pass
`{ draftConnector: "forms", requestId: "case-418" }` to `chat.post` or `chat.send`.
With one compatible assigned connector, a request such as “Prepara la pratica R-418 e chiedimi prima
di inviarla” also activates this mode. Use the command for other wording or to select among connectors.
The chosen connector stays pinned for this conversation, including after restarts. A new chat can take a
different assignment. Agent profiles and assigned tools still apply. The draft conversation exposes
only the connector's explicitly classified operations. Shell, generic browser control and delegation are
unavailable there. A connector runs with its host's privileges and must honor its declared operation.

When a draft is saved, inspect the returned pending question and its exact arguments. In the terminal use the
choice or the displayed `/approve ID` or `/deny ID`. In the SDK use `chat.approve(id)` or `chat.deny(id)`.
Free text can request a change. Each scoped action requiring consent takes an explicit, question-bound decision.
An interrupted submission is recorded as unconfirmed. Read the portal for its receipt before requesting another submission.

The Forms API uses these routes relative to the configured base URL:

| Operation | Contract |
| --- | --- |
| `GET /cases/{id}` | Return the case, current draft and any submission receipt as JSON. |
| `PUT /cases/{id}/draft` | Save the supplied `recipient` and `content`, and return a nonempty string `revision`. |
| `POST /cases/{id}/submit` | Atomically check the approved revision, recipient and content against the saved draft. On a mismatch return 409. On acceptance return a nonempty string `receipt`. |

Other trusted connectors can mark manifest tools with `draftAction` set to `read`, `draft` or `submit`.
A submit tool accepts named string fields `recipient` and `content`. A draft tool can return
`{"review":{"tool":"submit_tool","input":{"recipient":"…","content":"…","revision":"…"}}}`.
Iris records the review in the same transaction as the tool result. The submit implementation must use the
reviewed arguments or immutable revision and reject a stale draft. Generic browser clicks alone cannot
enforce this contract on arbitrary websites.

## Follow events and resume

```ts
const chat = iris.resumeSession("iris", sessionId);
for await (const event of chat.events({ afterSeq: lastSeen, signal })) {
  await saveOrDisplay(event);
}
```

Supply the session ID and the last processed event sequence from the application. The cursor is exclusive. Events include input, model steps, tool results, approvals and outgoing messages. The iterator reads saved rows in order and then follows new rows. Breaking the loop, aborting the supplied signal, or closing the session or client releases the observer. Ephemeral text deltas arrive through `onEvent` during a send or when calling `watch()`.

## API reference

Use an agent **name or ID** for `settings`, `listSessions` and the high-level session methods. Methods whose parameter is `agentId` take the stored ID, available from `agent(name)`. Methods that take an `Agent` accept the record returned by `createAgent()` or `agent()`. Re-read the agent after changing its configuration.

| Capability | Public operations |
| --- | --- |
| Agents | `agents()`, `agent(nameOrId)`, `firstAgent()`, `createAgent({ name, mission, workspace?, profile?, toolAssignments? })`, `deleteAgent(agent)`, `settings(nameOrId)`. Creation defaults to the current directory, the ask profile and shell plus memory. Delete is permanent. |
| Models and limits | `models()`, `listModels({ provider?, free?, search?, includeUnavailable? })`, `await refreshModels(provider, signal?)`, `setModel(agentId, nameOrNull)`, `contextOf(agent)`, `setContext(agentId, tokens)`. Listing uses cached catalogs. Refresh first to fetch current offerings. |
| Profiles and tools | `profiles`, `setProfile(agentId, profile)`, `toolChoices()`, `catalog(agent)`, `replaceToolAssignments(agentId, ids)`, `updateToolAssignments(agentId, { add, remove })`, `made(agent)`, `personal(agent)`, `dropPersonal(agent, displayedTool)`. Pass an empty array to revoke all assignments. |
| Conversations | `createSession(agent, options?)`, `resumeSession(agent, id, options?)`, `continueSession(agent, options?)`, `listSessions(agent)`, `sessions(agentId, offset)`, `general(agentId)`, `common(agentId)`, `deleteConversation(agent, id)`, `nameSession(agentId, id, titleOrNull)`, `pinSession(agentId, id, pinned)`, `sessionMarks(agentId, id?)`. Continue uses the latest run or starts a new conversation. `general` is the first conversation its person wrote in, or `null`. `common` is where timers and news without a conversation go: the general one, or the one kept for the first words. A title is one line of at most `MAX_SESSION_TITLE` characters, and `null` removes it. `sessions` gives the title a person set, or the first line. `sessionMarks` lists the named and pinned conversations, pinned first. |
| Messages and observation | On a session use `send(text)`, `post(text)`, `retry()`, `pending()`, `answer(id, text)`, `choose(id, { options, fields? })`, `approve(id)`, `deny(id)`, `watch()`, `stop()`, `history(filter?)`, `modelUsage({ runId?, afterSeq? })`, `events({ afterSeq?, signal? })`, `close()`. `modelUsage` gives the usage recorded for each model response of the session and the names of the tools it asked for, with nothing of what was said. Use `notify(agent, { from, text })` for news from a program. |
| Logs and activity | `events({ agentId, sessionId?, runId?, afterSeq?, since?, kind?, type?, state?, monitorId?, words?, limit?, last? })`, `run(id)`, `runs(agentId, last?)`, `wokenBy(runId)` for the events that woke a run, `asked(agentId)`, `stopped(agent)` for why an agent cannot work now and since when (null when it can), `picture(agent, cardEventId, at, from)` for a part of a picture on a card. Use ISO timestamps for `since`. |
| Memory, identity and instructions | `memory.recall(agent)`, `memory.folder(agent)`, `memory.identity(agent)`, `memory.saveIdentity(agent, original, replacement)`, `memory.instruct(agent, rule)`, `memory.rulesFile(agent)`, `memory.conventionsFile(agent)`, `memory.instructionFile(agent, scope)`, `memory.saveInstructionFile(agent, scope, original, replacement)`. The scope is `"rules"` for the agent's own rules, `"system"` for its own system prompt and `"workspace"` for the conventions of its folder. No agent shares the first two with another. Saves check the original text. |
| Timers and monitors | `timers.set({ agent, by: "person", when, text, says?, title?, sessionId?, source?, request?, until?, replaces?, task? })`, `timers.waiting(agent)`, `timers.list(agent, sessionId?)`, `timers.status(agent, id)`, `timers.edit(agent, original, { when?, text, title? })`, `timers.cancel(agent, id)`, `timers.hold(agent, id, on)` to pause or resume, `timers.runNow(agent, id)`, `timers.agenda(days)` and `timers.history(agent, id, last)`. `days` are the moments the days begin at, then the end of the last; a turn in either answer says when it was or is due and how it went. With `says: {}` the person is told `text` at that time and the agent is not woken; `says: { via }` names a channel. A bounded monitor uses the ID of the person’s requesting event, its session, source and deadline. `list` includes active timers across sessions and can include closed monitors for the named session. Filter the returned records on `sessionId` for a single thread. |
| Providers, tools and channels from extensions | `extensions()`, `setExtension(name, key, value)`, `unsetExtension(name, key)`, `await login(name, { say, open, ask }, signal)`, `await logout(name)`, `await ring(service, bell, what)` to ring a device while its app is closed, through the extension that knows its service. Secrets are masked when reading settings. The host app supplies sign-in prompts and browser handling. |
| Startup configuration | `startup()`, `nativeDefaults()`, `configureStartup({ model?, effort?, maxTokens?, window? }, reset?)`. Reset with `configureStartup({}, true)`. `nativeDefaults()` gives the stored settings with the whole name of the model an agent with none of its own works with: the stored one, then `IRIS_MODEL`, then the one `models/default.json` names. `createIris({ model })` also accepts a model of your own in code, anything with the shape of `Model`, or a factory receiving stored settings. An error it throws with a number `later`, the seconds its service asked to be left alone or 0, says that the trouble passes by itself: the work is kept and tried again. With `yours: true` beside it only the person can put it right, and with `refused: "pictures"` the service would not take the pictures: the agent goes on without them. |
| Keeper and host | `status()`, `startBackground()`, `stopBackground()`, `up({ signal, tell?, everyMs? })`, `awake()`, `keeper()`, `abandoned()`, `dismiss()`, `rest(on)`, `resting()`, `mind(name)`, `minder()`, `host`, `home`. Release a minder you acquired with its returned `leave()` method. |
| macOS | Import `macos` and call `macos.login()` to inspect, or `macos.login("on" \| "off")` to change Open at Login. `macos.permissions()` reads access and `macos.permissions(name)` requests a permission through Iris.app. Names are `accessibility`, `screen`, `system-events` and `chrome`. macOS controls consent. Supply a bundle path as the second argument or set `IRIS_APP`. Build the matching app using `sh apps/macos/build.sh`. |

For the same channel API used by the terminal UI, call `terminal(agent, { sessionId, show, seen?, onSuggestion? })`. It supports `open`, `post`, `send`, `answer`, `choose`, `sendSuggestion`, `chat` over an iterable, `watch`, `flush`, `stop` and `close`. `flush()` can deliver notices from other conversations of that agent. High-level session history and durable event streams are scoped to the specified session.

The SDK exposes the agent’s ordinary capabilities through the same assigned tools and permission checks as other Iris interfaces. Every model is a program in `models/`: the SDK imports none. The [CLI reference](cli.md) lists provider-specific configuration keys and the equivalent terminal commands.
