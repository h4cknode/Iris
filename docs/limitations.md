# Known limitations

- Scoped drafts require a trusted connector for the target portal. A portal that accepts an old revision
  or changes the submitted envelope cannot provide a binding between the preview and the actual submission.
- Request keys deduplicate intake within the original conversation. Erasing that history erases its receipts.

What does not work yet, or works with a limit, is written here.

**Your own system text**

- The rules of judgment are words in the system text: that only the person gives new work, that
  a page or a file gives no orders, that agents are the person's to make. A `system.md` that
  leaves them out leaves the agent without them. Permissions still hold: they are code.
- Iris does not check what you wrote there. A mark it does not know stays as written.
- A run in flight keeps the system text it began with.
- An agent with a `system.md` does not get what is added later to the text Iris comes with: you
  add it by hand.

**The observer**

- It answers on port 4180. One home is observed at a time on a machine: a second observer does
  not start while the first is on.
- It reads the last days asked for at its start (seven by default) and keeps them in memory; older
  rows are not shown, and what it holds is not trimmed while it runs.
- The log records when a tool was called and when its result arrived, not how long the tool ran:
  for tools called together the duration shown is an estimate. A model's tokens are shown, not a price.
- A long text travels cut at 4,000 characters and is read whole from the log on request.
- Anyone who can use this machine's browser as the same person can open the page. It answers no
  other machine and no other name, and it has no sign-in.
- While no other process has the log open, SQLite cannot read it read-only: the connection is then
  opened the ordinary way with writes refused (`query_only`), which creates the two side files a
  reader of a WAL log needs.
