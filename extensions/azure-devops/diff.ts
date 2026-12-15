/**
 * The differences between two versions of a file, by lines, as a patch is written. Azure DevOps
 * hands over the two versions and not their differences, so they are worked out here.
 */

// How many lines are shown around a change, and how different two files may be before the
// comparison is given up: the work grows with the square of the number of changed lines.
const AROUND = 3;
const MOST_CHANGES = 2_000;

type Step = { kind: " " | "-" | "+"; line: string };

// The shortest list of lines kept, removed and added that turns `a` into `b`, by Myers' way.
// Each round reaches further along every diagonal; `rounds` keeps where each one ended.
function steps(a: readonly string[], b: readonly string[]): Step[] | null {
  const most = Math.min(a.length + b.length, MOST_CHANGES);
  const middle = most + 1;
  const reach = new Int32Array(2 * most + 3);
  const rounds: Int32Array[] = [];
  let found = -1;
  for (let round = 0; round <= most && found < 0; round += 1) {
    for (let diagonal = -round; diagonal <= round; diagonal += 2) {
      const below = reach[middle + diagonal + 1] ?? 0;
      const beside = reach[middle + diagonal - 1] ?? 0;
      const down = diagonal === -round || (diagonal !== round && beside < below);
      let x = down ? below : beside + 1;
      while (x < a.length && x - diagonal < b.length && a[x] === b[x - diagonal]) {
        x += 1;
      }
      reach[middle + diagonal] = x;
      if (x >= a.length && x - diagonal >= b.length) {
        found = round;
        break;
      }
    }
    rounds.push(reach.slice(middle - round, middle + round + 1));
  }
  if (found < 0) {
    return null;
  }
  // Walked back from the end: each round gives one line removed or added, and the lines kept before it.
  const made: Step[] = [];
  let [x, y] = [a.length, b.length];
  for (let round = found; round > 0; round -= 1) {
    const before = rounds[round - 1] ?? new Int32Array(0);
    const at = (diagonal: number): number => before[diagonal + round - 1] ?? 0;
    const diagonal = x - y;
    const down = diagonal === -round || (diagonal !== round && at(diagonal - 1) < at(diagonal + 1));
    const fromX = down ? at(diagonal + 1) : at(diagonal - 1);
    const fromY = fromX - (down ? diagonal + 1 : diagonal - 1);
    const kept = down ? x - fromX : x - fromX - 1;
    for (let back = 0; back < kept; back += 1) {
      made.push({ kind: " ", line: a[x - 1 - back] ?? "" });
    }
    made.push(down ? { kind: "+", line: b[fromY] ?? "" } : { kind: "-", line: a[fromX] ?? "" });
    [x, y] = [fromX, fromY];
  }
  for (let back = x - 1; back >= 0; back -= 1) {
    made.push({ kind: " ", line: a[back] ?? "" });
  }
  return made.reverse();
}

// A text as its lines, without the empty one a final line end would add.
function lines(text: string): string[] {
  const whole = text.endsWith("\n") ? text.slice(0, -1) : text;
  return whole === "" ? [] : whole.replaceAll("\r\n", "\n").split("\n");
}

/**
 * What changed from `before` to `after`, as the hunks of a patch. Empty when nothing did, and
 * null when the two are too different to compare line by line.
 */
export function patch(before: string, after: string): string | null {
  const made = steps(lines(before), lines(after));
  if (made === null) {
    return null;
  }
  const changed = made.flatMap((step, at) => (step.kind === " " ? [] : [at]));
  const hunks: string[] = [];
  let next = 0;
  while (next < changed.length) {
    // A hunk runs on while the next change is near enough for their surroundings to touch.
    let last = next;
    while (last + 1 < changed.length && (changed[last + 1] ?? 0) - (changed[last] ?? 0) <= 2 * AROUND) {
      last += 1;
    }
    const from = Math.max(0, (changed[next] ?? 0) - AROUND);
    const to = Math.min(made.length, (changed[last] ?? 0) + AROUND + 1);
    const count = (kinds: string, upTo: number, start = 0): number =>
      made.slice(start, upTo).filter((step) => kinds.includes(step.kind)).length;
    const [olds, news] = [count(" -", to, from), count(" +", to, from)];
    // A side with no line in the hunk is written from the line before it, as a patch does.
    const [oldAt, newAt] = [count(" -", from) + (olds > 0 ? 1 : 0), count(" +", from) + (news > 0 ? 1 : 0)];
    hunks.push(`@@ -${oldAt},${olds} +${newAt},${news} @@`);
    hunks.push(...made.slice(from, to).map((step) => `${step.kind}${step.line}`));
    next = last + 1;
  }
  return hunks.join("\n");
}
