/**
 * The pieces of a card that are only looked at: numbers, charts, the steps of something and pictures.
 * Like the fields and the options they belong to no trade. Here is what the agent is told of them, and
 * the check that they can be drawn.
 */
import type { Card, ToolSchema } from "../types.ts";

const MOST = { pictures: 6, figures: 6, charts: 3, steps: 20, points: 40, slices: 6 } as const;
const LABEL = 60;
const SHORT = 24;
const LINE = 200;

const object = (properties: ToolSchema["properties"], required: string[]): ToolSchema =>
  ({ type: "object", properties, required, additionalProperties: false });
const text = (description: string) => ({ type: "string" as const, description });

const PICTURE = object({
  path: text("A PNG, JPEG, GIF or WebP file, as a path in your workspace."),
  about: text("What it shows, in a few words. This is all that arrives where pictures are not drawn."),
}, ["path", "about"]);

const FIGURE = object({
  label: text(`What it counts, at most ${LABEL} characters.`),
  value: text(`The number as it is to be read, with its unit, at most ${SHORT} characters.`),
  change: text("How it moved and since when, the sign first: +57 since yesterday."),
  mood: { type: "string", enum: ["good", "bad"], description: "Whether that change is good or bad news." },
}, ["label", "value"]);

const CHART = object({
  title: text("What it shows."),
  kind: {
    type: "string", enum: ["line", "bar", "pie"],
    description: `line for how one thing moves in time, bar to compare things, pie for the parts of a ` +
      `whole, at most ${MOST.slices}.`,
  },
  unit: text("What the numbers are: €, hours, messages."),
  points: {
    type: "array", description: `From 2 to ${MOST.points}, in the order they are to be read.`,
    items: object({
      label: text(`At most ${SHORT} characters, different for each: 9 Dec.`),
      value: { type: "number", description: "The number itself." },
    }, ["label", "value"]),
  },
}, ["title", "kind", "points"]);

const STEP = object({
  label: text("What it is."),
  time: text(`When, at most ${SHORT} characters: 09:30.`),
  note: text("A few words more."),
  state: {
    type: "string", enum: ["done", "now", "next", "failed"],
    description: "Where it stands. Give it to every step of a job or a checklist: how many are done is " +
      "counted for you. Leave it out of a timetable.",
  },
}, ["label"]);

/** What `ask` and `send` can be given to be looked at. */
export const SHOWN: ToolSchema["properties"] = {
  figures: {
    type: "array", items: FIGURE,
    description: `Numbers that matter by themselves, at most ${MOST.figures}.`,
  },
  charts: {
    type: "array", items: CHART,
    description: `Numbers whose shape says more than a list of them would, at most ${MOST.charts}.`,
  },
  steps: {
    type: "array", items: STEP,
    description: `Things in order, at most ${MOST.steps}: the plan of a day, the stages of a job, `
      + "a checklist.",
  },
  pictures: {
    type: "array", items: PICTURE,
    description: `Pictures from your workspace, at most ${MOST.pictures}. The file is read when they look: ` +
      "leave it where it is. A channel with a tool of its own for pictures needs that one.",
  },
};

/** Refuse what could not be drawn, or would say something else once it is. */
export function checkShown(input: Record<string, unknown>): void {
  const { pictures = [], figures = [], charts = [], steps = [] } = input as Partial<Card>;
  for (const [name, given] of Object.entries({ pictures, figures, charts, steps })) {
    const most = MOST[name as "pictures"];
    if (given.length > most) throw new Error(`There can be at most ${most} ${name}.`);
  }
  for (const { about } of pictures) sized("What a picture shows", about, LINE);
  for (const { label, value, change } of figures) {
    sized("The label of a figure", label, LABEL);
    sized(`The value of "${label}"`, value, SHORT);
    if (change !== undefined) sized(`The change of "${label}"`, change, LABEL);
  }
  for (const { title, kind, unit, points } of charts) {
    sized("The title of a chart", title, LABEL);
    if (unit !== undefined) sized(`The unit of "${title}"`, unit, SHORT);
    const most = kind === "pie" ? MOST.slices : MOST.points;
    if (points.length < 2 || points.length > most) {
      throw new Error(`The ${kind} chart "${title}" needs 2 to ${most} points, not ${points.length}.`);
    }
    for (const { label } of points) sized(`Each label of "${title}"`, label, SHORT);
    if (new Set(points.map(({ label }) => label.trim())).size < points.length) {
      throw new Error(`Two points of "${title}" have the same label: they would be drawn as one.`);
    }
    const values = points.map(({ value }) => value);
    if (kind === "pie" && (Math.min(...values) < 0 || Math.max(...values) === 0)) {
      throw new Error(`The parts of "${title}" cannot be less than nothing, nor all nothing.`);
    }
  }
  for (const { label, time, note } of steps) {
    sized("The label of a step", label, LINE);
    if (time !== undefined) sized(`The time of "${label}"`, time, SHORT);
    if (note !== undefined) sized(`The note of "${label}"`, note, LINE);
  }
}

function sized(what: string, words: string, most: number): void {
  if (words.trim() === "" || words.length > most) throw new Error(`${what} needs 1 to ${most} characters.`);
}
