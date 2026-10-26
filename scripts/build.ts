// bun scripts/build.ts [design]  -> dist/<design>.js (console) and plugin/code.js (development plugin)
import { existsSync } from "node:fs";

const design = process.argv[2] ?? "swim-shop";
const entry = `designs/${design}/index.ts`;
if (!existsSync(entry)) throw new Error(`No design at ${entry}`);

await Bun.$`bun scripts/assets.ts`;
for (const [outfile, isPlugin] of [[`dist/${design}.js`, false], ["plugin/code.js", true]] as const) {
  const result = await Bun.build({ entrypoints: [entry], format: "iife", target: "browser", define: { IS_PLUGIN: String(isPlugin) } });
  if (!result.success) throw new AggregateError(result.logs, "build failed");
  await Bun.write(outfile, result.outputs[0]);
  console.log(outfile);
}
