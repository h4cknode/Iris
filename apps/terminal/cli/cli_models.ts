/**
 * `iris models`: where this home's models come from. Each source is a program in the folder
 * `models`, beside Iris's code or in its home, and says here what it still needs before an agent
 * can work with one of its models.
 */
import type { Iris } from "../../../src/runtime/iris.ts";

/** Print every source of models: whether it is ready, how many models it brings, what to do next. */
export function models(iris: Iris, folder: string): number {
  const usual = iris.defaults().model;
  for (const each of iris.extensions().filter((one) => one.source)) {
    const count = each.models.length;
    const brings = each.catalog && count === 0 ? "its list is read when you choose a model" :
      `${count} model${count === 1 ? "" : "s"}`;
    console.log(`${each.name}  ${each.problem ?? `ready, ${brings}`}`);
    if (each.about !== "") console.log(`  ${each.about}`);
    for (const setting of each.settings) {
      const has = !setting.set ? `not set: iris set ${each.name} ${setting.name}` : (setting.value ?? "set");
      console.log(`  ${setting.name}  ${has}`);
    }
    if (each.login !== null) {
      const who = each.signed ?? `nobody is signed in. iris login ${each.name}`;
      console.log(`  sign in  ${each.login}: ${who}`);
    }
    for (const offered of each.catalog ? [] : each.models) {
      const mark = offered.name === usual ? "  (what an agent with no model of its own works with)" : "";
      console.log(`  ${offered.name}${mark}`);
    }
  }
  console.log("");
  console.log("Give an agent a model with: iris model NAME MODEL");
  console.log(`Change the one for agents with none with: iris runtime --startup-model MODEL`);
  console.log(`A model source of your own goes in ${folder}, in the same shape as an extension.`);
  return 0;
}
