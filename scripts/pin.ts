// Records what the engine builds for each design directory in an empty scratch file, so a change can be shown to leave output alone:
//   FIGDRIVER_FILE=<key> bun run pin out/before ./my-design    (change src/)    FIGDRIVER_FILE=<key> bun run pin out/after ./my-design    diff -r out/before out/after
import { mkdirSync } from "node:fs";
import { basename, resolve } from "node:path";

const designs = Bun.argv.slice(3).map((d) => resolve(d));

if (!Bun.argv[2] || !designs.length || !process.env.FIGDRIVER_FILE) {
  console.error("Usage: FIGDRIVER_FILE=<URL or key of an empty Figma file> bun run pin <out-dir> <design-dir>...");
  process.exit(1);
}

const dir = resolve(Bun.argv[2]);

process.chdir(resolve(import.meta.dir, ".."));

mkdirSync(dir, { recursive: true });

const figdriver = (...args: string[]) => Bun.$`bun cli/main.ts ${args}`.quiet();

for (const design of designs) {
  const name = basename(design);
  await figdriver("eval", "scripts/scratch.ts");
  // A run that fails its audit still builds, and that output is what gets recorded.
  const run = await figdriver("import", "run", design).nothrow();
  await Bun.write(`${dir}/${name}.json`, (await figdriver("tree")).stdout);
  console.log(
    `${dir}/${name}.json${run.exitCode ? `  (run exited 1: see \`bun figdriver import run ${design}\`)` : ""}`,
  );
}
