// Records what the engine builds for every example design, so an engine change can be shown to leave output alone:
//   D2F_FILE=<key> bun run pin out/before    (change src/)    D2F_FILE=<key> bun run pin out/after    diff -r out/before out/after
// Identical input gives identical bytes. Open an empty Figma file first and name it with D2F_FILE: each design is built into an
// emptied file, and the run refuses a file that holds anything d2f did not build.
import { mkdirSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

if (!Bun.argv[2] || !process.env.D2F_FILE) {
  console.error("Usage: D2F_FILE=<URL or key of an empty Figma file> bun run pin <dir>");
  process.exit(1);
}
const dir = resolve(Bun.argv[2]);
process.chdir(resolve(import.meta.dir, ".."));
mkdirSync(dir, { recursive: true });
const d2f = (...args: string[]) => Bun.$`bun cli/main.ts ${args}`.quiet();
const wipe = await Bun.build({ entrypoints: ["src/scratch.ts"], format: "iife", target: "browser" });
await Bun.write("dist/scratch.js", wipe.outputs[0]);

for (const design of readdirSync("examples", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
  await d2f("eval", "dist/scratch.js");
  await d2f("eval", "-e", "d2fWipe");
  // A run that fails its audit still builds, and that output is what gets recorded.
  const run = await d2f("run", `examples/${design}`).nothrow();
  await Bun.write(`${dir}/${design}.json`, (await d2f("tree")).stdout);
  console.log(`${dir}/${design}.json${run.exitCode ? "  (run exited 1: see `bun d2f run examples/" + design + "`)" : ""}`);
}
