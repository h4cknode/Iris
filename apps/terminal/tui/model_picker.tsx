/** Choose a provider, then search its models. A remote catalog is fetched only while it is open. */
import { Box, Text } from "ink";
import { type ReactElement, useEffect, useState } from "react";
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent, Installed, Offered } from "../../../src/runtime/types.ts";
import { messageOf } from "./errors.ts";
import { Picker } from "./input.tsx";
import { EDGE, Status } from "./layout.tsx";
import { aboutOf, applyModel } from "./models.ts";

type Props = { iris: Iris; agent: Agent; close(message?: string): void };

/** The same model selector for /model and the agent's settings. */
export function ModelPicker({ iris, agent, close }: Props): ReactElement {
  const [provider, open] = useState<Installed | null>(null);
  const [problem, setProblem] = useState("");
  const [own] = useState(() => iris.models()[0]!.name);
  const [providers] = useState(() => iris.extensions().filter(e => e.catalog || (e.models.length && !e.problem)));
  function choose(name: string | null) {
    try { close(applyModel(iris, agent, name)); }
    catch (err) { setProblem(messageOf(err)); }
  }
  if (provider) return <ProviderModels iris={iris} agent={agent} provider={provider}
    choose={choose} back={() => { open(null); setProblem(""); }} problem={problem} />;
  const options = [{ label: own, detail: "Startup model" }, ...providers.map(e =>
    ({ label: e.name, detail: e.problem ?? (e.catalog ? "Browse model catalog" : `${e.models.length} models`) }))];
  const held = providers.findIndex(e => agent.model?.startsWith(e.name + "/"));
  return <Box marginTop={1} flexDirection="column">
    <Picker choice={{ title: `Model provider · ${agent.name}`, note: problem || `Current: ${agent.model ?? own}`,
      options, chosen: held + 1, pick(i) {
        if (i === 0) return choose(null);
        const next = providers[i - 1];
        if (next?.problem) setProblem(`${next.problem}. Open Extensions to set it up.`);
        else if (next) { setProblem(""); open(next); }
      } }} onClose={() => close()} />
    <Status hint={[["↑↓", "choose"], ["enter", "open"], ["esc", "back"]]} />
  </Box>;
}

type CatalogProps = Pick<Props, "iris" | "agent"> & {
  provider: Installed; choose(name: string): void; back(): void; problem: string;
};

function ProviderModels({ iris, agent, provider, choose, back, problem }: CatalogProps): ReactElement {
  const [models, setModels] = useState<Offered[]>(provider.catalog ? [] : provider.models);
  const [status, setStatus] = useState(provider.catalog ? "Updating catalog…" : "");
  const [warning, setWarning] = useState("");
  useEffect(() => {
    if (!provider.catalog) return;
    const stop = new AbortController();
    iris.refreshModels(provider.name, stop.signal).then(() => {
      if (stop.signal.aborted) return;
      setModels(iris.extensions().find(e => e.name === provider.name)?.models ?? []);
      setStatus("");
    }).catch(error => {
      if (stop.signal.aborted) return;
      setModels(provider.models);
      const cached = provider.models.length ? " Using the last saved list." : "";
      setStatus(`Catalog update failed. ${error.message}${cached}`);
    });
    return () => stop.abort();
  }, [iris, provider]);
  const options = models.map(m => ({
    label: m.name.slice(provider.name.length + 1), detail: aboutOf(m), free: m.free, terms: m.name,
  }));
  const held = Math.max(0, models.findIndex(m => m.name === agent.model));
  return <Box marginTop={1} flexDirection="column">
    <Picker choice={{ title: `${provider.name} · models`, options, chosen: held,
      searchable: true, freeFilter: provider.catalog, empty: models.length || !status ? "No matching models." : " ",
      note: warning || problem || status || undefined, pick(i) {
        const m = models[i];
        if (m?.unavailable) setWarning(`${m.name} · ${m.unavailable}. Choose a chat model.`);
        else if (m) choose(m.name);
      } }} onClose={back} />
    <Box paddingLeft={EDGE}><Text dimColor>Current: {agent.model ?? "Startup model"}</Text></Box>
    <Status editing hint={[["↑↓", "choose"], ["enter", "use model"], ["esc", "providers"]]} />
  </Box>;
}
