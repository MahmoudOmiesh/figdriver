#!/usr/bin/env node
import esbuild, { type Plugin } from "esbuild-wasm/lib/browser.js";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { PNG } from "pngjs";
import type { Api } from "../src/figma/inspect";
import type { Capture, Snapshot } from "../src/core/snapshot";
import {
  connect,
  figma,
  figmaTarget,
  fileKeyOf,
  inProgress,
  isMakePreview,
  isolatedTab,
  launch,
  running,
  targets,
  type Session,
  type Write,
} from "./cdp";
import { lint } from "./lint";
import { outline } from "./outline";
import { compareSection } from "./parity";
import { resolveImport } from "./resolve";
import {
  auditReport,
  Problem,
  screenFiles,
  slug,
  type AuditReport,
  type BuiltDesign,
  type AuditResult,
  type BuildResult,
  type CaptureResult,
  type DoctorResult,
  type ErrorResult,
  type EvalResult,
  type ExampleResult,
  type ExportResult,
  type FileRef,
  type Imported,
  type InspectResult,
  type PageRef,
  type ParityResult,
  type ParitySection,
  type Result,
  type RunResult,
  type Screen,
  type ShotResult,
  type SkillResult,
  type VersionResult,
} from "./result";
import { serve } from "./serve";
import { starter } from "./starter";
import { swapIn } from "./swap";
import { cssOf } from "./tokens";

/** The engine's own files. Every path the user types is relative to where they stand. */
const SRC = resolve(import.meta.dirname, "../src");
const VERSION: string = JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8")).version;

type Flags = {
  viewport?: string;
  scale?: string;
  depth?: string;
  expression?: string;
  page?: string;
  json?: boolean;
  force?: boolean;
  node?: string[];
  selection?: boolean;
  css?: string;
  file?: string;
};

/** `flags` lists every flag the command takes, and `most` how many arguments. Anything more is an error. */
type Command = {
  args: string;
  most: number;
  flags: (keyof Flags)[];
  about: string;
  run(args: string[], flags: Flags): Promise<Result | void>;
};

/** The flags that take a number, with the form each must have. */
const NUMBERS = new Map<"depth" | "scale" | "viewport", [string, (value: string) => boolean]>([
  ["depth", ["a whole number, such as 3", (v) => /^\d+$/.test(v)]],
  ["scale", ["a number above 0, such as 2", (v) => Number(v) > 0 && Number.isFinite(Number(v))]],
  ["viewport", ["WIDTHxHEIGHT, such as 1440x900", (v) => /^[1-9]\d*x[1-9]\d*$/.test(v)]],
]);

const BUNDLE_SECONDS = 60;

/** Lines for a person. With --json they go to stderr, so stdout holds only the result. */
const say = (line: string) => (values.json ? console.error : console.log)(line);

/** Writes to stdout even after --json has sent everything else on it to stderr. */
const emit = process.stdout.write.bind(process.stdout);

function folderOf(dir: string | undefined) {
  if (!dir) throw new Problem("Name the design's folder, such as ./landing");

  return dir;
}

/**
 * A design is a folder whose index.ts calls importDesign(). `figwright run` records the spec's name, the file, the page and the built
 * nodes in out/design.json, for the commands that read that build.
 */
function builtDesign(dir: string): BuiltDesign {
  const manifest = `${dir}/out/design.json`;

  if (!existsSync(manifest))
    throw new Problem(
      `No ${manifest}, which names the design. Run it first: figwright run ${dir} --file <Figma URL or key>`,
    );

  return JSON.parse(readFileSync(manifest, "utf8"));
}

const require = createRequire(import.meta.url);

const LOADERS = new Map(
  Object.entries({
    ".ts": "ts",
    ".mts": "ts",
    ".cts": "ts",
    ".tsx": "tsx",
    ".jsx": "jsx",
    ".json": "json",
    ".css": "css",
    ".txt": "text",
  } as const),
);

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile();

/**
 * esbuild's browser build has no file system, so this resolves and loads every file the way esbuild does for the browser platform.
 * Specs import the engine as "figwright", which resolves to this copy of it with or without a local install.
 */
const files: Plugin = {
  name: "files",
  setup(b) {
    b.onResolve({ filter: /^figwright$/ }, () => ({ path: join(SRC, "figma/import.ts") }));
    b.onResolve({ filter: /.*/ }, ({ path, resolveDir, kind }) => {
      const bare = kind !== "entry-point" && !path.startsWith(".") && !isAbsolute(path);
      const found = resolveImport(path, resolveDir, kind === "require-call" ? "require" : "import", bare);

      if (found === false) return { path, namespace: "empty" };

      return found ? { path: found } : { errors: [{ text: `Could not resolve "${path}"` }] };
    });
    b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "" }));
    b.onLoad({ filter: /.*/, namespace: "file" }, ({ path }) => ({
      contents: readFileSync(path),
      loader: LOADERS.get(extname(path)) ?? "js",
      resolveDir: dirname(path),
    }));
  },
};

declare global {
  /** @types/node 22 leaves out the WebAssembly global. esbuild-wasm declares only its Module type. */
  namespace WebAssembly {
    function compile(bytes: Uint8Array): Promise<Module>;
  }
}

let started: Promise<void> | undefined;

