import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { PNG } from "pngjs";
import { parseColor, shadowsOf } from "../src/core/css";
import { isSimpleIcon } from "../src/core/foundations";
import { gridCellCollisions, normalize } from "../src/core/layout";
import { nameOf, titleCase } from "../src/core/naming";
import {
  selectorOf,
  truncateList,
  walk,
  withoutImages,
  type Capture,
  type Clips,
  type El,
  type Snapshot,
} from "../src/core/snapshot";
import { ephemeralTab, isolatedTab, running, targets } from "./browser";
import { bundle, SRC, writeAssets } from "./bundle";
import { connect, figma, type Session } from "./cdp";
import type { CaptureResult } from "./result";
import { Problem, swapIn, write } from "./shared";
import { isMakePreview, type Target } from "./target";

const MIME = new Map(
  Object.entries({
    ".html": "text/html",
    ".css": "text/css",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
  }),
);

export const STABLE_ORIGIN = "http://localhost:4873";

export function servedFile(root: string, path: string) {
  const file = resolve(root, `.${path}`);
  const inside = relative(root, file);

  if (inside.startsWith("..") || isAbsolute(inside) || !existsSync(file)) return undefined;

  return realpathSync(file) === file && statSync(file).isFile() ? file : undefined;
}

export async function serve(source: string) {
  const [typed, hash] = source.split("#");
  const path = resolve(typed);

  if (!existsSync(path)) throw new Problem(`No file or folder at ${path}`);
  const isDir = statSync(path).isDirectory();
  const root = realpathSync(isDir ? path : dirname(path));
  const index = isDir ? "index.html" : basename(path);

  const server = createServer((req, res) => {
    let file: string | undefined;

    try {
      file = servedFile(
        root,
        decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname).replace(/\/$/, `/${index}`),
      );
    } catch {}

    if (!file) return res.writeHead(404).end("Not found");
    res
      .writeHead(200, { "content-type": MIME.get(extname(file).toLowerCase()) ?? "application/octet-stream" })
      .end(readFileSync(file));
  });

  await new Promise<void>((done, fail) => server.once("error", fail).listen(0, "127.0.0.1", done));
  // SAFETY: a server listening on a TCP port gives its address as an AddressInfo. Only a pipe or socket path gives a string.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url: `${origin}/${index === "index.html" ? "" : index}${hash ? `#${hash}` : ""}`,
    stable: (text: string) => text.replaceAll(origin, STABLE_ORIGIN),
    stop() {
      server.closeAllConnections();
      server.close();
    },
  };
}

export function lint(snapshot: Snapshot) {
  const found = new Map<string, Set<string>>();

  const note = (issue: string, el: El, where = selectorOf(el)) =>
    found.set(issue, (found.get(issue) ?? new Set()).add(where));

  walk(snapshot.root, (el) => {
    if (el.style.margin.some((m) => m < 0))
      note(
        "Negative margin. Auto layout has no negative spacing, so the children of its parent are placed absolutely where the browser drew them. Use gap or padding in the page to keep auto layout",
        el,
      );

    for (const color of [el.style.bg, el.style.borderColor, ...(el.kind === "text" ? el.runs.map((r) => r.color) : [])])
      if (color && !parseColor(color))
        note(
          `Color ${color.split("(")[0]}(). The importer cannot read it, so it is dropped. Use a CSS Color 4 color such as rgb, hex, hsl, hwb, lab, lch, oklab, oklch, or color()`,
          el,
        );

    if (el.style.shadow !== "none" && !shadowsOf(el.style.shadow).length)
      note(
        "Shadow the importer cannot read, so it is dropped. Give each layer a color and px offsets, blur and spread",
        el,
      );

    if (el.kind === "svg" && !isSimpleIcon(el))
      note(
        "SVG with several colors, gradients or text, or larger than 64px. It is imported as a vector frame in its own colors, not as a recolorable icon component",
        el,
      );

    if (el.kind === "svg" && /<(text|filter)\b/.test(el.svg))
      note("SVG text or filter. Figma turns SVG text into outlines and can drop SVG filters", el);

    if (el.kind === "frame")
      for (const p of el.pseudos)
        if (p.style.margin.some((m) => m < 0))
          note(
            "Negative margin on a pseudo-element. It is placed where the browser drew it, but auto layout cannot hold the overlap. Position it absolutely in the page",
            el,
            `${selectorOf(el)}::${p.which}`,
          );

    if (el.kind === "frame" && gridCellCollisions(el).size > 0)
      note(
        "CSS Grid has overlapping items in the same cell. Figma Grid forbids shared cells, so overlapping items fall back to absolute positioning",
        el,
      );

    if (
      el.kind === "frame" &&
      el.children.some((c) => c.tag === "#text") &&
      el.children.some((c) => c.kind === "frame" && c.style.display === "inline")
    )
      note(
        "Painted inline element inside text. Figma text runs cannot carry background or border fills, so inline highlights split into separate frames",
        el,
      );
  });

  const warnings = [...found].map(([issue, where]) => `${issue}: ${truncateList([...where], 8)}`);

  if (!Object.keys(snapshot.tokens).length)
    warnings.push(
      "No :root custom properties. Colors become variables only when the page declares them as tokens, such as --primary",
    );

  return warnings;
}

