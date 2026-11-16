import { COLLECTIONS, createKit, ownedStyleNames, type Kit, type Theme } from "./kit";

declare const IS_PLUGIN: boolean | undefined;

export const PAGE = { components: "🧩 Components", screens: "📱 Screens" } as const;
export const ICONS_GROUP = "Icons";

export type Design<T extends Theme> = {
  /** Shown in the completion toast. */
  name: string;
  /** Name of the section that holds the screens. */
  section: string;
  theme: T;
  /** Runs on the components page. Returns component groups for that page and a builder for the screens. */
  build(kit: Kit<T>, icons: ReturnType<Kit<T>["buildIcons"]>): { components: Record<string, SceneNode[]>; screens(): FrameNode[] };
};

async function removePrevious(theme: Theme) {
  const collections = Object.values<string>(COLLECTIONS);
  for (const c of await figma.variables.getLocalVariableCollectionsAsync()) if (collections.includes(c.name)) c.remove();
  const owned = ownedStyleNames(theme);
  const styles = [
    ...(await figma.getLocalTextStylesAsync()),
    ...(await figma.getLocalPaintStylesAsync()),
    ...(await figma.getLocalEffectStylesAsync()),
  ];
  for (const s of styles) if (owned.has(s.name)) s.remove();
}

/** Lays component groups out as stacked sections inside `parent`, icons in a compact grid and the rest in rows. */
export function layoutComponentsPage(parent: BaseNode & ChildrenMixin, groups: Record<string, SceneNode[]>) {
  let sectionY = 0;
  for (const [title, nodes] of Object.entries(groups)) {
    const section = figma.createSection();
    section.name = title;
    parent.appendChild(section);
    const compact = title === ICONS_GROUP;
    const gap = compact ? 40 : 120;
    const maxRow = compact ? 9 * 64 : 1600;
    let x = 40, y = 80, rowH = 0;
    for (const n of nodes) {
      if (x + n.width > maxRow + 40 && x > 40) {
        x = 40;
        y += rowH + gap;
        rowH = 0;
      }
      section.appendChild(n);
      n.x = x;
      n.y = y;
      x += n.width + gap;
      rowH = Math.max(rowH, n.height);
    }
    section.resizeWithoutConstraints(Math.max(maxRow, x) + 80, y + rowH + 80);
    section.x = 0;
    section.y = sectionY;
    sectionY += section.height + 120;
  }
}

function layoutScreens(screens: FrameNode[], name: string) {
  const section = figma.createSection();
  section.name = name;
  let x = 80;
  for (const s of screens) {
    section.appendChild(s);
    s.x = x;
    s.y = 80;
    x += s.width + 80;
  }
  section.resizeWithoutConstraints(x, Math.max(...screens.map((s) => s.height)) + 160);
  figma.viewport.scrollAndZoomIntoView([section]);
}

/** Builds a design into the open file. Safe to rerun: it replaces only its own pages, collections, and styles. */
async function run<T extends Theme>(design: Design<T>) {
  const fontStyles = new Set(Object.values(design.theme.textStyles).map((t) => t.style));
  await Promise.all([...fontStyles].map((style) => figma.loadFontAsync({ family: design.theme.font, style })));
  await removePrevious(design.theme);
  const kit = createKit(design.theme);

  const stale = figma.root.children.filter((p) => p.name === PAGE.components || p.name === PAGE.screens);
  const componentsPage = figma.createPage();
  componentsPage.name = PAGE.components;
  const screensPage = figma.createPage();
  screensPage.name = PAGE.screens;
  await figma.setCurrentPageAsync(componentsPage);
  for (const p of stale) p.remove();

  const icons = kit.buildIcons();
  const built = design.build(kit, icons);
  layoutComponentsPage(componentsPage, { [ICONS_GROUP]: Object.values<SceneNode>(icons.components), ...built.components });

  await figma.setCurrentPageAsync(screensPage);
  layoutScreens(built.screens(), design.section);
  await kit.flush();

  const summary = {
    variables: kit.variableCount,
    textStyles: kit.textStyleCount,
    components: componentsPage.findAllWithCriteria({ types: ["COMPONENT"] }).length,
    componentSets: componentsPage.findAllWithCriteria({ types: ["COMPONENT_SET"] }).length,
    screenInstances: screensPage.findAllWithCriteria({ types: ["INSTANCE"] }).length,
  };
  figma.notify(`${design.name} generated: ${summary.components} components, ${summary.screenInstances} instances`);
  return summary;
}

/** Entry point for a design bundle. Exposes the run as `designToFigma` for console and CDP callers. */
export function generate<const T extends Theme>(design: Design<T>) {
  const result = run(design);
  if (typeof IS_PLUGIN !== "undefined" && IS_PLUGIN) {
    result.then(() => figma.closePlugin(), (e: Error) => figma.closePlugin(`Failed: ${e.message}`));
  }
  Object.assign(globalThis, { designToFigma: result });
}