/** The browser build runs esbuild's WebAssembly in this process, so bundling starts no child process. It reads `self`, which Node lacks. */
async function start() {
  if (!("self" in globalThis)) Object.assign(globalThis, { self: globalThis });
  const wasmModule = await WebAssembly.compile(readFileSync(require.resolve("esbuild-wasm/esbuild.wasm")));
  await esbuild.initialize({ wasmModule, worker: false });
}

async function bundle(entry: string, define: Record<string, string> = {}) {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stalled = new Promise<never>((_, fail) => {
    timer = setTimeout(
      () =>
        fail(
          new Problem(
            `Bundling ${entry} did not finish in ${BUNDLE_SECONDS}s: esbuild-wasm did not answer. ` +
              "Reinstall figwright so node_modules/esbuild-wasm/esbuild.wasm is whole, or run figwright with another Node release (22 or later).",
          ),
        ),
      BUNDLE_SECONDS * 1000,
    );
  });

  const run = async () => {
    await (started ??= start());

    return esbuild.build({
      entryPoints: [entry],
      absWorkingDir: process.cwd(),
      bundle: true,
      write: false,
      format: "iife",
      platform: "browser",
      define,
      plugins: [files],
      tsconfigRaw: {},
      logLevel: "silent",
    });
  };

  const result = await Promise.race([run(), stalled]).finally(() => clearTimeout(timer));

  return result.outputFiles[0].text;
}

function write(file: string, data: string | Uint8Array) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}

/** Bundles a design's assets/img and assets/icons into its assets.gen.ts, which the design imports. `images` is where the images are. */
function writeAssets(root: string, out = `${root}/assets.gen.ts`, images = `${root}/assets/img`) {
  const read = (dir: string, ext: RegExp, encode: (file: string) => string) =>
    existsSync(dir)
      ? Object.fromEntries(
          readdirSync(dir)
            .filter((f) => ext.test(f))
            .sort()
            .map((f) => [f.replace(ext, ""), encode(`${dir}/${f}`)]),
        )
      : {};

  const encoded = read(images, /\.(png|jpe?g)$/, (f) => readFileSync(f).toString("base64"));

  const icons = read(`${root}/assets/icons`, /\.svg$/, (f) =>
    readFileSync(f, "utf8")
      .replace(/<!--.*?-->/s, "")
      .replace(/\s+/g, " ")
      .trim(),
  );

  writeFileSync(
    out,
    `// Generated by \`figwright build\`. Do not edit.\n` +
      `export const images = ${JSON.stringify(encoded)} as const;\n` +
      `export const icons = ${JSON.stringify(icons, null, 1)} as const;\n` +
      `export type ImageName = keyof typeof images;\nexport type IconSvgName = keyof typeof icons;\n`,
  );
}

const MANIFEST = {
  name: "Design to Figma",
  id: "figwright-local",
  api: "1.0.0",
  main: "code.js",
  editorType: ["figma"],
  documentAccess: "dynamic-page",
};

/** Writes `out/<folder>.js` for the console and `out/plugin/` for a development plugin, and returns the files. The spec runs only in Figma. */
async function build(typed: string | undefined) {
  const dir = folderOf(typed);
  const entry = `${dir}/index.ts`;

  if (!existsSync(entry)) throw new Problem(`No ${entry}. A design needs one: see "Write the spec" in the README.`);
  writeAssets(dir);
  const out = `${dir}/out/${basename(resolve(dir))}.js`;
  const files = [`${dir}/assets.gen.ts`, out, `${dir}/out/plugin/code.js`, `${dir}/out/plugin/manifest.json`];
  write(out, await bundle(entry, { IS_PLUGIN: "false" }));
  write(files[2], await bundle(entry, { IS_PLUGIN: "true" }));
  write(files[3], `${JSON.stringify(MANIFEST, null, 2)}\n`);

  return { dir, out, files };
}

/** Copies `from` into `to` file by file: cpSync cannot read the zip archives Yarn Plug'n'Play installs packages into. */
function copy(from: string, to: string, skip: RegExp) {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (skip.test(entry.name)) continue;

    if (entry.isDirectory()) copy(join(from, entry.name), join(to, entry.name), skip);
    else write(join(to, entry.name), readFileSync(join(from, entry.name)));
  }
}

async function inspect<K extends keyof Api>(s: Session, name: K, ...args: Parameters<Api[K]>) {
  await s.evaluate(await bundle(`${SRC}/figma/inspect.ts`));

  return s.evaluate<Awaited<ReturnType<Api[K]>>>(
    `figwright.${name}(${args.map((a) => JSON.stringify(a)).join(", ")})`,
    300,
  );
}

const fileOf = (s: Session, name: string): FileRef => ({ name, key: fileKeyOf(s.target.url) ?? "", url: s.target.url });

/** The file named with --file or FIGWRIGHT_FILE. Without one, a read takes the only open file, and a write refuses. */
const target = (command: string, writes: boolean) =>
  figmaTarget(values.file ?? process.env.FIGWRIGHT_FILE, command, writes);

/** Runs `use` on the Figma file a read-only command reads, with its name and current page, and detaches after. */
async function withFigma<T>(command: string, use: (s: Session, file: FileRef, page: PageRef) => Promise<T>) {
  const s = await figma(await target(command, false));

  try {
    const status = await inspect(s, "status");

    return await use(s, fileOf(s, status.file), status.page);
  } finally {
    s.close();
  }
}

