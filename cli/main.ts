#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { Snapshot } from "../src/core/snapshot";
import { buildDesign } from "./bundle";
import { runCapture } from "./capture";
import { runBrowser, runClose, runDoctor, runOpen, runTabs } from "./commands/browser";
import { runAudit, runExport, runFind, runInspect, runParityCommand, runShot, runTree } from "./commands/read";
import { runDesign, runEval } from "./commands/run";
import { runTokens } from "./commands/tokens";
import { outline } from "./outline";
import type { BuildResult, ErrorResult, Result, VersionResult } from "./result";
import { folderOf, target } from "./session";
import { Problem } from "./shared";
import { parseNodeId } from "./target";

const VERSION: string = JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8")).version;

const OPTIONS = {
  viewport: { type: "string" },
  scale: { type: "string" },
  depth: { type: "string" },
  timeout: { type: "string" },
  expression: { type: "string", short: "e" },
  page: { type: "string" },
  json: { type: "boolean" },
  force: { type: "boolean" },
  wait: { type: "boolean" },
  duplicates: { type: "boolean" },
  bundle: { type: "boolean" },
  "read-only": { type: "boolean", short: "r" },
  node: { type: "string", multiple: true },
  selection: { type: "boolean" },
  css: { type: "string" },
  include: { type: "string" },
  "expand-instances": { type: "boolean" },
  collection: { type: "string" },
  strict: { type: "boolean" },
  format: { type: "string" },
  "dry-run": { type: "boolean" },
  name: { type: "string" },
  type: { type: "string" },
  text: { type: "string" },
  component: { type: "string" },
  limit: { type: "string" },
  file: { type: "string" },
  bounds: { type: "string" },
  ruleset: { type: "string" },
  reference: { type: "string" },
  out: { type: "string" },
  "max-mismatch": { type: "string" },
  embed: { type: "string" },
  "new-window": { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const;

const VIEWPORT = "[1-9]\\d*x[1-9]\\d*";

const VALUES: ReadonlyMap<
  "depth" | "limit" | "scale" | "timeout" | "viewport" | "max-mismatch" | "bounds" | "ruleset",
  readonly [string, (value: string) => boolean]
> = new Map([
  ["depth", ["a whole number, such as 3", (v) => /^\d+$/.test(v)]],
  ["limit", ["a whole number above 0, such as 50", (v) => /^[1-9]\d*$/.test(v)]],
  ["scale", ["a number above 0, such as 2", (v) => Number(v) > 0 && Number.isFinite(Number(v))]],
  ["timeout", ["a number above 0, such as 120", (v) => Number(v) > 0 && Number.isFinite(Number(v))]],
  [
    "viewport",
    [
      "WIDTHxHEIGHT or a comma-separated list of them, such as 1440x900 or 1440x900,390x844",
      (v) => new RegExp(`^${VIEWPORT}(,${VIEWPORT})*$`).test(v),
    ],
  ],
  ["max-mismatch", ["a percentage from 0 to 100, such as 1.5", (v) => /^\d+(\.\d+)?$/.test(v) && Number(v) <= 100]],
  ["bounds", ["render or layout", (v) => v === "render" || v === "layout"]],
  ["ruleset", ["run or authored", (v) => v === "run" || v === "authored"]],
]);

type ParsedFlags = ReturnType<typeof parse>["values"];

type Flags = Omit<ParsedFlags, "help" | "version">;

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

const FILE = "[--file <url|key>]";

export const COMMANDS = {
  browser: {
    args: "[url | stop] [--new-window] [--json]",
    most: 1,
    flags: ["new-window", "json"],
    about:
      "Start the debugging browser, open or focus a URL if it is already running, or pass `stop` to close it. Log in to Figma once and open the file to work on. " +
      "--new-window opens the URL in its own window, so agents working on separate files never hide and throttle each other's tabs.",
    run: ([arg], { flags, say }) => runBrowser(arg, flags["new-window"] === true, say),
  },
  tabs: {
    args: "[--json]",
    most: 0,
    flags: ["json"],
    about: "List open tabs in the debugging browser with their Figma file keys and duplicate-tab warnings.",
    run: (_, { say }) => runTabs(say),
  },
  open: {
    args: "<url> [--new-window] [--json]",
    most: 1,
    flags: ["new-window", "json"],
    about:
      "Open a URL in the debugging browser, reusing an existing tab for the same Figma file key. --new-window opens it in a window of its own; a file already open stays in its tab, since write commands refuse a file open twice.",
    run: ([url], { flags, say }) => runOpen(url, flags["new-window"] === true, say),
  },
  close: {
    args: "[url | key | tab-id] [--duplicates] [--json]",
    most: 1,
    flags: ["duplicates", "json"],
    about: "Close matching tab(s) in the debugging browser, or pass --duplicates to close extra tabs of the same file.",
    run: ([wanted], { flags, say }) => runClose(wanted, flags.duplicates === true, say),
  },
  doctor: {
    args: `${FILE} [--wait] [--json]`,
    most: 0,
    flags: ["file", "wait", "json"],
    about: "Check the browser, the Figma file, and edit access, and list who else is in the file. Says what to fix.",
    run: (_, { flags, say }) => runDoctor(VERSION, flags, say),
  },
  capture: {
    args: `<dir> [url | file.html[#hash]] [--viewport 1440x900[,390x844...]] [--embed <node-id>] ${FILE} [--json]`,
    most: 2,
    flags: ["viewport", "embed", "file", "json"],
    about:
      "Save a rendered page as <dir>/snapshot.json and a starter <dir>/index.ts. Runs headless when no debugging browser is up. " +
      "Several comma-separated --viewport sizes capture the first into <dir> and each other into <dir>/<width>x<height>/. " +
      "Without a source, captures the Figma Make embed in the open file: --embed names which CODE_INSTANCE when the page holds several.",
    run: ([dir, source], { flags, say }) =>
      runCapture(
        folderOf(dir),
        source,
        flags.viewport ?? "1440x900",
        flags.embed === undefined ? undefined : parseNodeId(flags.embed),
        () => target(flags, "capture", false),
        say,
      ),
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
    args: "<dir> --file <url|key> [--page name|id] [--force] [--wait] [--timeout 900] [--json]",
    most: 1,
    flags: ["file", "page", "force", "wait", "timeout", "json"],
    about:
      "Build the design in the Figma file named with --file (or FIGWRIGHT_FILE), on the page named or with that id (created if missing) or else the file's current page, audit it, and export its screens to <dir>/out/screens/. " +
      "Replaces the previous output of its spec name only when the build is clean, that output is unedited, and every layer, variable and style outside it that uses its components, variables or styles can move to the new ones. " +
      "Otherwise keeps the build on a draft page, leaves the page as it was, and fails. --force replaces edited or in-use output anyway, but never with a build that has problems. --wait queues behind another running figwright command.",
    run: ([typed], { flags, say }) => runDesign(typed, flags, say),
  },
  audit: {
    args: `[dir | --page name|id] [--ruleset run|authored] ${FILE} [--wait] [--json]`,
    most: 1,
    flags: ["page", "ruleset", "file", "wait", "json"],
    about:
      "Check what figwright built on every page of the file, or one design of it (its draft, when the last run kept one): auto layout, text styles, instances, variable-bound colors. Fails when a named design has no output. " +
      "--page audits every layer on that page, hand-made ones included, with the authored rules by default: no auto layout demands, library instances allowed, any local color variable a token.",
    run: ([dir], { flags, say }) => runAudit(dir, flags, say),
  },
  export: {
    args: `[dir] [--page name|id] [--format png|svg|pdf|jpg] [--bounds render|layout] [--scale 1] ${FILE} [--wait] [--json]`,
    most: 1,
    flags: ["page", "format", "bounds", "scale", "file", "wait", "json"],
    about:
      "Save every screen figwright built as a PNG in dir (out/screens/ by default). With --page, exports all top-level and section frames on that page, or every slide of a Slides file. " +
      "--format picks the file type; --bounds layout clips each export to its node's box, leaving out shadows that paint past it.",
    run: ([dir = "out/screens"], { flags, say }) => runExport(dir, flags, say),
  },
  parity: {
    args: `<dir> | --node <id|url> --reference <ref.png> [--out out/parity] [--bounds layout|render] [--max-mismatch pct] ${FILE} [--wait] [--json]`,
    most: 1,
    flags: ["node", "reference", "out", "bounds", "max-mismatch", "file", "wait", "json"],
    about:
      "Diff each rebuilt section against the source page, into <dir>/out/parity/. With --node and --reference, diff any one node, exported at its layout bounds by default, against any PNG, into --out. " +
      "--max-mismatch fails when a section differs by more than that percentage.",
    run: ([dir], { flags, say }) => runParityCommand(dir, flags, say),
  },
  shot: {
    args: `<out.png> [node-id] | <out-dir> (--node <id>... | --selection | --page name|id) [--format png|svg|pdf|jpg] [--bounds render|layout] [--scale 1] ${FILE} [--wait] [--json]`,
    most: 2,
    flags: ["node", "selection", "page", "format", "bounds", "scale", "file", "wait", "json"],
    about:
      "Save one node as a PNG, multiple --node ids, the current --selection, or every top-level and section frame of a --page into a folder in one connection, or the Figma tab when no node is given. " +
      "--format (or the file's extension) picks png, svg, pdf, or jpg; --bounds layout clips to the node's box, leaving out shadows that paint past it.",
    run: ([out, id], { flags, say }) => runShot(out, id, flags, say),
  },
  eval: {
    args: "<file.js|ts | -> | -e '<code>' [--bundle] [--read-only] [--wait] [--timeout 600] --file <url|key> [--page name|id] [--json]",
    most: 1,
    flags: ["expression", "bundle", "read-only", "wait", "timeout", "file", "page", "json"],
    about:
      "Run Plugin API code in the Figma file named with --file (or FIGWRIGHT_FILE). Pass a file, - to read stdin, or -e '<code>'. " +
      "Plain JS runs in an isolated async scope (top-level await, return, and trailing expressions work; top-level declarations do not persist across runs). " +
      ".ts files and --bundle modules bundle local imports in-process, invoke `export default` when it is a function, and report errors at their .ts file and line. " +
      "Scripts get a global `fw` of helpers: find, mainOf, replaceText, setProps, setSlot, placeInstance, bindColor, and page. " +
      "--read-only (-r) skips the write lock and --file requirement for non-mutating queries (it does not sandbox Figma mutations). --wait queues behind another running figwright command.",
    run: ([path], { flags }) => runEval(path, flags),
  },
  inspect: {
    args: `[(--node id... | --page name|id | --selection) [--depth 3] [--include sections] [--expand-instances] | --css file [--collection name|id] [--strict]] ${FILE} [--wait] [--json]`,
    most: 0,
    flags: [
      "node",
      "page",
      "selection",
      "depth",
      "include",
      "expand-instances",
      "css",
      "collection",
      "strict",
      "file",
      "wait",
      "json",
    ],
    about:
      "Read any Figma, FigJam, or Slides file you can open as JSON: its pages and prototype flows, variables with each mode's value and code syntax, text, paint and effect styles, and components with their properties and ids. " +
      "--node (repeatable), --page <name|id>, or --selection prints those layers as a tree instead, --depth levels deep; --expand-instances descends into instances, and --include adds prototype, handoff, variables, text-runs, grids, vectors, or all (comma-separated). " +
      "Stickies, connectors, shapes, tables, and slides always describe themselves. --css writes the color and number variables to a file as CSS custom properties, of one --collection, failing with --strict when any is left out.",
    run: (_, { flags, say }) => runInspect(flags, say),
  },
  find: {
    args: `(--name text | --type TYPE[,TYPE] | --text text | --component name)... [--page name|id|all | --node id] [--limit 50] ${FILE} [--wait] [--json]`,
    most: 0,
    flags: ["name", "type", "text", "component", "page", "node", "limit", "file", "wait", "json"],
    about:
      "List the layers that match every filter, one per line with id, type, and path: --name, --text (text, sticky, and shape content), and --component (an instance's main) match any part, case aside; --type matches node types exactly. " +
      "Searches the current page, or --page (all for every page), or under --node, and lists the first --limit matches.",
    run: (_, { flags, say }) => runFind(flags, say),
  },
  tokens: {
    args: `(export <out-file> [--format css|tailwind|dtcg] [--collection name|id] [--strict] | import <in-file> [--format css|dtcg] [--collection name] [--dry-run]) ${FILE} [--wait] [--json]`,
    most: 2,
    flags: ["format", "collection", "strict", "dry-run", "file", "wait", "json"],
    about:
      "export writes the color and number variables as CSS custom properties, a Tailwind v4 @theme, or W3C design tokens (dtcg, the default for .json). " +
      "import upserts a CSS or DTCG file's tokens into the --collection (by default the file's own, or Tokens), adding modes, and writes, so it needs --file or FIGWRIGHT_FILE; --dry-run says what it would change instead.",
    run: ([action, path], { flags, say }) => runTokens(action, path, flags, say),
  },
  tree: {
    args: `${FILE} [--wait]`,
    most: 0,
    flags: ["file", "wait"],
    about: "Print everything figwright built as stable JSON, to diff the output of two engine versions.",
    run: (_, { flags }) => runTree(flags),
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

export const usage = () =>
  [
    `figwright ${VERSION}. Usage: figwright <command> | --version (-v) | --help (-h)`,
    "",
    ...Object.entries(COMMANDS).flatMap(([name, c]) => [`  ${`${name} ${c.args}`.trimEnd()}`, `      ${c.about}`]),
    "",
    "--file takes a Figma file's URL or key, matched exactly. FIGWRIGHT_FILE does the same. run, eval (without --read-only), and tokens import (without --dry-run) write, so they need one.",
    "The other commands read, and without one take the only Figma file open in the debugging browser.",
    "Node ids accept 1:23, 1-23, or a Figma layer URL with ?node-id=... .",
    "console.* logs from run and eval stream to stderr as [figma] lines.",
    "Environment: FIGWRIGHT_FILE (default file URL or key), CDP_PORT (default 9333), FIGWRIGHT_BROWSER (Chromium path or 'playwright').",
    "--json, where a command lists it, prints one JSON object on stdout, and sends the lines for people to stderr.",
    `${resolve(import.meta.dirname, "../cli/result.ts")} types each object.`,
    "Exit status 0 means ok: true. Any error, a bad command or flag included, prints { command, ok: false, error } under --json and exits 1.",
  ].join("\n");

const emit = process.stdout.write.bind(process.stdout);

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
      options: OPTIONS,
    });
  } catch (e) {
    fail(
      process.argv.slice(2).find((a) => !a.startsWith("-")) ?? "",
      `${e instanceof Error ? e.message : e}. figwright --help lists every command and its flags.`,
    );
  }
}

async function main() {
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

  for (const [flag, [form, valid]] of VALUES) {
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
}

function isMain() {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) await main();
