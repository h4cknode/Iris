/**
 * What an agent can put beside its words for its person to look at and tap: fields, and options
 * with the value that comes back. What is only looked at is in `shown.ts`. The pieces are few and belong
 * to no service and no trade: the agent puts together what the case needs. Here is what it is told of
 * them, and the check that what it made can be shown and answered.
 */
import type { CardField, CardOption, ToolSchema } from "../types.ts";
import { checkShown, SHOWN } from "./shown.ts";

const MOST_FIELDS = 12;
const MOST_OPTIONS = 10;
const LABEL = 60;
const KINDS = ["text", "number", "date"] as const;
const TONES = ["info", "good", "warning", "bad"] as const;

const FIELD: ToolSchema = {
  type: "object",
  properties: {
    label: { type: "string", description: `Its name, at most ${LABEL} characters, different for each.` },
    value: { type: "string", description: "What it holds. Needed, unless they are to fill it in." },
    kind: { type: "string", enum: KINDS, description: "Left out, text. A date is written YYYY-MM-DD." },
    editable: { type: "boolean", description: "True if they may fill it in or correct it." },
  },
  required: ["label"],
  additionalProperties: false,
};

const OPTION: ToolSchema = {
  type: "object",
  properties: {
    label: { type: "string", description: `What the button says, at most ${LABEL} characters.` },
    value: { type: "string", description: "What comes back to you when they choose it." },
    note: { type: "string", description: "A few words more about it, when the label is not enough." },
    look: {
      type: "string", enum: ["main", "danger"],
      description: "main for the one you advise, danger for one that cannot be undone.",
    },
  },
  required: ["label", "value"],
  additionalProperties: false,
};

/** What `ask` and `send` can be given besides the words. */
export const PIECES: ToolSchema["properties"] = {
  fields: {
    type: "array", items: FIELD,
    description: `Things to show by name, at most ${MOST_FIELDS}: each part of what you propose, ` +
      "or what they are to fill in.",
  },
  options: {
    type: "array", items: OPTION,
    description: `What they can choose, at most ${MOST_OPTIONS}. Each is a button where they can tap, and ` +
      "a numbered line elsewhere.",
  },
  several: { type: "boolean", description: "True if they may choose more than one option." },
  ...SHOWN,
};

/** What kind of news a message is. A question has none. */
export const TONE: ToolSchema["properties"] = {
  tone: {
    type: "string", enum: TONES,
    description: "Marks a notice that stands by itself: something to know, something that went well, " +
      "something to mind, something that went wrong. Leave it out of ordinary talk.",
  },
};

/** How the agent is told to use them, in the description of both tools. */
export const USE =
  "Beside `text` you can give `fields` and `options`, and where they can tap it is drawn as a card. " +
  "Give options whenever the answer is one of a few, and do not list them in `text` as well: that is " +
  "done for you where nothing can be tapped. To propose something, a text to send or a change to " +
  "make, show in fields exactly what it will be, with `editable` on what is theirs to word. What they " +
  "chose comes back as the value of the option and every editable field as they left it: go by " +
  "those. They can always answer in words instead. " +
  "To be looked at there are `figures`, `charts`, `steps` and `pictures`: use one when it says the thing " +
  "faster than a sentence would, with numbers you have and none made up, and do not write in `text` what " +
  "it already shows.";

/** Refuse a card that could not be shown or answered, and say why. */
export function checkCard(input: Record<string, unknown>): void {
  checkShown(input);
  const fields = (input.fields ?? []) as CardField[];
  const options = (input.options ?? []) as CardOption[];
  if (fields.length > MOST_FIELDS) throw new Error(`There can be at most ${MOST_FIELDS} fields.`);
  if (options.length > MOST_OPTIONS) throw new Error(`There can be at most ${MOST_OPTIONS} options.`);
  different("field", fields.map((field) => field.label));
  different("option", options.map((option) => option.label));
  if (new Set(options.map((option) => option.value)).size < options.length) {
    throw new Error("Two options have the same value: you could not tell which was chosen.");
  }
  if (input.several === true && options.length < 2) {
    throw new Error("`several` needs at least two options to choose from.");
  }
  for (const field of fields) {
    const empty = (field.value ?? "").trim() === "";
    if (empty && field.editable !== true) {
      throw new Error(`The field "${field.label}" is empty and they cannot fill it in.`);
    }
    if (!empty && !fits(field.kind, field.value!)) {
      throw new Error(`The field "${field.label}" does not hold a ${field.kind}.`);
    }
  }
}

function different(what: string, labels: string[]): void {
  for (const label of labels) {
    if (label.trim() === "" || label.length > LABEL) {
      throw new Error(`The label of each ${what} needs 1 to ${LABEL} characters.`);
    }
  }
  if (new Set(labels.map((label) => label.trim())).size < labels.length) {
    throw new Error(`Two ${what}s have the same label.`);
  }
}

function fits(kind: CardField["kind"], value: string): boolean {
  if (kind === "number") return Number.isFinite(Number(value.trim().replace(",", ".")));
  if (kind === "date") return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
  return true;
}
