import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { PNG } from "pngjs";
import type { BuiltDesign, InspectResult } from "../../cli/result";
import type { Layer } from "../../src/core/protocol";
import { textOf, walk, type Box, type Snapshot } from "../../src/core/snapshot";

const [, , mode = "baseline", path] = Bun.argv;

if (!["baseline", "capture", "import", "edit"].includes(mode) || (mode === "baseline" ? !!path : !path)) {
  console.error("Usage: bun run trials [capture|import|edit <design-dir>]");
  process.exit(1);
}

const temp = mkdtempSync(join(tmpdir(), "figdriver-trials-"));
const dir = path ? resolve(path) : temp;
const checks: { name: string; ok: boolean }[] = [];
const start = performance.now();
const cli = (...args: string[]) => Bun.$`bun cli/main.ts ${args} --json`.quiet();

function check(name: string, ok: boolean) {
  checks.push({ name, ok });
}

const labels = ["Get started", "Start trial", "Contact sales"];

function checkButtons(name: string, png: PNG, boxes: Box[]) {
  check(`${name} has three buttons`, boxes.length === labels.length);

  for (const [i, [x, y, w, h]] of boxes.entries()) {
    let ink = 0;
    let background = 0;

    for (let row = Math.round(y + 4); row < y + h - 4; row++) {
      for (let col = Math.round(x + 10); col < x + w - 10; col++) {
        if (row >= png.height || col >= png.width) continue;
        const r = png.data[4 * (row * png.width + col)];

        if (r > 220) ink++;

        if (r < 90) background++;
      }
    }

    check(`${name} renders ${labels[i]}`, ink > 30 && background > (w * h) / 2);
  }
}

function capture(folder: string, width: number, height: number) {
  const snapshot: Snapshot = JSON.parse(readFileSync(join(folder, "snapshot.json"), "utf8"));
  const png = PNG.sync.read(readFileSync(join(folder, "ref/page.png")));
  const boxes: Box[] = [];
  const text: string[] = [];
  let mixed = false;
  walk(snapshot.root, (el) => {
    if (el.cls.includes("button")) boxes.push(el.box);

    if (el.kind !== "text") return;
    text.push(textOf(el));

    if (
      el.runs.some((r) => r.text.includes("Monthly") && r.weight === 400) &&
      el.runs.some((r) => r.text.includes("Cancel anytime") && r.weight === 700)
    )
      mixed = true;
  });
  const name = `${width}×${height}`;
  check(
    `${name} viewport and reference`,
    snapshot.viewport[0] === width && snapshot.viewport[1] === height && png.width === width,
  );
  check(`${name} mixed billing text`, mixed);
  check(
    `${name} all CTA labels`,
    labels.every((label) => text.includes(label)),
  );
  check(
    `${name} responsive layout`,
    boxes.length === 3 &&
      boxes.every((b, i) => !i || (width === 390 ? b[1] > boxes[i - 1][1] : b[0] > boxes[i - 1][0])),
  );
  checkButtons(name, png, boxes);

  return boxes;
}

function visibleLayers(root: Layer): Layer[] {
  if (root.visible === false || root.opacity === 0) return [];

  return [root, ...(root.children ?? []).flatMap(visibleLayers)];
}

async function live(boxes: Box[]) {
  const build: BuiltDesign = JSON.parse(readFileSync(join(dir, "out/design.json"), "utf8"));

  if (!process.env.FIGDRIVER_FILE) throw new Error("Set FIGDRIVER_FILE to the trial file.");

  const result: InspectResult = (
    await cli("inspect", "--page", build.page.id, "--expand-instances", "--depth", "20")
  ).json();

  if (result.file.key !== build.file || !Array.isArray(result.result))
    throw new Error("The file does not match this build.");
  const roots = result.result[0].children?.filter((n) => build.nodes.includes(n.id)) ?? [];
  const frames = roots.flatMap((r) => r.children ?? []).filter((n) => n.type === "FRAME" && n.name === "Landing Page");

  if (frames.length !== 1) throw new Error("Expected one Landing Page frame in the build.");
  const screen = frames[0];
  const layers = visibleLayers(screen);
  const cards = layers.filter((n) => n.main?.name === "Plan Card");
  check("three instances of one Plan Card", cards.length === 3 && new Set(cards.map((n) => n.main?.id)).size === 1);
  const prices = ["$9/mo", mode === "edit" ? "$59/mo" : "$29/mo", "Custom"];

  for (const [i, title] of ["Starter", "Pro", "Enterprise"].entries()) {
    const texts = cards[i] ? visibleLayers(cards[i]).flatMap((n) => (n.text ? [n.text] : [])) : [];
    check(`${title} price and label`, texts.join("|") === [title, prices[i], labels[i]].join("|"));
  }

  const price = cards[1] && visibleLayers(cards[1]).find((n) => n.text === prices[1]);
  const key = price?.references?.characters;
  const properties = cards[1]?.properties;

  if (!price || !key || !properties || properties[key] !== price.text)
    throw new Error("The Pro price must be bound to an editable instance text property.");

  const baseline = join(dir, "out/trial-before.json");

  if (mode === "edit") {
    const before = JSON.parse(readFileSync(baseline, "utf8"));
    price.text = "$29/mo";
    properties[key] = price.text;
    check("only the Pro instance price changed in the inspected page", isDeepStrictEqual(result.result, before));
  }

  const png = join(temp, "screen.png");
  await cli("export", png, screen.id, "--bounds", "layout");
  checkButtons("Figma", PNG.sync.read(readFileSync(png)), boxes);

  if (mode === "import" && checks.every((c) => c.ok)) writeFileSync(baseline, JSON.stringify(result.result));
}

try {
  if (mode === "baseline") {
    await cli("import", "capture", dir, join(import.meta.dir, "pricing.html"), "--viewport", "1440x900,390x844");
    await cli("import", "plugin", dir);
  }

  const boxes = capture(dir, 1440, 900);
  capture(join(dir, "390x844"), 390, 844);
  const manifest = JSON.parse(readFileSync(join(dir, "out/plugin/manifest.json"), "utf8"));
  check(
    "bundled Figma plugin",
    manifest.main === "code.js" &&
      manifest.editorType.includes("figma") &&
      readFileSync(join(dir, "out/plugin/code.js")).length > 0,
  );

  if (mode === "import" || mode === "edit") await live(boxes);
} catch (error) {
  check(error instanceof Error ? error.message : String(error), false);
} finally {
  rmSync(temp, { recursive: true, force: true });
}

const failures = checks.filter((c) => !c.ok);

console.log(
  JSON.stringify({
    mode,
    ok: failures.length === 0,
    checks: checks.length,
    failures,
    elapsedMs: Math.round(performance.now() - start),
  }),
);

if (failures.length) process.exitCode = 1;