/** Prints the audit. Paths are cut at 10 per problem here; --json carries them all. */
function report(a: AuditReport) {
  if (!a.found) return say("audit: found nothing built by figwright");
  say(`audit: ${a.frames} frames, ${a.texts} texts, ${a.instances} instances, built by ${a.owners.join(", ")}`);

  for (const [name, paths] of Object.entries(a.problems).filter(([, paths]) => paths.length)) {
    say(`  ✗ ${name} (${paths.length})`);

    for (const p of paths.slice(0, 10)) say(`      ${p}`);

    if (paths.length > 10) say(`      and ${paths.length - 10} more`);
  }

  if (a.clean)
    say(
      "  ✓ every frame has auto layout, every text a text style, every instance its main, and no token color is painted raw",
    );
  const { offToken, offTokenColors, translucentTokenColors } = a.rawPaints;

  if (offToken)
    say(
      `  · ${offToken} paints use ${offTokenColors.length} colors the theme never named: ${offTokenColors.slice(0, 12).join(" ")}`,
    );

  if (translucentTokenColors) say(`  · ${translucentTokenColors} translucent token colors stay raw, by design`);
}

/**
 * Exports every screen into a staging folder, then moves them into `dir`, replacing the whole folder when `replace` is set. A failed
 * export leaves the previous screenshots as they were.
 */
async function exportScreens(
  s: Session,
  dir: string,
  design: string | null,
  scale: number,
  replace: boolean,
): Promise<Screen[]> {
  const shots = await inspect(s, "screens", design, scale);
  const files = screenFiles(dir, shots);
  mkdirSync(dirname(resolve(dir)), { recursive: true });
  const stage = mkdtempSync(join(dirname(resolve(dir)), ".screens-"));

  try {
    shots.forEach(({ png }, i) => write(join(stage, basename(files[i])), Buffer.from(png, "base64")));
    swapIn(replace ? [[stage, dir]] : files.map((f) => [join(stage, basename(f)), f]));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }

  for (const f of files) say(`  ${f}`);

  return shots.map(({ name, id }, i) => ({ name, id, file: files[i] }));
}

/** Figma's own message for the commonest import failure does not say what to change. */
const explain = (message: string) =>
  /padding\w* .*expected number to be >= ?0/i.test(message)
    ? `${message}\nA negative margin in the source page became negative padding. Replace it with padding or absolute positioning, then capture again.`
    : message;

/**
 * Starts the one run the spec queued in the slot `figwright run` made for this invocation, so a spec that never calls importDesign, or
 * calls it twice, writes nothing and reports no earlier run's result.
 */
const START = `(() => {
  const slot = globalThis.figwrightImport;
  delete globalThis.figwrightImport;
  const calls = slot ? slot.calls.length : 0;
  if (calls !== 1) throw new Error(calls ? "index.ts calls importDesign " + calls + " times, so nothing was built. Call it once, at the top level of index.ts." : "index.ts never called importDesign, so nothing was built. Call it once, at the top level of index.ts.");
  return slot.calls[0]();
})()`;

async function navigate(page: Session, url: string) {
  const { errorText } = await page.send<{ errorText?: string }>("Page.navigate", { url });

  if (errorText) throw new Problem(`Could not open ${url}: ${errorText}`);

  for (let i = 0; i < 60; i++) {
    if (await page.evaluate(`document.readyState === "complete" && location.href !== "about:blank"`)) return;
    await sleep(500);
  }

  throw new Problem(`${url} did not finish loading in 30s.`);
}

/**
 * Captures into a temporary folder inside `dir` and moves the results into place once all are written, putting the previous ones
 * back if a move fails, so a failed capture leaves the previous one whole.
 */
