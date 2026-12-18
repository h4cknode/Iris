const tools = [
  ["read_guide","Read the support index, scope and confidentiality rules."],
  ["list_source","List files and subfolders of a Relay Dispatch directory.",{folder:"Relative folder path or . for root"}],
  ["search_source","Search Relay Dispatch source by a literal symbol, UI label or filename. Returns matching line numbers.",{term:"Literal text or relative/path::term to restrict the search"}],
  ["read_source","Read up to 32 numbered lines from an indexed source file.",{file:"Repository-relative path, or a unique basename including extension",line:"First line number as text"}],
  ["check_shipments","Run a read-only shipment lookup on synthetic records in the test environment. Returns status and trace, never customer data.",{
    count:"Number of synthetic shipment IDs, from 1 to 2500, as text"
  }],
  ["sample_export","Try the live product export on synthetic data and compare the returned file with the original selection.",{count:"Selection size, 1 to 2500"}],
  ["read_trace","Read a service log for a trace returned in this run.",{trace:"Full trace ID"}],
  ["review_build","Read the original, the frozen candidate and test results for this change."],
  ["qa_checks","Independently execute the regression and acceptance checks on the candidate."],
  ["stage_build","Deploy the signed-off candidate on staging only and verify it."],
  ["exercise_load","Run concurrent synthetic exports against the staged service."],
  ["probe_staging","Verify the customer export on the staging revision."],
  ["submit_review","Record your evidence and decision. Use pass only if your checks were successful, otherwise block.",{decision:"pass or block",findings:"Concrete findings and residual risks in English, at most 850 characters"}],
  ["claim_issue","Accept the assigned engineering ticket and start work."],
  ["write_file","Save a complete file in the isolated candidate. Do not change external services.",{file:"export.js, shipments.js or regression.test.js",content:"Entire Bun JavaScript file"}],
  ["run_tests","Run your Bun regression against the original and candidate, then an independent contract suite. Passing freezes the version."],
  ["deploy","Promote the tested revision in Docker. Live verification and automatic rollback run before the ticket can be resolved."],
  ["close_ticket","Accept the tested release and resolve the assigned ticket after your successful live reproduction.",{findings:"Functional result and evidence in English, up to 800 characters"}],
  ["return_ticket","Return a failing or unsuitable release to engineering instead of closing.",{findings:"Observed problem and reproduction evidence, up to 800 characters"}],
  ["notify_customer","Only on a verified release event. Deliver a fixed threaded notification after checking the deployed export."],
  ["open_ticket","Open or confirm one engineering ticket. Follow-ups append once. Report only the verified operation returned.",{
    title:"Specific issue title in English up to 140 characters",kind:"Bug, Investigation, Access or Request",
    priority:"Low, Normal, High or Urgent",summary:"Evidence, expected vs observed behavior and impact in English, up to 1800 characters",
    steps:"Numbered reproduction steps or next checks, max 1400 characters. Distinguish reported and verified behavior."
  }],
  ["reply_email","Send exactly one plain-text threaded response to the original local sender. The desk replaces escalation drafts with a fixed acknowledgement based on the verified receipt.",{
    decision:"answer, clarify or escalate", reason:"Short internal rationale with observed evidence. No quotes from code.",
    body:"Customer-facing email without internal evidence or signature",
  }],
].map(([name,about,input])=>({name,about,input,sessionScoped:true,needs:["read_guide","list_source","read_source","search_source","check_shipments","sample_export","read_trace"].includes(name)?"read":"write",looks:name.startsWith("read_")}));
await Bun.write("./connectors/dispatch/extension.json", JSON.stringify({script:"tool.js",tools}));
await Bun.write("./connectors/dispatch/tool.js",'import "../../tool.js";');