export function starter(name: string, snapshot: Snapshot) {
  const root = normalize(snapshot.root);
  const siblings = root.kind === "frame" ? root.children : [];
  const children = siblings.filter((el) => el.box[2] > 0 && el.box[3] > 0);
  const top = children.length ? children : [root];
  const counts = new Map<string, number>();

  for (const el of siblings) for (const cls of el.cls) counts.set(cls, (counts.get(cls) ?? 0) + 1);

  const keyOf = (el: El) => el.cls.find((cls) => counts.get(cls) === 1);

  const names = top.map((el) => {
    const key = keyOf(el);

    return key?.includes("--") && !key.includes("__") ? titleCase(key.split("--").pop()!) : nameOf(el);
  });

  const unique = names.map((n, i) =>
    names.indexOf(n) === i ? n : `${n} ${names.slice(0, i + 1).filter((m) => m === n).length}`,
  );

  const rule = (el: El) => {
    if (el === root) return "(_el, parent) => !parent";
    const key = keyOf(el);
    const match = key ? `has(${JSON.stringify(key)})` : `at(${siblings.indexOf(el)}, ${JSON.stringify(el.tag)})`;

    return `section(${match})`;
  };

  const helpers = [
    children.length &&
      `const section = (match: Match): Match => (el, parent) => parent?.tag === ${JSON.stringify(root.tag)} && match(el, parent);\n`,
    children.some((el) => keyOf(el)) && "const has = (cls: string): Match => (el) => el.cls.includes(cls);\n",
    children.some((el) => !keyOf(el)) &&
      "const at = (index: number, tag: string): Match => (el, parent) => el.tag === tag && parent?.kind === 'frame' && parent.children[index] === el;\n",
  ];

  return `import { importDesign, type Match } from "figdriver";
import { images, videos } from "./assets.gen";
import snapshot from "./snapshot.json";

${helpers.filter(Boolean).join("")}
importDesign({
  name: ${JSON.stringify(titleCase(name))},
  snapshot,
  images,
  videos,
  sections: [
${top.map((el, i) => `    { name: ${JSON.stringify(unique[i])}, match: ${rule(el)} },\n`).join("")}  ],
  components: [],
});
`;
}

const PAGE_HOOKS = `{
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, options) {
    return getContext.call(this, type, /webgl/.test(type) ? { ...options, preserveDrawingBuffer: true } : options);
  };
  const Observer = ResizeObserver;
  const frozen = Symbol.for("figdriver.frozen");
  window.ResizeObserver = class extends Observer {
    constructor(callback) {
      super((entries, observer) => Reflect.get(window, frozen) || callback(entries, observer));
    }
  };
}`;

const EXTENSIONS = new Map([
  ["image/jpeg", "img/{}.jpg"],
  ["video/mp4", "video/{}.mp4"],
  ["video/webm", "video/{}.webm"],
  ["video/quicktime", "video/{}.mov"],
]);

