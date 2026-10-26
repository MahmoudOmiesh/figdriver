// Exports each screen at 2x as base64 PNG, keyed by frame name.
(async () => {
  const page = figma.root.children.find((p) => p.name === "📱 Screens");
  await page.loadAsync();
  const out = {};
  for (const f of page.findAll((n) => n.type === "FRAME" && n.parent.type === "SECTION")) {
    out[f.name] = figma.base64Encode(await f.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: 2 } }));
  }
  return out;
})()
