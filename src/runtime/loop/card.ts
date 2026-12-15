/**
 * A card beside what an agent says, and the same card in words. The words are what every channel
 * can carry, what the log is searched by and what the agent reads again later, so they hold all
 * of it: an interface that draws the card shows that instead of them.
 */
import type { Card, CardChart, CardStep } from "../types.ts";

// In the order they are shown.
const PIECES = ["pictures", "figures", "charts", "steps", "fields", "options"] as const;
const MARKS = { done: "✓ ", now: "▸ ", next: "○ ", failed: "✗ " } as const;

type Given = Partial<Omit<Card, "says" | "several">> & { text?: unknown; several?: boolean };

/** The card a call to a tool that speaks makes. Undefined when it is words alone. */
export function cardOf(input: unknown): Card | undefined {
  const given = (input ?? {}) as Given;
  const { text, tone, several } = given;
  const pieces = PIECES.filter((name) => (given[name]?.length ?? 0) > 0);
  if (tone === undefined && pieces.length === 0) return undefined;
  return {
    says: String(text ?? "").trim(),
    ...(tone === undefined ? {} : { tone }),
    ...Object.fromEntries(pieces.map((name) => [name, given[name]])),
    ...(several === true ? { several: true as const } : {}),
  };
}

/** Everything a card holds, in words: what it says, what it shows, and its options numbered. */
export function inWords(card: Card): string {
  const pictures = (card.pictures ?? []).map(({ path, about }) => `Picture: ${about} (\`${path}\`)`);
  const figures = (card.figures ?? []).map(({ label, value, change }) =>
    `${label}: ${value}${change ? ` (${change})` : ""}`);
  const fields = (card.fields ?? []).map(({ label, value = "" }) =>
    value.includes("\n") ? `${label}:\n${value}` : `${label}: ${value || "…"}`);
  const options = (card.options ?? []).map(({ label, note }, at) =>
    `${at + 1}. ${label}${note ? ` (${note})` : ""}`);
  const parts = [
    [card.says], pictures, figures, (card.charts ?? []).map(chartInWords), stepsInWords(card.steps ?? []),
    fields, options,
  ];
  return parts.map((lines) => lines.join("\n")).filter((part) => part !== "").join("\n\n");
}

const chartInWords = ({ title, unit, points }: CardChart): string =>
  `${title}${unit ? ` (${unit})` : ""}: ${points.map(({ label, value }) => `${label} ${value}`).join(", ")}`;

function stepsInWords(steps: readonly CardStep[]): string[] {
  const lines = steps.map(({ label, time, note, state }) =>
    `- ${state ? MARKS[state] : ""}${time ? `${time} ` : ""}${label}${note ? ` (${note})` : ""}`);
  const done = steps.filter(({ state }) => state === "done").length;
  return steps.some(({ state }) => state) ? [`${done} of ${steps.length} done`, ...lines] : lines;
}
