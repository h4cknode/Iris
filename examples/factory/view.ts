/** The only model-controlled input is an ordered subset of published [component, query] pairs. */
export type Component = "topology" | "matrix" | "decision" | "diff" | "checks" | "comparison" | "table";
export type Block = [Component, string];
export type Catalog = Record<string, Component>;

export function select(catalog: Catalog, input: unknown, fallback: Block[]) {
  const invalid = { blocks: fallback, selected: false };
  if (!Array.isArray(input) || input.length < 2 || input.length > 4) return invalid;
  const blocks: Block[] = [];
  for (const pair of input) {
    if (!Array.isArray(pair) || pair.length !== 2) return invalid;
    const [name, query] = pair;
    if (typeof query !== "string" || !Object.hasOwn(catalog, query) || catalog[query] !== name
      || blocks.some(b => b[1] === query)) return invalid;
    blocks.push([name, query]);
  }
  return { blocks, selected: true };
}

export function options(catalog: Catalog) {
  return Object.entries(catalog).map(([query, component]) => JSON.stringify([component, query])).join(", ");
}

export const compose = `For each event replace view.json with an ordered JSON array of 2 to 4 distinct
[component, query] pairs. Choose what helps an observer understand this stage, most useful first.
Use only the allowed pairs. No captions, HTML, scripts, SQL or values. The observer retrieves the evidence.`;
