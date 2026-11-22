// Image comparison for `figwright parity`: a section of the source page beside its rebuild and the pixels where they differ.
import { PNG } from "pngjs";

/** A pixel differs when any of its channels is more than 10% apart, as ImageMagick's `compare -metric AE -fuzz 10%` counts. */
const FUZZ = 0.1 * 255;

/** ImageMagick's default diff tints: differing pixels go red, the rest fade toward white. */
const HIGHLIGHT = [241, 0, 30];
const LOWLIGHT = [255, 255, 255];

/** The w×h region of `png` at (x, y), flattened onto white. Whatever falls outside the image is white. */
function region(png: PNG, x: number, y: number, w: number, h: number) {
  const out = new PNG({ width: w, height: h });
  out.data.fill(255);

  for (let j = Math.max(0, -y); j < Math.min(h, png.height - y); j++) {
    for (let i = Math.max(0, -x); i < Math.min(w, png.width - x); i++) {
      const [p, o] = [4 * ((y + j) * png.width + x + i), 4 * (j * w + i)];
      const alpha = png.data[p + 3] / 255;

      for (let c = 0; c < 3; c++) out.data[o + c] = Math.round(alpha * png.data[p + c] + (1 - alpha) * 255);
    }
  }

  return out;
}

/**
 * Crops the page to the section's box and compares it with the rebuild over the union of both sizes, so area only one of them
 * covers counts as mismatch. Returns `source | rebuilt | diff` side by side, the share of pixels that differ, and the compared size.
 */
export function compareSection(page: PNG, [x, y, w, h]: number[], rebuilt: PNG) {
  const [cw, ch] = [Math.max(w, rebuilt.width), Math.max(h, rebuilt.height)];
  const source = region(page, x, y, w, h);
  const [a, b] = [region(source, 0, 0, cw, ch), region(rebuilt, 0, 0, cw, ch)];
  const diff = new PNG({ width: cw, height: ch });
  let differing = 0;

  for (let o = 0; o < a.data.length; o += 4) {
    const [i, j] = [(o / 4) % cw, Math.floor(o / 4 / cw)];
    const outside = i >= w || j >= h || i >= rebuilt.width || j >= rebuilt.height;
    const differs = outside || [0, 1, 2].some((c) => Math.abs(a.data[o + c] - b.data[o + c]) > FUZZ);

    if (differs) differing++;
    const tint = differs ? HIGHLIGHT : LOWLIGHT;

    for (let c = 0; c < 3; c++) diff.data[o + c] = Math.round(0.2 * a.data[o + c] + 0.8 * tint[c]);
    diff.data[o + 3] = 255;
  }

  const sheet = new PNG({ width: 3 * cw, height: ch });

  for (const [k, img] of [a, b, diff].entries()) PNG.bitblt(img, sheet, 0, 0, cw, ch, k * cw, 0);

  return {
    sheet: PNG.sync.write(sheet),
    mismatch: differing / (cw * ch),
    compared: [cw, ch] satisfies [number, number],
  };
}
