/**
 * The pieces a terminal has to show, printed as plain text: what a command line does with them.
 * A full-screen interface draws its own and does not need this.
 */
import type { Shown } from "./contract.ts";

// How much of a tool's input is shown on its line.
const BRIEF = 80;

/** Show the pieces as plain text, the way a command line does. `write` is usually standard output. */
export function plain(write: (text: string) => void): (piece: Shown) => void {
  // True while typed text has left its line unfinished.
  let open = false;
  return (piece) => {
    switch (piece.kind) {
      case "typing":
        // The agent's own notes stay in the log: here is what it says to the person.
        if (piece.aside !== true) {
          write(piece.text);
          open = piece.text === "" ? open : !piece.text.endsWith("\n");
        }
        break;
      case "thinking":
        // A command line prints what is said: what the model thought on the way is not.
        break;
      case "typed":
        if (open) {
          write("\n");
        }
        open = false;
        break;
      case "tool":
        // What the agent says with a tool is printed when it is said, not as a call.
        if (piece.name !== "send" && piece.name !== "ask") {
          write(`  · ${piece.name} ${brief(piece.input)}\n`);
        }
        break;
      case "message":
        write(`${piece.text}\n`);
        break;
      case "question":
        write(`? ${piece.text}\n`);
        if (!piece.here) {
          write("  (asked in another conversation: leave --continue out to answer it)\n");
        } else if (piece.yes === true && !piece.explicit) {
          write("  (type yes to let it run; anything else is your answer, and it does not run)\n");
        }
        break;
      case "arrived":
        write(piece.type === "message" ? `› ${piece.text}\n` : `  (${piece.type}: ${piece.text})\n`);
        break;
      case "summed":
        write("  (the conversation had grown long: it was summed up, and goes on from there)\n");
        break;
      case "unsummed":
        write(`  (the conversation is long, and could not be summed up: ${piece.reason})\n`);
        break;
      case "paused":
        write("  (work paused to answer you: it goes on afterwards)\n");
        break;
      case "stopped":
        write(piece.work ? "  (stopped, with the work that was paused)\n" : "  (stopped)\n");
        break;
      case "again":
        write(`  (the model is asked again: ${piece.reason})\n`);
        break;
      case "failed": {
        const [wrong, kept] = failureWords(piece.reason, piece.again, piece.yours);
        write(`  ! ${wrong}\n    ${kept}\n`);
        break;
      }
      case "notice":
        write(piece.over ? `  (${piece.text})\n` : `  ! ${piece.text}\n`);
        break;
    }
  };
}

/**
 * A run that failed, in the words of every terminal: what went wrong, and what becomes of what was
 * sent. `again` is when it is tried again, for a trouble that passes by itself, and `yours` says that
 * it passes when the person has put it right.
 */
export function failureWords(reason: string, again?: string, yours?: true): [wrong: string, kept: string] {
  if (yours) {
    const kept = "What you sent is kept, and goes on by itself once that is put right.";
    return [`This needs you: ${reason}`, `${kept} Press Enter to try now.`];
  }
  if (again === undefined) {
    const kept = "What you sent is kept. Press Enter to try again: three tries in all.";
    return [`The run failed: ${reason}`, kept];
  }
  const kept = `What you sent is kept: it is tried again at ${clock(again)}, and until it goes through.`;
  return [`The model does not answer now: ${reason}`, `${kept} Press Enter to try now.`];
}

// A moment as a person reads a clock: the time, and the day when it is not today.
function clock(iso: string): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const day = at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return at.toDateString() === new Date().toDateString() ? time : `${time} on ${day}`;
}

function brief(input: unknown): string {
  const text = JSON.stringify(input) ?? "";
  return text.length > BRIEF ? `${text.slice(0, BRIEF)}…` : text;
}
