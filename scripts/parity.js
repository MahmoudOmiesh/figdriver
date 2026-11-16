// Exports the imported Landing Page at 1x, with each section's source box.
// bun scripts/cdp.ts eval scripts/parity.js
(async () => {
  const landing = figma.currentPage.findOne((n) => n.type === "FRAME" && n.name === "Landing Page" && n.parent.type === "SECTION" && !!n.parent.getSharedPluginData("designtofigma", "import"));
  if (!landing) throw new Error("No imported Landing Page on the current page");
  return {
    ours: figma.base64Encode(await landing.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: 1 } })),
    sections: landing.children.map((s) => ({ name: s.name, box: JSON.parse(s.getSharedPluginData("designtofigma", "box")), y: s.y, height: s.height })),
  };
})()
