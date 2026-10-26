// Structural audit of the generated file. Run in the Figma tab: bun scripts/cdp.ts eval scripts/audit.js
(async () => {
  const pages = figma.root.children;
  const screens = pages.find((p) => p.name === "📱 Screens");
  const components = pages.find((p) => p.name === "🧩 Components");
  await screens.loadAsync();
  await components.loadAsync();
  const inInstance = (n) => { for (let p = n.parent; p; p = p.parent) if (p.type === "INSTANCE") return true; return false; };
  const owned = (page) => page.findAll((n) => !inInstance(n));
  const path = (n) => { const parts = []; for (let p = n; p && p.type !== "PAGE"; p = p.parent) parts.unshift(p.name); return parts.join(" › "); };
  const unboundSolid = (n) => "fills" in n && Array.isArray(n.fills) && !n.fillStyleId &&
    n.fills.some((f) => f.type === "SOLID" && f.visible !== false && !(f.boundVariables && f.boundVariables.color));
  const report = {};
  for (const [label, page] of [["screens", screens], ["components", components]]) {
    const nodes = owned(page);
    const frames = nodes.filter((n) => (n.type === "FRAME" || n.type === "COMPONENT") && !n.name.match(/^(Signal|Wifi|Battery|Wave)$/) && !(n.parent && n.parent.type === "SECTION" && n.type === "COMPONENT" && n.name.startsWith("Icon/")));
    report[label] = {
      frames: frames.length,
      framesWithoutAutoLayout: frames.filter((n) => n.layoutMode === "NONE").map(path),
      texts: nodes.filter((n) => n.type === "TEXT").length,
      textsWithoutStyle: nodes.filter((n) => n.type === "TEXT" && !n.textStyleId).map(path),
      unboundSolidFills: nodes.filter(unboundSolid).map(path),
      instances: nodes.filter((n) => n.type === "INSTANCE").length,
    };
  }
  const sets = components.findAllWithCriteria({ types: ["COMPONENT_SET"] });
  const comps = components.findAllWithCriteria({ types: ["COMPONENT"] }).filter((c) => c.parent.type !== "COMPONENT_SET");
  report.componentProperties = Object.fromEntries([...sets, ...comps].filter((c) => !c.name.startsWith("Icon/")).map((c) => [
    c.name, Object.entries(c.componentPropertyDefinitions).map(([k, d]) => `${k.split("#")[0]}:${d.type}`),
  ]));
  const screenInstances = screens.findAllWithCriteria({ types: ["INSTANCE"] });
  const mains = await Promise.all(screenInstances.map((i) => i.getMainComponentAsync()));
  report.detachedOrRemote = mains.filter((m) => !m || m.remote).length;
  report.gradientStopsBound = (await figma.getLocalPaintStylesAsync()).map((s) => [s.name, s.paints[0].gradientStops.every((g) => g.boundVariables && g.boundVariables.color)]);
  return report;
})()