async function navigate(page: Session, url: string) {
  const { errorText } = await page.send<{ errorText?: string }>("Page.navigate", { url });

  if (errorText) throw new Problem(`Could not open ${url}: ${errorText}`);

  for (let i = 0; i < 60; i++) {
    if (await page.evaluate(`document.readyState === "complete" && location.href !== "about:blank"`)) return;
    await sleep(500);
  }

  throw new Problem(`${url} did not finish loading in 30s.`);
}

const SCREENSHOT_TILE = 8192;

export async function captureScreenshot(
  shoot: (x: number, y: number, width: number, height: number) => Promise<Buffer>,
  width: number,
  height: number,
  tileSize = SCREENSHOT_TILE,
): Promise<Buffer> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));

  if (w <= tileSize && h <= tileSize) return shoot(0, 0, w, h);

  const out = new PNG({ width: w, height: h });

  for (let y = 0; y < h; y += tileSize) {
    const th = Math.min(tileSize, h - y);

    for (let x = 0; x < w; x += tileSize) {
      const tw = Math.min(tileSize, w - x);
      const tile = PNG.sync.read(await shoot(x, y, tw, th));
      PNG.bitblt(tile, out, 0, 0, Math.min(tw, tile.width), Math.min(th, tile.height), x, y);
    }
  }

  return PNG.sync.write(out);
}

export function viewportsOf(typed: string) {
  const sizes = typed.split(",");
  const twice = sizes.find((v, i) => sizes.indexOf(v) !== i);

  if (twice) throw new Problem(`--viewport lists ${twice} twice.`);

  return sizes.map((v): [number, number] => {
    const [width, height] = v.split("x").map(Number);

    return [width, height];
  });
}

type Rect = { x: number; y: number; w: number; h: number };

export function bestOverlap(rect: Rect, frames: Rect[]) {
  const score = (f: Rect) => {
    const w = Math.min(rect.x + rect.w, f.x + f.w) - Math.max(rect.x, f.x);
    const h = Math.min(rect.y + rect.h, f.y + f.h) - Math.max(rect.y, f.y);
    const shared = Math.max(0, w) * Math.max(0, h);

    return shared && shared / (rect.w * rect.h + f.w * f.h - shared);
  };

  const scores = frames.map(score);
  const best = Math.max(0, ...scores);

  return best > 0 ? scores.indexOf(best) : -1;
}

const EMBED_RECT = (id: string) => `(async () => {
  const n = await figma.getNodeByIdAsync(${JSON.stringify(id)});
  figma.viewport.scrollAndZoomIntoView([n]);
  const v = figma.viewport.bounds, b = n.absoluteBoundingBox;
  return { x: (b.x - v.x) / v.width, y: (b.y - v.y) / v.height, w: b.width / v.width, h: b.height / v.height };
})()`;

const FRAME_RECTS = `(() => {
  const c = document.querySelector("canvas")?.getBoundingClientRect();
  if (!c) return [];
  return [...document.querySelectorAll("iframe")].map((f) => {
    const r = f.getBoundingClientRect();
    return { src: f.src, x: (r.x - c.x) / c.width, y: (r.y - c.y) / c.height, w: r.width / c.width, h: r.height / c.height };
  });
})()`;

const originOf = (url: string) => URL.parse(url)?.origin;

