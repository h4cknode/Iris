/** Choose the folder an agent works in, by going through the folders of the computer. */
import { Box } from "ink";
import { type ReactElement, useState } from "react";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent } from "../../../src/runtime/types.ts";
import { foldersIn, moveAgent } from "../../configuration.ts";
import { messageOf } from "./errors.ts";
import { Picker } from "./input.tsx";
import { Status } from "./layout.tsx";
import { tilde } from "./status.ts";

type Props = { iris: Iris; agent: Agent; close(message?: string): void };

/** The folder picker of the agent's settings: it starts where the agent works, or at home. */
export function FolderPicker({ iris, agent, close }: Props): ReactElement {
  const home = homedir();
  const [path, go] = useState(() => existsSync(agent.workspace) ? agent.workspace : home);
  const [problem, setProblem] = useState("");
  // A folder that cannot be read is said, and can still be left by going back.
  let held = { path, parent: dirname(path) === path ? null : dirname(path), folders: [] as string[] };
  let unread = "";
  try {
    held = foldersIn(path);
  } catch (err) {
    unread = messageOf(err);
  }
  const up = held.parent === null ? [] : [{ label: "..", detail: tilde(held.parent, home) }];
  const options = [
    { label: "Work here", detail: tilde(path, home) },
    ...up,
    ...held.folders.map((name) => ({ label: name + "/", detail: "" })),
  ];
  function pick(index: number): void {
    setProblem("");
    if (index === 0) {
      try {
        const now = moveAgent(iris, agent, path);
        close(`${now.name} works in ${tilde(now.workspace, home)} from its next message. Nothing was moved.`);
      } catch (err) {
        setProblem(messageOf(err));
      }
      return;
    }
    const name = options[index]!.label;
    go(name === ".." ? held.parent ?? path : join(path, name.slice(0, -1)));
  }
  const note = problem || unread || `Now: ${tilde(agent.workspace, home)}. Its files stay where they are.`;
  return <Box marginTop={1} flexDirection="column">
    <Picker key={path} choice={{ title: `Folder · ${agent.name}`, note, options, chosen: 0, searchable: true,
      pick }} onClose={() => close()} />
    <Status editing hint={[["↑↓", "choose"], ["enter", "open or use"], ["esc", "back"]]} />
  </Box>;
}
