// Compares the imported Landing Page against a 1x export of the Make embed it came from, one section band at a time.
// bun scripts/parity.ts [design]  -> out/parity/<n>-<section>.png (reference | import | diff) and a table of mismatched pixels
import { copyFileSync, mkdirSync } from "node:fs";

type Section = { name: string; box: [number, number, number, number]; y: number; height: number };
const OUT = "out/parity";
const FUZZ = "10%";

mkdirSync(OUT, { recursive: true });
const design = process.argv[2] ?? "takamol";
const exported = await Bun.$`bun scripts/cdp.ts eval scripts/parity.js`.json() as { ours: string; sections: Section[] };
copyFileSync(`designs/${design}/ref/embed.png`, `${OUT}/reference.png`);
await Bun.write(`${OUT}/import.png`, Buffer.from(exported.ours, "base64"));

const width = exported.sections[0].box[2];
const top = exported.sections[0].box[1];
const rows: Record<string, string | number>[] = [];
for (const [i, s] of exported.sections.entries()) {
  const y = Math.round(s.box[1] - top), h = Math.round(s.box[3]);
  const name = s.name.split("/").pop()!.toLowerCase();
  const crop = (file: string, out: string) => Bun.$`magick ${file} -crop ${width}x${h}+0+${y} +repage -background white -extent ${width}x${h} ${out}`.quiet();
  const [ref, ours, diff] = ["ref", "ours", "diff"].map((k) => `${OUT}/.${name}-${k}.png`);
  await crop(`${OUT}/reference.png`, ref);
  await crop(`${OUT}/import.png`, ours);
  const compare = await Bun.$`compare -metric AE -fuzz ${FUZZ} ${ref} ${ours} ${diff}`.nothrow().quiet();
  const pixels = parseFloat(compare.stderr.toString());
  const file = `${OUT}/${i + 1}-${name}.png`;
  await Bun.$`magick ${ref} ${ours} ${diff} +append ${file}`.quiet();
  rows.push({ section: s.name, band: `${y}+${h}`, drift: Math.round(s.y - y), mismatch: `${((100 * pixels) / (width * h)).toFixed(2)}%`, file });
}
await Bun.$`magick ${OUT}/reference.png ${OUT}/import.png +append -resize 50% ${OUT}/page.png`.quiet();
console.table(rows);
console.log(`${OUT}/page.png`);
