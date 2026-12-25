#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { messageOf } from "../src/core/snapshot";
import {
  runBrowserClose,
  runBrowserOpen,
  runBrowserScreenshot,
  runBrowserStop,
  runBrowserTabs,
  runDoctor,
} from "./commands/browser";
import { runSnapshot, runComparison } from "./commands/changes";
import { runEval } from "./commands/edit";
import {
  runDesign,
  runImportAudit,
  runImportCapture,
  runImportOutline,
  runImportParityCommand,
  runImportPlugin,
  runImportPreview,
} from "./commands/import";
import { runEdit } from "./commands/layer";
import { runFind, runInspect, runTree } from "./commands/read";
import { runSchema } from "./commands/schema";
import { runTokensExport, runTokensImport } from "./commands/tokens";
import { runAuditPage, runExport, runNodeParityCommand } from "./commands/verify";
import type { BatchInput, ErrorResult, Result, SchemaResult, VersionResult } from "./result";
import { Problem } from "./shared";

const VERSION: string = JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8")).version;

const OPTIONS = {
  value: { type: "string" },
  replace: { type: "string" },
  expect: { type: "string" },
  color: { type: "string" },
  set: { type: "string", multiple: true },
  only: { type: "string", multiple: true },
  "stable-layout": { type: "boolean" },
  viewport: { type: "string" },
  scale: { type: "string" },
  depth: { type: "string" },
  timeout: { type: "string" },
  expression: { type: "string", short: "e" },
  page: { type: "string" },
  "all-pages": { type: "boolean" },
  under: { type: "string" },
  json: { type: "boolean" },
  force: { type: "boolean" },
  wait: { type: "boolean" },
  duplicates: { type: "boolean" },
  bundle: { type: "boolean" },
  "read-only": { type: "boolean", short: "r" },
  node: { type: "string", multiple: true },
  selection: { type: "boolean" },
  screens: { type: "boolean" },
  include: { type: "string" },
  "expand-instances": { type: "boolean" },
  compact: { type: "boolean" },
  "budget-kib": { type: "string" },
  offset: { type: "string" },
  images: { type: "boolean" },
  collection: { type: "string" },
  strict: { type: "boolean" },
  format: { type: "string" },
  "dry-run": { type: "boolean" },
  verify: { type: "boolean" },
  name: { type: "string" },
  type: { type: "string" },
  text: { type: "string" },
  component: { type: "string" },
  limit: { type: "string" },
  file: { type: "string" },
  bounds: { type: "string" },
  ruleset: { type: "string" },
  out: { type: "string" },
  "max-mismatch": { type: "string" },
  "max-local-mismatch": { type: "string" },
  embed: { type: "string" },
  root: { type: "string" },
  "new-window": { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const;

const VIEWPORT = "[1-9]\\d*x[1-9]\\d*";

const percentage: readonly [string, (v: string) => boolean] = [
  "a percentage from 0 to 100, such as 1.5",
  (v: string) => /^\d+(\.\d+)?$/.test(v) && Number(v) <= 100,
];

const VALUES: ReadonlyMap<
  | "depth"
  | "offset"
  | "budget-kib"
  | "limit"
  | "scale"
  | "timeout"
  | "viewport"
  | "max-mismatch"
  | "max-local-mismatch"
  | "bounds"
  | "ruleset",
  readonly [string, (value: string) => boolean]
> = new Map([
  ["depth", ["a whole number, such as 3", (v) => /^\d+$/.test(v)]],
  ["budget-kib", ["a whole number from 1 to 48", (v) => /^[1-9]\d*$/.test(v) && Number(v) <= 48]],
  ["offset", ["a whole number, such as 100", (v) => /^\d+$/.test(v) && Number.isSafeInteger(Number(v))]],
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
  ["max-mismatch", percentage],
  ["max-local-mismatch", percentage],
  ["bounds", ["render or layout", (v) => v === "render" || v === "layout"]],
  ["ruleset", ["run or authored", (v) => v === "run" || v === "authored"]],
]);

type ParsedFlags = NonNullable<ReturnType<typeof parse>>["values"];

type Flags = Omit<ParsedFlags, "help" | "version">;

type Context = { flags: Flags; say: (line: string) => void };

type LeafCommand = {
  kind: "leaf";
  args: string;
  most: number;
  flags: readonly (keyof Flags)[];
  repeatable?: readonly ("node" | "only" | "set")[];
  summary: string;
  details: string;
  writes?: string;
  examples?: readonly string[];
  inputExample?: BatchInput;
  run(args: string[], ctx: Context): Promise<Result | void>;
};

type GroupCommand = {
  kind: "group";
  summary: string;
  details: string;
  subcommands: Record<string, LeafCommand>;
};

export type CommandEntry = LeafCommand | GroupCommand;

const FILE = "[--file <url|key>]";
const EDIT_OPTIONS = `[--dry-run | --verify [--stable-layout] [--out <new-dir>]] ${FILE} [--wait] [--json]`;

const EDIT_FLAGS = ["dry-run", "verify", "stable-layout", "out", "file", "wait", "json"] as const;

const EDIT_HELP =
  " Preview with --dry-run. --verify checks expected values and other inspected fields on the whole target page. Auto layout reflow from a resized label passes and is listed under reflow. --stable-layout rejects any label resizing, recentering or reflow. --out saves before.png and after.png of the smallest layer that holds the scope and every edited layer in a new directory. A failed check does not undo the edit.";

const EDIT_WRITE = "Writes to Figma unless --dry-run is set (requires --file or FIGDRIVER_FILE).";

export const COMMANDS = {
  schema: {
    kind: "leaf",
    args: "[command [subcommand]] [--json]",
    most: 2,
    flags: ["json"],
    summary: "Discover commands and their flags as JSON",
    details:
      "Print a compact command index or the usage, flags and examples for a command or group. schema edit batch includes inputExample. Works offline. Output is always JSON.",
    examples: ["figdriver schema", "figdriver schema edit text", "figdriver schema edit batch"],
    run: async (args): Promise<SchemaResult> => runSchema(args, COMMANDS, OPTIONS, VERSION),
  },
  browser: {
    kind: "group",
    summary: "Manage the debugging Chromium browser, tabs, and window screenshots",
    details: "Start or stop the isolated Chromium profile, manage open Figma tabs, or screenshot a tab window.",
    subcommands: {
      open: {
        kind: "leaf",
        args: "[url] [--new-window] [--json]",
        most: 1,
        flags: ["new-window", "json"],
        summary: "Start the debugging browser if needed, or open/focus a URL",
        details:
          "Start the debugging browser or focus a tab. Supply a full URL to open a file. " +
          "Reuses an existing tab for the same Figma file key. --new-window opens the URL in its own window so parallel agents working on different files never throttle each other's tabs.",
        examples: [
          'figdriver browser open "https://www.figma.com/design/<key>/<name>"',
          'figdriver browser open "https://www.figma.com/design/<key>/<name>" --new-window',
        ],
        run: ([url], { flags, say }) => runBrowserOpen(url, flags["new-window"] === true, say),
      },
      tabs: {
        kind: "leaf",
        args: "[--json]",
        most: 0,
        flags: ["json"],
        summary: "List open tabs with Figma file keys and duplicate-tab warnings",
        details:
          "Lists every open page tab in the debugging browser, its Figma file key, and warnings for any file open in multiple tabs.",
        examples: ["figdriver browser tabs --json"],
        run: (_, { say }) => runBrowserTabs(say),
      },
      close: {
        kind: "leaf",
        args: "[url | key | tab-id] [--duplicates] [--json]",
        most: 1,
        flags: ["duplicates", "json"],
        summary: "Close matching tab(s) or extra duplicate tabs of a file",
        details:
          "Closes tabs matching a tab id, URL, or Figma file key. Pass --duplicates to close only extra copies of any file open in more than one tab (write commands refuse duplicate tabs).",
        examples: ["figdriver browser close --duplicates", "figdriver browser close <file-key>"],
        run: ([wanted], { flags, say }) => runBrowserClose(wanted, flags.duplicates === true, say),
      },
      stop: {
        kind: "leaf",
        args: "[--json]",
        most: 0,
        flags: ["json"],
        summary: "Close the debugging browser",
        details: "Stops the running figdriver debugging browser process cleanly.",
        examples: ["figdriver browser stop"],
        run: (_, { say }) => runBrowserStop(say),
      },
      screenshot: {
        kind: "leaf",
        args: `<out.png> ${FILE} [--wait] [--json]`,
        most: 1,
        flags: ["file", "wait", "json"],
        summary: "Capture the visible Figma browser tab window as a PNG",
        details:
          "Brings the matched Figma tab to the front and captures a PNG screenshot of the browser window (works even on view-only files where the Plugin API is unavailable). To export Figma layers, use `figdriver export`.",
        examples: ["figdriver browser screenshot out/tab.png"],
        run: ([out], { flags, say }) => runBrowserScreenshot(out, flags, say),
      },
    },
  },
  doctor: {
    kind: "leaf",
    args: `${FILE} [--wait] [--json]`,
    most: 0,
    flags: ["file", "wait", "json"],
    summary: "Check browser connection, file edit access, capabilities, and active users",
    details:
      "Verifies the debugging browser, matched Figma file, editor capabilities (Design, FigJam, Slides, Dev Mode), page count, other active users in the file, and whether a figdriver write is currently running.",
    examples: ["figdriver doctor --json"],
    run: (_, { flags, say }) => runDoctor(VERSION, flags, say),
  },
  find: {
    kind: "leaf",
    args: `(--name <text> | --type <TYPE[,TYPE]> | --text <text> | --component <name>)... [--page <name|id> | --all-pages | --under <layer>] [--limit 50] ${FILE} [--wait] [--json]`,
    most: 0,
    flags: ["name", "type", "text", "component", "page", "all-pages", "under", "limit", "file", "wait", "json"],
    summary: "Search layers compactly by name, type, text, or component",
    details:
      "Lists matching layers one per line with id, type, path, main component, instance property keys (such as Label#1:23), and text content. " +
      "--name, --text (text, sticky, and shape content), and --component match case-insensitively by substring; --type matches exact Figma node types (comma-separated). " +
      "--component matches INSTANCE nodes by their main component or set name, never COMPONENT or COMPONENT_SET definitions (find those with --type COMPONENT,COMPONENT_SET --name). " +
      "Searches the current page by default, or scope with --page, --all-pages, or --under <layer>. " +
      "When --text finds nothing but layer names match, or the reverse, a warning gives the command that finds them. Prefer `find` over `inspect --page` on large pages.",
    examples: [
      "figdriver find --type INSTANCE --component Button --all-pages",
      'figdriver find --page "Pricing" --type TEXT,INSTANCE',
      "figdriver find --under 1:23 --name Summary",
    ],
    run: (_, { flags, say }) => runFind(flags, say),
  },
  inspect: {
    kind: "leaf",
    args: `[--node <layer>... | --page <name|id> | --selection] [--depth 3] [--include <sections>] [--expand-instances | (--compact | --budget-kib n) [--offset n]] ${FILE} [--wait] [--json]`,
    most: 0,
    repeatable: ["node"],
    flags: [
      "node",
      "page",
      "selection",
      "depth",
      "include",
      "expand-instances",
      "compact",
      "budget-kib",
      "offset",
      "file",
      "wait",
      "json",
    ],
    summary: "Read inventory or layers (use --compact)",
    details:
      "With no flags, list pages, variables, styles and components. Layer flags without a target read the current page. Use find --text to locate a label.\n" +
      "For unfamiliar trees start with --compact (48 KiB) or --budget-kib 4. The budget takes 1–48 KiB, implies --compact and applies to result before the JSON envelope. Compact mode expands the first instance per component, uses a shared styles table and preserves textOverrides and styleDiffs. Large trees return layout-only or a section-plan. Follow section IDs or repeat the query with --offset <nextOffset>.\n" +
      "Raw trees default to depth 3. Compact trees default to 64. Raw --json has no size limit. Terminal dumps over 16 KB show a summary. Use --expand-instances for every instance. --include accepts prototype, handoff, variables, text-runs, grids, vectors or all (comma-separated).",
    examples: [
      "figdriver inspect --node 1:23 --compact --json",
      "figdriver inspect --budget-kib 4 --json",
      'figdriver inspect --node "Checkout / Summary" --budget-kib 4 --json',
      "figdriver inspect --json",
      "figdriver inspect --node 1:23 --include prototype,handoff --expand-instances",
    ],
    run: (_, { flags, say }) => runInspect(flags, say),
  },
  tokens: {
    kind: "group",
    summary: "Export or import Figma variables as CSS, Tailwind @theme, or W3C DTCG JSON",
    details: "Sync Figma variable collections to and from CSS custom properties, Tailwind v4 @theme, or W3C DTCG JSON.",
    subcommands: {
      export: {
        kind: "leaf",
        args: `<out-file> [--format css|tailwind|dtcg] [--collection <name|id>] [--strict] ${FILE} [--wait] [--json]`,
        most: 1,
        flags: ["format", "collection", "strict", "file", "wait", "json"],
        summary: "Write color and number variables to CSS, Tailwind @theme, or DTCG JSON",
        details:
          "Exports variable collections as CSS custom properties (:root / [data-theme]), Tailwind v4 @theme, or W3C DTCG JSON (default for .json files). " +
          "Resolves aliases by variable id and honors WEB codeSyntax. --collection limits to one collection; --strict fails if any variable is skipped or collides.",
        examples: [
          "figdriver tokens export tokens.css",
          "figdriver tokens export tokens.css --collection Brand --strict",
          "figdriver tokens export tokens.json --format dtcg --collection Brand",
        ],
        run: ([path], { flags, say }) => runTokensExport(path, flags, say),
      },
      import: {
        kind: "leaf",
        args: `<in-file> [--format css|dtcg] [--collection <name>] [--dry-run] ${FILE} [--wait] [--json]`,
        most: 1,
        flags: ["format", "collection", "dry-run", "file", "wait", "json"],
        summary: "Upsert CSS or W3C DTCG tokens into a Figma variable collection",
        details:
          "Reads CSS (:root/@theme/[data-theme]) or W3C DTCG JSON and upserts variables, modes, and aliases into --collection (default: the file's sole collection, or Tokens). " +
          "Pass --dry-run to preview creates/updates without writing.",
        writes: "Writes to Figma unless --dry-run is set (requires --file or FIGDRIVER_FILE).",
        examples: [
          "figdriver tokens import tokens.css --collection Brand --dry-run",
          "figdriver tokens import tokens.json --collection Brand --file <key>",
        ],
        run: ([path], { flags, say }) => runTokensImport(path, flags, say),
      },
    },
  },
  snapshot: {
    kind: "leaf",
    args: `<path> [--node <layer> | --page <name|id>] ${FILE} [--wait] [--json]`,
    most: 1,
    flags: ["node", "page", "file", "wait", "json"],
    summary: "Save a structural baseline of the current page or a subtree",
    details:
      "Saves the current page or chosen subtree to a new file for diff or verify. Keep it private. It contains design data and cannot restore the file.",
    examples: ["figdriver snapshot before.json", "figdriver snapshot card.json --node 1:23"],
    run: ([path], { flags, say }) => runSnapshot(path, flags, say),
  },
  diff: {
    kind: "leaf",
    args: `<path> [--limit 50] ${FILE} [--wait] [--json]`,
    most: 1,
    flags: ["limit", "file", "wait", "json"],
    summary: "List changed layers and fields since a snapshot",
    details:
      "Reports added, removed, reordered and edited layers. Differences exit 0. Use verify to enforce expectations. --limit affects only the listing.",
    examples: ["figdriver diff before.json --json"],
    run: ([path], { flags, say }) => runComparison("diff", path, flags, say),
  },
  verify: {
    kind: "leaf",
    args: `<path> [--only <id>...] [--stable-layout] [--limit 50] ${FILE} [--wait] [--json]`,
    most: 1,
    repeatable: ["only"],
    flags: ["only", "stable-layout", "limit", "file", "wait", "json"],
    summary: "Fail on unexpected or missing changes since a snapshot",
    details:
      "Expects no changes by default. Repeat --only for each subtree that must change and remain present. All other inspected layers must stay unchanged. Quote the target from edit --json. --stable-layout rejects layout and structural changes anywhere in scope. --limit affects only the listing.",
    examples: ["figdriver verify before.json --only 1:23 --only 1:45 --stable-layout"],
    run: ([path], { flags, say }) => runComparison("verify", path, flags, say),
  },
  edit: {
    kind: "group",
    summary: "Edit text, instance properties or a solid fill with optional preview",
    details:
      "Preview with --dry-run. Writes require FIGDRIVER_FILE or --file. Add --verify for a full-page check after writing. Use eval for custom edits.",
    subcommands: {
      batch: {
        kind: "leaf",
        args: `(<file.json> | -) ${EDIT_OPTIONS}`,
        most: 1,
        flags: EDIT_FLAGS,
        summary: "Change several exact labels in a single undo step",
        details:
          "Read a JSON file or pass - for stdin. An edit with node resolves independently of under. It changes that layer if its text equals expect. Every other expect must match one label under the batch's under. Use distinct labels. All targets are checked before writes. Partial writes are possible on failure." +
          EDIT_HELP,
        writes: EDIT_WRITE,
        inputExample: {
          under: "Checkout",
          edits: [
            { type: "text", expect: "Join", value: "Sign up" },
            { type: "text", expect: "Buy", value: "Order" },
          ],
        },
        examples: [
          "figdriver edit batch edits.json --dry-run",
          "figdriver edit batch - --verify --out review --json < edits.json",
          "figdriver edit batch edits.json --verify --out review --json",
        ],
        run: ([path], { flags, say }) => runEdit("batch", flags, say, path),
      },
      text: {
        kind: "leaf",
        args: `(--node <layer> | --selection | --under <layer>) --value <text> [--replace <substring>] [--expect <current-text>] ${EDIT_OPTIONS}`,
        most: 0,
        flags: ["node", "selection", "under", "value", "replace", "expect", ...EDIT_FLAGS],
        summary: "Replace text or a unique substring, respecting instance bindings",
        details:
          "--expect checks the full text. With --node, if the text already reads the requested result, nothing is written and outcome is unchanged. With --under, exactly one label must match --expect, or contain --replace when --expect is omitted. If the resulting label still contains --replace, pass --expect. Use the original id and --expect for retries. --replace changes a unique substring. Replacements must stay within one text style. Bound labels update the owning instance. --out exports the --under root, or the edited target and for a batch the layer holding all its targets." +
          EDIT_HELP,
        writes: EDIT_WRITE,
        examples: [
          'figdriver edit text --under "Checkout" --expect "Join" --value "Join now" --verify --out review --json',
          'figdriver edit text --node 1:23 --expect "Buy" --value "Buy now"',
          "figdriver edit text --selection --replace Monthly --value Annual --dry-run",
        ],
        run: (_, { flags, say }) => runEdit("text", flags, say),
      },
      props: {
        kind: "leaf",
        args: `(--node <layer> | --selection) --set <name=value>... ${EDIT_OPTIONS}`,
        most: 0,
        repeatable: ["set"],
        flags: ["node", "selection", "set", ...EDIT_FLAGS],
        summary: "Set text, boolean or variant properties on one instance",
        details:
          "Repeat --set for multiple properties. Use a unique name or the exact Name#id from find. Booleans take true or false. Use eval for swaps and slots. --verify refuses variant switches." +
          EDIT_HELP,
        writes: EDIT_WRITE,
        examples: ["figdriver edit props --node 1:23 --set 'Price=$59' --set 'Popular=true'"],
        run: (_, { flags, say }) => runEdit("props", flags, say),
      },
      fill: {
        kind: "leaf",
        args: `(--node <layer> | --selection) --color <hex> ${EDIT_OPTIONS}`,
        most: 0,
        flags: ["node", "selection", "color", ...EDIT_FLAGS],
        summary: "Recolor a single unbound solid fill, keeping its opacity",
        details:
          "Quote the six-digit hex color. Styled, variable-bound, mixed and multiple fills are refused." + EDIT_HELP,
        writes: EDIT_WRITE,
        examples: ['figdriver edit fill --selection --color "#635bff" --dry-run'],
        run: (_, { flags, say }) => runEdit("fill", flags, say),
      },
    },
  },
  eval: {
    kind: "leaf",
    args: `(<file.js|ts | -> | -e '<code>') [--bundle] [--read-only] [--page <name|id>] [--timeout 600] ${FILE} [--wait] [--json]`,
    most: 1,
    flags: ["expression", "bundle", "read-only", "wait", "timeout", "file", "page", "json"],
    summary: "Run Plugin API JS/TS scripts with global `fd` helpers",
    details: [
      "Runs Plugin API code in the matched Figma file (file path, `-` for stdin, or `-e '<code>'`).",
      "Plain JS runs in an isolated async scope (top-level await, return, and trailing expressions work). .ts files and --bundle modules bundle local imports, call `export default` if it is a function, and map errors back to .ts lines.",
      "--read-only (-r) skips the write lock and --file requirement for read-only queries (it does not sandbox mutations).",
      "",
      "Global `fd` helpers. Every node or variable argument accepts a live object or its id string:",
      "  fd.page                                          Target PageNode (--page or current page)",
      "  await fd.find(root | null, pred)                 Safe recursive search (skips leaves; null = fd.page)",
      "  await fd.mainOf(inst)                            Async main component lookup (no deprecation warning)",
      "  await fd.replaceText(text, next, opts?)          Loads range fonts; { replace: 'old' | /re/ } or { range: [s, e] } preserves mixed spans",
      "  await fd.setProps(inst, props)                   Calls setProperties(props) using exact #id keys from `find`",
      "  await fd.setSlot(inst, slotName, fn | null)      Clears and populates a SLOT child (null resets)",
      "  await fd.placeInstance(comp, parent, opts?)      Appends instance before applying { index, fillX, fillY, props }",
      "  await fd.bindColor(node, varId, opts?)           Binds opaque solid fill/stroke variable ({ field, index, force })",
    ].join("\n"),
    writes: "Writes to Figma unless --read-only (-r) is set (requires --file or FIGDRIVER_FILE).",
    examples: [
      `figdriver eval -e 'await fd.replaceText("1:23", "Annual", { replace: "Monthly" })'`,
      `figdriver eval -e 'await fd.setProps("1:40", { "Price#1:3": "$49", "Popular Badge#1:4": true })'`,
      "figdriver eval ./script.ts --page Pricing",
    ],
    run: ([path], { flags, say }) => runEval(path, flags, say),
  },
  export: {
    kind: "leaf",
    args: `<out-file> <layer> | <out-dir> (--node <layer>... | --selection | --page <name|id> | --screens) [--format png|svg|pdf|jpg] [--bounds render|layout] [--scale 1] [--images] ${FILE} [--wait] [--json]`,
    most: 2,
    repeatable: ["node"],
    flags: ["node", "selection", "page", "screens", "format", "bounds", "scale", "images", "file", "wait", "json"],
    summary: "Export rendered nodes/screens (PNG/SVG/PDF/JPG) or original image fills",
    details:
      "Exports one node to <out-file>, or exports multiple --node ids, the current --selection, every top-level/section frame of --page (or slides of a Slides file), or figdriver-built --screens into <out-dir>. " +
      "--format (or <out-file>'s extension) selects png, svg, pdf, or jpg. --bounds layout clips to the node's layout box, excluding shadows that paint past it; default is render. --scale applies to png and jpg only. " +
      "Pass --images with <out-dir> and a node id, --node, --selection, or --page to extract the original uploaded bytes behind every IMAGE fill in those subtrees (sniffed as png/jpg/gif/webp/bin and deduplicated by SHA-1).",
    examples: [
      "figdriver export out/card.svg 1:23 --bounds layout",
      'figdriver export out/screens --page "Cover" --format png --scale 2',
      "figdriver export out/selected --selection",
      "figdriver export out/assets 1:23 --images --json",
    ],
    run: ([out, id], { flags, say }) => runExport(out, id, flags, say),
  },
  parity: {
    kind: "leaf",
    args: `<node-id> <reference.png> [--out out/parity] [--bounds layout|render] [--max-mismatch <pct>] [--max-local-mismatch <pct>] ${FILE} [--wait] [--json]`,
    most: 2,
    flags: ["out", "bounds", "max-mismatch", "max-local-mismatch", "file", "wait", "json"],
    summary: "Visually diff one Figma node against a reference PNG",
    details:
      "Exports <node-id> (at layout bounds by default) and diffs it against <reference.png>, writing a side-by-side triptych into --out. " +
      "Exits 1 above --max-mismatch percent overall or --max-local-mismatch percent in any 32×32 window (smaller for small images). JSON mismatch values are fractions (0.02 means 2%). To diff a web-to-Figma rebuild directory, use `figdriver import parity <dir>`.",
    examples: ["figdriver parity 1:23 ref/expected.png --out out/parity --max-mismatch 2"],
    run: ([nodeId, reference], { flags, say }) => runNodeParityCommand(nodeId, reference, flags, say),
  },
  audit: {
    kind: "leaf",
    args: `[--page <name|id>] [--ruleset authored|run] ${FILE} [--wait] [--json]`,
    most: 0,
    flags: ["page", "ruleset", "file", "wait", "json"],
    summary: "Audit a page's layers for text styles, variable-bound colors, and layout issues",
    details:
      "Audits every layer on --page (or the file's current page) using the `authored` ruleset by default (no auto-layout demands, library instances allowed, any local color variable counts as a token). " +
      "Pass --ruleset run for strict figdriver build rules, or use `figdriver import audit` to audit web-to-Figma builds.",
    examples: ['figdriver audit --page "Cover"'],
    run: (_, { flags, say }) => runAuditPage(flags, say),
  },
  import: {
    kind: "group",
    summary: "Web-to-Figma rebuild pipeline (capture, outline, preview, run, audit, parity, plugin)",
    details:
      "Capture a web page or Figma Make embed, inspect its DOM outline, preview its components, rebuild it into Figma, and verify parity.",
    subcommands: {
      capture: {
        kind: "leaf",
        args: `<dir> [url | file.html[#hash]] [--root <selector>] [--viewport 1440x900[,390x844...]] [--embed <node-id>] ${FILE} [--json]`,
        most: 2,
        flags: ["root", "viewport", "embed", "file", "json"],
        summary: "Capture a URL, HTML file, or Figma Make embed into <dir>/snapshot.json",
        details:
          "Renders a URL or local HTML file into <dir>/snapshot.json, assets, <dir>/ref/page.png, and a starter <dir>/index.ts. Runs headless when no debugging browser is up. " +
          "Comma-separated --viewport sizes write the first to <dir> and extras to <dir>/<w>x<h>/. Omit the source to capture a Figma Make embed (--embed selects one CODE_INSTANCE). " +
          "--root captures one element of the page, named by a CSS selector or as `import outline` prints it, with a reference image cropped to it. The starter spec makes components of the repeated elements that can be instances.",
        examples: [
          "figdriver import capture ./landing https://example.com",
          "figdriver import capture ./dashboard https://example.com/app --root 'main .dashboard'",
          "figdriver import capture ./landing ./page.html --viewport 1440x900,390x844",
        ],
        run: ([dir, source], { flags, say }) => runImportCapture(dir, source, flags, say),
      },
      outline: {
        kind: "leaf",
        args: "<dir> [--depth n]",
        most: 1,
        flags: ["depth"],
        summary: "Print a captured page's tag/class tree, tokens, and icons footer",
        details:
          "Prints the captured snapshot in <dir>/snapshot.json as a compact tree of tags, classes, tokens, and distinct icon SVG fragments to write spec match rules against. Use text= for component text property names. Omit --depth to sample repeated content.",
        examples: ["figdriver import outline ./landing --depth 4"],
        run: async ([dir], { flags, say }) => runImportOutline(dir, flags, say),
      },
      preview: {
        kind: "leaf",
        args: "<dir> [--json]",
        most: 1,
        flags: ["json"],
        summary: "Check a spec's components, variants and default labels without Figma",
        details:
          "Applies <dir>/index.ts to the captured page in a blank browser tab and lists each component's variants, instance counts and default text, the elements that cannot be instances and why, and repeated groups that no rule matches. Exits 1 when the spec would make `import run` leave the build on a draft page, such as when a rule matches an element that cannot be an instance.",
        examples: ["figdriver import preview ./dashboard --json"],
        run: ([dir], { say }) => runImportPreview(dir, say),
      },
      run: {
        kind: "leaf",
        args: `<dir> --file <url|key> [--page <name|id>] [--force] [--wait] [--timeout 900] [--json]`,
        most: 1,
        flags: ["file", "page", "force", "wait", "timeout", "json"],
        summary: "Build a design spec in Figma, audit it, and export its screens",
        details:
          "Stages and builds <dir>/index.ts on --page (created if missing) or the current page, audits the output, and exports screens to <dir>/out/screens/. " +
          "Replaces prior output of the same spec name only when clean, unedited, and every external reference migrates unambiguously; otherwise keeps the build on a draft page and exits 1. --force replaces edited or in-use output, never builds with audit/fallback problems.",
        writes: "Writes to Figma (requires --file or FIGDRIVER_FILE).",
        examples: ['figdriver import run ./landing --page "Landing"'],
        run: ([typed], { flags, say }) => runDesign(typed, flags, say),
      },
      audit: {
        kind: "leaf",
        args: `[dir] [--ruleset run|authored] ${FILE} [--wait] [--json]`,
        most: 1,
        flags: ["ruleset", "file", "wait", "json"],
        summary: "Audit figdriver-built output (every page, or one design folder/draft)",
        details:
          "Checks what figdriver built on every page of the file, or the named design folder (including its draft page when the last run kept one): auto layout, text styles, instances, and variable-bound colors.",
        examples: ["figdriver import audit ./landing"],
        run: ([dir], { flags, say }) => runImportAudit(dir, flags, say),
      },
      parity: {
        kind: "leaf",
        args: `<dir> [--max-mismatch <pct>] [--max-local-mismatch <pct>] ${FILE} [--wait] [--json]`,
        most: 1,
        flags: ["max-mismatch", "max-local-mismatch", "file", "wait", "json"],
        summary: "Diff every rebuilt section of <dir> against <dir>/ref/page.png",
        details:
          "Exports each rebuilt section at layout bounds, composites transparent areas over its ancestor backdrop, writes triptychs to <dir>/out/parity/, and exits 1 if any section exceeds --max-mismatch percent overall or --max-local-mismatch percent in any 32×32 window. JSON mismatch values are fractions (0.02 means 2%).",
        examples: ["figdriver import parity ./landing --max-mismatch 2"],
        run: ([dir], { flags, say }) => runImportParityCommand(dir, flags, say),
      },
      plugin: {
        kind: "leaf",
        args: "<dir> [--json]",
        most: 1,
        flags: ["json"],
        summary: "Bundle <dir> to an offline script and Figma development plugin",
        details: "Bundles <dir>/index.ts to <dir>/out/<folder>.js and <dir>/out/plugin/ without executing it locally.",
        examples: ["figdriver import plugin ./landing"],
        run: ([typed], { say }) => runImportPlugin(typed, say),
      },
    },
  },
} satisfies Record<string, CommandEntry>;

const HIDDEN = {
  tree: {
    kind: "leaf",
    args: `${FILE} [--wait]`,
    most: 0,
    flags: ["file", "wait"],
    summary: "Print figdriver-built output as stable JSON for engine diffing",
    details: "Internal engine-pinning helper used by scripts/pin.ts.",
    run: (_, { flags, say }) => runTree(flags, say),
  },
} satisfies Record<string, LeafCommand>;

const ENTRIES = new Map<string, CommandEntry>([...Object.entries(COMMANDS), ...Object.entries(HIDDEN)]);

function resolveCommand([top = "", sub = ""]: readonly string[]) {
  const entry = ENTRIES.get(top);

  if (entry?.kind !== "group") return { name: top, leaf: entry };
  const leaf = new Map(Object.entries(entry.subcommands)).get(sub);

  return { name: leaf ? `${top} ${sub}` : top, group: entry, leaf };
}

const ROOT_SECTIONS: readonly (readonly [string, readonly (keyof typeof COMMANDS)[]])[] = [
  ["Connect", ["browser", "doctor", "schema"]],
  ["Read & Tokens", ["find", "inspect", "tokens"]],
  ["Edit & Verify", ["edit", "snapshot", "diff", "verify", "eval", "export", "parity", "audit"]],
  ["Web-to-Figma", ["import"]],
];

function formatLeaf(fullName: string, leaf: LeafCommand) {
  const lines = [`Usage: figdriver ${fullName}${leaf.args ? ` ${leaf.args}` : ""}`, "", leaf.details];

  if (leaf.inputExample) lines.push("", JSON.stringify(leaf.inputExample, null, 2));

  if (leaf.writes) lines.push("", leaf.writes);

  if (leaf.examples?.length) {
    lines.push("", "Examples:", ...leaf.examples.map((ex) => `  ${ex}`));
  }

  return lines.join("\n");
}

function formatGroup(name: string, group: GroupCommand) {
  const subs = Object.entries(group.subcommands);
  const pad = Math.max(...subs.map(([k]) => k.length)) + 2;

  return [
    `Usage: figdriver ${name} <subcommand> [options]`,
    "",
    group.details,
    "",
    "Subcommands:",
    ...subs.map(([sub, leaf]) => `  ${sub.padEnd(pad)}${leaf.summary}`),
    "",
    `Run \`figdriver ${name} <subcommand> --help\` for flags and examples.`,
  ].join("\n");
}

export function usage(path: readonly string[] = []): string {
  const { name, group, leaf } = resolveCommand(path);

  if (leaf) return formatLeaf(name, leaf);

  if (group) return formatGroup(name, group);

  const pad = Math.max(...Object.keys(COMMANDS).map((k) => k.length)) + 2;

  const sections = ROOT_SECTIONS.flatMap(([title, names]) => [
    title,
    ...names.map((n) => `  ${n.padEnd(pad)}${COMMANDS[n].summary}`),
    "",
  ]);

  return [
    `figdriver ${VERSION}. Usage: figdriver <command> [options] | --version (-v) | --help (-h)`,
    "Run `figdriver <command> --help` for flags, defaults, and examples.",
    "",
    ...sections,
    "Global flags (where supported): --file <url|key> (or FIGDRIVER_FILE), --wait, --json.",
    "Write commands (`eval` without --read-only, `edit` or `tokens import` without --dry-run, `import run`) require --file or FIGDRIVER_FILE.",
    "Only --node on inspect/export, --set on edit props and --only on verify take repeated values.",
    'A <layer> is an id (1:23), a layer link from this file, or a name path like "Settings / Team".',
    "Environment: FIGDRIVER_FILE, CDP_PORT (default 9333), FIGDRIVER_BROWSER (Chromium path or 'playwright').",
    `--json prints one JSON object on stdout (typed in ${resolve(import.meta.dirname, "../cli/result.ts")}) and sends logs to stderr. Exit 0 means ok: true.`,
  ].join("\n");
}

const emit = process.stdout.write.bind(process.stdout);

function fail(command: string, message: string, details: Problem["details"] = { code: "INVALID_ARGUMENT" }) {
  const code = details.code ?? "COMMAND_FAILED";
  const known = resolveCommand(command.split(" ")).leaf;

  const next =
    details.next ??
    (code === "INVALID_ARGUMENT" ? (known ? `figdriver ${command} --help` : "figdriver --help") : undefined);

  const applied = details.applied === undefined && command.split(" ")[0] === "edit" ? false : details.applied;

  if (process.argv.includes("--json") || command === "schema")
    emit(
      `${JSON.stringify({ ...details, command, ok: false, error: message, code, next, applied } satisfies ErrorResult)}\n`,
    );
  else console.error(`error: ${message}`);
  process.exitCode = 1;
}

function parse() {
  try {
    return parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      tokens: true,
      options: OPTIONS,
    });
  } catch (e) {
    const args = process.argv.slice(2);
    const valued = new Set(Object.entries(OPTIONS).flatMap(([key, o]) => (o.type === "string" ? [`--${key}`] : [])));
    const { name } = resolveCommand(args.filter((a, i) => !a.startsWith("-") && !valued.has(args[i - 1])));

    fail(name, `${messageOf(e)}. Run \`figdriver ${name ? `${name} ` : ""}--help\`.`);
  }
}

