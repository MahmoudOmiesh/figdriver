import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PNG } from "pngjs";
import { findBrowser } from "../cli/browser";
import { outline } from "../cli/outline";
import type { CaptureResult, ErrorResult } from "../cli/result";
import { containerOf, normalize } from "../src/core/layout";
import { selectorOf, textOf, walk, type Box, type El, type Snapshot } from "../src/core/snapshot";

let dir: string;

const solid = (rgb: [number, number, number]) => {
  const png = new PNG({ width: 60, height: 40 });

  for (let o = 0; o < png.data.length; o += 4) png.data.set([...rgb, 255], o);

  return PNG.sync.write(png);
};

const RED = solid([255, 0, 0]);
const TEAL = solid([0, 128, 128]);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "figdriver-capture-"));
  writeFileSync(join(dir, "red.png"), RED);
  writeFileSync(join(dir, "teal.png"), TEAL);
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

function page(name: string, html: string) {
  const file = join(dir, `${name}.html`);
  writeFileSync(file, `<!doctype html><meta charset="utf-8">${html}`);

  return file;
}

async function run(name: string, source: string, ...flags: string[]) {
  return runIn({}, name, source, ...flags);
}

async function runIn(env: Record<string, string>, name: string, source: string, ...flags: string[]) {
  const out = join(dir, "out", name);

  const child = Bun.spawn(
    ["bun", resolve(import.meta.dirname, "../cli/main.ts"), "import", "capture", out, source, "--json", ...flags],
    { env: { ...process.env, CDP_PORT: "1", ...env }, stdout: "pipe", stderr: "pipe" },
  );

  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return { out, stdout, stderr, missing: stderr.includes("No Chromium-based browser found") };
}

const opened = (out: string) => {
  const snapshot: Snapshot = JSON.parse(readFileSync(join(out, "snapshot.json"), "utf8"));
  const shot = PNG.sync.read(readFileSync(join(out, "ref/page.png")));
  const all: El[] = [];
  walk(snapshot.root, (el) => {
    all.push(el);
  });

  return {
    snapshot,
    shot,
    all,
    at: (selector: string) => {
      const el = all.find((e) => selectorOf(e) === selector);

      if (!el) throw new Error(`No ${selector} in the snapshot`);

      return el;
    },
  };
};

const pixel = (png: PNG, x: number, y: number) => [
  ...png.data.subarray((Math.floor(y) * png.width + Math.floor(x)) * 4).subarray(0, 3),
];

const middle = (png: PNG, [x, y, w, h]: Box) => pixel(png, x + w / 2, y + h / 2);

function inkBoundsExclusive(png: PNG, [x, y, w, h]: Box) {
  const columns: number[] = [];

  for (let cx = Math.ceil(x); cx < Math.floor(x + w); cx++)
    for (let cy = Math.ceil(y); cy < Math.floor(y + h); cy++)
      if (pixel(png, cx, cy)[0] < 140) {
        columns.push(cx);
        break;
      }

  return [columns[0], columns[columns.length - 1] + 1];
}