async function makeEmbed(getTarget: () => Promise<Target>, wanted: string | undefined) {
  const file = await figma(await getTarget());

  try {
    const embeds = await file.evaluate<string[]>(
      `figma.currentPage.findAll((n) => n.type === "CODE_INSTANCE").map((n) => n.id)`,
    );

    if (wanted !== undefined && !embeds.includes(wanted))
      throw new Problem(
        `The current page holds no Figma Make embed ${wanted}. Its embeds: ${embeds.join(", ") || "none"}.`,
      );

    const previews = (await targets()).filter(
      (t) => t.type === "iframe" && isMakePreview(t.url) && (!t.parentId || t.parentId === file.target.id),
    );

    if (!previews.length)
      throw new Problem(
        "No Figma Make preview is running in the open file. Open the file that holds the Make embed, or pass a URL or an HTML file to capture.",
      );

    let preview = previews[0];

    if (wanted !== undefined && previews.length > 1) {
      const rect = await file.evaluate<Rect>(EMBED_RECT(wanted));
      await sleep(500);
      const frames = await file.evaluate<(Rect & { src: string })[]>(FRAME_RECTS);
      const drawn = frames[bestOverlap(rect, frames)];
      const found = drawn && previews.find((t) => originOf(t.url) === originOf(drawn.src));

      if (!found)
        throw new Problem(
          `${previews.length} Figma Make previews are running, and figdriver could not tell which one draws ${wanted}. Keep only that embed's preview running, then capture again.`,
        );
      preview = found;
    }

    const warning =
      wanted === undefined && embeds.length !== 1
        ? `The file's current page holds ${embeds.length} Figma Make embeds, so the capture cannot tell which one it is. A rebuild lands beside them and hides none. Pass --embed <node-id> to name one.`
        : undefined;

    return { page: await connect(preview), embed: wanted ?? (embeds.length === 1 ? embeds[0] : undefined), warning };
  } finally {
    file.close();
  }
}

type Captured = {
  dir: string;
  viewport: [number, number];
  snapshot: string;
  tokens: number;
  images: string[];
  videos: string[];
  skippedImages: { url: string; reason: string }[];
  reference: string | null;
  starter: string | null;
  warnings: string[];
  files: string[];
};

const SETTLE_RATE = 1e6;

async function screenshotOf(page: Session) {
  const [w, h] = await page.evaluate<[number, number]>(
    "[document.documentElement.scrollWidth, document.documentElement.scrollHeight]",
  );

  await page.send("Animation.enable");
  await page.send("Animation.setPlaybackRate", { playbackRate: SETTLE_RATE });

  try {
    return await captureScreenshot(
      async (x, y, width, height) => {
        const { data } = await page.send<{ data: string }>(
          "Page.captureScreenshot",
          { format: "png", captureBeyondViewport: true, clip: { x, y, width, height, scale: 1 } },
          60,
        );

        return Buffer.from(data, "base64");
      },
      w,
      h,
    );
  } finally {
    await page.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await page.send("Animation.disable");
  }
}

const firstFamily = (stack: string | undefined) =>
  stack
    ?.split(",")[0]
    .trim()
    .replace(/^["']|["']$/g, "") || undefined;

async function renderedFamilies(page: Session, fonts: string[]) {
  const families = new Map<string, string>();

  if (!fonts.length) return families;
  await page.send("DOM.enable");
  await page.send("CSS.enable");
  await page.send("DOM.getDocument", { depth: 0 });
  const squash = (name: string) => name.replace(/[\s_-]/g, "").toLowerCase();

  try {
    for (const [i, stack] of fonts.entries()) {
      const { result } = await page.send<{ result: { objectId?: string } }>("Runtime.evaluate", {
        expression: `designFontProbes[${i}]`,
      });

      if (!result.objectId) continue;
      const { nodeId } = await page.send<{ nodeId: number }>("DOM.requestNode", { objectId: result.objectId });

      if (!nodeId) continue;

      const { fonts: drawn } = await page.send<{ fonts: { familyName: string; glyphCount: number }[] }>(
        "CSS.getPlatformFontsForNode",
        { nodeId },
      );

      const primary = firstFamily(stack) ?? "";
      const named = drawn.find((f) => squash(f.familyName) === squash(primary));
      const most = named ?? drawn.toSorted((a, b) => b.glyphCount - a.glyphCount)[0];

      if (most) families.set(stack, most.familyName);
    }
  } finally {
    await page.send("CSS.disable");
    await page.send("DOM.disable");
  }

  return families;
}

async function readPage(page: Session, screenshot: boolean) {
  try {
    await page.evaluate("Promise.race([designRead, designCapture])", 180);
    let shot = screenshot ? await screenshotOf(page) : undefined;
    await page.evaluate("designShot()");
    const { snapshot, bytes, skipped, notes, hasClips, fonts } = await page.evaluate<Capture>("designCapture", 180);
    const families = await renderedFamilies(page, fonts ?? []);

    const resolveFont = (stack: string | undefined) =>
      stack ? (families.get(stack) ?? firstFamily(stack)) : undefined;

    walk(snapshot.root, (el) => {
      if (el.kind === "text") for (const run of el.runs) run.fontFamily = resolveFont(run.fontFamily);
      else if (el.kind === "frame")
        for (const p of el.pseudos) if (p.text) p.text.fontFamily = resolveFont(p.text.fontFamily);
    });

    if (hasClips) {
      await page.evaluate("designResume()");
      await page.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
      });
      await sleep(1000);
      const clips = await page.evaluate<Clips>("designClips()", 120);

      if (screenshot && Object.values(clips.assets).some((a) => !a.mime.startsWith("video/")))
        shot = await screenshotOf(page);
      await page.send("Emulation.setEmulatedMedia", {
        features: screenshot ? [{ name: "prefers-reduced-motion", value: "reduce" }] : [],
      });
      Object.assign(snapshot.assets, clips.assets);
      Object.assign(bytes, clips.bytes);
      skipped.push(...clips.skipped);
    }

    return { snapshot, bytes, skipped, notes, shot };
  } finally {
    await page.evaluate("globalThis.designResume?.()").catch(() => undefined);
  }
}

