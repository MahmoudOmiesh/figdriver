import { describe, expect, test } from "bun:test";
import { truncateList, withoutImages, type FrameEl, type ImageEl } from "../src/core/snapshot";
import { normalize } from "../src/core/layout";
import type { Pseudo } from "../src/core/types";
import { frame } from "./fixture";

describe("withoutImages", () => {
  test("a pseudo-element keeps the image of its background, and loses only the layers whose image is missing", () => {
    const host = frame("span", [0, 0, 100, 20]);

    const badge: Pseudo = {
      which: "after",
      box: [80, 0, 20, 20],
      flow: false,
      style: { ...host.style, bgImage: 'url("badge.svg"), url("gone.png")', bgSize: "auto", bgPos: "0% 0%" },
      bgImages: ["badge", "gone"],
    };

    const captured = withoutImages({ ...host, pseudos: [badge] }, (name) => name === "gone");
    expect(captured.pseudos[0]).toMatchObject({ bgImages: ["badge"], style: { bgImage: 'url("badge.svg")' } });

    const built = normalize(captured);
    expect(built.kind === "frame" && built.children[0]).toMatchObject({ tag: "::after", bgImages: ["badge"] });
  });

  test("a mask that points into the page's SVG survives, so the import can warn about it, while a mask with a missing image goes", () => {
    const mask = { size: "auto", pos: "0% 0%", repeat: "no-repeat", clip: "border-box", origin: "border-box" };

    const svgMask = frame("div", [0, 0, 100, 100], {
      mask: { ...mask, image: 'url("#cutout")', composite: "add", mode: "match-source", images: [""] },
    });

    const lost = frame("div", [0, 100, 100, 100], {
      mask: { ...mask, image: 'url("gone.png")', composite: "add", mode: "match-source", images: ["gone"] },
    });

    const kept = withoutImages(frame("main", [0, 0, 100, 200], {}, [svgMask, lost]), (name) => name !== "logo");
    expect(kept.children.map((c) => c.style.mask?.image)).toEqual(['url("#cutout")', undefined]);
  });

  test("converts missing image elements into empty frames while keeping fetched ones", () => {
    const kept: ImageEl = { ...frame("img", [0, 0, 100, 100]), kind: "image", image: "hero" };
    const dropped: ImageEl = { ...frame("img", [0, 0, 50, 50]), kind: "image", image: "broken" };
    const root = frame("div", [0, 0, 200, 100], {}, [kept, dropped]);

    const result = withoutImages(root, (name) => name === "broken");
    expect(result.children[0].kind).toBe("image");
    expect(result.children[1].kind).toBe("frame");
  });

  test("keeps an image's still when its video clip was not captured, and drops only the video", () => {
    const img: ImageEl = {
      ...frame("canvas", [0, 0, 100, 100]),
      kind: "image",
      image: "canvas",
      video: "canvas-video",
    };

    const root = frame("div", [0, 0, 100, 100], {}, [img]);

    const result = withoutImages(root, (name) => name === "canvas-video");
    expect(result.children[0]).toMatchObject({ kind: "image", image: "canvas", video: undefined });
    expect(withoutImages(root, () => false).children[0]).toMatchObject({ video: "canvas-video" });
  });

  test("preserves shared single bgSize and bgPos when dropping the first of multiple background layers", () => {
    const el: FrameEl = {
      ...frame("div", [0, 0, 300, 200], {
        bgImage: 'url("a.png"), linear-gradient(rgb(0, 0, 0), rgb(255, 255, 255))',
        bgSize: "cover",
        bgPos: "50% 50%",
      }),
      bgImages: ["missing-a"],
    };

    const result = withoutImages(el, (name) => name === "missing-a");
    expect(result.style.bgImage).toBe("linear-gradient(rgb(0, 0, 0), rgb(255, 255, 255))");
    expect(result.style.bgSize).toBe("cover");
    expect(result.style.bgPos).toBe("50% 50%");
    expect(result.bgImages).toEqual([]);
  });

  test("drops matching per-layer bgSize/bgPos entries and falls back when every layer is removed", () => {
    const partial: FrameEl = {
      ...frame("div", [0, 0, 300, 200], {
        bgImage: 'url("a.png"), url("b.png")',
        bgSize: "cover, contain",
        bgPos: "0% 0%, 100% 100%",
      }),
      bgImages: ["a", "b"],
    };

    const keptSecond = withoutImages(partial, (name) => name === "a");
    expect(keptSecond.style.bgImage).toBe('url("b.png")');
    expect(keptSecond.style.bgSize).toBe("contain");
    expect(keptSecond.style.bgPos).toBe("100% 100%");
    expect(keptSecond.bgImages).toEqual(["b"]);

    const droppedAll = withoutImages(partial, () => true);
    expect(droppedAll.style.bgImage).toBe("none");
    expect(droppedAll.style.bgSize).toBe("auto");
    expect(droppedAll.style.bgPos).toBe("0% 0%");
    expect(droppedAll.bgImages).toEqual([]);
  });
});

describe("truncateList", () => {
  test("joins all items up to max and appends an overflow count past max", () => {
    expect(truncateList(["a", "b"], 3)).toBe("a, b");
    expect(truncateList(["a", "b", "c", "d"], 2)).toBe("a, b, and 2 more");
    expect(truncateList(["x", "y", "z"], 1, "; ")).toBe("x; and 2 more");
  });
});
