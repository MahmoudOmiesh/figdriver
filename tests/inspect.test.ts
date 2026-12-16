import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectImageFormat, writeImageFills } from "../cli/commands/verify";
import { cssCropTransform, cssGradientAngle, gradientOf } from "../src/core/css";
import {
  compactInspect,
  countSubtreeNodes,
  diffInstanceDescendants,
  layerToDescendants,
  sectionPlanOf,
  stripAppearance,
} from "../src/core/inspect";
import type { ImageFillExport, Layer } from "../src/core/protocol";

describe("cssGradientAngle", () => {
  test("round-trips CSS linear-gradient angles across square and non-square boxes", () => {
    for (const [w, h] of [
      [200, 200],
      [400, 100],
      [100, 400],
    ] as const) {
      for (const deg of [0, 30, 45, 90, 135, 180, 225, 270, 315]) {
        const g = gradientOf(`linear-gradient(${deg}deg, #ff0000, #0000ff)`, w, h);
        expect(g?.type).toBe("GRADIENT_LINEAR");

        if (g?.type !== "GRADIENT_LINEAR") continue;
        expect(cssGradientAngle(g.gradientTransform, w, h)).toBeCloseTo(deg, 1);
      }
    }
  });

  test("rejects degenerate dimensions, zero direction, and malformed transforms", () => {
    expect(
      cssGradientAngle(
        [
          [1, 0, 0],
          [0, 1, 0],
        ],
        0,
        100,
      ),
    ).toBeUndefined();
    expect(
      cssGradientAngle(
        [
          [0, 0, 0.5],
          [0, 1, 0],
        ],
        100,
        100,
      ),
    ).toBeUndefined();
    expect(cssGradientAngle([[1, 0]], 100, 100)).toBeUndefined();
  });
});

describe("cssCropTransform", () => {
  test("inverts axis-aligned CROP matrices into translate + scale CSS transforms", () => {
    // Shows the bottom-right half of the image (u = 0.5x + 0.5, v = 0.5y + 0.5) => translate(-100%, -100%) scale(2, 2).
    expect(
      cssCropTransform([
        [0.5, 0, 0.5],
        [0, 0.5, 0.5],
      ]),
    ).toBe("translate(-100%, -100%) scale(2, 2)");

    // Identity crop
    expect(
      cssCropTransform([
        [1, 0, 0],
        [0, 1, 0],
      ]),
    ).toBe("translate(0%, 0%) scale(1, 1)");
  });

  test("inverts rotated CROP matrices with aspect-ratio correction and rejects singular matrices", () => {
    // 90deg rotation on a 2:1 box: (0,1) -> (0,0) in image space, so inverse translates y by +100%.
    const rotated = cssCropTransform(
      [
        [0, -1, 1],
        [1, 0, 0],
      ],
      [200, 100],
    );

    expect(rotated).toBe("translate(0%, 100%) matrix(0, -0.5, 2, 0, 0, 0)");

    // Rotated crop without owner size cannot be aspect-corrected
    expect(
      cssCropTransform([
        [0, -1, 1],
        [1, 0, 0],
      ]),
    ).toBeUndefined();

    // Singular matrix (det === 0)
    expect(
      cssCropTransform([
        [1, 2, 0],
        [2, 4, 0],
      ]),
    ).toBeUndefined();
  });
});

