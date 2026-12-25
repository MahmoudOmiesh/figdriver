import { normalize } from "../src/core/layout";
import { nameOf, titleCase } from "../src/core/naming";
import type { El, Snapshot } from "../src/core/snapshot";
import { helpersIn, sourceOf, suggestComponents } from "../src/core/suggest";

const isScreen = (root: El, children: El[], [width, height]: Snapshot["viewport"]) => {
  const [x, y, w, h] = children[0]?.box ?? [];

  return (
    root.tag === "body" &&
    children.length === 1 &&
    x === 0 &&
    y === 0 &&
    Math.abs(w - width) < 1 &&
    Math.abs(h - height) < 1
  );
};

export function starter(name: string, snapshot: Snapshot) {
  const root = normalize(snapshot.root);
  const siblings = root.kind === "frame" ? root.children : [];
  const children = siblings.filter((el) => el.box[2] > 0 && el.box[3] > 0);
  const top = children.length ? children : [root];
  const screen = isScreen(root, siblings, snapshot.viewport);
  const counts = new Map<string, number>();

  for (const el of siblings) for (const cls of el.cls) counts.set(cls, (counts.get(cls) ?? 0) + 1);

  const keyOf = (el: El) => el.cls.find((cls) => counts.get(cls) === 1);

  const names = top.map((el) => {
    const key = keyOf(el);

    return key?.includes("--") && !key.includes("__") ? titleCase(key.split("--").pop()!) : nameOf(el);
  });

  const taken = new Set<string>();

  for (const base of names) {
    let unique = base;

    for (let i = 2; taken.has(unique); i++) unique = `${base} ${i}`;
    taken.add(unique);
  }

  const unique = [...taken];

  const rule = (el: El) => {
    if (el === root) return "(_el, parent) => !parent";

    if (/^(body|html)$/.test(el.tag)) return `section(is(${JSON.stringify(el.tag)}))`;

    if (screen && el.slot) return `section(slot(${JSON.stringify(el.slot)}))`;
    const key = keyOf(el);
    const match = key ? `has(${JSON.stringify(key)})` : `at(${siblings.indexOf(el)}, ${JSON.stringify(el.tag)})`;

    return `section(${match})`;
  };

  const sections = top.map((el, i) => `    { name: ${JSON.stringify(unique[i])}, match: ${rule(el)} },\n`).join("");

  const components = suggestComponents(root)
    .suggestions.map((s) => `    ${sourceOf(s, "    ")},\n`)
    .join("");

  const helpers = [
    ...(children.length
      ? [
          `const section = (match: Match): Match => (el, parent) => parent?.tag === ${JSON.stringify(root.tag)} && match(el, parent);`,
        ]
      : []),
    ...(sections.includes("section(at(")
      ? [
          'const at = (index: number, tag: string): Match => (el, parent) => el.tag === tag && parent?.kind === "frame" && parent.children[index] === el;',
        ]
      : []),
    ...helpersIn(sections + components),
  ];

  const types = ["El", "Match"].filter((type) => new RegExp(`\\b${type}\\b`).test(helpers.join("\n")));

  return `import { importDesign${types.map((type) => `, type ${type}`).join("")} } from "figdriver";
import { images, videos } from "./assets.gen";
import snapshot from "./snapshot.json";

${helpers.map((h) => `${h}\n`).join("")}
importDesign({
  name: ${JSON.stringify(titleCase(name))},
  snapshot,
  images,
  videos,
${screen ? "  screens: true,\n" : ""}  sections: [
${sections}  ],
  components: ${components ? `[\n${components}  ]` : "[]"},
});
`;
}
