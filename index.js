const message =
  "figrun runs inside a Figma file, not here. Bundle a spec with `npx figrun import plugin <dir>`, or build it in Figma with `npx figrun import run <dir>`.";

export function importDesign() {
  throw new Error(message);
}

throw new Error(message);