async function capture(dir: string, source: string | undefined, viewport: string): Promise<CaptureResult> {
  const [width, height] = viewport.split("x").map(Number);
  mkdirSync(dir, { recursive: true });
  const stage = mkdtempSync(join(dir, ".capture-"));
  let server: Awaited<ReturnType<typeof serve>> | undefined;
  let tab: Awaited<ReturnType<typeof isolatedTab>> | undefined;
  let page: Session | undefined;
  /** The Figma Make embeds on the file's current page, when the capture is of one. */
  let embeds: string[] | undefined;

  try {
    if (source) {
      server = /^https?:/.test(source) ? undefined : await serve(source);
      tab = await isolatedTab();
      page = tab.page;
      await page.front();
      // A fixed viewport, 1x pixels and no motion make two captures of the same page equal.
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await page.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      await navigate(page, server?.url ?? source);
    } else {
      const file = await figma(await target("capture", false));
      embeds = await file
        .evaluate<string[]>(`figma.currentPage.findAll((n) => n.type === "CODE_INSTANCE").map((n) => n.id)`)
        .finally(file.close);

      const embed = (await targets()).find(
        (t) => t.type === "iframe" && isMakePreview(t.url) && (!t.parentId || t.parentId === file.target.id),
      );

      if (!embed)
        throw new Problem(
          "No Figma Make preview is running in the open file. Open the file that holds the Make embed, or pass a URL or an HTML file to capture.",
        );
      page = await connect(embed);
    }

    await page.evaluate(await bundle(`${SRC}/page/capture.ts`));
    const { snapshot, bytes, skipped } = await page.evaluate<Capture>("designCapture", 180);

    // A preview does not say which embed runs it, so a rebuild may replace an embed only when the page holds just the one.
    if (embeds?.length === 1) snapshot.embed = embeds[0];

    const moved = ["assets/img", "snapshot.json", "assets.gen.ts"];
    mkdirSync(`${stage}/assets/img`, { recursive: true });

    const images = Object.entries(snapshot.assets).map(([name, asset]) => {
      const file = `assets/img/${name}.${asset.mime === "image/jpeg" ? "jpg" : "png"}`;
      write(`${stage}/${file}`, Buffer.from(bytes[name], "base64"));

      return `${dir}/${file}`;
    });

    const stable = server?.stable ?? ((text: string) => text);
    write(`${stage}/snapshot.json`, stable(JSON.stringify(snapshot)));
    writeAssets(dir, `${stage}/assets.gen.ts`, `${stage}/assets/img`);

    if (tab) {
      // The whole scrollable page, since screens laid side by side run wider than the viewport.
      const [w, h] = await page.evaluate<[number, number]>(
        "[document.documentElement.scrollWidth, document.documentElement.scrollHeight]",
      );

      const { data } = await page.send<{ data: string }>(
        "Page.captureScreenshot",
        { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } },
        60,
      );

      write(`${stage}/ref/page.png`, Buffer.from(data, "base64"));
      moved.push("ref/page.png");
    }

    const spec = existsSync(`${dir}/index.ts`) ? null : `${dir}/index.ts`;

    if (spec) {
      write(`${stage}/index.ts`, starter(basename(resolve(dir)), snapshot));
      moved.push("index.ts");
    }

    swapIn(moved.map((path) => [`${stage}/${path}`, `${dir}/${path}`]));
    const files = [...images, `${dir}/snapshot.json`, `${dir}/assets.gen.ts`];
    say(
      `${dir}/snapshot.json  ${snapshot.viewport.join("×")}, ${images.length} images, ${Object.keys(snapshot.tokens).length} tokens`,
    );
    const reference = tab ? `${dir}/ref/page.png` : null;

    if (reference) {
      files.push(reference);
      say(`${reference}  the page as the browser drew it, for \`figwright parity ${dir}\``);
    }

    const skippedImages = skipped.map(({ url, reason }) => ({ url: stable(url), reason }));

    const warnings = [
      ...skippedImages.map(({ url, reason }) => `Image ${url} was left out: ${reason}.`),
      ...lint(snapshot),
    ];

    if (embeds && embeds.length !== 1) {
      warnings.push(
        `The file's current page holds ${embeds.length} Figma Make embeds, so the capture cannot tell which one it is. A rebuild lands beside them and hides none.`,
      );
    }

    for (const warning of warnings) say(`! ${warning}`);

    if (spec) {
      files.push(spec);
      say(`${spec}  a starter spec. Next: figwright outline ${dir}, then fill in its sections and components`);
    }

    return {
      command: "capture",
      ok: true,
      dir,
      source: source ?? "Figma Make embed",
      snapshot: `${dir}/snapshot.json`,
      viewport: snapshot.viewport,
      tokens: Object.keys(snapshot.tokens).length,
      images,
      skippedImages,
      reference,
      starter: spec,
      warnings,
      files,
    };
  } finally {
    rmSync(stage, { recursive: true, force: true });

    if (tab) await tab.close();
    else page?.close();
    server?.stop();
  }
}

async function parity(dir: string): Promise<ParityResult> {
  const build = builtDesign(dir);
  const reference = `${dir}/ref/page.png`;

  if (!existsSync(reference))
    throw new Problem(
      `No ${reference}. \`figwright capture\` saves one from a URL or file. For a Figma Make embed, export it as docs/figma-api.md describes.`,
    );

  const [file, page, found] = await withFigma("parity", async (s, file, page) => {
    if (file.key !== build.file) {
      throw new Problem(
        `${dir}/out/design.json records a build in the Figma file ${build.file}, but the open file is ${file.name} (${file.key}). Name that file with --file, or run the design here first.`,
      );
    }

    return [file, page, await inspect(s, "sections", build.nodes)] as const;
  });

  if (!found.length)
    throw new Problem(
      `The build of "${build.name}" on page "${build.page.name}" holds no sections. Build it again: figwright run ${dir} --file ${file.key}`,
    );
  say(
    `Comparing the build of ${build.name} that the last run left on page "${build.page.name}"${build.owner === build.name ? "" : ", its draft"}.`,
  );

  const out = `${dir}/out/parity`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const source = PNG.sync.read(readFileSync(reference));

  const sections: ParitySection[] = found.map((section, i) => {
    const box = section.box.map(Math.round);
    const rebuilt = PNG.sync.read(Buffer.from(section.png, "base64"));
    const { sheet, mismatch, compared } = compareSection(source, box, rebuilt);
    const path = `${out}/${i + 1}-${slug(section.name.replace(/^Section\//, ""))}.png`;
    writeFileSync(path, sheet);

    return {
      name: section.name,
      id: section.id,
      source: [box[2], box[3]],
      rebuilt: [rebuilt.width, rebuilt.height],
      compared,
      mismatch,
      file: path,
    };
  });

  for (const p of sections)
    say(
      `${p.name}  source ${p.source.join("×")}, rebuilt ${p.rebuilt.join("×")}, ${(100 * p.mismatch).toFixed(2)}% differs  ${p.file}`,
    );
  say(
    "Each file shows source | rebuilt | diff over the larger of the two sizes. Read the images: a low percentage can still hide a shifted block.",
  );

  return {
    command: "parity",
    ok: true,
    design: build.name,
    build,
    file,
    page,
    sections,
    warnings: [],
    files: sections.map((p) => p.file),
  };
}

