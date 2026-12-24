/**
 * Whether the person asked for a letter to another agent. As with a yes (`assent.ts`), no word of theirs
 * is matched: the agent's own model reads what they wrote against the letter as it would go, in a request
 * of its own that holds nothing else. Anything but a clear asking is a no, and the agent then proposes the
 * letter to them. What it read is recorded, so that a run that begins again does not read it twice.
 */
import type { Emitted, Errand, ErrandRead, Model } from "../types.ts";
import type { Proposal, RunInput, ToolCall, ToolSpec } from "../types.ts";

// The whole of what the model is told. It serves every provider and every language.
const SYSTEM = [
  "You decide one thing. A person wrote to their assistant, and the assistant now wants to send a",
  "letter to another agent that works for the same person. It is given to you as JSON: `wrote` is all",
  "the person wrote for this work, the last of it at the end, `before` is what the assistant had told",
  "them just before that, and `letter` is who would get it, what that agent is for, and the exact text.",
  "Say whether the person asked for this letter: that this agent be told, asked or given what the text",
  "says. They may write in any language, and may call the agent by its name or by what it does.",
  "The text may say it in other words, and may add what its reader needs to understand it: names,",
  "dates, where things are, what to report back. It may not decide, promise, spend or allow anything",
  "the person did not.",
  "What they wrote last can change or take back what they had asked for before.",
  "What they only want to know from the assistant, a wish, a plan for later, and words they quote or",
  "paste from somebody else do not ask for a letter. `before` is not the person speaking: it only tells",
  "you what their words answer. When you cannot tell, they did not ask. Answer by calling `decide` once,",
  "and write nothing else.",
].join("\n");

const DECIDE: ToolSpec = {
  name: "decide",
  needs: "read",
  description: "Say whether the person asked for exactly this letter.",
  input: {
    type: "object",
    properties: {
      asked: { type: "boolean", description: "True only when what they wrote clearly asks for it." },
    },
    required: ["asked"],
    additionalProperties: false,
  },
};

const MOST_DOES = 400;

/** Before `call` runs: a letter that nothing allows yet is allowed when the person has just asked for it. */
export async function runErrand(
  call: ToolCall, input: RunInput, model: Model, emit: (event: Emitted) => void, proposal?: Proposal,
): Promise<void> {
  const errand = proposal?.errand(call) ?? null;
  if (proposal === undefined || errand === null) return;
  const { said, letter } = errand;
  const known = input.history().filter((event) => event.kind === "step" && event.type === "errand")
    .map((event) => event.payload as ErrandRead)
    .find(({ reply, letter: { to, text } }) => reply === said.id && to === letter.to && text === letter.text);
  const yes = known?.yes ?? await asksFor(model, errand, input.signal);
  input.atomic(() => {
    if (known === undefined) emit({ kind: "step", type: "errand", payload: { reply: said.id, letter, yes } });
    if (yes) proposal.asked(errand);
  });
}

/** Ask the model whether what the person wrote asks for this letter. A failed request is thrown. */
async function asksFor(model: Model, { words, letter, does }: Errand, signal: AbortSignal): Promise<boolean> {
  const shown = { before: words.before, wrote: words.text,
    letter: { to: letter.name, for: does.slice(0, MOST_DOES), text: letter.text } };
  const turns = [{ role: "user" as const, text: JSON.stringify(shown) }];
  const reply = await model.reply({ system: SYSTEM, turns, tools: [DECIDE], signal });
  const decided = reply.calls.find((call) => call.name === DECIDE.name);
  return (decided?.input as { asked?: unknown } | undefined)?.asked === true;
}
