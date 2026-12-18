# One email, two deliveries, one reply

[Watch the 32-second replay](../../docs/iris-email-demo.mp4) · [English captions](../../docs/iris-email-demo.en.srt)

Looking for the **seven-agent release** from the project README? Go straight to the
[team lab](TEAM.md). It uses a separate Compose project with its own staging page and owner approval.

Alice needs a CSV of 623 shipments before pickup. The mail server receives two copies of her
request with the same Message-ID. Iris reads the [support guide](knowledge.md) and the
[export function](source/export.js), then replies once. The two inclusive ranges should be
1–500 and 501–623 with a fixed sort order.

Relay Dispatch is fictional. The mailboxes, support agent, SMTP delivery, IMAP checks and
PostgreSQL ticket history run locally in Docker Compose. The video animates a recorded run.
A new run may use different words, tools and timing.

## Check the example offline

From this directory with Bun installed, run the following command. It checks the row limit,
every exported ID and the mail policy. It sends no mail and needs no provider.

```sh
bun test export.test.js policy.test.js
```

## Run the email demo

Use Docker Compose v2, Git, Bun, curl, OpenSSL and a working Iris Claude Code login with
access to Claude Opus 5.5. This uses your connected plan. The provider receives the support
guide, synthetic mail and tool results. Only use test messages. No separate source checkout
or external mail account is needed.

After [setting up Iris](../../docs/setup.md), start from the repository root. Skip the login
command if this provider is already connected.

```sh
bun run iris login claude-code
cd examples/email
./start.sh
./demo.sh
```

The demo checks the read-only source mount and authenticates as Alice. It submits the same
message twice over SMTP, reads her reply over IMAP and checks the range boundaries. It then
checks the support mailbox and the Observer log. Expect one completed request and one reply
for this run. If delivery is uncertain, inspect the mailboxes before submitting another request.