describe("import capture --root", () => {
  const PANEL = `<style>
    :root { --brand: #204060; --unused: #123456; }
    body { margin: 0; padding: 30px; background: var(--brand); font: 16px/20px Arial; }
    .veil { background: rgba(255, 255, 255, 0.5); padding: 20.4px 0 0 70.4px; }
    .group\\/panel { position: relative; width: 300.2px; height: 200px; margin: 0 0 40px -6px; transform: translate(4px, 8px); }
    .box { position: absolute; left: 20px; top: 30px; width: 40px; height: 50px; background: #ff0000; }
    .box::after { content: ""; position: absolute; left: 60px; top: 0; width: 10px; height: 10px; background: #00ff00; }
    .word { position: absolute; left: 120px; top: 100px; margin: 0; color: #000; }
    @media (max-width: 500px) { .group\\/panel { width: 150px; } }
  </style>
  <img src="red.png" alt="">
  <div class="veil"><div class="group/panel flat"><div class="box"></div><p class="word">Word</p>
    <img src="teal.png" alt="" style="position: absolute; left: 200px; top: 10px"></div></div>
  <div class="item">First card</div><div class="item">Second card</div>
  <div class="off" style="display: none">Off</div>
  <div class="wide-only">Wide</div><style>@media (max-width: 500px) { .wide-only { display: none } }</style>`;

  test.concurrent("holds one element at 0,0 over its real backdrop, with a matching reference, at every viewport", async () => {
    const { out, stdout, missing } = await run(
      "panel",
      page("panel", PANEL),
      "--root",
      "div.group/panel",
      "--viewport",
      "800x600,400x600",
    );

    if (missing) return;
    const result: CaptureResult = JSON.parse(stdout);
    expect(result.root).toBe("div.group/panel.flat");
    expect(result.viewport).toEqual([300, 200]);
    expect(result.viewports?.map((v) => v.viewport)).toEqual([
      [300, 200],
      [150, 200],
    ]);
    expect(result.images.map((f) => readFileSync(f).equals(TEAL))).toEqual([true]);

    const { snapshot, shot, at, all } = opened(out);
    expect([shot.width, shot.height]).toEqual([300, 200]);
    expect(snapshot.tokens).toEqual({ brand: "#204060", unused: "#123456" });
    expect(snapshot.root).toMatchObject({
      tag: "body",
      box: [0, 0, 300, 200],
      style: { display: "block", pad: [0, 0, 0, 0] },
    });
    expect(snapshot.root.kind === "frame" && snapshot.root.children.map((c) => c.box.slice(0, 2))).toEqual([[0, 0]]);
    const placed = normalize(snapshot.root);
    expect(placed.kind === "frame" && placed.children.map(selectorOf)).toEqual(["div.group/panel.flat"]);
    expect(result.warnings.join()).not.toContain("Negative margin");
    expect(snapshot.root.style.bg).toBe(`rgb(${pixel(shot, 5, 5).join(", ")})`);
    expect(at("div.box").box).toEqual([20, 30, 40, 50]);

    const corners = (box: Box) => [
      pixel(shot, box[0], box[1]),
      pixel(shot, box[0] + box[2] - 1, box[1] + box[3] - 1),
      pixel(shot, box[0] - 1, box[1] - 1),
      pixel(shot, box[0] + box[2], box[1] + box[3]),
    ];

    const behind = pixel(shot, 5, 5);
    expect(corners(at("div.box").box)).toEqual([[255, 0, 0], [255, 0, 0], behind, behind]);
    const dot = all.flatMap((el) => (el.kind === "frame" ? el.pseudos : []))[0];
    expect(corners(dot.box)).toEqual([[0, 255, 0], [0, 255, 0], behind, behind]);
    const word = at("p.word");
    const [left, right] = inkBoundsExclusive(shot, [100, 90, 100, 40]);
    expect(Math.abs(word.box[0] - left)).toBeLessThan(2);
    expect(word.kind === "text" && Math.abs(word.content[0] + word.content[2] - right)).toBeLessThan(2);
  }, 30_000);

  test.concurrent("takes a selector as import outline prints it, with a slot and classes cut short", async () => {
    const first = "panel".repeat(12);
    const html = `<div style="height: 1800px"></div><main class="${first} wide" data-slot="dashboard">Mine</main><main class="${first}-2 wide" data-slot="dashboard">Other</main>`;
    const whole = await run("whole", page("whole", html));

    if (whole.missing) return;
    const root = outline(opened(whole.out).snapshot).match(/main\S*\[data-slot="dashboard"\]/)![0];
    expect(root).toContain("…");
    const { out, stdout } = await run("copied", page("copied", html), "--root", root);
    expect(JSON.parse(stdout).root).toBe(root);
    expect(opened(out).all.flatMap((el) => (el.kind === "text" ? [textOf(el)] : []))).toEqual(["Mine"]);
  }, 30_000);

  test.concurrent("a selector the outline cut short leaves out an element with only the classes it shows", async () => {
    const shown = "panel".repeat(12);
    const html = page("shorter", `<div class="${shown}">Short</div><div class="${shown} wide">Long</div>`);
    const { stdout, missing } = await run("shorter", html, "--root", `div.${shown}…`);

    if (missing) return;
    expect(JSON.parse(stdout)).toMatchObject({ ok: true, root: `div.${shown}…` });
  }, 30_000);

  test.concurrent("waits for an element that the page fills in after it loads", async () => {
    const html = page(
      "filled",
      `<div id="app" style="min-height: 300px"></div><script>setTimeout(() => { app.innerHTML = "<p>Ready</p>"; }, 4000)</script>`,
    );

    const { out, missing } = await run("filled", html, "--root", "#app");

    if (missing) return;
    expect(opened(out).all.flatMap((el) => (el.kind === "text" ? [textOf(el)] : []))).toEqual(["Ready"]);
  }, 30_000);

  test.concurrent("warns when what holds the element cuts it off, since its reference shows only the drawn part", async () => {
    const html = page(
      "scrolled",
      `<div style="height: 100px; overflow: auto"><main style="height: 300px; background: red">Main</main></div>`,
    );

    const [main, box] = await Promise.all([
      run("scrolled", html, "--root", "main"),
      run("holder", html, "--root", "div"),
    ]);

    if (main.missing) return;
    const cutOff = expect.stringContaining("Part of main is cut off");
    expect(JSON.parse(main.stdout).warnings).toContainEqual(cutOff);
    expect(JSON.parse(box.stdout).warnings).not.toContainEqual(cutOff);
  }, 30_000);

  test.concurrent("keeps the lettering an SVG's text mask cuts out when the SVG is the element", async () => {
    const svg = `<svg width="200" height="80" style="margin: 9px"><mask id="m"><rect width="200" height="80" fill="white"/><text x="20" y="50" font-size="40">CUT</text></mask><rect width="200" height="80" fill="red" mask="url(#m)"/></svg>`;
    const { out, missing } = await run("mask", page("mask", svg), "--root", "svg");

    if (missing) return;
    expect(opened(out).at("svg")).toMatchObject({
      kind: "image",
      box: [0, 0, 200, 80],
      style: { margin: [0, 0, 0, 0] },
    });
  }, 30_000);

  test.concurrent("refuses a selector that names no drawn element, or several, before it writes anything", async () => {
    const html = page("refused", PANEL);

    const cut = page(
      "cut",
      `<div style="width: 100px; height: 50px; overflow: hidden"><p style="height: 400px"></p><p class="cut">Cut</p></div>
      <div style="height: 100px; clip-path: inset(0 0 80% 0)"><div class="cut" style="position: relative; top: 60px">Hidden</div></div>
      <div class="cut" style="position: absolute; left: -1000px; width: 40px">Outside</div>`,
    );

    const [clipped, none, several, narrow] = await Promise.all([
      run("clipped", cut, "--root", ".cut"),
      run("none", html, "--root", ".off"),
      run("several", html, "--root", ".item"),
      run("narrow", html, "--root", ".wide-only", "--viewport", "800x600,400x600"),
    ]);

    if (none.missing) return;

    for (const { out, stdout } of [clipped, none, several, narrow]) {
      expect(JSON.parse(stdout)).toMatchObject({ ok: false, code: "INVALID_ARGUMENT" });
      expect(existsSync(out)).toBe(false);
    }

    expect(JSON.parse(clipped.stdout).error).toContain("matches no element");
    const { error }: ErrorResult = JSON.parse(several.stdout);
    expect(error).toContain("2 elements");
    expect(error).toMatch(/1380×20 .*"First card".*"Second card"/);
    expect(JSON.parse(narrow.stdout).error).toContain("400×600");
  }, 30_000);
});