const FILE = "[--file <url|key>]";

const COMMANDS = {
  browser: {
    args: "[url]",
    most: 1,
    flags: [],
    about: "Start the debugging browser. Log in to Figma in it once, and open the file to work on.",
    async run([url]) {
      if (await running()) {
        console.log("The debugging browser is already running. Its tabs:");

        for (const t of (await targets()).filter((t) => t.type === "page")) console.log(`  ${t.title}  ${t.url}`);

        return;
      }

      const browser = await launch(url ?? "https://www.figma.com/files");
      console.log(
        `Started ${browser}. Log in to Figma there if it asks, open the design file, then run: figwright doctor --file <its URL>`,
      );
    },
  },
  doctor: {
    args: `${FILE} [--json]`,
    most: 0,
    flags: ["file", "json"],
    about: "Check the browser, the Figma file, and edit access, and list who else is in the file. Says what to fix.",
    async run(): Promise<DoctorResult> {
      const s = await figma(await target("doctor", false));

      const [status, write] = await Promise.all([
        inspect(s, "status"),
        s.evaluate<Write | null>("globalThis.figwrightWrite ?? null"),
      ]).finally(s.close);

      const file = fileOf(s, status.file);
      say(`✓ figwright      ${VERSION}`);
      say(`✓ browser  attached to ${s.target.url}`);
      say(`✓ file     "${status.file}" (${status.editor}), key ${file.key}, current page "${status.page.name}"`);
      say("✓ access   the plugin API is up, so this account can edit the file");

      const warnings =
        status.users && status.users.length > 1
          ? [`${status.users.join(", ")} are in the file. Their edits can collide with a run.`]
          : [];

      if (warnings.length) say(`! people   ${warnings[0]}`);
      else if (!status.users) say("· people   this editor does not say who else is in the file");
      const { owners } = status;
      say(
        owners.length
          ? `· built    ${owners.join(", ")}. A run of the same name replaces that output only when it is unedited.`
          : "· built    nothing from figwright yet",
      );
      const writing = write && { command: write.command, seconds: Math.round((Date.now() - write.started) / 1000) };

      if (write) {
        warnings.push(
          `${inProgress(write)}, is still writing to this file. Wait for it to finish before the next run or eval.`,
        );
        say(`! writing  ${warnings[warnings.length - 1]}`);
      } else say("· writing  no figwright write is in progress in this tab");

      return {
        command: "doctor",
        ok: true,
        version: VERSION,
        browser: s.target.url,
        file,
        page: status.page,
        editor: status.editor,
        users: status.users,
        built: owners,
        writing,
        warnings,
        files: [],
      };
    },
  },
  capture: {
    args: `<dir> [url | file.html[#hash]] [--viewport 1440x900] ${FILE} [--json]`,
    most: 2,
    flags: ["viewport", "file", "json"],
    about:
      "Save a rendered page as <dir>/snapshot.json, and a starter <dir>/index.ts when there is none. Without a source, captures the Figma Make embed in the Figma file.",
    run: ([dir, source], flags) => capture(folderOf(dir), source, flags.viewport ?? "1440x900"),
  },
  outline: {
    args: "<dir> [--depth n]",
    most: 1,
    flags: ["depth"],
    about:
      "Print the captured page as a tree of tags and classes, to write the spec's rules against. For the structure as data, read <dir>/snapshot.json.",
    async run([dir], flags) {
      const file = `${folderOf(dir)}/snapshot.json`;

      if (!existsSync(file)) throw new Problem(`No ${file}. Capture the page first: figwright capture ${dir} <url>`);
      const snapshot: Snapshot = JSON.parse(readFileSync(file, "utf8"));
      console.log(outline(snapshot, flags.depth ? Number(flags.depth) : undefined));
    },
  },
  run: {
    args: "<dir> --file <url|key> [--page name|id] [--force] [--json]",
    most: 1,
    flags: ["file", "page", "force", "json"],
    about:
      "Build the design in the Figma file named with --file (or FIGWRIGHT_FILE), on the page named or with that id (created if missing) or else the file's current page, audit it, and export its screens to <dir>/out/screens/. " +
      "Replaces the previous output of its spec name only when the build is clean, that output is unedited, and every layer, variable and style outside it that uses its components, variables or styles can move to the new ones. " +
      "Otherwise keeps the build on a draft page, leaves the page as it was, and fails. --force replaces edited or in-use output anyway, but never with a build that has problems.",
    async run([typed], flags): Promise<RunResult> {
      folderOf(typed);
      const tab = await target("run", true);
      const { dir, out, files } = await build(typed);
      const s = await figma(tab);

      try {
        const pageSource = flags.page === undefined ? "current" : "flag";
        let status!: Awaited<ReturnType<Api["status"]>>;
        const warnings: string[] = [];

        const imported = await s
          .write<Imported>(
            "run",
            async () => {
              status = await inspect(s, "status", flags.page ?? null, true);

              const where =
                status.missing === null
                  ? `page "${status.page.name}"`
                  : `page "${status.missing}", which the run makes from its build page`;

              say(
                `Building ${dir} in "${status.file}" (${fileKeyOf(s.target.url)}), ${where} (${pageSource === "flag" ? "--page" : "the file's current page"})`,
              );

              if (status.users && status.users.length > 1)
                warnings.push(
                  `${status.users.join(", ")} are in this file. Edits made during the run can collide with it.`,
                );

              for (const warning of warnings) say(`! ${warning}`);
              await s.evaluate(
                `globalThis.figwrightImport = ${JSON.stringify({ force: flags.force === true, page: status.missing ?? undefined, calls: [] })}`,
              );
              await s.evaluate(readFileSync(out, "utf8"));
            },
            START,
            900,
          )
          .catch((e: Error) => {
            throw e instanceof Problem ? new Problem(explain(e.message)) : e;
          });

        const file = fileOf(s, status.file);

        const {
          design: name,
          owner,
          outcome,
          committed,
          draft,
          message,
          audit: checked,
          page,
          output,
          ...built
        } = imported;

        const at = draft ?? (page.id === null ? null : { name: page.name, id: page.id });

        if (output.length && at) {
          const manifest = `${dir}/out/design.json`;
          write(
            manifest,
            `${JSON.stringify({ name, file: file.key, page: at, owner, nodes: output } satisfies BuiltDesign)}\n`,
          );
          files.push(manifest);
        }

        say(JSON.stringify(built));

        if (built.fallbacks) {
          say(
            `  ✗ ${built.fallbacks} fallbacks in ${built.fallbackRules.join(", ")}: these elements match a component rule but are built differently from its main, so they became plain frames. Give them their own variant, or narrow the rule's match.`,
          );
        }

        for (const reason of built.fallbackReasons) say(`    ${reason}`);

        for (const unknown of built.unknownTextProperties) say(`  ✗ text placeholder: ${unknown}`);

        for (const warning of built.warnings) say(`  ! ${warning}`);
        const audit = auditReport(checked, null);
        report(audit);
        say(draft ? `screens of the draft on page "${draft.name}":` : "screens:");

        // The Figma file already holds the result, so a failed export is reported beside it, not in its place.
        const screens = !output.length
          ? []
          : await exportScreens(s, `${dir}/out/screens`, owner, 1, true).catch((e: Error) => {
              warnings.push(
                `The screens could not be exported: ${e.message}. The file holds the build as this result says. Retry with figwright export ${dir}/out/screens --file ${file.key}`,
              );

              return null;
            });

        const reason = message === undefined ? null : explain(message);

        if (reason) say(`✗ ${reason}`);

        if (!screens) say(`✗ ${warnings[warnings.length - 1]}`);

        return {
          command: "run",
          ok: outcome === "replace" && !!screens,
          design: name,
          file,
          page,
          pageSource,
          outcome,
          committed,
          draft,
          reason,
          output,
          built,
          audit,
          screens: screens ?? [],
          warnings: [...warnings, ...built.warnings],
          files: [...files, ...(screens ?? []).map((x) => x.file)],
        };
      } finally {
        s.close();
      }
    },
  },
  audit: {
    args: `[dir] ${FILE} [--json]`,
    most: 1,
    flags: ["file", "json"],
    about:
      "Check what figwright built on every page of the file, or one design of it: auto layout, text styles, instances, variable-bound colors. Fails when a named design has no output.",
    async run([dir]): Promise<AuditResult> {
      const design = dir ? builtDesign(folderOf(dir)).name : null;

      const [file, page, raw] = await withFigma(
        "audit",
        async (s, file, page) => [file, page, await inspect(s, "audit", design)] as const,
      );

      const audit = auditReport(raw, design);
      report(audit);

      return { command: "audit", ok: audit.clean, design, file, page, audit, warnings: [], files: [] };
    },
  },
  export: {
    args: `[dir] [--scale 1] ${FILE} [--json]`,
    most: 1,
    flags: ["scale", "file", "json"],
    about: "Save every screen figwright built, on every page, as a PNG in dir, out/screens/ by default.",
    async run([dir = "out/screens"], flags): Promise<ExportResult> {
      const [file, page, screens] = await withFigma(
        "export",
        async (s, file, page) =>
          [file, page, await exportScreens(s, dir, null, Number(flags.scale ?? 1), false)] as const,
      );

      if (!screens.length)
        throw new Problem(
          `${file.name} holds no screens built by figwright. Build one first: figwright run <dir> --file ${file.key}`,
        );

      return { command: "export", ok: true, file, page, screens, warnings: [], files: screens.map((x) => x.file) };
    },
  },
  parity: {
    args: `<dir> ${FILE} [--json]`,
    most: 1,
    flags: ["file", "json"],
    about: "Diff each rebuilt section against the source page, into <dir>/out/parity/.",
    run: ([dir]) => parity(folderOf(dir)),
  },
  shot: {
    args: `<out.png> [node-id] [--scale 1] ${FILE} [--json]`,
    most: 2,
    flags: ["scale", "file", "json"],
    about: "Save one node as a PNG, or the Figma tab itself when no node is given.",
    async run([out, id], flags): Promise<ShotResult> {
      if (!out) throw new Problem("Name the PNG to write.");
      const tab = await target("shot", false);
      const s = id ? await figma(tab) : await connect(tab);

      try {
        if (!id) await s.front();

        const png = id
          ? await inspect(s, "node", id, Number(flags.scale ?? 1))
          : (await s.send<{ data: string }>("Page.captureScreenshot", { format: "png" })).data;

        // Without a node the plugin API may be down, as in a view-only file. Then the tab's title names the file.
        const status = id || (await s.evaluate("typeof figma")) === "object" ? await inspect(s, "status") : null;
        const file = fileOf(s, status?.file ?? s.target.title.replace(/ – Figma$/, ""));
        write(out, Buffer.from(png, "base64"));
        say(out);

        return {
          command: "shot",
          ok: true,
          file,
          page: status?.page ?? null,
          node: id ?? null,
          warnings: [],
          files: [out],
        };
      } finally {
        s.close();
      }
    },
  },
  eval: {
    args: "<file.js> | -e '<code>' --file <url|key> [--page name|id] [--json]",
    most: 1,
    flags: ["expression", "file", "page", "json"],
    about:
      "Run Plugin API code in the Figma file named with --file (or FIGWRIGHT_FILE), with the page named or with that id made current first, or else on the file's current page. " +
      "Prints the result as JSON. Promises are awaited.",
    async run([path], flags): Promise<EvalResult | void> {
      const code = flags.expression ?? (path ? readFileSync(path, "utf8") : undefined);

      if (!code) throw new Problem("Pass a script file, or code with -e.");
      const s = await figma(await target("eval", true));

      try {
        const pageSource = flags.page === undefined ? "current" : "flag";
        let status!: Awaited<ReturnType<Api["status"]>>;

        const result = await s.write(
          "eval",
          async () => {
            status = await inspect(s, "status", flags.page ?? null, false);
            console.error(
              `eval in "${status.file}" (${fileKeyOf(s.target.url)}), page "${status.page.name}" (${pageSource === "flag" ? "--page" : "the file's current page"})`,
            );
          },
          code,
          600,
        );

        const file = fileOf(s, status.file);

        if (!flags.json) return console.log(JSON.stringify(result, null, 2));

        return { command: "eval", ok: true, file, page: status.page, pageSource, result, warnings: [], files: [] };
      } finally {
        s.close();
      }
    },
  },
  inspect: {
    args: `[--node id]... [--selection] [--depth 3] [--css file] ${FILE} [--json]`,
    most: 0,
    flags: ["node", "selection", "depth", "css", "file", "json"],
    about:
      "Read any Figma file you can edit as JSON: its pages, variables with each mode's value, text, paint and effect styles, and components with their properties and ids. " +
      "--node (repeatable) or --selection prints those layers as a tree instead, --depth levels deep. --css writes the color and number variables to a file as CSS custom properties.",
    async run(_, flags): Promise<InspectResult | void> {
      if (flags.css) {
        if (flags.node || flags.selection)
          throw new Problem("--css reads the whole file. Leave out --node and --selection.");
        const css = flags.css;

        const [file, page, result] = await withFigma(
          "inspect",
          async (s, file, page) => [file, page, await inspect(s, "inventory")] as const,
        );

        const { css: text, warnings } = cssOf(result.collections);
        write(css, text);
        say(`${css}  ${text.split("\n").filter((l) => l.startsWith("  --")).length} custom properties`);

        for (const warning of warnings) say(`! ${warning}`);

        return { command: "inspect", ok: true, file, page, result, warnings, files: [css] };
      }

      const [file, page, result] = await withFigma(
        "inspect",
        async (s, file, page) =>
          [
            file,
            page,
            flags.node || flags.selection
              ? await inspect(s, "layers", flags.node ?? [], !!flags.selection, Number(flags.depth ?? 3))
              : await inspect(s, "inventory"),
          ] as const,
      );

      if (!flags.json) return console.log(JSON.stringify(result, null, 1));

      return { command: "inspect", ok: true, file, page, result, warnings: [], files: [] };
    },
  },
  tree: {
    args: FILE,
    most: 0,
    flags: ["file"],
    about: "Print everything figwright built as stable JSON, to diff the output of two engine versions.",
    async run() {
      await withFigma("tree", async (s) => console.log(JSON.stringify(await inspect(s, "tree"), null, 1)));
    },
  },
  example: {
    args: "<dir> [--json]",
    most: 1,
    flags: ["json"],
    about:
      "Copy the Lumen example, a captured landing page with its spec and source, into a new folder. Then: figwright run <dir> --file <url|key>",
    async run([typed]): Promise<ExampleResult> {
      const dir = folderOf(typed);

      if (existsSync(dir) && readdirSync(dir).length)
        throw new Problem(`${dir} is not empty. Name a new folder for the example.`);
      copy(resolve(import.meta.dirname, "../examples/lumen"), dir, /^(out|assets\.gen\.ts)$/);

      const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
        .map((f) => join(dir, f))
        .filter(isFile)
        .sort();

      say(
        `Copied the Lumen example to ${dir}. Next: figwright run ${dir} --file <url|key>, with that Figma file open in the debugging browser (figwright browser).`,
      );

      return { command: "example", ok: true, dir, warnings: [], files };
    },
  },
  skill: {
    args: "[skills-dir] [--json]",
    most: 1,
    flags: ["json"],
    about:
      "Copy the figwright agent skill into skills-dir/figwright, .claude/skills by default. Use .agents/skills for agents other than Claude Code.",
    async run([parent = ".claude/skills"]): Promise<SkillResult> {
      const dir = join(parent, "figwright");
      rmSync(dir, { recursive: true, force: true });
      copy(resolve(import.meta.dirname, "../skills/figwright"), dir, /^$/);

      const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
        .map((f) => join(dir, f))
        .filter(isFile)
        .sort();

      say(`Installed the figwright skill in ${dir}. Your agent picks it up in its next session.`);

      return { command: "skill", ok: true, dir, warnings: [], files };
    },
  },
  build: {
    args: "<dir> [--json]",
    most: 1,
    flags: ["json"],
    about:
      "Bundle a design to <dir>/out/<folder>.js, and to <dir>/out/plugin/ as a development plugin. The spec runs only in Figma, never on this computer.",
    async run([typed]): Promise<BuildResult> {
      const { dir, files } = await build(typed);

      return { command: "build", ok: true, dir, warnings: [], files };
    },
  },
} satisfies Record<string, Command>;

