import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { containerOf, isAbsolute, layoutOf, misfits, normalize, type Parent } from "../src/core/layout";
import { selectorOf, type El, type Snapshot } from "../src/core/snapshot";

const args = Bun.argv.slice(2);
const verbose = args.includes("-v");
const dirs = args.filter((a) => a !== "-v");

if (!dirs.length) {
  console.error("Usage: bun run geometry [-v] <design-dir>...");
  process.exit(1);
}

const round = (b: number[]) => b.map(Math.round).join(",");

for (const dir of dirs) {
  const snapshot: Snapshot = JSON.parse(readFileSync(resolve(dir, "snapshot.json"), "utf8"));
  let containers = 0;
  const off: string[] = [];

  const visit = (el: El, parent?: Parent) => {
    if (el.kind !== "frame") return;
    const layout = layoutOf(el, parent);
    const self: Parent = { el, container: layout.container!, flow: layout.flow, w: layout.place.w, h: layout.place.h };

    if (el.children.some((c) => !isAbsolute(c))) {
      containers++;

      if (!layout.flow) {
        const c = containerOf(el);
        const [first] = misfits({ ...self, container: c, flow: true });

        const how =
          c.mode === "GRID"
            ? `cols ${c.cols.map((t) => `${Math.round(t.px)}${t.type === "FLEX" ? `=${t.fr}fr` : t.type === "HUG" ? "=hug" : ""}`).join(" ")}`
            : `gap ${c.gap} main ${c.main} cross ${c.cross}${c.wrap ? " wrap" : ""}`;

        const why = first
          ? `${selectorOf(first.el)} drawn [${round(first.el.box)}] solved [${first.solved ? round(first.solved) : "none"}]`
          : "negative spacing";

        off.push(`${selectorOf(el)} [${round(el.box)}] ${c.mode} ${how}: ${why}`);
      }
    }

    el.children.forEach((c) => visit(c, self));
  };

  visit(normalize(snapshot.root));
  const share = ((100 * off.length) / containers).toFixed(1);
  console.log(`${basename(dir)}: ${off.length}/${containers} containers place their children absolutely (${share}%)`);

  if (verbose) off.forEach((o) => console.log(`  ${o}`));
}
