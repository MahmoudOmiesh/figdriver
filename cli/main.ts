#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { InspectApi } from "../src/core/protocol";
import type { Snapshot } from "../src/core/snapshot";
import { buildDesign, bundle, bundleEval, SRC } from "./bundle";
import {
  closeTabs,
  connect,
  figma,
  figmaTarget,
  fileKeyOf,
  inProgress,
  isFigmaFile,
  launch,
  openTab,
  parseNodeId,
  running,
  stopBrowser,
  targets,
  type Session,
  type Write,
} from "./cdp";
import { runCapture } from "./capture";
import { swapIn, write } from "./fs";
import { outline } from "./outline";
import { runParity } from "./parity";
import {
  auditReport,
  Problem,
  screenFiles,
  type AuditReport,
  type AuditResult,
  type BrowserResult,
  type BuildResult,
  type BuiltDesign,
  type CloseResult,
  type DoctorResult,
  type ErrorResult,
  type EvalResult,
  type ExportResult,
  type FileRef,
  type Imported,
  type InspectResult,
  type OpenResult,
  type PageRef,
  type Result,
  type RunResult,
  type Screen,
  type ShotResult,
  type TabInfo,
  type TabsResult,
  type VersionResult,
} from "./result";
import { cssOf } from "./tokens";

const VERSION: string = JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8")).version;

type Flags = {
  viewport?: string;
  scale?: string;
  depth?: string;
  timeout?: string;
  expression?: string;
  page?: string;
  json?: boolean;
  force?: boolean;
  duplicates?: boolean;
  bundle?: boolean;
  "read-only"?: boolean;
  node?: string[];
  selection?: boolean;
  css?: string;
  file?: string;
};

type Context = {
  flags: Flags;
  say: (line: string) => void;
};

type Command = {
  args: string;
  most: number;
  flags: (keyof Flags)[];
  about: string;
  run(args: string[], ctx: Context): Promise<Result | void>;
};

const NUMBERS = new Map<"depth" | "scale" | "timeout" | "viewport", [string, (value: string) => boolean]>([
  ["depth", ["a whole number, such as 3", (v) => /^\d+$/.test(v)]],
  ["scale", ["a number above 0, such as 2", (v) => Number(v) > 0 && Number.isFinite(Number(v))]],
  ["timeout", ["a number above 0, such as 120", (v) => Number(v) > 0 && Number.isFinite(Number(v))]],
  ["viewport", ["WIDTHxHEIGHT, such as 1440x900", (v) => /^[1-9]\d*x[1-9]\d*$/.test(v)]],
]);

const emit = process.stdout.write.bind(process.stdout);

function folderOf(dir: string | undefined) {
  if (!dir) throw new Problem("Name the design's folder, such as ./landing");

  return dir;
}

function builtDesign(dir: string): BuiltDesign {
  const manifest = `${dir}/out/design.json`;

  if (!existsSync(manifest))
    throw new Problem(
      `No ${manifest}, which names the design. Run it first: figwright run ${dir} --file <Figma URL or key>`,
    );

  return JSON.parse(readFileSync(manifest, "utf8"));
}

async function inspect<K extends keyof InspectApi>(s: Session, name: K, ...args: Parameters<InspectApi[K]>) {
  await s.evaluate(await bundle(`${SRC}/figma/inspect.ts`));

  return s.evaluate<Awaited<ReturnType<InspectApi[K]>>>(
    `figwright.${name}(${args.map((a) => JSON.stringify(a)).join(", ")})`,
    300,
  );
}

const fileOf = (s: Session, name: string): FileRef => ({ name, key: fileKeyOf(s.target.url) ?? "", url: s.target.url });

const target = (flags: Flags, command: string, writes: boolean) =>
  figmaTarget(flags.file ?? process.env.FIGWRIGHT_FILE, command, writes);

async function withFigma<T>(
  flags: Flags,
  command: string,
  use: (s: Session, file: FileRef, page: PageRef) => Promise<T>,
) {
  const s = await figma(await target(flags, command, false));

  try {
    const status = await inspect(s, "status");

    return await use(s, fileOf(s, status.file), status.page);
  } finally {
    s.close();
  }
}

