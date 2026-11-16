// Exports the Make embed (the tallest CODE_INSTANCE on the page) and the imported Landing Page at 1x, with each section's source box.
// bun scripts/cdp.ts eval scripts/parity.js
(async () => {
  const page = figma.currentPage;
  const ref = page.children.filter((n) => n.type === "CODE_INSTANCE").sort((a, b) => b.height - a.height)[0];
  const landing = page.findOne((n) => n.type === "FRAME" && n.name === "Landing Page" && n.parent.type === "SECTION" && !!n.parent.getSharedPluginData("designtofigma", "import"));
  if (!ref || !landing) throw new Error("Need a CODE_INSTANCE and an imported Landing Page on the current page");
  const png = async (n) => figma.base64Encode(await n.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: 1 } }));
  const wasVisible = ref.visible;
  ref.visible = true;
  const refPng = await png(ref).finally(() => { ref.visible = wasVisible; });
  return {
    ref: refPng,
    ours: await png(landing),
    sections: landing.children.map((s) => ({ name: s.name, box: JSON.parse(s.getSharedPluginData("designtofigma", "box")), y: s.y, height: s.height })),
  };
})()
