import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { PNG } from "pngjs";
import { parseColor } from "../src/core/css";
import type { SectionShot } from "../src/core/protocol";
import type { BuiltDesign, FileRef, PageRef, ParityResult, ParitySection } from "./result";
import { Problem, slug } from "./shared";

// Match ImageMagick's `compare -metric AE -fuzz 10%` channel threshold.
const FUZZ = 0.1 * 255;
const HIGHLIGHT = [241, 0, 30];
const LOWLIGHT = [255, 255, 255];

/** A region of `png` on a canvas, its clear pixels composited over `under`, an RGB triple. */
function region(png: PNG, [x, y, w, h]: number[], [canvasW, canvasH]: number[], under = LOWLIGHT) {
  const out = new PNG({ width: canvasW, height: canvasH });
  out.data.fill(255);
  const maxJ = Math.min(h, canvasH, png.height - y);
  const maxI = Math.min(w, canvasW, png.width - x);

  for (let j = Math.max(0, -y); j < maxJ; j++) {
    for (let i = Math.max(0, -x); i < maxI; i++) {
      const [p, o] = [4 * ((y + j) * png.width + x + i), 4 * (j * canvasW + i)];
      const alpha = png.data[p + 3] / 255;

      for (let c = 0; c < 3; c++) out.data[o + c] = Math.round(alpha * png.data[p + c] + (1 - alpha) * under[c]);
    }
  }

  return out;
}

/** `bg` is the hex color the section sat on in the page, which the rebuild's clear parts are composited over. White by default. */
export function compareSection(page: PNG, [x, y, w, h]: number[], rebuilt: PNG, bg?: string) {
  const c = bg ? parseColor(bg) : undefined;
  const under = c ? [c.r, c.g, c.b].map((v) => Math.round(v * 255)) : LOWLIGHT;
  const [cw, ch] = [Math.max(w, rebuilt.width), Math.max(h, rebuilt.height)];

  if (cw === 0 || ch === 0) {
    return {
      sheet: PNG.sync.write(new PNG({ width: 1, height: 1 })),
      mismatch: 0,
      compared: [cw, ch] satisfies [number, number],
    };
  }

  const [a, b] = [
    region(page, [x, y, w, h], [cw, ch]),
    region(rebuilt, [0, 0, rebuilt.width, rebuilt.height], [cw, ch], under),
  ];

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

export async function runParity(
  dir: string,
  build: BuiltDesign,
  loadSections: (nodes: string[]) => Promise<readonly [FileRef, PageRef, SectionShot[]]>,
  say: (line: string) => void,
): Promise<ParityResult> {
  const reference = `${dir}/ref/page.png`;

  if (!existsSync(reference))
    throw new Problem(
      `No ${reference}. \`figwright capture\` saves one from a URL or file. For a Figma Make embed, export the CODE_INSTANCE node with \`figwright shot ${reference} <id>\`.`,
    );

  const [file, page, found] = await loadSections(build.nodes);

  if (!found.length)
    throw new Problem(
      `The build of "${build.name}" on page "${build.page.name}" holds no sections. Build it again: figwright run ${dir} --file ${file.key}`,
    );
  say(
    `Comparing the build of ${build.name} that the last run left on page "${build.page.name}"${build.owner === build.name ? "" : ", its draft"}.`,
  );

  const out = `${dir}/out/parity`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const source = PNG.sync.read(readFileSync(reference));

  const sections: ParitySection[] = found.map((section, i) => {
    const box = section.box.map(Math.round);
    const rebuilt = PNG.sync.read(Buffer.from(section.png, "base64"));
    const { sheet, mismatch, compared } = compareSection(source, box, rebuilt, section.bg);
    const path = `${out}/${i + 1}-${slug(section.name.replace(/^Section\//, ""))}.png`;
    writeFileSync(path, sheet);

    return {
      name: section.name,
      id: section.id,
      source: [box[2], box[3]],
      rebuilt: [rebuilt.width, rebuilt.height],
      compared,
      mismatch,
      file: path,
    };
  });

  for (const p of sections)
    say(
      `${p.name}  source ${p.source.join("×")}, rebuilt ${p.rebuilt.join("×")}, ${(100 * p.mismatch).toFixed(2)}% differs  ${p.file}`,
    );
  say(
    "Each file shows source | rebuilt | diff over the larger of the two sizes. Read the images: a low percentage can still hide a shifted block.",
  );

  return {
    command: "parity",
    ok: true,
    design: build.name,
    build,
    file,
    page,
    sections,
    warnings: [],
    files: sections.map((p) => p.file),
  };
}
