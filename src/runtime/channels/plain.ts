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
      case "stopped":
        write("  (stopped)\n");
        break;
      case "failed":
        write(`  ! The run failed: ${piece.reason}\n`);
        write("    What you sent is kept. Press Enter to try again: three tries in all.\n");
        break;
    }
  };
}

function brief(input: unknown): string {
  const text = JSON.stringify(input) ?? "";
  return text.length > BRIEF ? `${text.slice(0, BRIEF)}…` : text;
}
