// Serializes the generated pages into a stable tree for before/after equivalence diffs.
// bun scripts/cdp.ts eval scripts/snapshot.js > snapshot.json
(async () => {
  const localVars = await figma.variables.getLocalVariablesAsync();
  const vars = Object.fromEntries(localVars.map((v) => [v.id, v.name]));
  const styles = Object.fromEntries([
    ...(await figma.getLocalTextStylesAsync()), ...(await figma.getLocalPaintStylesAsync()), ...(await figma.getLocalEffectStylesAsync()),
  ].map((s) => [s.id, s.name]));
  const r = (n) => Math.round(n * 100) / 100;
  const strip = (o) => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [k.split("#")[0], typeof v === "string" ? v.split("#")[0] : v]));
  const paint = (p) => ({
    type: p.type, opacity: p.opacity, visible: p.visible,
    color: p.color && [r(p.color.r), r(p.color.g), r(p.color.b)],
    bound: p.boundVariables && p.boundVariables.color && vars[p.boundVariables.color.id],
    image: p.imageHash, scale: p.scaleMode,
    stops: p.gradientStops && p.gradientStops.map((s) => [s.position, r(s.color.r), r(s.color.g), r(s.color.b), r(s.color.a)]),
  });
  const paints = (ps) => (Array.isArray(ps) ? ps.map(paint) : "mixed");
  const values = (v) => Object.values(v.valuesByMode).map((x) => (typeof x === "object" ? [r(x.r), r(x.g), r(x.b), r(x.a)] : x));
  const walk = async (n) => {
    const o = { type: n.type, name: n.name };
    if ("width" in n) Object.assign(o, { x: r(n.x), y: r(n.y), w: r(n.width), h: r(n.height) });
    if ("fills" in n) o.fills = paints(n.fills);
    if ("fillStyleId" in n && n.fillStyleId) o.fillStyle = styles[n.fillStyleId];
    if ("strokes" in n) o.strokes = paints(n.strokes);
    if ("effectStyleId" in n && n.effectStyleId) o.effectStyle = styles[n.effectStyleId];
    if ("layoutMode" in n) Object.assign(o, {
      layout: n.layoutMode, gap: n.itemSpacing, pad: [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft],
      align: [n.primaryAxisAlignItems, n.counterAxisAlignItems], clip: n.clipsContent,
    });
    for (const k of ["cornerRadius", "topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius", "opacity", "rotation", "strokeWeight", "strokeAlign", "dashPattern", "overflowDirection", "constraints", "visible"]) {
      if (k in n) o[k] = typeof n[k] === "symbol" ? "mixed" : n[k];
    }
    if ("layoutSizingHorizontal" in n) o.sizing = [n.layoutSizingHorizontal, n.layoutSizingVertical, n.layoutPositioning];
    if ("boundVariables" in n && n.boundVariables) o.boundVars = Object.fromEntries(Object.entries(n.boundVariables).filter(([k]) => !["fills", "strokes"].includes(k)).map(([k, v]) => [k, Array.isArray(v) ? v.map((a) => vars[a.id]) : vars[v.id]]));
    if (n.type === "TEXT") Object.assign(o, { chars: n.characters, textStyle: styles[n.textStyleId], maxLines: n.maxLines, trunc: n.textTruncation });
    if ("componentPropertyReferences" in n && n.componentPropertyReferences) o.refs = strip(n.componentPropertyReferences);
    if (n.type === "COMPONENT" || n.type === "COMPONENT_SET") {
      o.description = n.description;
      if (n.type === "COMPONENT_SET" || n.parent.type !== "COMPONENT_SET") o.props = Object.fromEntries(Object.entries(n.componentPropertyDefinitions).map(([k, d]) => [k.split("#")[0], d.type]));
    }
    if (n.type === "INSTANCE") {
      const m = await n.getMainComponentAsync();
      o.main = m && (m.parent.type === "COMPONENT_SET" ? `${m.parent.name}/${m.name}` : m.name);
      o.exposed = n.isExposedInstance;
    }
    if ("children" in n) o.children = await Promise.all(n.children.map(walk));
    return o;
  };
  const pages = figma.root.children.filter((p) => /Components|Screens/.test(p.name));
  for (const p of pages) await p.loadAsync();
  const styleDetail = async () => ({
    text: (await figma.getLocalTextStylesAsync()).map((s) => [s.name, s.fontName, s.fontSize, s.lineHeight, s.letterSpacing]),
    paint: (await figma.getLocalPaintStylesAsync()).map((s) => [s.name, s.paints.map((p) => ({ ...paint(p), transform: p.gradientTransform, stopVars: p.gradientStops && p.gradientStops.map((g) => g.boundVariables && vars[g.boundVariables.color.id]) }))]),
    effect: (await figma.getLocalEffectStylesAsync()).map((s) => [s.name, s.effects]),
  });
  return {
    variables: localVars.map((v) => [v.name, v.resolvedType, v.scopes, values(v)]).sort(),
    styles: await styleDetail(),
    pages: await Promise.all(pages.map(async (p) => ({ name: p.name, children: await Promise.all(p.children.map(walk)) }))),
  };
})()
