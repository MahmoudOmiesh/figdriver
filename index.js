const message =
  "design-to-figma runs inside a Figma file, not here. Bundle a spec with `npx d2f build <dir>`, or build it in Figma with `npx d2f run <dir>`.";

export function importDesign() {
  throw new Error(message);
}

throw new Error(message);
