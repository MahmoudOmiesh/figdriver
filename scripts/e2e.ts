import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { KEYS, NS } from "../src/figma/owned";

if (!process.env.FIGDRIVER_FILE) {
  console.error("Set FIGDRIVER_FILE to the key in the URL of an empty scratch Figma file. The check empties it.");
  process.exit(1);
}

process.chdir(resolve(import.meta.dir, ".."));

const HOME = "Page 1";
const DRAFT = "Fixture (figdriver draft)";
const temp = join(homedir(), ".cache", `figdriver-e2e-${process.pid}`);
const fixture = join(temp, "fixture");

const FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Fixture</title>
<style>
  :root { --color-bg: #ffffff; --color-surface: #f5f7fb; --color-text: #0f172a; --color-muted: #475569; --color-border: #e2e8f0; --color-primary: #4f46e5; --color-on-primary: #ffffff; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: "Inter", sans-serif; background: var(--color-bg); color: var(--color-text); }
  a { text-decoration: none; color: inherit; }
  .navbar { display: flex; align-items: center; justify-content: space-between; padding: 20px 80px; border-bottom: 1px solid var(--color-border); background: var(--color-bg); }
  .navbar__brand { font-size: 20px; font-weight: 700; }
  .navbar__links { display: flex; gap: 32px; }
  .nav-link { font-size: 15px; font-weight: 500; color: var(--color-muted); }
  .button { display: flex; align-items: center; justify-content: center; padding: 14px 24px; border-radius: 10px; font-size: 16px; font-weight: 600; border: 1px solid var(--color-primary); }
  .button--primary { background: var(--color-primary); color: var(--color-on-primary); }
  .button--ghost { background: var(--color-bg); color: var(--color-primary); }
  .hero { display: flex; flex-direction: column; align-items: center; gap: 24px; padding: 80px; background: var(--color-surface); }
  .hero__title { font-size: 48px; line-height: 56px; font-weight: 700; }
  .hero__actions { display: flex; gap: 16px; }
  .features { display: flex; gap: 24px; padding: 64px 80px; background: var(--color-bg); }
  .feature { display: flex; flex-direction: column; gap: 12px; flex: 1; padding: 24px; border: 1px solid var(--color-border); border-radius: 12px; }
  .feature__icon { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 10px; background: var(--color-surface); color: var(--color-primary); }
  .feature__icon svg { width: 20px; height: 20px; }
  .feature__title { font-size: 18px; line-height: 26px; font-weight: 600; }
</style>
</head>
<body>
  <nav class="navbar">
    <a class="navbar__brand" href="#">Fixture</a>
    <div class="navbar__links">
      <a class="nav-link" href="#features">Features</a>
      <a class="nav-link" href="#pricing">Pricing</a>
    </div>
  </nav>
  <header class="hero">
    <h1 class="hero__title">Ship calmer releases</h1>
    <div class="hero__actions">
      <a class="button button--primary" href="#start">Start trial</a>
      <a class="button button--ghost" href="#demo">Book demo</a>
    </div>
  </header>
  <section class="features" id="features">
    <article class="feature">
      <div class="feature__icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg></div>
      <h3 class="feature__title">Live activity</h3>
    </article>
    <article class="feature">
      <div class="feature__icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></div>
      <h3 class="feature__title">Safe rollouts</h3>
    </article>
  </section>
</body>
</html>
`;

const FIXTURE_SPEC = `import { importDesign, type El, type Match } from "figdriver";
import { images } from "./assets.gen";
import snapshot from "./snapshot.json";

const has =
  (cls: string): Match =>
  (el) =>
    el.cls.includes(cls);

const modifier = (block: string, fallback: string) => (el: El) => {
  const mod = el.cls.find((c) => c.startsWith(\`\${block}--\`))?.slice(block.length + 2);

  return mod ? mod.charAt(0).toUpperCase() + mod.slice(1) : fallback;
};

importDesign({
  name: "Fixture",
  snapshot,
  images,
  font: "Inter",
  sections: [
    { name: "Navbar", match: has("navbar") },
    { name: "Hero", match: has("hero") },
    { name: "Features", match: has("features") },
  ],
  components: [
    { name: "Nav Link", match: has("nav-link"), text: { Label: "Link" } },
    {
      name: "Button",
      match: has("button"),
      variant: { property: "Style", value: modifier("button", "Primary") },
      text: { Label: "Button" },
    },
    { name: "Feature Card", match: has("feature"), text: { Title: "Title" } },
  ],
  icons: { "M22 12h-4l-3 9": "Activity", "M12 22s8-4 8-10": "Shield" },
});
`;

type Result = {
  ok: boolean;
  code?: string;
  error?: string;
  result?: unknown;
  outcome?: string;
  committed?: string[];
  draft?: { id: string } | null;
  writing?: { command: string } | null;
  reason?: string | null;
  output?: string[];
  page?: { name: string; id: string | null };
  built?: { lost: string[] };
  build?: { owner: string };
  sections?: { id: string }[];
  browser?: string;
};

async function figdriver(...args: string[]): Promise<Result> {
  const out = (await Bun.$`bun cli/main.ts ${args} --json`.quiet().nothrow()).stdout.toString();

  return JSON.parse(out);
}

const PRELUDE = `
  const ns = ${JSON.stringify(NS)};
  const owner = (n) => n.getSharedPluginData(ns, ${JSON.stringify(KEYS.owner)});
  const roots = () => figma.currentPage.children.filter((n) => n.type !== "INSTANCE" && owner(n) === "Fixture");
  const free = (n) => { for (let p = n.parent; p; p = p.parent) if (p.type === "INSTANCE") return false; return true; };
  const layers = () => roots().flatMap((r) => r.findAll(free));
  const person = (n) => (n.setSharedPluginData(ns, ${JSON.stringify(KEYS.owner)}, "e2e"), n);
  const node = (id) => figma.getNodeByIdAsync(id);
  const fixtureVariables = async () => {
    const mine = new Set((await figma.variables.getLocalVariableCollectionsAsync()).filter((c) => owner(c) === "Fixture").map((c) => c.id));
    return (await figma.variables.getLocalVariablesAsync()).filter((v) => mine.has(v.variableCollectionId));
  };
  const loadFonts = (t) => Promise.all(t.getRangeAllFontNames(0, t.characters.length).map((f) => figma.loadFontAsync(f)));
`;

async function tab<T>(body: string): Promise<T> {
  const r = await figdriver("eval", "--page", HOME, "-e", `(async () => { ${PRELUDE} ${body} })()`);

  if (!r.ok) throw new Error(r.error);

  // SAFETY: eval prints the JSON the tab code returned as `result`, and T is the type of what `body` returns.
  return r.result as T;
}

type State = { roots: string[]; drafts: string[] };

const state = () =>
  tab<State>(
    `return { roots: roots().map((n) => n.id), drafts: figma.root.children.filter((p) => p.name === "${DRAFT}" && owner(p) === "${DRAFT}" && p.children.length).map((p) => p.id) };`,
  );

const run = (...flags: string[]) => figdriver("import", "run", fixture, "--page", HOME, ...flags);

let failed = 0;

async function check(name: string, test: () => Promise<string | undefined>) {
  const problem = await test().catch((e: Error) => `threw: ${e.message}`);
  console.log(problem ? `✗ ${name}: ${problem}` : `✓ ${name}`);

  if (problem) failed++;
}

const DISOWNED = `
  for (const c of await figma.variables.getLocalVariableCollectionsAsync()) if (!owner(c)) c.remove();
  for (const s of [...(await figma.getLocalTextStylesAsync()), ...(await figma.getLocalEffectStylesAsync()), ...(await figma.getLocalPaintStylesAsync())]) if (!owner(s)) s.remove();`;

type Mark = string | [id: string, value: number];

const holds = (x: Mark, intact: string) => tab<boolean>(`const x = ${JSON.stringify(x)}; ${intact}`).catch(() => false);

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

const CLAIM = `(async () => {
  if (figma.root.getSharedPluginData(${JSON.stringify(NS)}, "e2e") === "scratch") return true;
  await figma.loadAllPagesAsync();
  const styles = [...(await figma.getLocalTextStylesAsync()), ...(await figma.getLocalPaintStylesAsync()), ...(await figma.getLocalEffectStylesAsync()), ...(await figma.getLocalGridStylesAsync())];
  const empty = figma.root.children.length === 1 && !figma.root.children[0].children.length && !styles.length && !(await figma.variables.getLocalVariableCollectionsAsync()).length;
  if (empty) figma.root.setSharedPluginData(${JSON.stringify(NS)}, "e2e", "scratch");
  return empty;
})()`;

async function variant(name: string, edit: (spec: string) => string) {
  const dir = join(temp, name);
  mkdirSync(temp, { recursive: true });
  cpSync(fixture, dir, { recursive: true, filter: (p) => !p.endsWith("/out") && !p.endsWith("/assets.gen.ts") });
  writeFileSync(join(dir, "index.ts"), edit(readFileSync(join(dir, "index.ts"), "utf8")));

  return dir;
}

const named = (name: string) => (spec: string) => spec.replace(`name: "Fixture",`, `name: ${JSON.stringify(name)},`);

const COUNT_PAGES = `globalThis.figdriverHook = (key) => { if (key === "check") globalThis.figdriverPages = figma.root.children.length; };`;

const pages = () =>
  tab<{ most: number; names: string[] }>(
    `return { most: globalThis.figdriverPages, names: figma.root.children.map((p) => p.name) };`,
  );

async function stamp() {
  const entry = join(temp, "stamp.ts");
  mkdirSync(temp, { recursive: true });
  writeFileSync(
    entry,
    `import { outputOf, write } from ${JSON.stringify(resolve("src/figma/owned.ts"))};
import { fingerprintOf } from ${JSON.stringify(resolve("src/figma/review.ts"))};
export default async function () {
  const roots = figma.currentPage.children.filter(outputOf("Fixture"));
  const f = await fingerprintOf(roots, "Fixture");
  roots.forEach((r) => write(r, "fingerprint", f));
};`,
  );
  const r = await figdriver("eval", entry, "--page", HOME);

  if (!r.ok) throw new Error(r.error);
}

async function wipe() {
  const r = await figdriver("eval", "scripts/scratch.ts");

  if (!r.ok) throw new Error(r.error);
}

const EDITS: { name: string; edit: string; intact: string }[] = [
  {
    name: "text",
    edit: `const t = layers().find((n) => n.type === "TEXT"); await loadFonts(t); t.insertCharacters(t.characters.length, "!"); return t.id;`,
    intact: `return (await node(x)).characters.endsWith("!");`,
  },
  {
    name: "corner radius",
    edit: `const n = layers().find((n) => n.type === "FRAME"); n.topLeftRadius = n.topLeftRadius + 7; return [n.id, n.topLeftRadius];`,
    intact: `return (await node(x[0])).topLeftRadius === x[1];`,
  },
  {
    name: "reaction destination",
    edit: `
      const [from, ...rest] = roots().flatMap((r) => r.children).find((n) => n.type === "FRAME").children; const to = rest[rest.length - 1];
      await from.setReactionsAsync([{ trigger: { type: "ON_CLICK" }, actions: [{ type: "NODE", destinationId: to.id, navigation: "SCROLL_TO", transition: null }] }]);
      return [from.id, to.id];`,
    intact: `return (await node(x[0])).reactions[0]?.actions[0]?.destinationId === x[1];`,
  },
  {
    name: "vector path",
    edit: `
      const v = layers().find((n) => n.type === "VECTOR"); const net = v.vectorNetwork;
      await v.setVectorNetworkAsync({ ...net, vertices: net.vertices.map((p, i) => (i ? p : { ...p, x: p.x + 1 })) });
      return [v.id, v.vectorNetwork.vertices[0].x];`,
    intact: `return (await node(x[0])).vectorNetwork.vertices[0].x === x[1];`,
  },
  {
    name: "variable value",
    edit: `const v = (await fixtureVariables()).find((v) => v.resolvedType === "COLOR"); v.setValueForMode(Object.keys(v.valuesByMode)[0], { r: 0.1, g: 0.2, b: 0.3, a: 1 }); return v.id;`,
    intact: `const v = (await fixtureVariables()).find((v) => v.id === x); return !!v && Math.abs(Object.values(v.valuesByMode)[0].g - 0.2) < 0.01;`,
  },
  {
    name: "text style font size",
    edit: `const s = (await figma.getLocalTextStylesAsync()).find((s) => owner(s) === "Fixture"); await figma.loadFontAsync(s.fontName); s.fontSize += 3; return [s.id, s.fontSize];`,
    intact: `return (await figma.getLocalTextStylesAsync()).some((s) => s.id === x[0] && s.fontSize === x[1]);`,
  },
];

const OUTSIDE = `
  const page = figma.createPage(); page.name = "Elsewhere";
  const frame = person(figma.createFrame()); frame.name = "Person's work"; page.appendChild(frame);
  const main = roots().flatMap((r) => r.findAll((n) => n.type === "COMPONENT" && n.parent.type === "COMPONENT_SET"))[0];
  const instance = main.createInstance(); frame.appendChild(instance);
  const color = (await fixtureVariables()).find((v) => v.resolvedType === "COLOR");
  const rect = figma.createRectangle(); frame.appendChild(rect);
  rect.fills = [figma.variables.setBoundVariableForPaint({ type: "SOLID", color: { r: 0, g: 0, b: 0 } }, "color", color)];
  const style = (await figma.getLocalTextStylesAsync()).find((s) => owner(s) === "Fixture");
  await figma.loadFontAsync(style.fontName); await figma.loadFontAsync({ family: "Inter", style: "Regular" });
  const text = figma.createText(); frame.appendChild(text); text.characters = "Mine"; await text.setTextStyleIdAsync(style.id);
  const brand = person(figma.variables.createVariableCollection("Brand"));
  const accent = figma.variables.createVariable("accent", brand, "COLOR");
  accent.setValueForMode(brand.defaultModeId, figma.variables.createVariableAlias(color));
  const paint = person(figma.createPaintStyle()); paint.name = "Brand fill";
  paint.paints = [figma.variables.setBoundVariableForPaint({ type: "SOLID", color: { r: 0, g: 0, b: 0 } }, "color", color)];
  return { instance: instance.id, rect: rect.id, text: text.id, accent: accent.id, paint: paint.id, old: [main.id, color.id, style.id] };
`;

type Outside = { instance: string; rect: string; text: string; accent: string; paint: string; old: string[] };

const pointsAt = (o: Outside) =>
  tab<Record<string, string>>(`
    const o = ${JSON.stringify(o)};
    const variables = new Set((await fixtureVariables()).map((v) => v.id));
    const current = (id, ok) => (!id ? "nothing" : o.old.includes(id) ? "the removed part" : ok ? "ok" : "a part Fixture no longer has");
    const instance = await node(o.instance), rect = await node(o.rect), text = await node(o.text);
    const main = instance && (await instance.getMainComponentAsync());
    const style = text && (await figma.getStyleByIdAsync(text.textStyleId));
    const accent = await figma.variables.getVariableByIdAsync(o.accent);
    const paint = await figma.getStyleByIdAsync(o.paint);
    return {
      "instance on another page": instance ? current(main?.id, main && !main.removed && owner(main) === "Fixture") : "deleted",
      "bound rectangle": rect ? current(rect.fills[0]?.boundVariables?.color?.id, variables.has(rect.fills[0]?.boundVariables?.color?.id)) : "deleted",
      "styled text": text ? current(text.textStyleId, style && owner(style) === "Fixture") : "deleted",
      "aliasing variable in another collection": accent ? current(Object.values(accent.valuesByMode)[0]?.id, variables.has(Object.values(accent.valuesByMode)[0]?.id)) : "deleted",
      "paint style bound to a variable": paint ? current(paint.paints[0]?.boundVariables?.color?.id, variables.has(paint.paints[0]?.boundVariables?.color?.id)) : "deleted",
    };`);

const targetsOf = (o: Outside) =>
  tab<string[]>(`
    const o = ${JSON.stringify(o)};
    const instance = await node(o.instance), rect = await node(o.rect), text = await node(o.text);
    return [(await instance.getMainComponentAsync()).id, rect.fills[0].boundVariables.color.id, text.textStyleId,
      Object.values((await figma.variables.getVariableByIdAsync(o.accent)).valuesByMode)[0].id, (await figma.getStyleByIdAsync(o.paint)).paints[0].boundVariables.color.id];`);

const PROTOTYPE = `
  const screen = roots().flatMap((r) => (r.type === "SECTION" ? r.children : [])).find((n) => n.type === "FRAME");
  const mine = person(figma.createFrame()); mine.name = "Person's prototype"; mine.x = -1000;
  await mine.setReactionsAsync([{ trigger: { type: "ON_CLICK" }, actions: [{ type: "NODE", destinationId: screen.id, navigation: "NAVIGATE", transition: null }] }]);
  // The link made Figma start a flow at the frame, and a page holds one flow per start.
  figma.currentPage.flowStartingPoints = [...figma.currentPage.flowStartingPoints.filter((f) => f.nodeId !== mine.id && f.nodeId !== screen.id), { nodeId: mine.id, name: "Fixture" }, { nodeId: screen.id, name: "Tour" }];
  return { mine: mine.id, screen: screen.id };
`;

type Prototype = { mine: string; screen: string };

const prototypeOf = (p: Prototype) =>
  tab<(string | null)[]>(`
    const mine = await node("${p.mine}");
    const flow = (name) => figma.currentPage.flowStartingPoints.find((f) => f.name === name)?.nodeId ?? null;
    return [mine?.reactions[0]?.actions?.[0]?.destinationId ?? null, flow("Fixture"), flow("Tour")];`);

const isScreen = (id: string | null) =>
  tab<boolean>(
    `const n = ${JSON.stringify(id)} && (await node(${JSON.stringify(id)})); return !!n && n.type === "FRAME" && roots().includes(n.parent);`,
  );

const claimed = await figdriver("eval", "-e", CLAIM);

if (!claimed.ok || !claimed.result) {
  console.log(
    `✗ ${claimed.error ?? `FIGDRIVER_FILE names a file that holds work and that this check did not mark, so it empties nothing. Run it on an empty scratch file.`}`,
  );
  process.exit(1);
}

try {
  mkdirSync(join(temp, "source"), { recursive: true });
  const sourceHtml = join(temp, "source/index.html");
  writeFileSync(sourceHtml, FIXTURE_HTML);
  const captured = await figdriver("import", "capture", fixture, sourceHtml);

  if (!captured.ok) throw new Error(`capturing the e2e fixture failed: ${captured.error}`);
  writeFileSync(join(fixture, "index.ts"), FIXTURE_SPEC);

  await wipe();
  await check("balanced headings, positioned words and overlapping grid items keep their geometry", async () => {
    const dir = join(temp, "typography");
    const html = join(temp, "source/typography.html");
    writeFileSync(
      html,
      `<!doctype html><style>
      body { margin: 0; }
      h1 { font: 48px/56px Arial, sans-serif; width: 365px; text-wrap: balance; margin: 0; position: relative; z-index: 2; }
      div { position: relative; z-index: 1; }
      .grid { display: grid; grid-template: 200px / 320px; width: 320px; height: 200px; position: relative; z-index: 0; }
      .grid article { grid-area: 1/1; width: 320px; height: 200px; }
      .overlay { display: flex; background: blue; }
      span { font: 44px/44px Arial, sans-serif; display: inline-block; padding: 4px; overflow: hidden; }
    </style>
    <header class="hero"><h1>Reliable infrastructure</h1><div><span>Where</span><span>teams</span><span>review</span></div>
      <section class="grid"><article></article><article class="overlay"></article></section></header>`,
    );
    const capture = await figdriver("import", "capture", dir, html);

    if (!capture.ok) return capture.error ?? "capture failed";
    writeFileSync(
      join(dir, "index.ts"),
      `import { importDesign } from "figdriver";
      import snapshot from "./snapshot.json";
      importDesign({ name: "Fixture", snapshot, font: "Inter", images: {}, components: [], sections: [{ name: "Hero", match: el => el.tag === "header" }] });`,
    );
    const built = await figdriver("import", "run", dir, "--page", HOME);

    if (!built.ok) return built.error ?? "typography build failed";

    return tab<string | undefined>(`
      const nodes = layers();
      const texts = nodes.filter(n => n.type === "TEXT");
      const heading = texts.find(n => n.characters === "Reliable infrastructure");
      if (!heading || heading.height !== 112 || heading.width > 365) return "heading wrapped outside its original two lines";
      if (!heading.parent.itemReverseZIndex) return "the lower flow sibling paints over the raised heading";
      const overlay = nodes.find(n => n.name === "Overlay");
      if (!overlay || overlay.height !== 200 || overlay.width !== 320) return "overlapping grid item lost its size";
      const words = texts.filter(n => ["Where", "teams", "review"].includes(n.characters))
        .sort((a, b) => a.absoluteBoundingBox.x - b.absoluteBoundingBox.x);
      if (words.length !== 3 || words.some(n => !n.textStyleId)) return "expected three styled words";
      for (let i = 1; i < words.length; i++) {
        const prev = words[i - 1].absoluteBoundingBox;
        if (words[i].absoluteBoundingBox.x - prev.x - prev.width < 4) return "word spacing collapsed";
      }
    `);
  });
  await wipe();
  const first = await run();

  if (first.outcome !== "replace")
    throw new Error(`the first build of the e2e fixture did not land: ${first.error ?? first.outcome}`);

  await check(
    "a blank name is refused before anything changes, and a person's untagged variables and styles stay",
    async () => {
      const mine = await tab<string[]>(`
      const c = figma.variables.createVariableCollection("Untagged"); figma.variables.createVariable("ink", c, "COLOR");
      const s = figma.createPaintStyle(); s.name = "Untagged"; return [c.id, s.id];`);

      const before = await state();
      const r = await figdriver("import", "run", await variant("blank", named("")), "--page", HOME);
      const after = await state();

      const kept = await tab<boolean>(`
      const ids = ${JSON.stringify(mine)}; const c = (await figma.variables.getLocalVariableCollectionsAsync()).find((c) => c.id === ids[0]);
      const s = (await figma.getLocalPaintStylesAsync()).find((s) => s.id === ids[1]); const kept = !!c && c.variableIds.length === 1 && !!s;
      c?.remove(); s?.remove(); return kept;`);

      if (r.ok || !r.error?.includes("name is blank")) return `it was not refused: ${r.error ?? r.outcome}`;

      if (!kept) return "the untagged variable collection or style is gone";

      if (!same(before.roots, after.roots) || after.drafts.length) return "the page changed";
    },
  );

  await check("clean rerun replaces", async () => {
    const before = await state();
    const r = await run();
    const after = await state();

    if (r.outcome !== "replace") return `outcome ${r.outcome}: ${r.reason ?? r.error}`;

    if (after.roots.length !== before.roots.length || after.roots.some((id) => before.roots.includes(id)))
      return "the output was not rebuilt";

    if (after.drafts.length) return "it left a draft";

    if (r.committed?.at(-1) !== "removed the old output")
      return `it reports ${JSON.stringify(r.committed)} as committed`;
  });

  for (const { name, edit, intact } of EDITS) {
    await check(`${name} edit is refused, drafted, and kept`, async () => {
      const before = await state();
      const x = await tab<Mark>(edit);
      const r = await run();
      const after = await state();
      const kept = await holds(x, intact);

      if (r.outcome !== "refuse-edited") return `outcome ${r.outcome}`;

      if (!same(before.roots, after.roots)) return "the output was replaced";

      if (after.drafts.length !== 1 || after.drafts[0] !== r.draft?.id) return "no draft page holds the new build";

      if (!kept) return "the edit is gone";
      const forced = await run("--force");

      if (forced.outcome !== "replace" || (await holds(x, intact)))
        return `--force did not replace it: ${forced.outcome}`;
    });
  }

  await check("a person's page named like the draft survives", async () => {
    const page = await tab<string>(
      `const p = figma.createPage(); p.name = "${DRAFT}"; const f = person(figma.createFrame()); f.name = "Mine"; p.appendChild(f); return p.id;`,
    );

    await tab(EDITS[0].edit);
    const r = await run();

    const survives = await tab<boolean>(
      `const p = await node("${page}"); return !!p && p.children.some((n) => n.name === "Mine");`,
    );

    await run("--force");

    const still = await tab<boolean>(
      `const p = await node("${page}"); const kept = !!p && p.children.some((n) => n.name === "Mine"); p?.remove(); return kept;`,
    );

    if (r.outcome !== "refuse-edited" || !r.draft || r.draft.id === page)
      return `outcome ${r.outcome}, draft ${r.draft?.id}`;

    if (!survives || !still) return "the person's page or its frame is gone";
  });

  await check("an edited draft is kept and renamed, and the next draft goes on a new page", async () => {
    await tab(EDITS[0].edit);
    const first = await run();
    const draft = first.draft?.id;

    const x = await tab<string>(`
      const t = (await node("${draft}")).findAll((n) => n.type === "TEXT" && free(n))[0]; await loadFonts(t); t.insertCharacters(0, "Mine: "); return t.id;`);

    const second = await run();

    const kept = await tab<{ name: string; owner: string; text: string } | null>(`
      const p = await node("${draft}"); const t = await node("${x}"); return p && t && { name: p.name, owner: owner(p), text: t.characters };`);

    await tab(`(await node("${draft}"))?.remove(); ${DISOWNED}`);
    await run("--force");

    if (first.outcome !== "refuse-edited" || second.outcome !== "refuse-edited")
      return `outcomes ${first.outcome}, ${second.outcome}`;

    if (!kept) return "the edited draft or its text is gone";

    if (!kept.text.startsWith("Mine: ")) return "the draft edit is gone";

    if (kept.name === DRAFT || kept.owner) return `the edited draft is still "${kept.name}", owned by "${kept.owner}"`;

    if (!second.draft || second.draft.id === draft) return "the new build did not go on a new page";
  });

  await check("a draft whose component a person uses elsewhere is kept and renamed, not removed", async () => {
    await tab(EDITS[0].edit);
    const first = await run();
    const draft = first.draft?.id;

    const mine = await tab<{ frame: string; instance: string; main: string }>(`
      const main = (await node("${draft}")).findAll((n) => n.type === "COMPONENT" && n.parent.type === "COMPONENT_SET")[0];
      const frame = person(figma.createFrame()); frame.name = "Uses the draft"; figma.currentPage.appendChild(frame);
      const instance = main.createInstance(); frame.appendChild(instance);
      return { frame: frame.id, instance: instance.id, main: main.id };`);

    const second = await run();

    const kept = await tab<{ page: string | null; main: string | null }>(`
      const p = await node("${draft}"); const main = await (await node("${mine.instance}"))?.getMainComponentAsync();
      return { page: p && !p.removed ? p.name : null, main: main && !main.removed ? main.id : null };`);

    await tab(`(await node("${mine.frame}"))?.remove(); (await node("${draft}"))?.remove(); ${DISOWNED}`);
    await run("--force");

    if (first.outcome !== "refuse-edited" || second.outcome !== "refuse-edited")
      return `outcomes ${first.outcome}, ${second.outcome}`;

    if (kept.page !== "Fixture (edited draft)")
      return `the draft page is ${kept.page ? `named "${kept.page}"` : "gone"}`;

    if (kept.main !== mine.main) return "the person's instance lost its main component";
  });

  await check("a write refuses while another runs in the tab, and doctor shows the one running", async () => {
    await tab(`globalThis.figdriverHook = (key) => key === "check" && new Promise((done) => setTimeout(done, 10000));`);
    const first = run();
    let seen: Result | undefined;

    for (let i = 0; i < 40 && !seen?.writing; i++) seen = await figdriver("doctor");
    const second = await run();
    const other = await figdriver("eval", "-e", "1");
    const done = await first;
    const after = await figdriver("eval", "-e", "1");
    const idle = await figdriver("doctor");

    if (seen?.writing?.command !== "import run")
      return `doctor did not show the run: ${JSON.stringify(seen?.writing ?? seen?.error)}`;

    for (const [what, r] of [
      ["run", second],
      ["eval", other],
    ] as const) {
      if (r.ok || r.code !== "WRITE_BUSY" || !r.error?.includes("still writing"))
        return `expected WRITE_BUSY for a second ${what}, got ${r.code ?? r.outcome}: ${r.error}`;
    }

    if (done.outcome !== "replace") return `the first run ended ${done.outcome ?? done.error}`;

    if (!after.ok || idle.writing !== null) return "the tab was still held after the first run ended";
  });

  await check("an edit made after the build started is refused, drafted, and kept", async () => {
    await tab(
      `globalThis.figdriverHook = async (key) => { if (key === "check") globalThis.figdriverEdited = await (async () => { ${EDITS[0].edit} })(); };`,
    );
    const r = await run();
    const x = await tab<string>("return globalThis.figdriverEdited;");
    const kept = await holds(x, EDITS[0].intact);
    await run("--force");

    if (!x) return "the edit did not run";

    if (r.outcome !== "refuse-edited") return `outcome ${r.outcome}`;

    if (!kept) return "the edit is gone";
  });

  await check("a failed eval reports partial edits before an agent retries", async () => {
    const failed = await figdriver(
      "eval",
      "--page",
      HOME,
      "-e",
      `${PRELUDE}
      person(figma.createFrame()).name = "Partial edit";
      throw new Error("trial failure");`,
    );

    const found = await tab<boolean>(`
      const frame = figma.currentPage.children.find(n => n.name === "Partial edit");
      frame?.remove();
      return !!frame;`);

    if (!found || failed.ok || !failed.error?.includes("trial failure") || !failed.error.includes("doctor --json"))
      return failed.error ?? "no partial-write warning";
  });

  const outside = await tab<Outside>(OUTSIDE);
  const replaced = await run();
  const moved = await pointsAt(outside);

  for (const [what, where] of Object.entries(moved)) {
    await check(`${what} survives a replace and uses the new part`, async () =>
      replaced.outcome !== "replace" ? `outcome ${replaced.outcome}` : where === "ok" ? undefined : `it uses ${where}`,
    );
  }

  const prototype = await tab<Prototype>(PROTOTYPE);
  const linked = await run();
  const [link, ownFlow, tour] = await prototypeOf(prototype);
  await check("a person's prototype link to a screen survives a replace and leads to the new screen", async () =>
    linked.outcome !== "replace"
      ? `outcome ${linked.outcome}`
      : link === prototype.screen || !(await isScreen(link))
        ? `it leads to ${link}`
        : undefined,
  );
  await check("a person's flow named like the design survives a replace", async () =>
    ownFlow === prototype.mine ? undefined : `it starts at ${ownFlow}`,
  );
  await check("a person's flow that starts at a screen survives a replace and starts at the new screen", async () =>
    tour === prototype.screen || !(await isScreen(tour)) ? `it starts at ${tour}` : undefined,
  );

  await check(
    "a replace that fails before it removes the old output undoes every change and drafts the build",
    async () => {
      const before = await state();
      const used = await targetsOf(outside);
      const leads = await prototypeOf(prototype);
      await tab(`globalThis.figdriverHook = (key) => { if (key === "remove") throw new Error("failed on purpose"); };`);
      const r = await run();
      const after = await state();
      const now = await targetsOf(outside);

      if (r.outcome !== "failed") return `outcome ${r.outcome}`;

      if (r.committed?.length) return `it reports ${JSON.stringify(r.committed)} as committed`;

      if (!same(before.roots, after.roots)) return "the output changed";

      if (!same(used, now))
        return `a person's layer, variable or style still uses the new build: ${JSON.stringify(used)} became ${JSON.stringify(now)}`;
      const later = await prototypeOf(prototype);

      if (!same(leads.map(String), later.map(String)))
        return `a person's prototype still leads to the new build: ${JSON.stringify(leads)} became ${JSON.stringify(later)}`;

      if (after.drafts.length !== 1 || after.drafts[0] !== r.draft?.id) return "no draft page holds the new build";
    },
  );

  await check("a replace that fails after it moved part of a person's work moves that part back", async () => {
    await run();
    const before = await state();
    const used = await targetsOf(outside);
    await tab(`globalThis.figdriverHook = (key) => { if (key === "moved") throw new Error("failed on purpose"); };`);
    const r = await run();
    const after = await state();
    const now = await targetsOf(outside);

    if (r.outcome !== "failed") return `outcome ${r.outcome}`;

    if (r.committed?.length) return `it reports ${JSON.stringify(r.committed)} as committed`;

    if (!same(before.roots, after.roots)) return "the output changed";

    if (!same(used, now))
      return `a person's layer, variable or style still uses the new build: ${JSON.stringify(used)} became ${JSON.stringify(now)}`;
  });

  await check(
    "a replace that fails after it removed the old output says what stayed and where the new output is, and leaves no empty page",
    async () => {
      await tab(
        `globalThis.figdriverHook = (key) => { if (key === "removed") throw new Error("failed on purpose"); };`,
      );
      const r = await run();
      const after = await state();
      const names = (await pages()).names;
      const next = await run();

      if (r.outcome !== "failed") return `outcome ${r.outcome ?? r.error}`;

      if (r.committed?.at(-1) !== "removed the old output")
        return `it reports ${JSON.stringify(r.committed)} as committed`;

      if (!r.reason?.includes(`The new output is on page "${HOME}"`))
        return `its reason does not say where the new output is: ${r.reason}`;

      if (!same(after.roots, r.output ?? [])) return "the output on the page is not the output the result names";

      if (names.some((n) => n.includes("in progress"))) return `it left its build page: ${names.join(", ")}`;

      if (next.outcome !== "replace") return `the next run did not replace what it left: ${next.outcome}`;
    },
  );

  await check("a reference that cannot move blocks the replace", async () => {
    const style = await tab<string>(`
      const color = (await fixtureVariables()).find((v) => v.resolvedType === "COLOR");
      const s = person(figma.createPaintStyle()); s.name = "Brand gradient";
      s.paints = [{ type: "GRADIENT_LINEAR", gradientTransform: [[1, 0, 0], [0, 1, 0]], gradientStops: [
        { position: 0, color: { r: 0, g: 0, b: 0, a: 1 }, boundVariables: { color: { type: "VARIABLE_ALIAS", id: color.id } } },
        { position: 1, color: { r: 1, g: 1, b: 1, a: 1 } }] }];
      return s.id;`);

    const before = await state();
    const r = await run();
    const after = await state();
    await tab(`(await figma.getStyleByIdAsync("${style}")).remove();`);

    if (r.outcome !== "refuse-in-use") return `outcome ${r.outcome}`;

    if (!same(before.roots, after.roots)) return "the output was replaced";
  });

  await check("a conditional prototype link follows a replaced screen", async () => {
    const before = await tab<string>(`
      const screen = roots().flatMap((r) => r.type === "SECTION" ? r.children : []).find(n => n.type === "FRAME");
      await (await node("${prototype.mine}")).setReactionsAsync([{ trigger: {type:"ON_CLICK"}, actions: [{
        type:"CONDITIONAL", conditionalBlocks: [
          {condition:{type:"BOOLEAN", resolvedType:"BOOLEAN", value:true}, actions:[{type:"NODE", destinationId:screen.id, navigation:"NAVIGATE", transition:null}]},
          {actions:[{type:"BACK"}]}
        ]
      }] }]);
      return screen.id;
    `);

    const r = await run();

    const after = await tab<string | null>(`
      const blocks = (await node("${prototype.mine}")).reactions[0]?.actions?.[0]?.conditionalBlocks;
      return blocks?.[1]?.actions[0]?.type === "BACK" ? blocks[0].actions[0]?.destinationId ?? null : null;
    `);

    if (r.outcome !== "replace" || after === before || !(await isScreen(after)))
      return `${r.outcome} left the destination at ${after}`;
  });

  await check("a prototype link to a layer inside the output blocks the replace", async () => {
    await tab(`
      const layer = roots().flatMap((r) => (r.type === "SECTION" ? r.children : [])).find((n) => n.type === "FRAME").children[0];
      await (await node("${prototype.mine}")).setReactionsAsync([{ trigger: { type: "ON_CLICK" }, actions: [{ type: "NODE", destinationId: layer.id, navigation: "SCROLL_TO", transition: null }] }]);`);
    const before = await state();
    const r = await run();
    const after = await state();
    await tab(`await (await node("${prototype.mine}")).setReactionsAsync([]);`);

    if (r.outcome !== "refuse-in-use") return `outcome ${r.outcome}`;

    if (!same(before.roots, after.roots)) return "the output was replaced";
  });

  await check("the same name on another page is refused", async () => {
    const before = await state();
    const r = await figdriver("import", "run", fixture, "--page", "Other");
    const after = await state();

    if (r.outcome !== "refuse-other-page") return `outcome ${r.outcome}`;

    if (!same(before.roots, after.roots)) return "the output on the first page changed";
  });

  await check(
    "a build with fallbacks is drafted and leaves the previous output, and parity compares the draft",
    async () => {
      const dir = await variant("fallback", (spec) =>
        spec.replace(
          `match: has("button")`,
          `match: (el) => el.cls.includes("button") || el.cls.includes("feature__icon")`,
        ),
      );

      const before = await state();
      const r = await figdriver("import", "run", dir, "--page", HOME);
      const after = await state();
      const parity = await figdriver("import", "parity", dir);

      const inDraft = await tab<boolean>(`
      const draft = await node(${JSON.stringify(r.draft?.id)}); const ids = ${JSON.stringify((parity.sections ?? []).map((x) => x.id))};
      const pageOf = (n) => { while (n && n.type !== "PAGE") n = n.parent; return n; };
      return ids.length > 0 && (await Promise.all(ids.map(node))).every((n) => n && pageOf(n) === draft);`);

      if (r.outcome !== "keep-and-draft") return `outcome ${r.outcome}`;

      if (!same(before.roots, after.roots)) return "the previous output changed";

      if (after.drafts.length !== 1) return "no draft page holds the build";

      if (!parity.ok || parity.build?.owner !== DRAFT || !inDraft)
        return `parity did not compare the draft: ${parity.error ?? JSON.stringify(parity.build)}`;
    },
  );

  await check(
    "a build that loses an element inside a section is drafted, names it, and leaves the previous output",
    async () => {
      const lost = "body > section.hero > p.hero__note: 1 text run reached no Figma layer.";
      await tab(
        `globalThis.figdriverHook = (key, summary) => { if (key === "check") summary.lost.push(${JSON.stringify(lost)}); };`,
      );
      const before = await state();
      const r = await run();
      const after = await state();

      if (r.outcome !== "keep-and-draft" || r.ok) return `outcome ${r.outcome ?? r.error}`;

      if (!r.built?.lost.includes(lost))
        return `the result does not name the lost element: ${JSON.stringify(r.built?.lost)}`;

      if (!same(before.roots, after.roots)) return "the previous output changed";

      if (after.drafts.length !== 1 || after.drafts[0] !== r.draft?.id) return "no draft page holds the build";
    },
  );

  await check(
    "a part someone uses that shares its name with another part of the old output is kept, and the build drafted",
    async () => {
      const mine = await tab<{ frame: string; main: string; instance: string }>(`
      const main = roots().flatMap((r) => r.findAll((n) => n.type === "COMPONENT" && n.parent.type !== "COMPONENT_SET" && n.name === "Nav Link"))[0];
      main.parent.appendChild(main.clone());
      const page = figma.root.children.find((p) => p.name === "Elsewhere"); await page.loadAsync();
      const frame = person(figma.createFrame()); frame.name = "Uses the first"; page.appendChild(frame);
      const instance = main.createInstance(); frame.appendChild(instance);
      return { frame: frame.id, main: main.id, instance: instance.id };`);

      await stamp();
      const before = await state();
      const r = await run();
      const after = await state();

      const main = await tab<string | null>(
        `const m = await (await node("${mine.instance}")).getMainComponentAsync(); return m && !m.removed ? m.id : null;`,
      );

      await tab(`(await node("${mine.frame}")).remove();`);
      const cleared = await run();

      if (r.outcome !== "keep-and-draft") return `outcome ${r.outcome ?? r.error}`;

      if (!r.reason?.includes("Uses the first")) return `its reason does not name the layer: ${r.reason}`;

      if (!same(before.roots, after.roots)) return "the previous output changed";

      if (main !== mine.main) return "the person's instance lost its main component";

      if (cleared.outcome !== "replace")
        return `once nothing used it, the next run did not replace it: ${cleared.outcome}`;
    },
  );

  await check("a run in a file of three pages, one of them its earlier draft, never holds a fourth", async () => {
    const filler = await tab<string[]>(
      `const made = []; while (figma.root.children.length < 2) { const p = figma.createPage(); p.name = "Other"; made.push(p.id); } return made;`,
    );

    await figdriver("import", "run", join(temp, "fallback"), "--page", HOME);
    const before = await pages();
    await tab(COUNT_PAGES);
    const r = await run();
    const after = await pages();
    await tab(`for (const id of ${JSON.stringify(filler)}) (await node(id)).remove();`);

    if (before.names.length !== 3 || !before.names.includes(DRAFT))
      return `the file held ${before.names.join(", ")} before the run`;

    if (r.outcome !== "replace") return `outcome ${r.outcome ?? r.error}`;

    if (after.most !== 3) return `the file held ${after.most} pages while the run built`;

    if (after.names.length !== 2) return `the run left ${after.names.join(", ")}`;
  });

  await check("a run onto a page the file does not have makes its build page into that page", async () => {
    const before = await pages();
    await tab(COUNT_PAGES);
    const r = await figdriver("import", "run", await variant("fresh", named("Fixture Fresh")), "--page", "Fresh");
    const after = await pages();

    const holds =
      await tab<boolean>(`const p = figma.root.children.find((p) => p.name === "Fresh"); await p?.loadAsync();
      const ok = !!p && p.children.some((n) => owner(n) === "Fixture Fresh"); p?.remove(); return ok;`);

    if (r.outcome !== "replace" || r.page?.name !== "Fresh" || !r.page.id)
      return `outcome ${r.outcome ?? r.error}, page ${JSON.stringify(r.page)}`;

    if (after.most !== before.names.length + 1)
      return `the file held ${after.most} pages while the run built, from ${before.names.length}`;

    if (after.names.length !== before.names.length + 1 || after.names.some((n) => n.includes("in progress")))
      return `the run left ${after.names.join(", ")}`;

    if (!holds) return 'page "Fresh" does not hold the build';
  });

  await check("a write refuses while the file is open in a second tab, and names the tabs", async () => {
    const port = process.env.CDP_PORT ?? "9333";
    const key = process.env.FIGDRIVER_FILE!.match(/[A-Za-z0-9]{10,}/)![0];

    // SAFETY: the port is the debugging browser's, and Chrome answers /json/new with the target it opened.
    const second = (await (
      await fetch(`http://127.0.0.1:${port}/json/new?https://www.figma.com/design/${key}/second-tab`, { method: "PUT" })
    ).json()) as { id: string };

    try {
      const r = await figdriver("eval", "-e", "1");

      if (r.ok || !r.error?.includes("open in 2 tabs") || !r.error.includes("second-tab"))
        return `it was not refused: ${r.error ?? JSON.stringify(r.result)}`;
    } finally {
      await fetch(`http://127.0.0.1:${port}/json/close/${second.id}`);
    }
  });

  await check("the check refuses a file it did not mark that holds figdriver output, and empties nothing", async () => {
    await tab(`figma.root.setSharedPluginData(ns, "e2e", "");`);
    const before = await state();
    const child = await Bun.$`bun scripts/e2e.ts`.quiet().nothrow();
    await tab(`figma.root.setSharedPluginData(ns, "e2e", "scratch");`);
    const after = await state();

    if (child.exitCode === 0 || !child.stdout.toString().includes("did not mark"))
      return `it ran: ${child.stdout.toString().slice(0, 200)}`;

    if (!before.roots.length || !same(before.roots, after.roots)) return "it emptied the file";
  });
} catch (e) {
  console.log(`✗ setup: ${e instanceof Error ? e.message : e}`);
  failed++;
} finally {
  rmSync(temp, { recursive: true, force: true });
  await wipe().catch((e: Error) => {
    console.log(`✗ emptying the file: ${e.message}`);
    failed++;
  });
}

process.exit(failed ? 1 : 0);