async function main() {
  const parsed = parse();

  if (!parsed) return;
  const { values, positionals, tokens } = parsed;
  const [name, ...rest] = positionals;

  if (values.json) process.on("uncaughtException", (e) => fail(resolveCommand(positionals).name, e.message, {}));

  if (values.help && values.json)
    return fail(resolveCommand(positionals).name, "--help prints text for people. Run it without --json.");

  if (values.version && !name) {
    if (values.json)
      emit(
        `${JSON.stringify({ command: "version", ok: true, version: VERSION, warnings: [], files: [] } satisfies VersionResult)}\n`,
      );
    else console.log(VERSION);

    return;
  }

  if (!name) {
    if (values.json) return fail("", "Name a command. Run `figdriver --help`.");
    console.log(usage());

    return;
  }

  const { name: fullName, group, leaf } = resolveCommand(positionals);
  const [sub] = rest;

  if (values.help || (group && !sub && !values.json)) {
    console.log(usage(positionals));

    return;
  }

  if (!leaf) {
    if (!group) return fail(name, `Unknown command "${name}". Commands: ${Object.keys(COMMANDS).join(", ")}.`);
    const subs = Object.keys(group.subcommands).join(", ");

    return fail(
      name,
      sub ? `Unknown subcommand "${name} ${sub}". Subcommands: ${subs}.` : `Choose a ${name} subcommand: ${subs}.`,
    );
  }

  const args = group ? rest.slice(1) : rest;

  const stray = Object.keys(values).find((flag) => !leaf.flags.some((f) => f === flag));

  if (stray) return fail(fullName, `${fullName} takes no --${stray}. Run \`figdriver ${fullName} --help\`.`);

  const seen = new Set<string>();

  for (const token of tokens) {
    if (token.kind !== "option" || token.value === undefined || leaf.repeatable?.some((flag) => flag === token.name))
      continue;

    if (seen.has(token.name)) return fail(fullName, `Pass exactly one --${token.name} value to ${fullName}.`);
    seen.add(token.name);
  }

  if (args.length > leaf.most) {
    return fail(
      fullName,
      `${fullName} takes ${leaf.most ? `at most ${leaf.most} argument${leaf.most > 1 ? "s" : ""}` : "no arguments"}, and got ${args.length}: ${args.map((a) => JSON.stringify(a)).join(" ")}. Run \`figdriver ${fullName} --help\`.`,
    );
  }

  for (const [flag, [form, valid]] of VALUES) {
    const value = values[flag];

    if (value !== undefined && !valid(value)) return fail(fullName, `--${flag} takes ${form}, not "${value}".`);
  }

  if (values["budget-kib"] !== undefined) values.compact = true;

  const say = (line: string) => {
    if (values.json) console.error(line);
    else emit(line + "\n");
  };

  try {
    const result = await leaf.run(args, { flags: values, say });

    if (result && (values.json || result.command === "schema"))
      emit(`${JSON.stringify(result, null, values.compact ? undefined : 2)}\n`);

    if (result && !result.ok) process.exitCode = 1;
  } catch (e) {
    if (!(e instanceof Problem) && !values.json) throw e;

    return fail(fullName, messageOf(e), e instanceof Problem ? e.details : {});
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
