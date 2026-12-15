import { anthropic, openIris } from "../src/runtime/iris.ts";

// Configure just the assistant created on this launch. Later tool edits belong to its user.
const iris = openIris({ home: process.env.IRIS_HOME!, model: anthropic() });
const first = iris.firstAgent();
if (first) {
  const names = ["browser_tabs", "browser_open", "browser_read", "browser_act"];
  iris.updateToolAssignments(first.id, {
    add: names.map((name) => "extension/browseros/" + name),
    remove: [],
  });
}
iris.close();