test("waits for content that arrives after load, and gives up on a page that never settles", async () => {
  const late = `<style>body { margin: 0 }</style><p id="kind"></p><script>
    const small = new Image(3, 4);
    kind.textContent = [small instanceof Image, small instanceof HTMLImageElement, small.width, small.height].join(" ");
    addEventListener("load", () => setTimeout(() => {
      const probe = new Image();
      probe.onload = () => setTimeout(() => {
        const shown = document.createElement("img");
        shown.src = "/red.png?shown";
        shown.className = "late";
        document.body.append(shown);
      }, 250);
      probe.src = "/red.png?probe";
    }));
  </script>`;

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (!request.url.includes(".png")) return new Response(late, { headers: { "Content-Type": "text/html" } });
      await Bun.sleep(request.url.endsWith("probe") ? 3000 : 1500);

      return new Response(RED, { headers: { "Content-Type": "image/png" } });
    },
  });

  const restless = page(
    "restless",
    `<h1>Restless</h1><b></b><script>
      setInterval(() => document.querySelector("b").replaceWith(document.createElement("b")), 20);
    </script>`,
  );

  try {
    const [settled, endless] = await Promise.all([
      run("late", `http://127.0.0.1:${server.port}/`),
      run("restless", restless),
    ]);

    if (settled.missing) return;
    const { at, shot } = opened(settled.out);
    const image = at("img.late");
    expect(image.kind).toBe("image");
    expect(image.box.slice(2)).toEqual([60, 40]);
    expect(middle(shot, image.box)).toEqual([255, 0, 0]);
    const kind = at("p");
    expect(kind.kind === "text" && textOf(kind)).toBe("true true 3 4");
    expect(opened(endless.out).at("h1").kind).toBe("text");
  } finally {
    server.stop(true);
  }
}, 30_000);

