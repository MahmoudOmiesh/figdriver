// Packs the package, copies its example into an empty folder and builds it the ways a user can: installed by npm, pnpm, yarn, or bun,
// and run without an install through npx, pnpm dlx, or yarn dlx. Yarn is Yarn 4 with its default Plug'n'Play linker, through corepack
// when the yarn on the PATH is older. A package manager that is not on this machine is skipped, except on CI. The npm install also
// type-checks the example's spec as a fresh TypeScript project would, and imports the package in Node.
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const root = mkdtempSync(join(tmpdir(), "d2f-smoke-"));
const sh = (cmd: string, cwd: string) =>
  execSync(cmd, {
    cwd, encoding: "utf8", stdio: "pipe", timeout: 300_000,
    env: { ...process.env, YARN_ENABLE_IMMUTABLE_INSTALLS: "false", YARN_NODE_LINKER: "pnp", COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" },
  });
const versionOf = (pm: string) => {
  try {
    return sh(`${pm} --version`, root).trim();
  } catch {
    return undefined;
  }
};

type Case = { pm: string; how: string; install?: string; run: string };

const yarn = ["yarn", "corepack yarn@4", "npx -y corepack yarn@4"].find((cmd) => /^[2-9]\./.test(versionOf(cmd) ?? "")) ?? "yarn@4 through corepack";

/** `bun init`'s compiler options, where JSON imports resolve by default, and with the package's own declarations checked too. */
const consumerTsconfig = {
  compilerOptions: {
    lib: ["ESNext"], target: "ESNext", module: "Preserve", moduleDetection: "force", moduleResolution: "bundler", verbatimModuleSyntax: true,
    noEmit: true, strict: true, noUncheckedIndexedAccess: true, resolveJsonModule: true, skipLibCheck: false,
  },
};

let failed = 0;
try {
  sh(`npm pack --pack-destination "${root}"`, repo);
  const tarball = join(root, readdirSync(root).find((f) => f.endsWith(".tgz"))!).replaceAll("\\", "/");
  const cases: Case[] = [
    { pm: "npm", how: "npm install, npx d2f", install: `npm install "${tarball}"`, run: "npx d2f" },
    { pm: "pnpm", how: "pnpm add, pnpm exec d2f", install: `pnpm add "${tarball}"`, run: "pnpm exec d2f" },
    { pm: yarn, how: "yarn add, yarn d2f", install: `${yarn} add "design-to-figma@file:${tarball}"`, run: `${yarn} d2f` },
    { pm: "bun", how: "bun add, bunx d2f", install: `bun add "${tarball}"`, run: "bunx d2f" },
    { pm: "npm", how: "npx <tarball>", run: `npx -y "file:${tarball}"` },
    { pm: "pnpm", how: "pnpm dlx <tarball>", run: `pnpm dlx "${tarball}"` },
    { pm: yarn, how: "yarn dlx <tarball>", run: `${yarn} dlx -p "design-to-figma@file:${tarball}" d2f` },
  ];
  for (const [i, { pm, how, install, run }] of cases.entries()) {
    const version = versionOf(pm);
    const missing = version ? undefined : `${pm} is not installed`;
    if (missing) {
      if (process.env.CI) {
        console.log(`✗ ${how}: ${missing}`);
        failed++;
      } else console.log(`· ${how}: skipped, ${missing}`);
      continue;
    }
    const app = join(root, String(i));
    mkdirSync(app);
    const started = Date.now();
    try {
      if (install) {
        writeFileSync(join(app, "package.json"), JSON.stringify({ name: "app", version: "0.0.0", private: true }));
        sh(install, app);
        if (pm === yarn && !existsSync(join(app, ".pnp.cjs"))) throw new Error("yarn did not install with Plug'n'Play");
      }
      sh(`${run} example ./lumen`, app);
      sh(`${run} build ./lumen`, app);
      for (const file of ["lumen.js", "plugin/code.js", "plugin/manifest.json"]) {
        if (!existsSync(join(app, "lumen/out", file))) throw new Error(`no lumen/out/${file}`);
      }
      if (!readFileSync(join(app, "lumen/out/lumen.js"), "utf8").includes("designToFigma")) throw new Error("lumen.js does not define designToFigma");
      const installed = join(app, "node_modules/design-to-figma");
      if (pm === "npm" && install) {
        const shipped = readdirSync(installed).sort().join();
        if (shipped !== "LICENSE,README.md,dist,docs,examples,index.d.ts,index.js,package.json,src") throw new Error(`the package ships ${shipped}`);
        writeFileSync(join(app, "tsconfig.json"), JSON.stringify(consumerTsconfig));
        sh("npm install typescript", app);
        sh("npx tsc --noEmit", app);
        const imported = (() => {
          try {
            return sh(`node --input-type=module -e "await import('design-to-figma')"`, app);
          } catch (e) {
            return (e as { stderr: string }).stderr;
          }
        })();
        if (!imported.includes("runs inside a Figma file")) throw new Error(`importing the package in Node did not explain itself:\n${imported}`);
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
