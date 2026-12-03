// Packs the package and builds a design spec every way a user can: installed by npm, pnpm, yarn or bun, and through npx or dlx.
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const root = mkdtempSync(join(tmpdir(), "figwright-smoke-"));

type ExecError = Error & { stdout?: string; stderr?: string };

const execOutput = (e: ExecError) => ({ stdout: e.stdout ?? "", stderr: e.stderr ?? "", message: e.message });

const sh = (cmd: string, cwd: string) =>
  execSync(cmd, {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    timeout: 300_000,
    env: {
      ...process.env,
      YARN_ENABLE_IMMUTABLE_INSTALLS: "false",
      YARN_NODE_LINKER: "pnp",
      COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
    },
  });

const versionOf = (pm: string) => {
  try {
    return sh(`${pm} --version`, root).trim();
  } catch {
    return undefined;
  }
};

type Case = { pm: string; how: string; install?: string; run: string };

const yarn =
  ["yarn", "corepack yarn@4", "npx -y corepack yarn@4"].find((cmd) => /^[2-9]\./.test(versionOf(cmd) ?? "")) ??
  "yarn@4 through corepack";

/** `bun init`'s compiler options, where JSON imports resolve by default, and with the package's own declarations checked too. */
const consumerTsconfig = {
  compilerOptions: {
    lib: ["ESNext"],
    target: "ESNext",
    module: "Preserve",
    moduleDetection: "force",
    moduleResolution: "bundler",
    verbatimModuleSyntax: true,
    noEmit: true,
    strict: true,
    noUncheckedIndexedAccess: true,
    resolveJsonModule: true,
    skipLibCheck: false,
  },
};

const FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Fixture</title>
<style>
  :root { --color-bg: #ffffff; --color-primary: #4f46e5; --color-text: #0f172a; }
  body { margin: 0; font-family: sans-serif; background: var(--color-bg); color: var(--color-text); }
  .hero { display: flex; flex-direction: column; gap: 16px; padding: 64px; }
  .button { display: inline-flex; padding: 12px 20px; border-radius: 8px; background: var(--color-primary); color: #ffffff; }
</style>
</head>
<body>
  <section class="hero">
    <h1>Smoke fixture</h1>
    <a class="button" href="#start">Get started</a>
  </section>
</body>
</html>
`;

const FIXTURE_SPEC = `import { importDesign, type Match } from "figwright";
import { images } from "./assets.gen";
import snapshot from "./snapshot.json";

const has =
  (cls: string): Match =>
  (el) =>
    el.cls.includes(cls);

importDesign({
  name: "Smoke",
  snapshot,
  images,
  sections: [{ name: "Hero", match: has("hero") }],
  components: [{ name: "Button", match: has("button"), text: { Label: "Button" } }],
});
`;

const FIXTURE_SNAPSHOT = {
  url: "http://127.0.0.1:4873/",
  viewport: [1440, 900],
  tokens: { "--color-bg": "#ffffff", "--color-primary": "#4f46e5" },
  root: {
    kind: "frame",
    tag: "body",
    cls: [],
    box: [0, 0, 1440, 900],
    style: {},
    children: [],
    pseudos: [],
    bgImages: [],
  },
  assets: {},
};

function writeFixture(dir: string) {
  mkdirSync(join(dir, "source"), { recursive: true });
  writeFileSync(join(dir, "source/index.html"), FIXTURE_HTML);
  writeFileSync(join(dir, "snapshot.json"), JSON.stringify(FIXTURE_SNAPSHOT));
  writeFileSync(join(dir, "index.ts"), FIXTURE_SPEC);
}

function runImportGuide(app: string, run: string) {
  const guide = readFileSync(join(repo, "skills/figwright/references/import.md"), "utf8").replaceAll("\r\n", "\n");
  const block = guide.match(/```bash\n([^]*?)```/)?.[1];

  if (!block) throw new Error("the skill's import guide has no bash block");
  const env: NodeJS.ProcessEnv = { CDP_PORT: "1", FIGWRIGHT_BROWSER: "/nonexistent-figwright-browser" };

  for (const line of block
    .trim()
    .split("\n")
    .map((l) => l.replaceAll("<link>", "AbC123"))) {
    const exported = line.match(/^export (\w+)="?([^"]*)"?$/);

    if (exported) {
      env[exported[1]] = exported[2];
      continue;
    }

    if (!line.startsWith("npx figwright "))
      throw new Error(`the "Import a page" block runs ${line}, which this check does not know`);

    try {
      execSync(`${run} ${line.slice("npx figwright ".length)}`, {
        cwd: app,
        encoding: "utf8",
        stdio: "pipe",
        env: { ...process.env, ...env },
      });
    } catch (e) {
      if (!(e instanceof Error)) throw e;
      const { stderr } = execOutput(e);

      if (!/No debugging browser on port 1|Run it first|Could not start headless/.test(stderr))
        throw new Error(`"${line}" failed:\n${stderr}`);
    }
  }
}

let failed = 0;

try {
  sh(`npm pack --pack-destination "${root}"`, repo);

  const tarball = join(
    root,
    readdirSync(root).find((f) => f.endsWith(".tgz"))!,
  ).replaceAll("\\", "/");

  const cases: Case[] = [
    { pm: "npm", how: "npm install, npx figwright", install: `npm install "${tarball}"`, run: "npx figwright" },
    { pm: "pnpm", how: "pnpm add, pnpm exec figwright", install: `pnpm add "${tarball}"`, run: "pnpm exec figwright" },
    {
      pm: yarn,
      how: "yarn add, yarn figwright",
      install: `${yarn} add "figwright@file:${tarball}"`,
      run: `${yarn} figwright`,
    },
    { pm: "bun", how: "bun add, bunx figwright", install: `bun add "${tarball}"`, run: "bunx figwright" },
    { pm: "npm", how: "npx <tarball>", run: `npx -y "file:${tarball}"` },
    { pm: "pnpm", how: "pnpm dlx <tarball>", run: `pnpm dlx "${tarball}"` },
    { pm: yarn, how: "yarn dlx <tarball>", run: `${yarn} dlx -p "figwright@file:${tarball}" figwright` },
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

      writeFixture(join(app, "landing"));

      if (pm === "pnpm" && install) {
        // Packed, as a registry would serve them, so pnpm links figwright-inner beside figwright-outer in its store, not where the spec can see it.
        const pack = (name: string, pkg: { dependencies?: { [name: string]: string } }, code: string) => {
          const dir = join(app, "pkgs", name);
          mkdirSync(dir, { recursive: true });
          writeFileSync(
            join(dir, "package.json"),
            JSON.stringify({ name, version: "1.0.0", main: "index.js", ...pkg }),
          );
          writeFileSync(join(dir, "index.js"), code);
          sh("npm pack --silent", dir);

          return join(dir, `${name}-1.0.0.tgz`).replaceAll("\\", "/");
        };

        const inner = pack("figwright-inner", {}, "export const word = 'inner';");
        sh(
          `pnpm add "${pack("figwright-outer", { dependencies: { "figwright-inner": `file:${inner}` } }, "export { word } from 'figwright-inner';")}"`,
          app,
        );
        const spec = join(app, "landing/index.ts");
        writeFileSync(
          spec,
          `import { word } from "figwright-outer";\nconsole.log(word);\n${readFileSync(spec, "utf8")}`,
        );
      }

      sh(`${run} import plugin ./landing`, app);

      for (const file of ["landing.js", "plugin/code.js", "plugin/manifest.json"]) {
        if (!existsSync(join(app, "landing/out", file))) throw new Error(`no landing/out/${file}`);
      }

      if (!readFileSync(join(app, "landing/out/landing.js"), "utf8").includes("figwrightResult"))
        throw new Error("landing.js does not define figwrightResult");
      const installed = join(app, "node_modules/figwright");

      if (pm === "npm" && install) {
        const shipped = readdirSync(installed).sort().join();

        if (shipped !== "CHANGELOG.md,LICENSE,README.md,cli,dist,index.d.ts,index.js,package.json,src")
          throw new Error(`the package ships ${shipped}`);
        runImportGuide(app, run);
        writeFileSync(join(app, "tsconfig.json"), JSON.stringify(consumerTsconfig));
        writeFileSync(
          join(app, "tsconfig.nodenext.json"),
          JSON.stringify({
            compilerOptions: {
              ...consumerTsconfig.compilerOptions,
              module: "NodeNext",
              moduleResolution: "NodeNext",
            },
            include: ["check-result.ts", "check-nodenext.ts"],
          }),
        );
        writeFileSync(
          join(app, "check-result.ts"),
          `import type { RunResult } from "figwright/result";\nexport type Check = RunResult["outcome"];\n`,
        );
        writeFileSync(
          join(app, "check-nodenext.ts"),
          `import type { ImportSpec } from "figwright";\nexport type Name = ImportSpec["name"];\n`,
        );
        sh("npm install typescript", app);
        sh("npx tsc --noEmit", app);
        sh("npx tsc --noEmit -p tsconfig.nodenext.json", app);

        try {
          const captured: { ok: boolean; tokens: number; reference: string | null } = JSON.parse(
            sh(`${run} import capture ./captured ./landing/source/index.html --json`, app),
          );

          if (!captured.ok || captured.tokens < 1 || !captured.reference || !existsSync(join(app, captured.reference)))
            throw new Error(`headless capture returned unexpected result: ${JSON.stringify(captured)}`);
        } catch (e) {
          if (!(e instanceof Error)) throw e;
          const { stderr, message } = execOutput(e);

          if (!(stderr || message).includes("No Chromium-based browser found")) throw e;
        }

        const imported = (() => {
          try {
            return sh(`node --input-type=module -e "await import('figwright')"`, app);
          } catch (e) {
            if (!(e instanceof Error)) throw e;

            return execOutput(e).stderr;
          }
        })();

        if (!imported.includes("runs inside a Figma file"))
          throw new Error(`importing the package in Node did not explain itself:\n${imported}`);
      }

      console.log(`✓ ${how} (${pm} ${version}): built spec in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    } catch (e) {
      const out = e instanceof Error ? execOutput(e) : { stdout: "", stderr: "", message: String(e) };
      console.log(`✗ ${how} (${pm} ${version}): ${out.message}\n${out.stdout}${out.stderr}`);
      failed++;
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(failed ? 1 : 0);
