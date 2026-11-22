import { nameOf, titleCase } from "../src/core/naming";
import type { El, Snapshot } from "../src/core/snapshot";

/**
 * A spec that builds as captured: one section per top-level element, matched by its first class, or by its tag and box when it has
 * none. A page with no top-level elements is one section.
 */
export function starter(name: string, snapshot: Snapshot) {
  const all =
    snapshot.root.kind === "frame" && snapshot.root.children.length ? snapshot.root.children : [snapshot.root];

  // One rule per class: a second rule for the same class would match nothing.
  const top = all.filter((el, i) => !el.cls.length || all.findIndex((o) => o.cls[0] === el.cls[0]) === i);
  const names = top.map(nameOf);

  const unique = names.map((n, i) =>
    names.indexOf(n) === i ? n : `${n} ${names.slice(0, i + 1).filter((m) => m === n).length}`,
  );

  const rule = (el: El) =>
    el.cls.length ? `has(${JSON.stringify(el.cls[0])})` : `at(${JSON.stringify(el.tag)}, ${JSON.stringify(el.box)})`;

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
