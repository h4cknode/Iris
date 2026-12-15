/** Text to show when a terminal action throws, including errors reported as plain strings. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