| Open on this machine | What to inspect |
| --- | --- |
| [Webmail](http://127.0.0.1:4290/) | Alice’s reply and the two incoming copies in the support mailbox |
| [Observer](http://127.0.0.1:4291/) | Select `dispatch-support` to see the guide, source lines, decision and SMTP receipt |
| [Engineering](http://127.0.0.1:4292/) | Routine answers leave this queue unchanged. Escalations create a ticket or add a follow-up. |

The generated passwords are in the ignored `.env` in this directory. Use `alice@iris.test`
with `ALICE_PASS`, `ben@iris.test` with `BEN_PASS` or `support@iris.test` with `SUPPORT_PASS`.
Use separate browser profiles to see multiple mailboxes. Send plain text to `support@iris.test`.

## Can we download 2,000 shipments as one file?

A carrier accepts one CSV per pickup. A customer asks for a higher account limit because
manual merges have caused missed shipments. The guide contains only support policy. The
message does not mention the database, the dependency, the threshold or an engineering ticket.

With the same Compose project running, use the commands below from this directory.

```sh
./check-erp.sh
./demo.sh upgrade
```

The first command is an independent operator test. It calls the live ERP directly at 499,
500, 501 and 2,000 IDs, then checks the order of all 2,000 rows across four exports.
The second sends a new email to the same agent in a fresh session. Only the agent decides
what to investigate and whether to open a ticket. Its read-only diagnostic accepts a count
of synthetic IDs and returns status, row count or error, and a request ID. The ERP has a
private network and a read-only, in-memory SQLite dataset of 2,500 synthetic shipments.

The [CSV guard](source/export.js) rejects large selections locally. Bypassing it still leaves
the [ERP query](source/erp/server.js), which uses one SELECT per ID to retain selection order
and repeats. SQLite in the pinned image limits compound SELECTs to 500 terms. That limit
applies to this query shape. The offline test compares four batches with one VALUES query on
the same data. Neither alternative is deployed by the support agent.

The upgrade check requires a new Request, source evidence and successful and rejected
lookups **before** the ticket was opened. It matches Observer request IDs against ERP logs.
If the model skips a step the check fails and leaves the run intact. Inspect the summary,
proposed change and customer impact in Engineering. To recheck a completed run before the
logs rotate, use `./check-upgrade.sh 3` with the actual support message number. This sends
no mail. In this single-agent scenario the desk sends only the confirmed ticket acknowledgement on escalation, so read
the delivered email separately from the agent’s draft.

## Review a change in staging

The [specialist team lab](TEAM.md) runs in a separate Compose project. Seven agents work through analysis, development, code review, QA, staging and verification. A human decides whether to promote the exact tested version to the local production simulator.

## From one email to a verified release

[Watch the two-agent release](../../docs/iris-docker-demo.mp4) · [English captions](../../docs/iris-docker-demo.en.srt)

To inspect the recorded patch and operations offline, open the [companion page](../../docs/DM-101.html)
from the checkout. Keep it beside the video in `docs/`.

For a new run, use the original two-agent Compose project with the initial release active.
This scenario uses real Claude Code calls, synthetic data and a local mail server. It changes the
version served from the Docker release volume. For a human decision before promotion, use
the [seven-agent lab](TEAM.md) instead.

    ./start.sh
    ./demo.sh release

Follow [Observer](http://127.0.0.1:4291/#board), [Engineering](http://127.0.0.1:4292/)
and [Alice’s inbox](http://127.0.0.1:4290/). The [live CSV](http://127.0.0.1:4291/shipments.csv)
returns HTTP 422 until a verified 2,000-row export is available.

1. The operator arms one synthetic message by ID, authenticated sender, thread, subject
   and exact text. Ordinary customer mail cannot initiate a deployment.
2. The support agent investigates and decides whether to open a ticket. It can inspect
   traces from its own probes. The desk builds the acknowledgement from measured results
   and the confirmed ticket number. Privacy escalations keep the restricted response.
3. After an eligible escalation, a separate engineer session receives the ticket number
   and customer requirement. It gets no prior troubleshooting notes. It can read the
   product, reproduce the issue, write application files and a Bun test, request validation
   and promote a passing candidate. The external ERP remains read-only.
4. The desk compares Bun's JUnit reports. At least one named test must encounter the
   original export limit inside `exportCSV`. All the same tests must pass on the candidate.
   Import errors, interrupted runs and skipped tests block deployment. The desk also
   reproduces the 2,000-row failure directly against the original application.
   Independent checks verify every CSV field against the synthetic ledger. The service
   switches to the tested content hash in the release volume. A failed live check switches
   it back. The agent-written program executes only in the preview and live containers,
   with a read-only volume, internal network, no provider or mailbox credentials and no
   Docker socket. This is an application release inside Docker, without an image rebuild.
5. Deployment leaves the ticket **In review**, assigned to support. The original support
   session independently uses the live export. Only a complete 2,000-row match against
   the same deployed revision unlocks closure. The desk records the version, support run
   and result before accepting the decision. A failure can be returned to engineering for
   one more attempt. Closure enables the final email and the sender checks the export
   again. Both emails use the original support run's synthetic export measurements.
   The desk quotes the former limit only when the requested export hit the limit
   and adjacent sizes confirm the boundary. The final email describes the verified
   outcome and next steps without copying internal ticket notes. The operator audit
   checks both mail receipts, sessions, activity, version and CSV.

Use `./check-release.sh` to audit the latest release again without sending mail. Run
`./replay.sh` only when ready to switch this idle lab back to the original application
for a new experiment. It keeps past releases, ticket history and mail. The original application in `source/`
remains unchanged. The read-only support tools follow the active version. Stop the stack
with `docker compose down` to retain history. If a run stops mid-flight, inspect the
ticket, Observer and Sent folder before taking action. The lab has no automatic recovery
for interrupted handoffs or uncertain SMTP receipts.

## Watch intake and model budgets

[Usage and limits](http://127.0.0.1:4291/usage) is an operator view. It separates fresh
input, cached reads, cache writes and output per agent and case. Counts cover the local
desk, not the entire Claude account. Historical cases predate the rolling request meter.
No monetary price is inferred from tokens. To see plan-wide usage from this folder, run
`EXTENSION_DIR="${IRIS_HOME:-$HOME/.iris}/models/claude-code" bun ../../models/claude-code/claude-code.ts claude_usage`.

| Compose setting | Default | Enforcement |
| --- | ---: | --- |
| `DESK_HOURLY_CALLS` | 60 | Shared rolling 60-minute window persisted in SQLite |
| `DESK_CASE_CALLS` | 40 | Request attempts across both agents for one support thread |
| `DESK_CASE_OUTPUT` | 20,000 | Pause before the next call after this many reported output tokens |

The request is counted before it leaves the desk. The last reply can exceed the token
threshold. Hitting a budget during work can interrupt a case. Inspect its ledger and
delivery state before retrying. The provider also has its own one-hour window.

The IMAP scanner runs even during engineering work. It checks headers in pages of 64.
Each new request waits at least ten seconds. Duplicate deliveries with the same sender and
Message-ID never count as separate requests. Six distinct messages from one sender within
ten seconds quarantine that sender’s pending burst. Above ten per minute, further messages
are held. The desk measures arrival at intake, so backlogs can trigger the same rule.
This is a rate filter for the closed mail lab. A slow unwanted message can still reach
the model. An unusually busy legitimate customer can be held for review.

- `./burst.sh` sends twelve local messages plus four transport copies from Ben.
- `./review-mail.sh` lists flagged mailbox keys and Message-IDs. Inspect the mail in the
  support mailbox. Use `./review-mail.sh release UIDVALIDITY:UID` for one legitimate
  message. It returns to the normal privacy and budget checks and may consume model calls.
- `docker compose stop provider` pauses new model calls. Header checks continue.

## Verify repeats and privacy

Each authenticated sender and Message-ID pair is accepted once. A fresh Message-ID gets
its own run. Replies reuse a session only when the parent is a support response to that
sender. For repeated questions, the model sees the distinct exchanges in the same session.
The complete history remains in Observer.

Try these checks after a run finishes.

- `./check.sh` checks SMTP restrictions, Sent copies, agent tool calls and ticket receipts.
- `./check-binding.sh` runs the tool authorization checks in an isolated container.
- `./check-source.sh` verifies that only the bundled sample is visible and read-only.
- To test a legitimate repeat, send the same question twice in one thread with two
  Message-IDs. Run `./check-repeat.sh 2 3 1` with the two request numbers and the number
  of copies of the first message. This extra check needs Python 3 on the host.
- For a cross-session check, ask for exports of 613, 742 and 891 rows in three new
  threads from Alice, Ben and Alice respectively. Have Alice reply to the first answer
  asking for the original ranges without quoting them. Run
  `./check-isolation.sh 4:613 5:742 6:891 7` using your actual message numbers.

An unverified reply reference, a foreign ticket number or certain phrases about accessing
another person’s case trigger a mandatory review. The desk records this before asking the
model. A restricted message has no source access. Its acknowledgement is generated from
the ticket receipt. Each escalated follow-up adds one activity entry and reopens a resolved
ticket. A retry adds no duplicate entry. If registration fails, the message is flagged for
manual review. The text rules can flag legitimate messages or miss unusual phrasing.

## Operating boundaries

The lab binds web ports to loopback. The Observer, support mailbox and engineering board
are operator views across customers. The board has no login. SMTP and IMAP run without TLS
on a private Compose network. Only the provider mounts the Claude sign-in directory, read-only.
Postfix delivers only to the three local test addresses. Keep all passwords, volumes and
mailbox history private.

The model window lasts up to one hour or 60 model requests. One email can require several
requests. New messages wait in IMAP while the provider is offline. Run `./start.sh` to renew
the window after current work finishes. Use `docker compose stop provider` to pause inference
or `docker compose down` to stop this lab and retain its named volumes.