test.concurrent("leaves out elements that are hidden from view, and nothing that paints", async () => {
  const hidden = [
    "position: absolute; clip-path: inset(50%)",
    "clip-path: inset(100%)",
    "position: absolute; clip: rect(0 0 0 0)",
    "position: absolute; clip: rect(1px, 1px, 1px, 1px)",
    "position: absolute; width: 1px; height: 1px; overflow: hidden",
  ];

  const { out, stdout, missing } = await run(
    "hidden",
    page(
      "hidden",
      `<style>.sr { margin: -1px } i, b, u, s { display: block; width: 40px; height: 40px; background: red }</style>
      ${hidden.map((css) => `<div class="sr" style="${css}">HIDDEN</div>`).join("")}
      <p>Save<span class="sr" style="${hidden[0]}"><em>HIDDEN and long enough to widen the line</em></span></p>
      <i style="position: absolute; width: 1px; height: 1px; overflow: hidden; background: none; box-shadow: 90px 90px red"></i>
      <b style="clip-path: inset(25% 50% 25% 25%)"></b>
      <svg class="framed" width="100" height="20" style="border: 20px solid red; clip-path: inset(0 50px)"></svg>
      <b class="turned" style="width: 240px; transform: rotate(90deg); clip-path: inset(0 30px)"></b>
      <u style="clip: rect(0 0 0 0)"></u>
      <s style="position: absolute; width: 1px; height: 1px; background: none">Spills</s>`,
    ),
  );

  if (missing) return;
  const { at } = opened(out);
  expect(readFileSync(join(out, "snapshot.json"), "utf8")).not.toContain("HIDDEN");
  expect(JSON.parse(stdout).warnings.join("\n")).not.toContain(".sr");
  expect(at("b.turned").kind).toBe("frame");
  expect(at("svg.framed").kind).toBe("svg");
  const save = at("p");
  expect(save.kind === "text" && textOf(save)).toBe("Save");
  expect(save.kind === "text" && save.content[2]).toBeLessThan(50);

  for (const tag of ["i", "b", "u"]) expect(at(tag).kind).toBe("frame");
  const spilling = at("s");
  expect(spilling.kind === "text" && textOf(spilling)).toBe("Spills");
}, 30_000);

test.concurrent("bakes color filters into the images they tint, and keeps other bytes and effects", async () => {
  const { out, missing } = await run(
    "filters",
    page(
      "filters",
      `<style>body > * { display: block; margin: 0 0 10px } div { width: 60px; height: 40px } img { display: block }</style>
      <img class="plain" src="red.png">
      <img class="same" src="red.png" style="filter: grayscale(0)">
      <img class="gray" src="red.png" style="filter: grayscale(1) blur(1px)">
      <div class="outer" style="filter: sepia(1)"><img class="inner" src="red.png" style="filter: grayscale(1)"></div>
      <div class="backdrop" style="filter: invert(1); background: url(red.png)"></div>
      <canvas class="drawn" width="60" height="40" style="filter: hue-rotate(90deg)"></canvas>
      <div class="caption" style="filter: brightness(0.5)"><p>Caption</p><img class="dim" src="red.png"></div>
      <script>
        const context = document.querySelector("canvas").getContext("2d");
        context.fillStyle = "red";
        context.fillRect(0, 0, 60, 40);
      </script>`,
    ),
  );

  if (missing) return;
  const { at, shot, snapshot } = opened(out);

  const assetOf = (selector: string) => {
    const el = at(selector);
    const name = el.kind === "image" ? el.image : el.kind === "frame" ? el.bgImages[0] : "";
    const ext = snapshot.assets[name].mime === "image/jpeg" ? "jpg" : "png";

    return readFileSync(join(out, `assets/img/${name}.${ext}`));
  };

  expect(assetOf("img.plain").equals(RED)).toBe(true);
  expect(assetOf("img.same").equals(RED)).toBe(true);

  for (const selector of ["img.gray", "img.inner", "div.backdrop", "canvas.drawn", "img.dim"]) {
    const baked = PNG.sync.read(assetOf(selector));
    const drawn = middle(shot, at(selector).box);
    expect(drawn).not.toEqual([255, 0, 0]);
    expect(Math.max(...middle(baked, [0, 0, 60, 40]).map((v, i) => Math.abs(v - drawn[i])))).toBeLessThanOrEqual(2);
  }

  const filters = ["img.gray", "img.inner", "div.outer", "div.backdrop", "div.caption", "img.dim"];
  expect(filters.map((s) => at(s).style.filter)).toEqual([
    "blur(1px)",
    undefined,
    undefined,
    undefined,
    "brightness(0.5)",
    undefined,
  ]);
}, 30_000);

