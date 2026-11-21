// Packs the package and builds examples/lumen with it the ways a user can: installed by npm, pnpm, yarn, or bun, and run without
// an install through npx, pnpm dlx, or yarn dlx. A package manager that is not on this machine is skipped, except on CI.
import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const root = mkdtempSync(join(tmpdir(), "d2f-smoke-"));
const sh = (cmd: string, cwd: string) =>
  execSync(cmd, { cwd, encoding: "utf8", stdio: "pipe", timeout: 300_000, env: { ...process.env, YARN_ENABLE_IMMUTABLE_INSTALLS: "false" } });
const versionOf = (pm: string) => {
  try {
    return sh(`${pm} --version`, root).trim();
  } catch {
    return undefined;
  }
};

type Case = { pm: string; how: string; install?: string; run: string; berry?: boolean };

let failed = 0;
try {
  sh(`npm pack --pack-destination "${root}"`, repo);
  const tarball = join(root, readdirSync(root).find((f) => f.endsWith(".tgz"))!).replaceAll("\\", "/");
  const cases: Case[] = [
    { pm: "npm", how: "npm install, npx d2f", install: `npm install "${tarball}"`, run: "npx d2f" },
    { pm: "pnpm", how: "pnpm add, pnpm exec d2f", install: `pnpm add "${tarball}"`, run: "pnpm exec d2f" },
    { pm: "yarn", how: "yarn add, yarn d2f", install: `yarn add "design-to-figma@file:${tarball}"`, run: "yarn d2f" },
    { pm: "bun", how: "bun add, bunx d2f", install: `bun add "${tarball}"`, run: "bunx d2f" },
    { pm: "npm", how: "npx <tarball>", run: `npx -y "file:${tarball}"` },
    { pm: "pnpm", how: "pnpm dlx <tarball>", run: `pnpm dlx "${tarball}"` },
    { pm: "yarn", how: "yarn dlx <tarball>", run: `yarn dlx -p "design-to-figma@file:${tarball}" d2f`, berry: true },
  ];
  for (const [i, { pm, how, install, run, berry }] of cases.entries()) {
    const version = versionOf(pm);
    const missing = !version ? `${pm} is not installed` : berry && version.startsWith("1.") ? `yarn ${version} has no dlx` : undefined;
    if (missing) {
      if (process.env.CI && !berry) {
        console.log(`✗ ${how}: ${missing}`);
        failed++;
      } else console.log(`· ${how}: skipped, ${missing}`);
      continue;
    }
    const app = join(root, `${i}-${pm}`);
    mkdirSync(app);
    cpSync(join(repo, "examples/lumen"), join(app, "lumen"), { recursive: true, filter: (src) => !/[/\\](out|assets\.gen\.ts)$/.test(src) });
    const started = Date.now();
    try {
      if (install) {
        writeFileSync(join(app, "package.json"), JSON.stringify({ name: "app", version: "0.0.0", private: true }));
        sh(install, app);
      }
      sh(`${run} build ./lumen`, app);
      for (const file of ["lumen.js", "plugin/code.js", "plugin/manifest.json"]) {
        if (!existsSync(join(app, "lumen/out", file))) throw new Error(`no lumen/out/${file}`);
      }
      if (!readFileSync(join(app, "lumen/out/lumen.js"), "utf8").includes("designToFigma")) throw new Error("lumen.js does not define designToFigma");
      const installed = join(app, "node_modules/design-to-figma");
      if (pm === "npm" && install && readdirSync(installed).sort().join() !== "LICENSE,README.md,dist,docs,package.json,src") {
        throw new Error(`the package ships ${readdirSync(installed).sort().join(", ")}`);
      }
      console.log(`✓ ${how} (${pm} ${version}): built lumen in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    } catch (e) {
      const { stdout, stderr, message } = e as { stdout?: string; stderr?: string; message: string };
      console.log(`✗ ${how} (${pm} ${version}): ${message}\n${stdout ?? ""}${stderr ?? ""}`);
      failed++;
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
