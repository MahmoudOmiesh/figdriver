import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { PNG } from "pngjs";
import { parseColor, shadowsOf } from "../src/core/css";
import { isSimpleIcon } from "../src/core/foundations";
import { gridCellCollisions } from "../src/core/layout";
import { nameOf, titleCase } from "../src/core/naming";
import { selectorOf, truncateList, walk, type Capture, type El, type Snapshot } from "../src/core/snapshot";
import { ephemeralTab, isolatedTab, running, targets } from "./browser";
import { bundle, SRC, writeAssets } from "./bundle";
import { connect, figma, type Session } from "./cdp";
import { swapIn, write } from "./fs";
import type { CaptureResult } from "./result";
import { Problem } from "./shared";
import { isMakePreview, type Target } from "./target";

// Browsers refuse stylesheets and module scripts served with the wrong MIME type.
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
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
  }),
);

// Stable origin written into local snapshots so two captures of the same page produce identical output regardless of ephemeral port.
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
        "Negative margin. Auto layout rejects negative padding, so the run can fail. Use padding or absolute positioning in the page",
        el,
      );

    for (const color of [el.style.bg, el.style.borderColor, ...(el.kind === "text" ? el.runs.map((r) => r.color) : [])])
      if (color && !parseColor(color))
        note(
          `Color ${color.split("(")[0]}(). The importer cannot read it, so it is dropped. Use rgb, hex, hsl, oklch or oklab`,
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
  const all =
    snapshot.root.kind === "frame" && snapshot.root.children.length ? snapshot.root.children : [snapshot.root];

  // A class no sibling shares tells siblings apart, such as .screen--settings beside .screen--home, where .screen would match both.
  const keyOf = (el: El) => el.cls.find((c) => all.every((o) => o === el || !o.cls.includes(c))) ?? el.cls[0];
  // One rule per class: a second rule for the same class would match nothing.
  const top = all.filter((el, i) => !el.cls.length || all.findIndex((o) => keyOf(o) === keyOf(el)) === i);

  const names = top.map((el) => {
    const key = keyOf(el);

    return key?.includes("--") && !key.includes("__") ? titleCase(key.split("--").pop()!) : nameOf(el);
  });

  const unique = names.map((n, i) =>
    names.indexOf(n) === i ? n : `${n} ${names.slice(0, i + 1).filter((m) => m === n).length}`,
  );

  const rule = (el: El) =>
    el.cls.length ? `has(${JSON.stringify(keyOf(el))})` : `at(${JSON.stringify(el.tag)}, ${JSON.stringify(el.box)})`;

  const helpers = [
    top.some((el) => el.cls.length) && "const has = (cls: string): Match => (el) => el.cls.includes(cls);\n",
    top.some((el) => !el.cls.length) &&
      "const at = (tag: string, box: number[]): Match => (el) => el.tag === tag && el.box.every((v, i) => v === box[i]);\n",
  ];

  return `import { importDesign, type Match } from "figwright";
import { images } from "./assets.gen";
import snapshot from "./snapshot.json";

${helpers.filter(Boolean).join("")}
importDesign({
  name: ${JSON.stringify(titleCase(name))},
  snapshot,
  images,
  sections: [
${top.map((el, i) => `    { name: ${JSON.stringify(unique[i])}, match: ${rule(el)} },\n`).join("")}  ],
  components: [],
});
`;
}

async function navigate(page: Session, url: string) {
  const { errorText } = await page.send<{ errorText?: string }>("Page.navigate", { url });

  if (errorText) throw new Problem(`Could not open ${url}: ${errorText}`);

  for (let i = 0; i < 60; i++) {
    if (await page.evaluate(`document.readyState === "complete" && location.href !== "about:blank"`)) return;
    await sleep(500);
  }

  throw new Problem(`${url} did not finish loading in 30s.`);
}

// Chromium's GPU texture limit (~16,384px) repeats top pixels in a single tall screenshot, so tile above 8,192px.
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

export async function runCapture(
  dir: string,
  source: string | undefined,
  viewport: string,
  getTarget: () => Promise<Target>,
  say: (line: string) => void,
): Promise<CaptureResult> {
  const [width, height] = viewport.split("x").map(Number);
  mkdirSync(dir, { recursive: true });
  const stage = mkdtempSync(join(dir, ".capture-"));
  let server: Awaited<ReturnType<typeof serve>> | undefined;
  let tab: { page: Session; close(): Promise<void> } | undefined;
  let page: Session | undefined;
  let embeds: string[] | undefined;

  try {
    if (source) {
      server = /^https?:/.test(source) ? undefined : await serve(source);
      tab = (await running()) ? await isolatedTab() : await ephemeralTab();
      page = tab.page;
      await page.front();
      // Fixed viewport, 1x scale, and reduced motion make repeated captures deterministic.
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await page.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      await navigate(page, server?.url ?? source);
    } else {
      const file = await figma(await getTarget());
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
    const { snapshot, bytes, skipped, notes } = await page.evaluate<Capture>("designCapture", 180);

    // A preview iframe does not identify its CODE_INSTANCE node, so auto-replace applies only when one embed exists.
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
      // Capture full scrollable bounds because side-by-side screens extend wider than the viewport.
      const [w, h] = await page.evaluate<[number, number]>(
        "[document.documentElement.scrollWidth, document.documentElement.scrollHeight]",
      );

      const png = await captureScreenshot(
        async (x, y, width, height) => {
          const { data } = await page!.send<{ data: string }>(
            "Page.captureScreenshot",
            { format: "png", captureBeyondViewport: true, clip: { x, y, width, height, scale: 1 } },
            60,
          );

          return Buffer.from(data, "base64");
        },
        w,
        h,
      );

      write(`${stage}/ref/page.png`, png);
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
      ...(notes ?? []),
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