test.concurrent("places field text where the field draws it, and records authored grid tracks and slots", async () => {
  const fields = {
    right: `value="1250" style="text-align: right; font-variant-numeric: tabular-nums; display: flex"`,
    center: `placeholder="Search" style="text-align: center"`,
    rtl: `value="1250" dir="rtl"`,
    left: `value="1250"`,
    long: `value="${"wide ".repeat(30)}" style="text-align: right"`,
  };

  const { out, missing } = await run(
    "fields",
    page(
      "fields",
      `<style>
        input { display: block; box-sizing: border-box; width: 200px; height: 40px; margin: 0 0 10px; padding: 0 12px;
          border: 1px solid #ddd; font: 20px Arial; color: #000 }
        input::placeholder { color: #000 }
      </style>
      ${Object.entries(fields)
        .map(([name, attributes]) => `<input class="${name}" ${attributes}>`)
        .join("")}
      <div class="tracks" data-slot="card-header" style="display: grid; grid-template-columns: 1fr auto"><p>A</p><p>B</p></div>
      <div class="zoomed" style="display: grid; zoom: 2; grid-template-columns: 100px minmax(0, 1fr)"><p>A</p><p>B</p></div>
      <div class="implicit" style="display: grid"><p>A</p></div>`,
    ),
  );

  if (missing) return;
  const { at, shot } = opened(out);

  const field = (name: string) => {
    const el = at(`input.${name}`);

    if (el.kind !== "frame") throw new Error(`${name} is not a frame`);

    return { el, text: el.children[0] };
  };

  for (const name of ["right", "center", "rtl", "left"]) {
    const { el, text } = field(name);
    const [x, y, w, h] = el.box;
    const [left, right] = inkBoundsExclusive(shot, [x + 2, y + 2, w - 4, h - 4]);
    expect(Math.abs(text.box[0] - left)).toBeLessThan(3);
    expect(Math.abs(text.box[0] + text.box[2] - right)).toBeLessThan(3);
  }

  const long = field("long");
  expect(long.text.box.slice(0, 1)).toEqual([long.el.box[0] + 13]);
  expect(long.text.box[2]).toBe(174);

  const alignment = (name: string) => {
    const el = normalize(field(name).el);
    const container = el.kind === "frame" && containerOf(el);

    return container && container.mode !== "GRID" && container.cross;
  };

  expect(["left", "center", "right"].map(alignment)).toEqual(["MIN", "CENTER", "MAX"]);
  expect(at("div.tracks").style.gridTemplate).toBe("1fr auto");
  expect(at("div.zoomed").style.gridTemplate).toBe("200px minmax(0px, 1fr)");
  expect(at("div.implicit").style).not.toHaveProperty("gridTemplate");
  expect([at("div.tracks").slot, at("div.zoomed").slot]).toEqual(["card-header", undefined]);
}, 30_000);

test.skipIf(process.platform === "win32")(
  "captures light colors in a browser set to dark, since the tokens are the light ones",
  async () => {
    let browser: string;

    try {
      browser = findBrowser(true);
    } catch {
      return;
    }

    const dark = join(dir, "dark-browser");
    writeFileSync(dark, `#!/bin/sh\nexec "${browser}" --force-dark-mode "$@"\n`);
    chmodSync(dark, 0o755);

    const html = page(
      "scheme",
      `<style>:root{--ink:rgb(10,20,30)}@media(prefers-color-scheme:dark){:root{--ink:rgb(240,250,255)}}p{color:var(--ink)}</style><p>Ink</p>`,
    );

    const { out } = await runIn({ FIGDRIVER_BROWSER: dark }, "scheme", html);
    const text = opened(out).all.find((el) => el.kind === "text");
    expect(text?.kind === "text" && text.runs[0].color).toBe("rgb(10, 20, 30)");
  },
  30_000,
);

test("keeps images on a page whose content security policy blocks blob URLs", async () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"><path d="M0 0h30v20H0z" fill="#f00"/></svg>`;

  const server = Bun.serve({
    port: 0,
    fetch: ({ url }) =>
      url.endsWith("/logo.svg")
        ? new Response(svg, { headers: { "content-type": "image/svg+xml" } })
        : new Response(`<!doctype html><img src="/logo.svg">`, {
            headers: { "content-type": "text/html", "content-security-policy": "img-src 'self'" },
          }),
  });

  try {
    const { out, stdout, missing } = await run("policy", server.url.href);

    if (missing) return;
    const result: CaptureResult = JSON.parse(stdout);
    expect(result.skippedImages).toEqual([]);
    expect(opened(out).all.filter((el) => el.kind === "image")).toHaveLength(1);
  } finally {
    await server.stop(true);
  }
}, 30_000);