const usage = () =>
  [
    `figwright ${VERSION}. Usage: figwright <command>`,
    "",
    ...Object.entries(COMMANDS).flatMap(([name, c]) => [`  ${`${name} ${c.args}`.trimEnd()}`, `      ${c.about}`]),
    "",
    "--file takes a Figma file's URL or key, matched exactly. FIGWRIGHT_FILE does the same. run and eval write, so they need one.",
    "The other commands read, and without one take the only Figma file open in the debugging browser.",
    "--json, where a command lists it, prints one JSON object on stdout, and sends the lines for people to stderr.",
    `${resolve(import.meta.dirname, "../cli/result.ts")} types each object.`,
    "Exit status 0 means ok: true. Any error, a bad command or flag included, prints { command, ok: false, error } under --json and exits 1.",
  ].join("\n");

/** With --json, a failure is a result too. */
function fail(command: string, message: string): never {
  if (process.argv.includes("--json"))
    emit(`${JSON.stringify({ command, ok: false, error: message } satisfies ErrorResult)}\n`);
  else console.error(`error: ${message}`);
  process.exit(1);
}

function parse() {
  try {
    return parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: {
        viewport: { type: "string" },
        scale: { type: "string" },
        depth: { type: "string" },
        expression: { type: "string", short: "e" },
        page: { type: "string" },
        json: { type: "boolean" },
        force: { type: "boolean" },
        node: { type: "string", multiple: true },
        selection: { type: "boolean" },
        css: { type: "string" },
        file: { type: "string" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (e) {
    fail(
      process.argv.slice(2).find((a) => !a.startsWith("-")) ?? "",
      `${e instanceof Error ? e.message : e}. figwright --help lists every command and its flags.`,
    );
  }
}

const { values, positionals } = parse();
const [name, ...args] = positionals;

if (values.json) {
  // Anything else that prints, such as a library, prints to stderr, so stdout holds only the result.
  console.log = console.info = console.debug = console.error;
  process.stdout.write = process.stderr.write.bind(process.stderr);
  process.on("uncaughtException", (e) => fail(name ?? "", e.message));
}

if (values.help && values.json) fail(name ?? "", "--help prints text for people. Run it without --json.");

if (values.version && !name) {
  if (values.json)
    emit(
      `${JSON.stringify({ command: "version", ok: true, version: VERSION, warnings: [], files: [] } satisfies VersionResult)}\n`,
    );
  else console.log(VERSION);
  process.exit(0);
}

if (values.help || (!name && !values.json)) {
  console.log(usage());
  process.exit(0);
}

const command = new Map<string, Command>(Object.entries(COMMANDS)).get(name ?? "");

if (!command)
  fail(
    name ?? "",
    name
      ? `Unknown command "${name}". The commands: ${Object.keys(COMMANDS).join(", ")}.`
      : "Name a command. figwright --help lists them.",
  );

const stray = Object.keys(values).find((flag) => !command.flags.some((f) => f === flag));

if (stray) fail(name, `${name} takes no --${stray}. Usage: figwright ${name} ${command.args}`);

if (args.length > command.most) {
  fail(
    name,
    `${name} takes ${command.most ? `at most ${command.most} argument${command.most > 1 ? "s" : ""}` : "no arguments"}, and got ${args.length}: ${args.map((a) => JSON.stringify(a)).join(" ")}. Usage: figwright ${name} ${command.args}`,
  );
}

for (const [flag, [form, valid]] of NUMBERS) {
  const value = values[flag];

  if (value !== undefined && !valid(value)) fail(name, `--${flag} takes ${form}, not "${value}".`);
}

try {
  const result = await command.run(args, values);

  if (result && values.json) emit(`${JSON.stringify(result, null, 2)}\n`);

  if (result && !result.ok) process.exitCode = 1;
} catch (e) {
  if (!(e instanceof Problem) && !values.json) throw e;
  fail(name, e instanceof Error ? e.message : String(e));
}
