# Relay Dispatch · human release review

[40-second overview](../../docs/iris-intro.mp4) · [Full walkthrough · 2m 52s](../../docs/iris-team-demo.mp4) · English captions [short](../../docs/iris-intro.en.srt) / [full](../../docs/iris-team-demo.en.srt)

Alice needs a single file for 2,000 shipments. The application stops at 500 rows.
Seven Iris agents investigate, change the application and test the candidate.
You decide whether to promote the exact build you tried in staging. The production target
is a local Docker simulator. The lab has its own Compose project, volumes and ports.

## Follow the recorded run

| Full video | What to look for |
| --- | --- |
| 00:06 | Alice's email starts work in the original support session. |
| 00:34 | A separate ERP limit explains why simply raising the export cap would fail. |
| 00:42 | The analyst blocks the handoff. An operator clarifies the acceptance criteria. |
| 00:56 | The developer batches the lookups and corrects a broken test import. |
| 01:11 | Review flags the slow-ERP risk. QA reruns the same eight tests on both versions. |
| 01:26 | DevOps deploys to staging. Four concurrent exports match the synthetic ledger. |
| 01:49 | The owner can test the export and review the findings before deciding. |
| 02:01 | The release service promotes the approved build. Support verifies it independently. |
| 02:22 | Alice receives the resolution and instructions for downloading the CSV. |
| 02:30 | Observer Board lists ten runs. The lab's Usage page breaks down calls and tokens by agent. |

In this run support verified the export **10.2 seconds** after approval, closed DM-101 at
**17.0 seconds** and sent the reply at **19.2 seconds**. Seven agents made ten runs because the
analyst ran twice and support resumed its original session twice. Timing, decisions and
usage vary on a fresh run.

## Start the local lab

Use Docker Compose with support for `!override`, Bun, Git, OpenSSL and curl. Follow the
[Iris setup guide](../../docs/setup.md) and connect Claude Code with access to Opus 5.5.
The lab uses eight private subnets inside `10.219.84.0/24`. Change the range before first launch
if it conflicts with your network.

The live run uses your model plan. The provider receives synthetic mail, instructions and tool
results. The lab authorizes one specific test email to start this workflow. Use only synthetic data.

From the repository root, run these commands once on a fresh team stack.

```sh
cd examples/email
./team.sh start
./team.sh demo
```

The demo command checks the initial acknowledgement. The agents keep working in the background.
Follow the ticket before sending another request.

| Open locally | What to inspect |
| --- | --- |
| [Staging](http://127.0.0.1:4391/staging) | Candidate, agent findings, trial export and owner decision |
| [Ticket history](http://127.0.0.1:4392/) | Current owner, blocks, approval and release receipt |
| [Observer](http://127.0.0.1:4391/#board) | Runs, tool arguments and results |
| [Usage](http://127.0.0.1:4391/usage) | Model calls and tokens by agent |
| [Webmail](http://127.0.0.1:4390/) | Alice's inbox, using `alice@iris.test` and `ALICE_PASS` from `.env.team` |

## Who owns each step

| Owner | Evidence required for handoff |
| --- | --- |
| Support | Acknowledgement and a confirmed ticket for the scoped request |
| Technical analyst | Original export failure and acceptance criteria |
| Developer | Frozen application and tests, failing original and passing candidate |
| Reviewer | Inspection of the exact original and candidate files |
| QA | Fresh regression run and ten external contract checks |
| DevOps | Staging deployment and ten checks with local production unchanged |
| Performance | Four concurrent client requests, ordered records and timings |
| Original support session | Verification of the 2,000-row export on staging |
| Human owner | Manual test of the build, decision, reason and local owner key |

The analyst decides whether the evidence is sufficient to start development. The original export
is expected to fail. If analysis was explicitly blocked before a draft existed, inspect the
findings first. The operator may request one reassessment with `./team.sh retry-analysis`.
The previous decision, ticket history and usage remain visible. Other blocks need manual review.

## Test and decide

1. When the ticket reaches **Awaiting approval**, run `./check-team.sh` from `examples/email`.
   This checks the staging build while production still serves the original. It leaves the owner trial pending.
2. Open [staging](http://127.0.0.1:4391/staging). Try 501 rows, a subrange or descending order.
   Review the findings and download the CSV. Finish by running Alice's full 2,000 shipments from ID 1
   in ascending order. Only this full browser trial unlocks approval. A new full trial replaces the previous one.
3. Enter a reason and the local owner key from `.env.team-key`. Keep the key private.
   Approve the tested build or request changes. A request for changes preserves the original release
   and records the reason. Starting another development cycle requires operator action.
4. After approval, check the ticket for the same build hash, the live checks and the independent
   support export. The service rolls back a failed promotion. Support must verify the result before
   closing the ticket and sending the resolution. Check Alice's inbox for the final reply.

## Usage and shutdown

The initial case budget is 55 calls and 30,000 reported output tokens. After approval, support
can use up to five additional calls for verification and notification. The desk caps calls at
60 per hour, and the lab provider allows 60 calls in its one-hour window. Retries count.
The final response can exceed the token threshold. Provider billing and account quotas are separate.

The staging page stays available when the provider window expires. To reopen the window for a
pending verification, run `./team.sh compose up -d --no-deps --force-recreate provider`.
The case budget persists. Stop the stack with `./team.sh compose down` to preserve its volumes.

The lab uses one local owner key. It does not provide enterprise identity management.
A synthetic run cannot establish production capacity, tenant isolation or slow-ERP behavior.
