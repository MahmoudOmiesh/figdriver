// Records what the engine builds for each example design in an empty scratch file, so a change can be shown to leave output alone:
//   FIGWRIGHT_FILE=<key> bun run pin out/before    (change src/)    FIGWRIGHT_FILE=<key> bun run pin out/after    diff -r out/before out/after
import { mkdirSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

if (!Bun.argv[2] || !process.env.FIGWRIGHT_FILE) {
  console.error("Usage: FIGWRIGHT_FILE=<URL or key of an empty Figma file> bun run pin <dir>");
  process.exit(1);
}

const dir = resolve(Bun.argv[2]);

process.chdir(resolve(import.meta.dir, ".."));

mkdirSync(dir, { recursive: true });

const figwright = (...args: string[]) => Bun.$`bun cli/main.ts ${args}`.quiet();
const wipe = await Bun.build({ entrypoints: ["src/figma/scratch.ts"], format: "iife", target: "browser" });

await Bun.write("dist/scratch.js", wipe.outputs[0]);

for (const design of readdirSync("examples", { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)) {
  await figwright("eval", "dist/scratch.js");
  await figwright("eval", "-e", "figwrightWipe");
  // A run that fails its audit still builds, and that output is what gets recorded.
  const run = await figwright("run", `examples/${design}`).nothrow();
  await Bun.write(`${dir}/${design}.json`, (await figwright("tree")).stdout);
  console.log(
    `${dir}/${design}.json${run.exitCode ? "  (run exited 1: see `bun figwright run examples/" + design + "`)" : ""}`,
  );
}
