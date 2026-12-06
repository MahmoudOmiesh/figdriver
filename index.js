const message =
  "figdriver runs inside a Figma file, not here. Bundle a spec with `npx figdriver import plugin <dir>`, or build it in Figma with `npx figdriver import run <dir>`.";

export function importDesign() {
  throw new Error(message);
}

throw new Error(message);
