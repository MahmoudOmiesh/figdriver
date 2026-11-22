const message =
  "figwright runs inside a Figma file, not here. Bundle a spec with `npx figwright build <dir>`, or build it in Figma with `npx figwright run <dir>`.";

export function importDesign() {
  throw new Error(message);
}

throw new Error(message);
