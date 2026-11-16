// Structural audit of an import (the top-level nodes tagged by src/import.ts). Run in the Figma tab: bun scripts/cdp.ts eval scripts/audit-import.js
(async () => {
  const roots = figma.currentPage.children.filter((n) => n.getSharedPluginData("designtofigma", "import"));
  const tokens = new Set((await figma.variables.getLocalVariablesAsync()).filter((v) => v.resolvedType === "COLOR").map((v) => {
    const c = Object.values(v.valuesByMode)[0];
    return [c.r, c.g, c.b].map((x) => Math.round(x * 255)).join(",");
  }));
  const inInstance = (n) => { for (let p = n.parent; p; p = p.parent) if (p.type === "INSTANCE") return true; return false; };
  const path = (n) => { const parts = []; for (let p = n; p && p.type !== "PAGE"; p = p.parent) parts.unshift(p.name); return parts.join(" › "); };
  // Section backgrounds and the variant-set outline are page chrome, not design paints.
  const nodes = roots.flatMap((r) => r.findAll((n) => !inInstance(n) && n.type !== "SECTION" && n.type !== "COMPONENT_SET"));
  const rawSolids = (n) => ["fills", "strokes"].flatMap((k) => (Array.isArray(n[k]) ? n[k] : []))
    .filter((p) => p.type === "SOLID" && p.visible !== false && !(p.boundVariables && p.boundVariables.color));
  const raw = nodes.flatMap((n) => rawSolids(n).map((p) => ({ n, rgb: [p.color.r, p.color.g, p.color.b].map((x) => Math.round(x * 255)).join(","), opacity: p.opacity ?? 1 })));
  const texts = nodes.filter((n) => n.type === "TEXT");
  const unstyled = texts.filter((t) => t.getStyledTextSegments(["textStyleId"]).some((s) => !s.textStyleId));
  const isIcon = (n) => n.type === "COMPONENT" && n.name.startsWith("Icon/");
  const frames = nodes.filter((n) => (n.type === "FRAME" || n.type === "COMPONENT") && !isIcon(n));
  const instances = nodes.filter((n) => n.type === "INSTANCE");
  const mains = await Promise.all(instances.map((i) => i.getMainComponentAsync()));
  const rawTextFills = texts.flatMap((t) => t.getStyledTextSegments(["fills"]).flatMap((s) => s.fills))
    .filter((p) => p.type === "SOLID" && !(p.boundVariables && p.boundVariables.color));
  return {
    frames: frames.length,
    framesWithoutAutoLayout: frames.filter((n) => n.layoutMode === "NONE").map(path),
    texts: texts.length,
    textsWithoutStyle: unstyled.map(path),
    instances: instances.length,
    detachedOrRemote: mains.filter((m) => !m || m.remote).length,
    rawSolidPaints: raw.length,
    rawSolidsOnTokenColorTranslucent: raw.filter((r) => tokens.has(r.rgb) && r.opacity < 1).length,
    rawSolidsOnTokenColorOpaque: raw.filter((r) => tokens.has(r.rgb) && r.opacity === 1).map((r) => path(r.n)),
    rawSolidsOffToken: raw.filter((r) => !tokens.has(r.rgb)).length,
    offTokenColors: [...new Set(raw.filter((r) => !tokens.has(r.rgb)).map((r) => r.rgb))].length,
    rawTextFills: rawTextFills.length,
  };
})()