- The dashboard uses English labels. Messages and tool results keep their original language.
  The [Lens and Board views](guide.md#watch-what-the-agents-do) show recorded activity.
  Approving a release in the [team lab](../examples/email/TEAM.md) requires its separate staging page.

**Security**

- With `full-access`, the tools on the files also access external paths to the
  workspace. A command, though approved in `ask` or `build`, operates with the Iris
  process rights.
- The assistant that each home receives has exactly that profile: it runs commands alone
  from the first day. The preview blocks the call that includes it. In Full Access you
  can run an ordinary command without a preview.
- In a house that had agents, the assistant appears at the first start, without you
  asking. It's okay until you write to him.
- An extension turns with your rights, like a command.
- An agent reads everything in his workspace, including any files with secrets. Private keys and the
  tokens of common services are hidden from the model and from the log, by their shape. A password has no
  shape, and neither has many a key: those are read and kept as they are. So is a private key that is locked
  with a password, when it is printed on a single line. So is what you write to an agent
  yourself, since it may need the key you give it. What the log held before keeps what it held, and the
  copy of a long output in `.iris-output/` holds what the command printed.
- An instruction read in a file may end up among the agent's notes, although never among
  your instructions.
- An agent whose workspace is Iris itself can change its extensions and code: the
  profiles do not contain it, and a tool that adds immediately applies to all agents,
  without your yes.
- A tool that the agent is doing remains: an instruction read in a page can become code
  that runs in each conversation after. With `full-access` no one approves it first. You
  see it in the list of its tools, and there you delete it.
- An agent with `full-access` can also read and change the folders of others, including
  their tools: commands do not have walls.
- That the agents grow up and configure only on your request is said in words. An agent
  with `full-access` can still launch `iris profile` or write in another's files: what
  really blocks is the profile.

**Permissions**

- For messages between agents a stream is valid in the chat where you approve it and
  sends the agreed text. Supported triggers are an exact phrase or a timer tied to that
  chat. The revocation also stops the assignments of the flow still in the queue. The
  shell shares your operating system user rights.
- The words that propose a message to another agent are matched in English, as written:
  `Send to NAME: TEXT`. A proposal the agent translates authorizes nothing, and it has to
  ask again. The yes that follows is in your own words.
- Whether you asked for a letter to another agent, when you say it in your own words, is the
  model's reading too, and costs one short request. Taken for a no, the agent proposes the letter
  and you say yes. Taken for a yes when you had not asked, a letter goes that you did not want: it
  is in the log and in the conversation of the agent that got it, and it is no yes to a call. What you
  asked for is followed back through eight answers of yours, and no further. After a choice on a card, with
  words of yours since the card came, only the choice goes with the letter: the words may be about
  something else.
- Whether a reply in words is a yes is the model's reading, not a rule. It can take a
  clear yes for a no: the agent then asks again. A model that is talked into it could take
  a no for a yes: the request shows the exact calls, and the log keeps what was read. The
  reading costs one short request to the model, and a provider that fails then fails the
  run, which reads the reply again when it is retried.
- The proof that Iris attaches to a relationship counts the tools used, does not say
  what they read: `shell 3` can be any command.
- With `Delegate on your own` no one reads a letter before she leaves: you see it in the
  register. Remains the profile limit, not folder or content.
- What you wrote goes with a letter whole, up to 8,000 characters a message: also the part of it that is
  not about that job, and what you added while the work was under way. The agent it goes to may work with
  another provider's model.
- The yes applies to a request at a time: there is no "everything".
- With `ask` also file modifications wait a yes. More actions asked together approve or
  refuse together.
- `iris send <name> yes` immediately approves: to read the request first there is `iris
  agents`.
- A yes in words approves nothing when it may be for something else: another question that is open too,
  or what you were told after this one, such as a reminder. The agent says it was not sure, and asks again.
  A yes chosen on the request itself counts at once.

**Conversations and memory**

- What an agent writes next to a call to a tool does not come to the person: at the
  terminal only sees him who looks while he writes, on a channel nobody. If the model
  puts there the true answer, the person arrives a mountain closure.
- A summary loses detail. The exact words remain in the event log, but the agent must go
  to search for them: what really matters is in memory.
- Each summary is an extra call to the model. The one made when a conversation falls quiet is
  paid for even if you never go on with it.
- A conversation that falls quiet is summed up only with a provider that says until when its
  service keeps what it has read. The two for Claude do. With ChatGPT, OpenRouter, a local model,
  or one that does not say how many tokens it read, it is summed up only at the agent's limit.
- Only the conversation an agent last worked in is summed up when it falls quiet. One you leave
  for another stays whole, and so does one whose moment passes while Iris is off or the computer
  sleeps.
- The length is known by call made. With a model that reads little at once, many long
  results asked for together can exceed what it reads before the conversation can be summed up.
- An agent moved to a model that reads less than its conversation already holds cannot go on
  there. Give it back a model that reads all of it, or begin a new conversation.
- With a provider who doesn't say how many tokens he read, the length is estimated by
  the text, four characters per token.
- Esc while the agent resumes the run: the answer has already arrived, but in the
  conversation it remains written that you stopped it.
- The conversation of an external channel is one.
- The search of memory is by words. A question that shares no word with what was saved
  finds it only by the other words the entry was given when it was saved. No model of a
  provider turns meaning into numbers.
- The day and origin beside an entry say what woke the run that saved it, not where the
  words came from: what an agent read on a page in a run its person started is marked
  `you`. A program's news is the only origin that cannot write the two files always shown.
- Nothing tidies the topics. Two that hold the same thing stay two until the agent or the
  person merges them by hand: a memory rewritten by a model loses what it held.
- The names of the topics are read from their files at every run, and a search reads them
  all. It was tried with a few hundred topics, not with thousands.
- The index of what was said is built by the log from its own events and is not part of
  its schema. Where the database cannot keep one, the search falls back to messages that
  hold every word, newest first. That was checked on macOS only.
- The tools asked together are executed one at a time.
- An event that continues to fail keeps those who arrived after, until it has exhausted
  the attempts. When its model does not answer, that can take a day. A request that a service
  answers every time with an error of its own, without saying the request is wrong, looks like
  a service that is down: delete the conversation to leave it.
- A notice needs a way out. With the computer off or asleep, or no network, nobody is told until it
  is back. A channel outside gets it then.
- When a service asks to be paid, a notice names every agent that works with it, one with a model of it
  that costs nothing too.
- A picture that a service took once and refuses later is left out from there on: some services
  then drop the reasoning their model had kept in that conversation.
- Some models keep signed reasoning in a conversation, and their service accepts it only while
  what came before it is the same. A change to the agent's tools, identity or profile, or a newer
  Iris, makes the service drop that reasoning. The words and the results stay.
- By stopping a run while the model writes, the text already appeared does not remain in
  the event log.
- If the process dies just as it records a message, the agent can repeat it: twice,
  never any.
- Searching in past conversations ranks by words, whatever their capitals and accents.
  No one reorders memory at intervals.
- Timers and news enter a conversation that already exists. With many controls that
  grows quickly and is summed up more often: even your words end up in the summary
  before.
- While a call waits for your yes, the timers and news of that conversation wait too, until
  your next message. A letter from another agent waits behind any question open for you.
- Woken by a timer or a program, an agent reaches you only with `send`. A report it writes as its
  last words instead stays in the log.
- Delete a conversation also erases the timers set there, the timers included.
- The general conversation is the first one you wrote, and you don't choose. What an agent said before you
  ever wrote to it is in the one kept for your first words. When those come from a channel with a
  conversation of its own, such as Telegram, or from the SDK, that one becomes the general, and the app shows
  no more what was said before.
- A control born before this rule does not know where it was born: its news enters the
  general.
- A shared workspace also shares its conventions. As `AGENTS.md`, or `CLAUDE.md`, Iris accepts a
  regular text file of up to 64 KiB. A link, a binary file or too large file is reported in
  context and ignored. Of a project that has both files, only `AGENTS.md` is read.
- The list of agents shows the mission assigned to creation. The current identity is
  visible with `i` on the agent.
- Not even the name changes. Where your agent was already called `iris`, the assistant
  remains `iris-2` even if you cancel the other.
- The model interprets if the person asks for a full-term monitoring. An ordinary
  recurring timer continues until the cancellation: an agent that it wakes for nothing is told so now and
  then, and what it does about it is its choice. In `/timers` see the expiration of
  the monitors and you can cancel them. An external operation already performed retains
  its effect.
- A timer follows the computer clock on which Iris turns, not your fuse.
- The agent decides on his own when making a tool: he can not do it for a job he repeats
  himself, or make it one he doesn't need. You tell him in words.
- An agent's tool only receives text, runs at most two minutes and does not yet have its
  own settings: for now it cannot keep a password protected.
- A control has only one rhythm, "every tot", counted since he turned last time: not a
  fixed hour. Turns only on; what is missed in the meantime does not recover, depart
  from the first lap.
- A control can still be written as a clock. What is told to the agent does not advise
  him; nothing prevents him.
- Everything that a press check alerts the agent, even a warning on the screen of
  errors. After every awakening rests ten minutes: what happens in the meantime you know
  it later, not immediately.
- Two extensions that bring a tool with the same name fail each call to the model: no
  one controls the names between extensions.
- A task is a place to write, not a rule: if the agent does not open it, a long job
  remains only in the notes and in the summary. A forgotten task remains open until the
  agent or you close it.

**Tool**

- `search` and `edit` only take entire files up to 1 MB: `search` skips the biggest
  without saying so, `edit` refuses them.
- A picture an agent looks at can be 3.5 MB and 3,000 pixels on its long side, the most a service takes in
  a conversation that holds many, and Iris makes none smaller: the agent makes a
  smaller copy with its own tools. It stays in the conversation, and is paid for at every
  request, until the conversation is summed up. The copies in `.iris-output/looked/` are never
  removed. A picture the person sends is not shown to the model by itself: the agent is told
  where it is and looks at it. An agent that may read only its workspace cannot look at what
  Telegram kept, which is outside it. An extension's own tool cannot show a picture yet.
- `.iris-output/` keeps the last twenty long outputs, up to 10 MB each. What a command
  leaves in the background and prints after the end of the call is lost.
- A file with mixed head, Windows and not, it only changes with the exact text.
- An extension that declares `looks` and then acts it also does in the turn of a
  suggestion: Iris trusts what it declares, as for `needs`.

**Always on**

- A job in its worker's own conversation waits behind what the worker is doing there, and
  makes that conversation grow. If the worker asks its person a question and they write
  about something else instead, that reply is taken for the job's result. A letter from
  another agent is never a yes: approvals come only from the person.
- An agent sees that another one waits for you, not what it asked. It cannot carry your answer to it: you
  answer in that agent's conversation.
- A specialist accepts up to 64 open assignments. When the proxy is occupied, he
  immediately receives the notice and can try again. Expected outcomes fall.

- A run doesn't have a roof. A model that turns around goes on until you stop it, and
  spends on every lap. Meanwhile timers and news wait for it to end.
- What you write while an agent works is heard between two steps, not in the middle of one: a
  command that lasts minutes ends first.
- Some work does not pause for you: a job from another agent, a check with a deadline, a draft
  assignment, a customer's isolated session. What you write waits for its end.
- A line typed in `iris chat` while the agent works is sent when it has finished. The full screen,
  Telegram, another device and `iris send` send it at once.
- A run stops from the terminal, with Esc in the full screen or Ctrl-C in `iris chat`,
  and from Telegram with `/stop`. While the agent answers you, that stops the paused work too. The
  agent is told to leave both: a model can still take one up again at your next message.
- One process keeps the agents on. A badly written search in the `search` tool can stop
  all of them until you use Iris again.
- The hearth keeps the environment with which it started: a variable changed after it
  arrives at the next start.
- Hours and dates are those of the computer, without time zones.
- The model with which Iris is still in the core: the others are extensions.
- Each response of an external model starts its program: a few tenths of a second more
  on call.
- To get out of a provider, you delete the `login` file in your folder by hand.
- The models of `anthropic`, `chatgpt` and `claude-code` are handwritten in each `extension.json`: when a
  service changes them the list has to be updated, and an account can have a smaller window than is written.
- The Anthropic key is given with `iris set anthropic ANTHROPIC_API_KEY`. One that is only in the
  environment is not read: Iris keeps its environment's keys from every program it starts.
- `claude-code` reaches Anthropic the way its own command-line program does, and `chatgpt` uses the access
  OpenAI gives to programs on the person's computer: either service can stop it, and each one's terms
  say whether a plan may be used this way.
- Signing in to ChatGPT waits for the browser on port 1455: if it is busy, paste the address by hand.
- `claude_usage` and `chatgpt_usage` read addresses that are not documented. If they change, the tool
  says it cannot read the answer.
- A model's program is started for each request, so a reply begins a moment later than it would from
  code already loaded.
- No source of models can be turned off: one that has what it needs is offered.
- OpenRouter catalog access can succeed with an expired key. Inference requires an active key and an available endpoint for the selected model.
- The local model is tried against a mock server, not on a real one. Iris Rules and
  Tools have been tested with Claude: a local model can use the worst tools, or not use
  them.
- The `local` extension brings only one model. For two together, you need a second
  folder, with another name, between your extensions.
- A local model that thinks out loud in the answer is shown while it does; from the
  final answer that piece is removed.

**Channels and extensions**

- In addition to the terminal there is only one channel, Telegram.
- The channels listen and deliver only while Iris is on.
- Towards Telegram go images and files up to 10 and 50 MB. Private chat is one: to
  change it you delete the `chat` file in your folder by hand. What you write while Iris
  is off waits a day, then it is lost.
- Iris does not speak alone: `send_voice` sends a recording that the agent already has,
  in Opus inside an OGG file. By a text, it is a tool of its own.
- From Telegram a file arrives up to 20 MB. The agent does not see it: he receives the
  path, and a vowel is not transcribed by Iris. It's in the extension folder, outside
  the Agent's one: only those with `shell` open it. No one deletes the received files. A
  message that you correct after sending is not rereaded.
- A small indent in a name is not lane (`my_gmail_watch`), but a name written between
  two low indents outside the code becomes it. A sign cut between two pieces of a long
  message remains visible.
- "It's writing" costs a channel program start every four seconds until the agent works
  on your message.
- An image or file does not pass from the outbox: if Telegram does not respond the tool
  fails and the agent knows it, but the sending is not considered alone.
- A tool added to an extension while an agent works is offered to him by the next run,
  not in the current one.
- Nothing in the code limits as an agent writes. She knows what she wrote about her own
  initiative and she follows what you say to him, but it's a model: she can judge
  differently from you what you need. The count says what hasn't come to you yet, not
  what you read.
- A delivery that fails is held every half minute, without a limit.
- A line heard from a channel and unregistered is lost: the event log of the hearth
  says it, but to those who wrote it nothing comes.
- A message for a channel that no longer remains in the outbox.
- A picture on a card is not copied: one the agent deletes is gone from the chat, and one it writes over shows
  as it is now, marked as changed. Only PNG, JPEG, GIF and WebP up to 8 MB, and Telegram gets its description:
  there the agent sends pictures with that channel's own tool.
- A card is drawn by an app on another device, and by one that uses the SDK. The terminal and Telegram show its
  words, with the options numbered, and the answer there is written. Whether to use one is the model's
  choice: it can still ask in plain words.
- It's a text message from outside. The agent is warned to take it as information and
  not as an order, but nothing controls it first. Whoever the door does not receive an
  answer.
- What comes of an ordinary timer is said at the terminal, and in the app, unless the agent names a channel.
  A check with a deadline keeps the channel it was asked in.
- What Iris itself says, in a notice or on the screen, is in English.
- The program of your changed extension to Iris on is taken at the next start. Yours
  can't have the name of a serial.
- The note of a channel is free text: the screen does not distinguish an invitation to
  do something from news.

**Interfaces**

- Giving an agent another folder (`iris folder`, **Settings → Folder**, or from another device) moves none
  of its files: what it needs is copied there by its person.
- One question of the agent is free text: there are no choices already ready.
- What a model thinks before it answers is shown only by the full screen, and only for a model of
  your own (`local`): the other providers do not hand it on, and the command line and an app on
  another device do not show it. It is not kept: a conversation opened again does not have it.
- From the command line, until an agent waits for an answer, `chat` and `send` continue
  that conversation. In the full screen there is `/new`.
- `iris log` shows event for event only the last conversation. With `--since` shows what
  has been said from a moment on, in all: whole messages, without the steps.
- The command line shows the Markdown as it is. The whole screen fits it, but a very
  long table goes out to pieces, and the line where you write is one.
- In sequence diagrams, the chat sends messages and notes to keep the participants
  visible. If the space remains insufficient, the design continues for column ranges in
  the history. A Mermaid block that the maker fails to draw shows the source.
- In the entire screen the `/` commands list pushes up the conversation until it is
  open. On a narrow screen the words at the bottom of a header are cut, and on the list
  of agents disappear first the column of what awaits.
- If you restrict the window, pieces of the rows can remain on the screen before, until
  the next screen. In tmux part of those lines can remain repeated in the terminal
  history.
- The name and the pin of a conversation are in the log, and the SDK reads and sets them.
  Only the full screen shows them and has keys for them: `iris sessions` lists IDs alone,
  and other devices do not show them. An agent sees the name with `list_sessions`, not the pin.
- The branch under the composer is read from `.git/HEAD`. It does not say how far the
  branch is from its remote or whether files have changed.
- The fullness of a conversation is measured against the length at which it is summed up.
  It can go above 100%, because Iris sums up only when that saves enough.
- A rule edited in `/instructions` has no limit of length. A rule added there, or with
  `/instruct`, has the limit of a memory entry.

**Other devices**

- Iris comes with the server and no app: one is written against `apps/remote/protocol.ts`. A web page
  is not served yet, and a browser lets a page from elsewhere open no line to a private address.
- What travels between device and computer is not encrypted by Iris: on a network you share, others may
  read it, the device's key included, unless it goes through a VPN that encrypts it. At home the app takes
  the address that answers first, also with the VPN on. The device does not check that the computer is the
  one it knew, beyond its id, which whoever was on the same network can know.
- It works on the local network and through a private VPN, not from the open internet. The device learns the
  VPN's address when it is installed and when it connects: one turned on later is known after the next
  time at home, or typed by hand.
- With the app closed nothing arrives until you set the notifications up. On an iPhone they need a key
  of a paid Apple developer account, the one the app was built with, and what they show passes through
  Apple: who wrote and what kind of word it is, and the words too if you ask for them in the app.
- A phone is rung by one computer, the one its app is connected to. While that computer is off or
  asleep nobody rings: it is not told that the computer is away.
- A phone that is not open for you to see is known by its silence, within some twelve seconds: what is
  written just then can ring although you had it before your eyes.
- With the app in front on one of your devices none of them rings, and what was on that screen counts as read
  on all. A tablet left on with the app open keeps your phone silent.
- A notification of what you answered at the computer stays on the phone until you open the app there. The
  number on its icon goes down by itself.
- Work paused to answer you is not marked in the chat: its first part ends there, and it goes on below
  the answer.
- The chat is text only, and shows one conversation for each agent, the general one. Another, opened at
  the terminal or held by a second channel, is not shown: the agent reaches it through its memory and
  its search.
- A reply goes back where the person wrote. In a conversation shared with Telegram, what is written in
  the app and its reply are seen in the app, and not in Telegram.
- A yes or no, a choice on a card, a stop, a retry and every setting need the line. Only a message is kept
  and sent later.
- A device that was let in can do what its person can: make an agent, give it full access, change what every
  agent is told. Whoever holds the device unlocked, or reads its key on the network, can too.
- An extension's own settings and sign-in are not in the app: a model of a provider that needs them is chosen
  after they are given at the computer.
- A timer is paused, resumed and run now from the device only. The terminal and the observer say that it
  is paused, and can delete it or, from the terminal, change it. A title is given by the agent, from the
  device or with `--title`: the full screen shows it and has no field for it, and the observer does not.
- A title taken from the first words of a task can say little, or be the same for two timers.
- What a tool gave back is not on the device, only that it was used and on what: of a signal that says only
  how many messages came, the device has what the agent wrote of them, not the messages. A run that failed
  wrote nothing. The messages of a person are in the chat and not counted there, and a signal that was given
  up on cannot be tried again from the app.
- A file sent from the device can be 25 MB, and a message brings six. The agent is told where a picture is
  kept and does not see it: what it makes of one depends on its tools. Files that were sent are never
  removed from the workspace by Iris. A message with files is sent only while the computer answers.
- Where nothing announces Iris (Windows, Linux without Avahi, a network that blocks it), the address is
  typed by hand. Linux and Windows have not been tried.
- A computer with no screen, or Linux without `zenity` and `kdialog`, needs `iris remote allow`.
**Git and Azure DevOps**

- The Git tools read a repository only when all of it is in the workspace. A checkout
  that is a linked worktree of a repository kept elsewhere is refused, and so is a
  workspace that is one folder of a larger repository.
- They never fetch: the branches of a remote are as old as the last fetch.
- A filter that a repository's own configuration names is not run, Git LFS installed
  for that one repository included. A file it rewrites can show as changed when it is
  not, and the result says so.
- Azure DevOps is checked against a stand-in that answers on the same machine. It has
  not been used with a real organization yet.
- The search of code needs Code Search installed in the organization, and looks at
  default branches only.
- Open work items are every state but Closed, Done, Completed and Removed. A process
  that names finished work otherwise shows it as open.
- Pull requests are narrowed to the owner of the token (`mine`, `to_review`), not to
  another person.
- A commit is asked for by its whole hash, and a merge is compared with its first parent
  only.
- The history of a work item reads its first 1,000 changes: later ones are not shown,
  and the result says so.
- Releases are the classic ones. What an artifact holds is not read, only its name and
  size.
- The path of a wiki page found by a search is worked out from its file's name. In a
  wiki kept in a code repository it can differ from the page's own.
- Two versions of a file more than 2,000 changed lines apart are not compared.
- An agent created before tool selection has every tool: it receives these too, without
  anyone assigning them.

**macOS**

- What macOS grants is valid for the program from which the hearth departed. Without the
  menu bar app, turning it back from another terminal changes what agents can do on the
  machine.
- A request for permission to which no one responds is valid as a no, and remains such
  until you change it in Settings. The app only asks when you choose it from its menu;
  an agent that touches a new app while you are not there.
- Signed with a developer's identity, the app holds permissions between construction and
  construction. Without, any macOS construction requires them.
- Verify the macOS app manually. Closing the app stops the keeper it launched.

**Windows**

- The agent's commands run in PowerShell, not in `sh`: the 7 where it is installed,
  otherwise the one that every Windows has (5.1), which does not know `&&` between two
  commands. The agent is told which one he has.
- The errors of a command arrive at Iris on a different road than the rest of what
  prints: their place between the rows is not certain. With `sh` they are where they
  were printed.
- A file does not have the sign "My only": secrets and credentials are protected from
  the user folder where they are, not from a permission on the file.
- It is tested on only one PC, with Windows 11 and PowerShell 7. Real Telegram has not been tried there.