describe("detectImageFormat", () => {
  test("sniffs PNG, JPG, GIF, WEBP magic bytes and falls back to bin", () => {
    expect(detectImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toBe("png");
    expect(detectImageFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
    expect(detectImageFormat(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBe("gif");
    expect(detectImageFormat(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe(
      "webp",
    );
    expect(detectImageFormat(new Uint8Array([0x00, 0x01, 0x02]))).toBe("bin");
    expect(detectImageFormat(new Uint8Array([]))).toBe("bin");
  });
});

describe("diffInstanceDescendants", () => {
  test("reports changed text not already in properties and changed visual styles against baseline", () => {
    const baseline = [
      { path: "Badge", name: "Badge", fills: [{ color: "#2563eb" }] },
      { path: "Title", name: "Title", text: "Starter" },
      { path: "Subtitle", name: "Subtitle", text: "Monthly plan" },
      { path: "Icon", name: "Icon", opacity: 1 },
    ];

    const candidate = [
      { path: "Badge", name: "Badge", fills: [{ color: "#16a34a" }] },
      { path: "Title", name: "Title", text: "Pro" },
      { path: "Subtitle", name: "Subtitle", text: "Annual plan" },
      { path: "Icon", name: "Icon", visible: false as const, opacity: 0.5 },
    ];

    const diff = diffInstanceDescendants(baseline, candidate, { "Plan#1:2": "Pro" });

    expect(diff.textOverrides).toEqual([{ name: "Subtitle", text: "Annual plan" }]);
    expect(diff.styleDiffs).toEqual([
      { path: "Badge", fills: [{ color: "#16a34a" }] },
      { path: "Icon", visible: false, opacity: 0.5 },
    ]);
  });

  test("derives instance baseline descendants from walked layers including duplicate names and nested deduped instances", () => {
    const firstInstanceChildren: Layer[] = [
      { id: "1:1", type: "TEXT", name: "Label", text: "Starter" },
      { id: "1:2", type: "TEXT", name: "Label", text: "$10" },
      {
        id: "1:3",
        type: "INSTANCE",
        name: "Badge",
        deduped: true,
        childCount: 1,
        fills: [{ color: "#111111" }],
      },
    ];

    const deduped = new Map([
      ["1:3", [{ path: "Caption", name: "Caption", text: "Popular", fills: [{ color: "#ffffff" }] }]],
    ]);

    const baseline = layerToDescendants(firstInstanceChildren, deduped);

    expect(baseline).toEqual([
      {
        path: "Label",
        name: "Label",
        visible: undefined,
        opacity: undefined,
        fills: undefined,
        strokes: undefined,
        text: "Starter",
      },
      {
        path: "Label#2",
        name: "Label",
        visible: undefined,
        opacity: undefined,
        fills: undefined,
        strokes: undefined,
        text: "$10",
      },
      {
        path: "Badge",
        name: "Badge",
        visible: undefined,
        opacity: undefined,
        fills: [{ color: "#111111" }],
        strokes: undefined,
        text: undefined,
      },
      { path: "Badge / Caption", name: "Caption", text: "Popular", fills: [{ color: "#ffffff" }] },
    ]);

    const sameCandidate = [
      { path: "Label", name: "Label", text: "Starter" },
      { path: "Label#2", name: "Label", text: "$20" },
      { path: "Badge", name: "Badge", fills: [{ color: "#111111" }] },
      { path: "Badge / Caption", name: "Caption", text: "Popular", fills: [{ color: "#ffffff" }] },
    ];

    const diff = diffInstanceDescendants(baseline, sameCandidate);
    expect(diff.textOverrides).toEqual([{ name: "Label", text: "$20" }]);
    expect(diff.styleDiffs).toBeUndefined();
  });
});

describe("compactInspect", () => {
  const card = (id: string, title: string): Layer => ({
    id,
    type: "FRAME",
    name: `Card ${id}`,
    size: [320, 200],
    layout: { mode: "VERTICAL", gap: 12, padding: [24, 24, 24, 24] },
    fills: [{ color: "#ffffff", variable: "surface/card" }],
    strokes: [{ color: "#e5e7eb", variable: "border/subtle" }],
    effects: [{ type: "DROP_SHADOW", color: "#0000001a", offset: [0, 4], radius: 12 }],
    children: [
      {
        id: `${id}:t`,
        type: "TEXT",
        name: "Title",
        text: title,
        font: ["Inter", "Semi Bold", 18],
        fills: [{ color: "#111827" }],
      },
    ],
  });

  test("deduplicates repeated fills, strokes, effects, and fonts into deterministic style ids", () => {
    const uniqueText: Layer = {
      id: "3:1",
      type: "TEXT",
      name: "Eyebrow",
      text: "NEW",
      font: ["Inter", "Bold", 11],
      fills: [{ color: "#dc2626" }],
    };

    const result = compactInspect([card("1:1", "One"), card("1:2", "Two"), uniqueText], {
      colorProfile: "DISPLAY_P3",
    });

    expect(result.colorProfile).toBe("DISPLAY_P3");
    expect(result.degraded).toBeUndefined();
    expect(result.styles).toBeDefined();
    expect(result.nodes).toHaveLength(3);

    const [first, second, third] = result.nodes!;
    expect(first.fills).toMatch(/^fill_[0-9a-f]{6}$/);
    expect(first.fills).toBe(second.fills);
    expect(first.strokes).toMatch(/^stroke_[0-9a-f]{6}$/);
    expect(first.strokes).toBe(second.strokes);
    expect(first.effects).toMatch(/^effect_[0-9a-f]{6}$/);
    expect(first.effects).toBe(second.effects);
    expect(first.children![0].font).toMatch(/^font_[0-9a-f]{6}$/);
    expect(first.children![0].font).toBe(second.children![0].font);

    // Single-use styles stay inline rather than adding indirection.
    expect(Array.isArray(third.font)).toBe(true);
    expect(Array.isArray(third.fills)).toBe(true);
  });

  test("a wide multilingual tree fits on every page and can be read without losing section ids", () => {
    const layers = Array.from({ length: 1000 }, (_, i) => ({
      id: `1:${i}`,
      name: i === 500 ? "😀".repeat(30_000) : `منتج 🎨 ${i}`,
      type: "FRAME",
    }));

    const ids: string[] = [];
    let offset = 0;

    do {
      const page = compactInspect(layers, { offset });
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(48 * 1024);
      expect(page.sections?.length).toBeGreaterThan(0);
      ids.push(...page.sections!.map((s) => s.id));

      if (page.nextOffset === undefined) break;
      expect(page.nextOffset).toBeGreaterThan(offset);
      offset = page.nextOffset;
    } while (offset < layers.length);

    expect(ids).toEqual(layers.map((l) => l.id));
  });

  test("degrades moderately over-budget trees to layout-only and heavily over-budget trees to section-plan", () => {
    const page: Layer = {
      id: "0:1",
      type: "PAGE",
      name: "Landing",
      children: [
        { id: "1:0", type: "FRAME", name: "Hero", size: [1440, 720], children: [card("1:1", "A"), card("1:2", "B")] },
        {
          id: "2:0",
          type: "FRAME",
          name: "Pricing",
          size: [1440, 900],
          children: [card("2:1", "C"), card("2:2", "D"), { id: "2:3", type: "INSTANCE", name: "CTA", childCount: 4 }],
        },
      ],
    };

    expect(countSubtreeNodes(page)).toBe(1 + 1 + 4 + 1 + 4 + 5);
    expect(sectionPlanOf([page])).toEqual([
      { id: "1:0", name: "Hero", type: "FRAME", size: [1440, 720], nodes: 5 },
      { id: "2:0", name: "Pricing", type: "FRAME", size: [1440, 900], nodes: 10 },
    ]);

    const full = compactInspect([page], { budgetBytes: 100_000 });
    const fullBytes = Buffer.byteLength(JSON.stringify(full));

    const strippedBytes = Buffer.byteLength(
      JSON.stringify({ degraded: "layout-only", note: "", nodes: [stripAppearance(page)] }),
    );

    // Moderate overshoot (< 2x budget) where layout-only fits: degrades to layout-only.
    const moderateBudget = Math.max(strippedBytes + 300, Math.ceil(fullBytes * 0.75));
    const layoutOnly = compactInspect([page], { budgetBytes: moderateBudget });
    expect(layoutOnly.degraded).toBe("layout-only");
    expect(layoutOnly.nodes).toBeDefined();
    expect(layoutOnly.nodes![0].children![0].children![0].fills).toBeUndefined();
    expect(layoutOnly.nodes![0].children![0].children![0].layout?.mode).toBe("VERTICAL");

    // Heavy overshoot (> 2x budget): degrades to section-plan with node counts.
    const plan = compactInspect([page], { budgetBytes: 400 });
    expect(plan.degraded).toBe("section-plan");
    expect(plan.nodes).toBeUndefined();
    expect(plan.sections).toEqual([
      { id: "1:0", name: "Hero", type: "FRAME", size: [1440, 720], nodes: 5 },
      { id: "2:0", name: "Pricing", type: "FRAME", size: [1440, 900], nodes: 10 },
    ]);
  });
});

describe("writeImageFills", () => {
  test("writes SHA-1 named files from actual bytes, ignores untrusted hashes, deduplicates, and warns", () => {
    const dir = mkdtempSync(join(tmpdir(), "fd-img-"));
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);
    const expectedPngSha = createHash("sha1").update(pngBytes).digest("hex");
    const expectedJpgSha = createHash("sha1").update(jpgBytes).digest("hex");

    const exported: ImageFillExport = {
      roots: ["1:1"],
      nodes: [
        {
          id: "1:10",
          name: "Hero Photo",
          images: [{ index: 0, hash: "../../evil-path", scaleMode: "FILL", filtersApplied: true }],
        },
        {
          id: "1:11",
          name: "Thumb",
          images: [
            { index: 0, hash: "../../evil-path", scaleMode: "CROP" },
            { index: 1, hash: "abc123", scaleMode: "FIT" },
          ],
        },
        { id: "1:12", name: "Rich Text", images: [], mixed: true },
      ],
      assets: [
        { hash: "../../evil-path", width: 1200, height: 800, data: pngBytes.toString("base64") },
        { hash: "abc123", width: 640, height: 480, data: jpgBytes.toString("base64") },
      ],
      missing: ["deadbeef"],
    };

    const lines: string[] = [];

    try {
      const result = writeImageFills(dir, exported, (line) => lines.push(line));

      expect(result.files).toEqual([join(dir, `${expectedPngSha}.png`), join(dir, `${expectedJpgSha}.jpg`)]);
      expect(readFileSync(result.files[0])).toEqual(pngBytes);
      expect(readFileSync(result.files[1])).toEqual(jpgBytes);
      expect(result.images).toHaveLength(2);
      expect(result.images[0].nodes).toHaveLength(2);
      expect(result.images[0].sha1).toBe(expectedPngSha);
      expect(result.images[1].format).toBe("jpg");
      expect(result.warnings).toHaveLength(3);
      expect(result.warnings.some((w) => w.includes("1 image hash"))).toBe(true);
      expect(result.warnings.some((w) => w.includes("Hero Photo"))).toBe(true);
      expect(result.warnings.some((w) => w.includes("Rich Text"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test("following a compact section hint keeps a small output budget", () => {
  const layers = Array.from({ length: 30 }, (_, i) => ({ id: `1:${i}`, name: "Section", type: "FRAME" }));
  const page = compactInspect(layers, { budgetBytes: 1024 });
  expect(page.degraded).toBe("section-plan");
  expect(page.note).toContain("--budget-kib 1");
  expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(1024);
});