async function captureInto(
  dir: string,
  page: Session,
  screenshot: boolean,
  stable: (text: string) => string,
  embed: string | undefined,
  say: (line: string) => void,
): Promise<Captured> {
  mkdirSync(dir, { recursive: true });
  const stage = mkdtempSync(join(dir, ".capture-"));

  try {
    await page.evaluate(await bundle(`${SRC}/page/capture.ts`));
    const { snapshot, bytes, skipped, notes, shot } = await readPage(page, screenshot);
    snapshot.root = withoutImages(snapshot.root, (name) => !snapshot.assets[name]);

    const used = new Set<string>();
    walk(snapshot.root, (el) => {
      for (const name of el.style.mask?.images ?? []) used.add(name);

      if (el.kind === "image") {
        used.add(el.image);

        if (el.video) used.add(el.video);
      } else if (el.kind === "frame")
        for (const p of [el, ...el.pseudos])
          for (const name of [...(p.bgImages ?? []), ...(p.style.mask?.images ?? [])]) used.add(name);
    });

    for (const name of Object.keys(snapshot.assets)) if (!used.has(name)) delete snapshot.assets[name];

    if (embed !== undefined) snapshot.embed = embed;

    const moved = ["assets/img", "assets/video", "snapshot.json", "assets.gen.ts"];
    mkdirSync(`${stage}/assets/img`, { recursive: true });
    mkdirSync(`${stage}/assets/video`, { recursive: true });

    const images: string[] = [];
    const videos: string[] = [];

    for (const [name, asset] of Object.entries(snapshot.assets)) {
      const file = `assets/${EXTENSIONS.get(asset.mime) ?? "img/{}.png"}`.replace("{}", name);
      write(`${stage}/${file}`, Buffer.from(bytes[name], "base64"));

      if (asset.mime.startsWith("video/")) videos.push(`${dir}/${file}`);
      else images.push(`${dir}/${file}`);
    }

    write(`${stage}/snapshot.json`, stable(JSON.stringify(snapshot)));
    writeAssets(dir, `${stage}/assets.gen.ts`, `${stage}/assets`);

    if (shot) {
      write(`${stage}/ref/page.png`, shot);
      moved.push("ref/page.png");
    }

    const spec = existsSync(`${dir}/index.ts`) ? null : `${dir}/index.ts`;

    if (spec) {
      write(`${stage}/index.ts`, starter(basename(resolve(dir)), snapshot));
      moved.push("index.ts");
    }

    swapIn(moved.map((path) => [`${stage}/${path}`, `${dir}/${path}`]));
    const files = [...images, ...videos, `${dir}/snapshot.json`, `${dir}/assets.gen.ts`];
    const media = `${images.length} images${videos.length ? `, ${videos.length} video${videos.length > 1 ? "s" : ""}` : ""}`;
    say(
      `${dir}/snapshot.json  ${snapshot.viewport.join("×")}, ${media}, ${Object.keys(snapshot.tokens).length} tokens`,
    );
    const reference = screenshot ? `${dir}/ref/page.png` : null;

    if (reference) {
      files.push(reference);
      say(`${reference}  the page as the browser drew it, for \`figdriver import parity ${dir}\``);
    }

    const skippedImages = skipped.map(({ url, reason }) => ({ url: stable(url), reason }));

    const warnings = [
      ...skippedImages.map(({ url, reason }) => `${url} was left out: ${reason}.`),
      ...(notes ?? []),
      ...lint(snapshot),
    ];

    for (const warning of warnings) say(`! ${warning}`);

    if (spec) {
      files.push(spec);
      say(`${spec}  a starter spec. Next: figdriver import outline ${dir}, then fill in its sections and components`);
    }

    return {
      dir,
      viewport: snapshot.viewport,
      snapshot: `${dir}/snapshot.json`,
      tokens: Object.keys(snapshot.tokens).length,
      images,
      videos,
      skippedImages,
      reference,
      starter: spec,
      warnings,
      files,
    };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export async function runCapture(
  dir: string,
  source: string | undefined,
  viewport: string,
  embed: string | undefined,
  getTarget: () => Promise<Target>,
  say: (line: string) => void,
): Promise<CaptureResult> {
  const viewports = viewportsOf(viewport);

  if (!source && viewports.length > 1)
    throw new Problem(
      "Several --viewport sizes need a URL or an HTML file to capture: a Figma Make embed renders at its own size.",
    );

  if (source && embed !== undefined)
    throw new Problem("--embed names a Figma Make embed in the open file. Leave out the URL or file to capture it.");

  let server: Awaited<ReturnType<typeof serve>> | undefined;
  let tab: { page: Session; close(): Promise<void> } | undefined;
  let page: Session | undefined;

  try {
    const captured: Captured[] = [];
    const notes: string[] = [];

    if (source) {
      server = /^https?:/.test(source) ? undefined : await serve(source);
      tab = (await running()) ? await isolatedTab() : await ephemeralTab();
      page = tab.page;
      await page.front();
      await page.send("Page.enable");
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: PAGE_HOOKS });

      for (const [i, [width, height]] of viewports.entries()) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        await page.send("Emulation.setScrollbarsHidden", { hidden: true });
        await page.send("Emulation.setEmulatedMedia", {
          features: [{ name: "prefers-reduced-motion", value: "reduce" }],
        });
        await navigate(page, server?.url ?? source);
        const into = i === 0 ? dir : `${dir}/${width}x${height}`;
        captured.push(await captureInto(into, page, true, server?.stable ?? ((text) => text), undefined, say));
      }
    } else {
      const make = await makeEmbed(getTarget, embed);
      page = make.page;
      captured.push(await captureInto(dir, page, false, (text) => text, make.embed, say));

      if (make.warning) {
        notes.push(make.warning);
        say(`! ${make.warning}`);
      }
    }

    const [first] = captured;

    return {
      command: "import capture",
      ok: true,
      dir,
      source: source ?? "Figma Make embed",
      snapshot: first.snapshot,
      viewport: first.viewport,
      tokens: first.tokens,
      images: first.images,
      videos: first.videos,
      skippedImages: first.skippedImages,
      reference: first.reference,
      starter: first.starter,
      ...(captured.length > 1 && {
        viewports: captured.map(({ dir, viewport, snapshot, reference, starter }) => ({
          dir,
          viewport,
          snapshot,
          reference,
          starter,
        })),
      }),
      warnings: [
        ...captured.flatMap((c) =>
          captured.length > 1 ? c.warnings.map((w) => `${c.viewport.join("x")}: ${w}`) : c.warnings,
        ),
        ...notes,
      ],
      files: captured.flatMap((c) => c.files),
    };
  } finally {
    if (tab) await tab.close();
    else page?.close();
    server?.stop();
  }
}
