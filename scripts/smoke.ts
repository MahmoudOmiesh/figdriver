import { execSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { CaptureResult, ErrorResult, PreviewResult } from "../cli/result";

const repo = resolve(import.meta.dirname, "..");
const root = mkdtempSync(join(tmpdir(), "figdriver-smoke-"));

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

const FIXTURE_SPEC = `import { importDesign, type Match } from "figdriver";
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
  const guide = readFileSync(join(repo, "skills/figdriver/references/import.md"), "utf8").replaceAll("\r\n", "\n");
  const block = guide.match(/```bash\n([^]*?)```/)?.[1];

  if (!block) throw new Error("the skill's import guide has no bash block");
  const env: NodeJS.ProcessEnv = { CDP_PORT: "1", FIGDRIVER_BROWSER: "/nonexistent-figdriver-browser" };

  for (const line of block
    .trim()
    .split("\n")
    .map((l) => l.replaceAll("<link>", "AbC123"))) {
    const exported = line.match(/^export (\w+)="?([^"]*)"?$/);

    if (exported) {
      env[exported[1]] = exported[2];
      continue;
    }

    if (!line.startsWith("npx figdriver "))
      throw new Error(`the "Import a page" block runs ${line}, which this check does not know`);

    try {
      execSync(`${run} ${line.slice("npx figdriver ".length)}`, {
        cwd: app,
        encoding: "utf8",
        stdio: "pipe",
        env: { ...process.env, ...env },
      });
    } catch (e) {
      if (!(e instanceof Error)) throw e;
      const { stdout, stderr } = execOutput(e);
      let message = stderr;

      if (line.split(" ").includes("--json")) {
        const result: ErrorResult = JSON.parse(stdout);
        message = result.error;
      }

      if (!/No debugging browser on port 1|Run it first|Could not start headless/.test(message))
        throw new Error(`"${line}" failed:\n${stdout}${stderr}`);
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
    { pm: "npm", how: "npm install, npx figdriver", install: `npm install "${tarball}"`, run: "npx figdriver" },
    { pm: "pnpm", how: "pnpm add, pnpm exec figdriver", install: `pnpm add "${tarball}"`, run: "pnpm exec figdriver" },
    {
      pm: yarn,
      how: "yarn add, yarn figdriver",
      install: `${yarn} add "figdriver@file:${tarball}"`,
      run: `${yarn} figdriver`,
    },
    { pm: "bun", how: "bun add, bunx figdriver", install: `bun add "${tarball}"`, run: "bunx figdriver" },
    { pm: "npm", how: "npx <tarball>", run: `npx -y "file:${tarball}"` },
    { pm: "pnpm", how: "pnpm dlx <tarball>", run: `pnpm dlx "${tarball}"` },
    { pm: yarn, how: "yarn dlx <tarball>", run: `${yarn} dlx -p "figdriver@file:${tarball}" figdriver` },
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

        const inner = pack("figdriver-inner", {}, "export const word = 'inner';");
        sh(
          `pnpm add "${pack("figdriver-outer", { dependencies: { "figdriver-inner": `file:${inner}` } }, "export { word } from 'figdriver-inner';")}"`,
          app,
        );
        const spec = join(app, "landing/index.ts");
        writeFileSync(
          spec,
          `import { word } from "figdriver-outer";\nconsole.log(word);\n${readFileSync(spec, "utf8")}`,
        );
      }

      sh(`${run} import plugin ./landing`, app);

      for (const file of ["landing.js", "plugin/code.js", "plugin/manifest.json"]) {
        if (!existsSync(join(app, "landing/out", file))) throw new Error(`no landing/out/${file}`);
      }

      if (!readFileSync(join(app, "landing/out/landing.js"), "utf8").includes("figdriverResult"))
        throw new Error("landing.js does not define figdriverResult");
      const installed = join(app, "node_modules/figdriver");

      if (pm === "npm" && install) {
        const shipped = readdirSync(installed).sort().join();

        if (shipped !== "CHANGELOG.md,LICENSE,README.md,cli,dist,index.d.ts,index.js,package.json,src")
          throw new Error(`the package ships ${shipped}`);

        const large = spawnSync("node", [join(installed, "dist/cli.js"), "edit", "batch", "-", "--json"], {
          cwd: app,
          input: JSON.stringify({ ["x".repeat(800_000)]: 1 }),
          encoding: "utf8",
        });

        const failure: ErrorResult = JSON.parse(large.stdout);

        if (large.status !== 1 || failure.code !== "INVALID_ARGUMENT" || failure.applied !== false)
          throw new Error("Expected a complete JSON refusal for an invalid batch piped to Node.");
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
          `import type { RunResult } from "figdriver/result";\nexport type Check = RunResult["outcome"];\nfunction checkCode(result: RunResult): "IMPORT_INCOMPLETE" | undefined { return result.ok ? undefined : result.code; }\n`,
        );
        writeFileSync(
          join(app, "check-nodenext.ts"),
          `import type { ImportSpec } from "figdriver";\nexport type Name = ImportSpec["name"];\n`,
        );
        sh("npm install typescript", app);
        sh("npx tsc --noEmit", app);
        sh("npx tsc --noEmit -p tsconfig.nodenext.json", app);

        try {
          const captured: CaptureResult = JSON.parse(
            sh(`${run} import capture ./captured ./landing/source/index.html --json`, app),
          );

          if (!captured.ok || captured.tokens < 1 || !captured.reference || !existsSync(join(app, captured.reference)))
            throw new Error(`headless capture returned unexpected result: ${JSON.stringify(captured)}`);

          const rooted: CaptureResult = JSON.parse(
            sh(`${run} import capture ./rooted ./landing/source/index.html --root .hero --json`, app),
          );

          if (rooted.root !== "section.hero" || !rooted.starter)
            throw new Error(`capture --root returned unexpected result: ${JSON.stringify(rooted)}`);

          const preview: PreviewResult = JSON.parse(sh(`${run} import preview ./rooted --json`, app));

          if (!preview.ok || preview.sections.join() !== "Hero")
            throw new Error(`preview returned unexpected result: ${JSON.stringify(preview)}`);
        } catch (e) {
          if (!(e instanceof Error)) throw e;
          const { stderr, message } = execOutput(e);

          if (!(stderr || message).includes("No Chromium-based browser found")) throw e;
        }

        const imported = (() => {
          try {
            return sh(`node --input-type=module -e "await import('figdriver')"`, app);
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