function report(a: AuditReport, say: (line: string) => void) {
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

async function writeShotDir(
  shots: { name: string; id: string; png: string }[],
  dir: string,
  replace: boolean,
  say: (line: string) => void,
): Promise<Screen[]> {
  const files = screenFiles(dir, shots);
  mkdirSync(dirname(resolve(dir)), { recursive: true });
  const stage = mkdtempSync(join(dirname(resolve(dir)), ".screens-"));
  const out = join(stage, "out");
  mkdirSync(out, { recursive: true });

  try {
    shots.forEach(({ png }, i) => write(join(out, basename(files[i])), Buffer.from(png, "base64")));
    swapIn(replace ? [[out, dir]] : files.map((f) => [join(out, basename(f)), f]));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }

  for (const f of files) say(`  ${f}`);

  return shots.map(({ name, id }, i) => ({ name, id, file: files[i] }));
}

async function exportScreens(
  s: Session,
  dir: string,
  design: string | null,
  scale: number,
  replace: boolean,
  say: (line: string) => void,
): Promise<Screen[]> {
  return writeShotDir(await inspect(s, "screens", design, scale), dir, replace, say);
}

// Figma's own error for negative padding does not point back to negative margins in the source CSS.
const explain = (message: string) =>
  /padding\w* .*expected number to be >= ?0/i.test(message)
    ? `${message}\nA negative margin in the source page became negative padding. Replace it with padding or absolute positioning, then capture again.`
    : message;

// Starts the single run queued by the spec so a spec calling importDesign zero or multiple times writes nothing.
const START = `(() => {
  const slot = globalThis.figwrightImport;
  delete globalThis.figwrightImport;
  const calls = slot ? slot.calls.length : 0;
  if (calls !== 1) throw new Error(calls ? "index.ts calls importDesign " + calls + " times, so nothing was built. Call it once, at the top level of index.ts." : "index.ts never called importDesign, so nothing was built. Call it once, at the top level of index.ts.");
  return slot.calls[0]();
})()`;

const FILE = "[--file <url|key>]";

async function pageTabs(): Promise<TabInfo[]> {
  const list: TabInfo[] = [];

  for (const t of await targets()) {
    if (t.type !== "page") continue;
    list.push({ id: t.id, title: t.title, url: t.url, fileKey: fileKeyOf(t.url) ?? null });
  }

  return list;
}

const COMMANDS = {
  browser: {
    args: "[url | stop] [--json]",
    most: 1,
    flags: ["json"],
    about:
      "Start the debugging browser, open or focus a URL if it is already running, or pass `stop` to close it. Log in to Figma once and open the file to work on.",
    async run([arg], { say }): Promise<BrowserResult> {
      if (arg === "stop") {
        const stopped = await stopBrowser();
        say(stopped ? "Stopped the debugging browser." : "The debugging browser is not running.");

        return {
          command: "browser",
          ok: true,
          action: stopped ? "stopped" : "not-running",
          browser: null,
          url: null,
          fileKey: null,
          tabs: [],
          warnings: [],
          files: [],
        };
      }

      if (await running()) {
        if (arg) {
          const { reused } = await openTab(arg);
          const tabs = await pageTabs();
          const fileKey = fileKeyOf(arg) ?? null;
          say(`${reused ? "Focused existing tab" : "Opened"} ${arg}${fileKey ? ` (${fileKey})` : ""}`);

          return {
            command: "browser",
            ok: true,
            action: reused ? "focused" : "opened",
            browser: null,
            url: arg,
            fileKey,
            tabs,
            warnings: [],
            files: [],
          };
        }

        const tabs = await pageTabs();
        say("The debugging browser is already running. Its tabs:");

        for (const t of tabs) say(`  ${t.title}  ${t.url}`);

        return {
          command: "browser",
          ok: true,
          action: "running",
          browser: null,
          url: null,
          fileKey: null,
          tabs,
          warnings: [],
          files: [],
        };
      }

      const url = arg ?? "https://www.figma.com/files";
      const browser = await launch(url);
      say(
        `Started ${browser}. Log in to Figma there if it asks, open the design file, then run: figwright doctor --file <its URL>`,
      );

      return {
        command: "browser",
        ok: true,
        action: "started",
        browser,
        url,
        fileKey: fileKeyOf(url) ?? null,
        tabs: [],
        warnings: [],
        files: [],
      };
    },
  },
  tabs: {
    args: "[--json]",
    most: 0,
    flags: ["json"],
    about: "List open tabs in the debugging browser with their Figma file keys and duplicate-tab warnings.",
    async run(_, { say }): Promise<TabsResult> {
      const list = await pageTabs();

      const counts = new Map<string, number>();

      for (const tab of list) if (tab.fileKey) counts.set(tab.fileKey, (counts.get(tab.fileKey) ?? 0) + 1);
      const duplicates = [...counts].flatMap(([k, n]) => (n > 1 ? [k] : []));

      const warnings = duplicates.map(
        (k) =>
          `File ${k} is open in ${counts.get(k)} tabs. Run \`figwright close --duplicates\` before write commands.`,
      );

      for (const tab of list) say(`  ${tab.fileKey ? `${tab.fileKey}  ` : ""}${tab.title}  ${tab.url}`);

      for (const w of warnings) say(`! ${w}`);

      return { command: "tabs", ok: true, tabs: list, duplicates, warnings, files: [] };
    },
  },
  open: {
    args: "<url> [--json]",
    most: 1,
    flags: ["json"],
    about: "Open a URL in the debugging browser, reusing an existing tab for the same Figma file key.",
    async run([url], { say }): Promise<OpenResult> {
      if (!url) throw new Problem("Pass a URL to open, such as a Figma file link.");
      const { target: tab, reused } = await openTab(url);

      if (isFigmaFile(url)) {
        const s = await figma(tab);
        s.close();
      }

      const fileKey = fileKeyOf(url) ?? null;
      say(`${reused ? "Focused existing tab" : "Opened"} ${url}${fileKey ? ` (${fileKey})` : ""}`);

      return { command: "open", ok: true, url, fileKey, reused, warnings: [], files: [] };
    },
  },
  close: {
    args: "[url | key | tab-id] [--duplicates] [--json]",
    most: 1,
    flags: ["duplicates", "json"],
    about: "Close matching tab(s) in the debugging browser, or pass --duplicates to close extra tabs of the same file.",
    async run([wanted], { flags, say }): Promise<CloseResult> {
      const closed = await closeTabs(wanted, flags.duplicates === true);

      if (!closed.length) say("No duplicate tabs to close.");
      else for (const tab of closed) say(`Closed ${tab.fileKey ? `${tab.fileKey}  ` : ""}${tab.title}  ${tab.url}`);

      return { command: "close", ok: true, closed, warnings: [], files: [] };
    },
  },
  doctor: {
    args: `${FILE} [--json]`,
    most: 0,
    flags: ["file", "json"],
    about: "Check the browser, the Figma file, and edit access, and list who else is in the file. Says what to fix.",
    async run(_, { flags, say }): Promise<DoctorResult> {
      const s = await figma(await target(flags, "doctor", false));

      const [status, currentWrite] = await Promise.all([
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

      const writing = currentWrite && {
        command: currentWrite.command,
        seconds: Math.round((Date.now() - currentWrite.started) / 1000),
      };

      if (currentWrite) {
        warnings.push(
          `${inProgress(currentWrite)}, is still writing to this file. Wait for it to finish before the next run or eval.`,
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
      "Save a rendered page as <dir>/snapshot.json and a starter <dir>/index.ts. Runs headless when no debugging browser is up. Without a source, captures the Figma Make embed in the open file.",
    run: ([dir, source], { flags, say }) =>
      runCapture(folderOf(dir), source, flags.viewport ?? "1440x900", () => target(flags, "capture", false), say),
  },
  outline: {
    args: "<dir> [--depth n]",
    most: 1,
    flags: ["depth"],
    about:
      "Print the captured page as a tree of tags and classes, to write the spec's rules against. For the structure as data, read <dir>/snapshot.json.",
    async run([dir], { flags }) {
      const file = `${folderOf(dir)}/snapshot.json`;

      if (!existsSync(file)) throw new Problem(`No ${file}. Capture the page first: figwright capture ${dir} <url>`);
      const snapshot: Snapshot = JSON.parse(readFileSync(file, "utf8"));
      console.log(outline(snapshot, flags.depth ? Number(flags.depth) : undefined));
    },
  },
  run: {
    args: "<dir> --file <url|key> [--page name|id] [--force] [--timeout 900] [--json]",
    most: 1,
    flags: ["file", "page", "force", "timeout", "json"],
    about:
      "Build the design in the Figma file named with --file (or FIGWRIGHT_FILE), on the page named or with that id (created if missing) or else the file's current page, audit it, and export its screens to <dir>/out/screens/. " +
      "Replaces the previous output of its spec name only when the build is clean, that output is unedited, and every layer, variable and style outside it that uses its components, variables or styles can move to the new ones. " +
      "Otherwise keeps the build on a draft page, leaves the page as it was, and fails. --force replaces edited or in-use output anyway, but never with a build that has problems.",
    async run([typed], { flags, say }): Promise<RunResult> {
      const dir = folderOf(typed);
      const timeout = Number(flags.timeout ?? 900);
      const tab = await target(flags, "run", true);
      const { out, files } = await buildDesign(dir);
      const s = await figma(tab);

      try {
        const pageSource = flags.page === undefined ? "current" : "flag";
        let status!: Awaited<ReturnType<InspectApi["status"]>>;
        const warnings: string[] = [];
        const stopConsole = await s.console((line) => console.error(line));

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
            timeout,
          )
          .catch((e: Error) => {
            throw e instanceof Problem ? new Problem(explain(e.message)) : e;
          })
          .finally(stopConsole);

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
        report(audit, say);
        say(draft ? `screens of the draft on page "${draft.name}":` : "screens:");

        // The Figma file already holds the result, so report an export failure beside it rather than replacing it.
        const screens = !output.length
          ? []
          : await exportScreens(s, `${dir}/out/screens`, owner, 1, true, say).catch((e: Error) => {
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
    async run([dir], { flags, say }): Promise<AuditResult> {
      const design = dir ? builtDesign(folderOf(dir)).name : null;

      const [file, page, raw] = await withFigma(
        flags,
        "audit",
        async (s, file, page) => [file, page, await inspect(s, "audit", design)] as const,
      );

      const audit = auditReport(raw, design);
      report(audit, say);

      return { command: "audit", ok: audit.clean, design, file, page, audit, warnings: [], files: [] };
    },
  },
  export: {
    args: `[dir] [--page name|id] [--scale 1] ${FILE} [--json]`,
    most: 1,
    flags: ["page", "scale", "file", "json"],
    about:
      "Save every screen figwright built as a PNG in dir (out/screens/ by default). With --page, exports all top-level and section frames on that page.",
    async run([dir = "out/screens"], { flags, say }): Promise<ExportResult> {
      const scale = Number(flags.scale ?? 1);

      const [file, page, screens] = await withFigma(flags, "export", async (s, file, current) => {
        if (flags.page !== undefined) {
          const { page: resolved, shots } = await inspect(s, "pageFrames", flags.page, scale);

          return [file, resolved, shots.length ? await writeShotDir(shots, dir, false, say) : []] as const;
        }

        return [file, current, await exportScreens(s, dir, null, scale, false, say)] as const;
      });

      if (!screens.length)
        throw new Problem(
          flags.page !== undefined
            ? `Page "${page.name}" (${page.id}) in ${file.name} holds no top-level or section frames to export.`
            : `${file.name} holds no screens built by figwright. Pass --page <name> to export any page's frames, or build first with \`figwright run <dir> --file ${file.key}\`.`,
        );

      return { command: "export", ok: true, file, page, screens, warnings: [], files: screens.map((x) => x.file) };
    },
  },
  parity: {
    args: `<dir> ${FILE} [--json]`,
    most: 1,
    flags: ["file", "json"],
    about: "Diff each rebuilt section against the source page, into <dir>/out/parity/.",
    async run([typed], { flags, say }) {
      const dir = folderOf(typed);
      const build = builtDesign(dir);

      return runParity(
        dir,
        build,
        (nodes) =>
          withFigma(flags, "parity", async (s, file, page) => {
            if (file.key !== build.file) {
              throw new Problem(
                `${dir}/out/design.json records a build in the Figma file ${build.file}, but the open file is ${file.name} (${file.key}). Name that file with --file, or run the design here first.`,
              );
            }

            return [file, page, await inspect(s, "sections", nodes)] as const;
          }),
        say,
      );
    },
  },
  shot: {
    args: `<out.png> [node-id] | <out-dir> (--node <id>... | --selection) [--scale 1] ${FILE} [--json]`,
    most: 2,
    flags: ["node", "selection", "scale", "file", "json"],
    about:
      "Save one node as a PNG, multiple --node ids or the current --selection into a folder in one connection, or the Figma tab when no node is given.",
    async run([out, id], { flags, say }): Promise<ShotResult> {
      if (!out) throw new Problem("Name the PNG (or output folder with --node or --selection) to write.");

      if (flags.selection && (id || flags.node?.length))
        throw new Problem("Pass --selection alone, without a positional node id or --node flags.");

      if (flags.node?.length && id)
        throw new Problem("Pass either a positional node id or repeatable --node flags, not both.");

      const scale = Number(flags.scale ?? 1);

      if (flags.node?.length || flags.selection) {
        const ids = (flags.node ?? []).map(parseNodeId);

        const [file, page, screens] = await withFigma(
          flags,
          "shot",
          async (s, file, page) =>
            [
              file,
              page,
              await writeShotDir(await inspect(s, "nodes", ids, scale, flags.selection === true), out, false, say),
            ] as const,
        );

        return {
          command: "shot",
          ok: true,
          file,
          page,
          node: !flags.selection && ids.length === 1 ? ids[0] : null,
          screens,
          warnings: [],
          files: screens.map((x) => x.file),
        };
      }

      const nodeId = id ? parseNodeId(id) : null;
      const tab = await target(flags, "shot", false);
      const s = nodeId ? await figma(tab) : await connect(tab);

      try {
        if (!nodeId) await s.front();

        const shot = nodeId ? (await inspect(s, "nodes", [nodeId], scale, false))[0] : undefined;

        if (nodeId && !shot) throw new Problem(`No exportable node with id ${nodeId}`);

        const png = shot
          ? shot.png
          : (await s.send<{ data: string }>("Page.captureScreenshot", { format: "png" })).data;

        // Without a node id the plugin API may be unavailable (for example, a view-only file), so fall back to the tab title.
        const status = nodeId || (await s.evaluate("typeof figma")) === "object" ? await inspect(s, "status") : null;
        const file = fileOf(s, status?.file ?? s.target.title.replace(/ – Figma$/, ""));
        write(out, Buffer.from(png, "base64"));
        say(out);

        return {
          command: "shot",
          ok: true,
          file,
          page: status?.page ?? null,
          node: nodeId,
          screens: shot ? [{ name: shot.name, id: shot.id, file: out }] : [],
          warnings: [],
          files: [out],
        };
      } finally {
        s.close();
      }
    },
  },
  eval: {
    args: "<file.js|ts | -> | -e '<code>' [--bundle] [--read-only] [--timeout 600] --file <url|key> [--page name|id] [--json]",
    most: 1,
    flags: ["expression", "bundle", "read-only", "timeout", "file", "page", "json"],
    about:
      "Run Plugin API code in the Figma file named with --file (or FIGWRIGHT_FILE). Pass a file, - to read stdin, or -e '<code>'. Bundles .ts files or --bundle modules in-process. " +
      "--read-only skips the write lock and --file requirement for non-mutating queries (it does not sandbox Figma mutations). Prints JSON and awaits promises.",
    async run([path], { flags }): Promise<EvalResult | void> {
      if (flags.expression !== undefined && path !== undefined)
        throw new Problem("Pass either a script file (or - for stdin) or -e, not both.");

      if (path === "-" && flags.bundle)
        throw new Problem("--bundle requires a script file path and cannot be used with - (stdin).");

      if (flags.bundle && !path) throw new Problem("--bundle requires a script file path.");

      const shouldBundle = !!path && path !== "-" && (flags.bundle === true || /\.(?:ts|mts|cts|tsx)$/.test(path));

      const code =
        flags.expression !== undefined
          ? flags.expression
          : path === "-"
            ? readFileSync(0, "utf8")
            : path
              ? shouldBundle
                ? await bundleEval(path)
                : readFileSync(path, "utf8")
              : undefined;

      if (!code?.trim()) throw new Problem("Pass a script file, - to read stdin, or code with -e.");
      const readOnly = flags["read-only"] === true;
      const timeout = Number(flags.timeout ?? 600);
      const s = await figma(await target(flags, "eval", !readOnly));
      let stopConsole: (() => void) | undefined;

      try {
        const pageSource = flags.page === undefined ? "current" : "flag";
        let status!: Awaited<ReturnType<InspectApi["status"]>>;

        const prepare = async () => {
          status = await inspect(s, "status", flags.page ?? null, false);

          if (!flags.json)
            console.error(
              `eval in "${status.file}" (${fileKeyOf(s.target.url)}), page "${status.page.name}" (${pageSource === "flag" ? "--page" : "the file's current page"})`,
            );
        };

        stopConsole = await s.console((line) => console.error(line));

        const result = readOnly
          ? (await prepare(), await s.evaluate(code, timeout))
          : await s.write("eval", prepare, code, timeout);

        const file = fileOf(s, status.file);

        if (!flags.json) return console.log(JSON.stringify(result, null, 2));

        return { command: "eval", ok: true, file, page: status.page, pageSource, result, warnings: [], files: [] };
      } finally {
        stopConsole?.();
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
    async run(_, { flags, say }): Promise<InspectResult | void> {
      if (flags.css) {
        if (flags.node?.length || flags.selection)
          throw new Problem("--css reads the whole file. Leave out --node and --selection.");
        const css = flags.css;

        const [file, page, result] = await withFigma(
          flags,
          "inspect",
          async (s, file, page) => [file, page, await inspect(s, "inventory")] as const,
        );

        const { css: text, warnings } = cssOf(result.collections);
        write(css, text);
        say(`${css}  ${text.split("\n").filter((l) => l.startsWith("  --")).length} custom properties`);

        for (const warning of warnings) say(`! ${warning}`);

        return { command: "inspect", ok: true, file, page, result, warnings, files: [css] };
      }

      if (flags.node?.length && flags.selection) throw new Problem("Pass either --node or --selection, not both.");

      const nodeIds = flags.node?.map(parseNodeId) ?? [];

      const [file, page, result] = await withFigma(
        flags,
        "inspect",
        async (s, file, page) =>
          [
            file,
            page,
            nodeIds.length || flags.selection
              ? await inspect(s, "layers", nodeIds, !!flags.selection, Number(flags.depth ?? 3))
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
    async run(_, { flags }) {
      await withFigma(flags, "tree", async (s) => console.log(JSON.stringify(await inspect(s, "tree"), null, 1)));
    },
  },
  build: {
    args: "<dir> [--json]",
    most: 1,
    flags: ["json"],
    about:
      "Bundle a design to <dir>/out/<folder>.js, and to <dir>/out/plugin/ as a development plugin. The spec runs only in Figma, never on this computer.",
    async run([typed]): Promise<BuildResult> {
      const { dir, files } = await buildDesign(folderOf(typed));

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
    "Environment: FIGWRIGHT_FILE (default file URL or key), CDP_PORT (default 9333), FIGWRIGHT_BROWSER (Chromium path or 'playwright').",
    "--json, where a command lists it, prints one JSON object on stdout, and sends the lines for people to stderr.",
    `${resolve(import.meta.dirname, "../cli/result.ts")} types each object.`,
    "Exit status 0 means ok: true. Any error, a bad command or flag included, prints { command, ok: false, error } under --json and exits 1.",
  ].join("\n");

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
        timeout: { type: "string" },
        expression: { type: "string", short: "e" },
        page: { type: "string" },
        json: { type: "boolean" },
        force: { type: "boolean" },
        duplicates: { type: "boolean" },
        bundle: { type: "boolean" },
        "read-only": { type: "boolean", short: "r" },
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
  // Redirect non-result stdout writes to stderr so stdout carries only the single JSON object.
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

const say = (line: string) => (values.json ? console.error : console.log)(line);

try {
  const result = await command.run(args, { flags: values, say });

  if (result && values.json) emit(`${JSON.stringify(result, null, 2)}\n`);

  if (result && !result.ok) process.exitCode = 1;
} catch (e) {
  if (!(e instanceof Problem) && !values.json) throw e;
  fail(name, e instanceof Error ? e.message : String(e));
}
