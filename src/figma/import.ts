import { approximations, blendModeOf, hexOf, maskOf } from "../core/css";
import { fontMatcher, foundationsOf, runKey, strokeWidth, svgColor, typeKey } from "../core/foundations";
import {
  isAbsolute,
  layerOrder,
  layoutOf,
  linesCut,
  normalize,
  paintOrder,
  textMismatch,
  type Layout,
  type Parent,
  type Place,
} from "../core/layout";
import { nameOf, textName } from "../core/naming";
import type { Imported, ImportSummary } from "../core/protocol";
import { counterpart, namedLayers, optionalIn, reuseGap, textDefaults, type TextDefault } from "../core/reuse";
import {
  messageOf,
  ownSize,
  selectorOf,
  textOf,
  truncateList,
  walk,
  type El,
  type FrameEl,
  type ImageEl,
  type SvgEl,
  type TextEl,
} from "../core/snapshot";
import { assignRules, droppedContent, type Assigned, type ComponentRule, type ImportSpec } from "../core/spec";
import { createKit, type Kit } from "./kit";
import { own, write } from "./owned";
import { run, type Hook, type Options } from "./rerun";
import { insideInstance } from "./review";

declare const IS_PLUGIN: boolean | undefined;

type Variant = { comp: ComponentNode; el: El; paths: Map<string, number[]> };

type BuiltRule = { node: ComponentNode | ComponentSetNode; variants: Map<string, Variant> };

type Scope = { root: El; component: boolean; library: boolean; paths: Map<string, number[]> };

type Screen = { node: Built; el: El; paths: Map<string, number[]>; page: FrameNode; left: number };

type Built = FrameNode | ComponentNode | InstanceNode | TextNode | RectangleNode;

const TEXT_ALIGN = new Map(
  Object.entries({ center: "CENTER", right: "RIGHT", end: "RIGHT", justify: "JUSTIFIED" } as const),
);

const ICONS_GROUP = "Icons";
const varsKey = (el: El) => JSON.stringify(el.vars ?? {});

// SAFETY: a path in `paths` steps only through frames, the one kind of El with children.
const at = (el: El, path: number[]) => path.reduce((e, i) => (e as FrameEl).children[i], el);
const mainIdOf = (id: string) => id.slice(id.lastIndexOf(";") + 1);
const luminance = (c: RGB) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const flowOf = (name: string) => name.slice(0, Math.max(0, name.lastIndexOf("/")));

const boxKey = ({ style: s, ...el }: El) =>
  JSON.stringify([
    s.bg,
    s.bgImage,
    s.bgSize,
    s.bgPos,
    s.objectFit,
    el.kind === "frame" ? el.bgImages : el.kind === "image" ? [el.image, el.video] : 0,
    s.border,
    s.borderColor,
    s.borderStyle,
    s.borderImage,
    s.radius,
    s.opacity,
    s.shadow,
    s.backdrop,
    s.filter,
    s.mask,
    s.clipPath,
    s.mixBlendMode,
    el.vars,
  ]);

function size(node: FrameNode | ComponentNode | InstanceNode | RectangleNode, el: El, w: Place["w"], h: Place["h"]) {
  const [width, height] = ownSize(el);
  node.layoutSizingHorizontal = w;
  node.layoutSizingVertical = h;

  if (w === "FIXED" || h === "FIXED")
    node.resize(w === "FIXED" ? width : node.width, h === "FIXED" ? height : node.height);
}

const WRAP_SLACK = 1.05;

function fitWrappedText(node: TextNode, el: TextEl) {
  const [, , width, height] = el.box;
  let high = Math.floor(el.wrapWidth ?? width * WRAP_SLACK);

  if (high <= width || node.height <= height + 1) return;
  let low = width;
  node.resize(high, node.height);

  if (node.height > height + 1) {
    node.resize(width, node.height);

    return;
  }

  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    node.resize(mid, node.height);

    if (node.height > height + 1) low = mid;
    else high = mid;
  }

  node.resize(high, node.height);
}

function place(node: Built, el: El, layout: Layout) {
  const p: Place = layout.place;

  if (p.positioning === "ABSOLUTE") node.constraints = p.constraints;

  if (node.type === "TEXT") {
    if (p.w === "HUG") node.textAutoResize = "WIDTH_AND_HEIGHT";
    else {
      node.resize(el.box[2], node.height);
      node.textAutoResize = "HEIGHT";

      if (p.w === "FILL") node.layoutSizingHorizontal = "FILL";
      else if (el.kind === "text") fitWrappedText(node, el);
    }

    const lines = el.kind === "text" && linesCut(el);

    if (lines) {
      node.textTruncation = "ENDING";
      node.maxLines = lines;
    }
  } else size(node, el, p.w, p.h);

  if (p.positioning === "ABSOLUTE") {
    node.x = p.x;
    node.y = p.y;
  } else if (p.cell) {
    if (p.cell.colSpan > 1) node.gridColumnSpan = p.cell.colSpan;

    if (p.cell.rowSpan > 1) node.gridRowSpan = p.cell.rowSpan;

    if (p.w !== "FILL") node.gridChildHorizontalAlign = p.cell.h;

    if (p.h !== "FILL") node.gridChildVerticalAlign = p.cell.v;
  }

  if (layout.maxWidth && "maxWidth" in node) node.maxWidth = layout.maxWidth;

  if (layout.minHeight && "minHeight" in node) node.minHeight = layout.minHeight;

  if (layout.rotation && "rotation" in node) node.rotation = layout.rotation;
}

function reorderChildren(f: FrameNode | ComponentNode, el: FrameEl, nodes: SceneNode[]) {
  const { children } = el;
  const grid = f.layoutMode === "GRID";
  const movable = (i: number) => grid || ("layoutPositioning" in nodes[i] && nodes[i].layoutPositioning === "ABSOLUTE");

  const flexOrGrid = /flex|grid/.test(el.style.display);

  if (!children.some((_, i) => movable(i))) {
    const ranks = children.filter((c) => c.box[2] > 0 && c.box[3] > 0).map((c) => paintOrder(c, flexOrGrid));

    if (ranks.length > 1 && ranks.every((rank, i) => i === 0 || ranks[i - 1] > rank)) f.itemReverseZIndex = true;

    return;
  }

  layerOrder(children, movable, flexOrGrid).forEach((i, pos) => f.insertChild(pos, nodes[i]));
}

function layoutComponentsPage(parent: BaseNode & ChildrenMixin, groups: Record<string, SceneNode[]>) {
  const sections: SectionNode[] = [];
  let sectionY = 0;

  for (const [title, nodes] of Object.entries(groups)) {
    const section = figma.createSection();
    section.name = title;
    parent.appendChild(section);
    const compact = title === ICONS_GROUP;
    const gap = compact ? 40 : 120;
    const maxRow = compact ? 9 * 64 : 1600;

    let x = 40,
      y = 80,
      rowH = 0;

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
    sections.push(section);
  }

  return sections;
}

function exposeProperties(
  rule: ComponentRule,
  rules: ReturnType<typeof assignRules>,
  owner: ComponentNode | ComponentSetNode,
  comps: ComponentNode[],
  iconComps: Map<string, ComponentNode>,
  iconOf: Map<string, ComponentNode>,
  unknownTextProperties: string[],
  elOf: (n: SceneNode) => { el: El; parent?: El } | undefined,
) {
  const named = [...rules.mains.get(rule)!.values()].flatMap((main) => namedLayers(main, rules));
  const names = new Map<El, string>(named.map((l) => [l.el, l.name]));
  const defaults = new Map<El, TextDefault>([...textDefaults(rule, rules).values()].flat().map((t) => [t.el, t]));
  const keys = new Map<string, string>();
  const preferredValues = [...iconComps.values()].map((c) => ({ type: "COMPONENT" as const, key: c.key }));

  const layers = comps.flatMap((comp) => {
    const out: { n: SceneNode; el: El; name: string }[] = [];

    const visit = (n: SceneNode) => {
      const el = n.type === "TEXT" || iconOf.has(n.id) ? elOf(n)?.el : undefined;
      const name = el && names.get(el);

      if (el && name) out.push({ n, el, name });

      if (n.type !== "INSTANCE" && "children" in n) n.children.forEach(visit);
    };

    comp.children.forEach(visit);

    return out;
  });

  const iconsAt = new Map<string, Set<string>>();

  for (const { n, name } of layers) {
    const icon = iconOf.get(n.id);

    if (icon) iconsAt.set(name, (iconsAt.get(name) ?? new Set()).add(icon.id));
  }

  for (const { n, el, name } of layers) {
    if (n.type === "TEXT") {
      const text = defaults.get(el);

      if (!text) continue;
      const id = `TEXT:${text.property}`;
      const key = keys.get(id) ?? owner.addComponentProperty(text.property, "TEXT", text.text);
      n.componentPropertyReferences = { characters: key };
      keys.set(id, key);
    } else if (iconsAt.get(name)!.size === 1) {
      const id = `ICON:${name}`;

      const key =
        keys.get(id) ?? owner.addComponentProperty(name, "INSTANCE_SWAP", iconOf.get(n.id)!.id, { preferredValues });

      n.componentPropertyReferences = { mainComponent: key };
      keys.set(id, key);
    }
  }

  exposeBooleans(rule, owner, comps, elOf);

  const textLayers = new Set(named.flatMap((l) => (l.el.kind === "text" ? [l.name] : [])));

  for (const name of Object.keys(rule.text ?? {})) {
    if (!textLayers.has(name))
      unknownTextProperties.push(
        `${rule.name} has no text layer "${name}". Its text layers: ${[...textLayers].join(", ")}`,
      );
  }
}

function exposeBooleans(
  rule: ComponentRule,
  owner: ComponentNode | ComponentSetNode,
  comps: ComponentNode[],
  elOf: (n: SceneNode) => { el: El; parent?: El } | undefined,
) {
  for (const [name, match] of Object.entries(rule.booleans ?? {})) {
    let key: string | undefined;

    for (const comp of comps) {
      for (const n of comp.findAll((d) => !insideInstance(d))) {
        const at = elOf(n);

        if (!at?.parent || !match(at.el, at.parent)) continue;
        key ??= owner.addComponentProperty(name, "BOOLEAN", true);
        n.componentPropertyReferences = { ...n.componentPropertyReferences, visible: key };
      }
    }
  }
}

async function linkScreens(
  specName: string,
  links: Record<string, string>,
  pages: FrameNode[],
  sectionRules: ComponentRule[],
  resolved: Map<ComponentRule, BuiltRule>,
) {
  const screenByName = new Map(pages.map((p) => [p.name, p]));

  for (const rule of sectionRules) {
    const v = resolved.get(rule)?.variants.get("");

    if (!v) continue;

    for (const [id, path] of v.paths) {
      const dest = at(v.el, path)
        .cls.map((c) => screenByName.get(links[c]))
        .find(Boolean);

      if (!dest) continue;
      const node = await figma.getNodeByIdAsync(id);

      if (!node || !("setReactionsAsync" in node)) continue;

      const navigate: Action = {
        type: "NODE",
        destinationId: dest.id,
        navigation: "NAVIGATE",
        transition: { type: "DISSOLVE", easing: { type: "EASE_OUT" }, duration: 0.2 },
        resetScrollPosition: true,
      };

      await node.setReactionsAsync([{ trigger: { type: "ON_CLICK" }, actions: [navigate] }]);
    }
  }

  figma.currentPage.flowStartingPoints = [{ nodeId: pages[0].id, name: specName }];
  write(pages[0], "flow", specName);
}

function arrangeCanvas(
  spec: ImportSpec,
  kit: Kit,
  pages: FrameNode[],
  sectionEls: { el: El; rule: ComponentRule }[],
  libraryRules: ComponentRule[],
  resolved: Map<ComponentRule, BuiltRule>,
  others: SceneNode[],
  kept: Vector | undefined,
  warnings: Set<string>,
) {
  let x = Math.max(0, ...others.map((n) => n.x + n.width)) + 400;
  const replace = spec.replace ?? spec.snapshot.url.includes(".figma.site");

  const source =
    kept || !replace
      ? undefined
      : // SAFETY: widening to string only lets the check name CODE_INSTANCE, the embed's type, which the plugin typings lack.
        others.find((n) => (n.type as string) === "CODE_INSTANCE" && n.id === spec.snapshot.embed);

  if (replace && !kept && !source) {
    warnings.add(
      "The rebuild was to take the place of the Figma Make embed it was captured from, but the capture names no embed on this page, so it lands beside the page's content and hides nothing.",
    );
  }

  const anchor = kept ?? (source && { x: source.x, y: source.y });
  const y = anchor?.y ?? 0;
  const PAD = 80;

  const wrap = (name: string, fill: (s: SectionNode) => void, origin?: Vector) => {
    const s = own(figma.createSection(), spec.name);
    s.name = name;
    fill(s);
    const kids = s.children;

    for (const k of kids) {
      k.x += PAD;
      k.y += PAD;
    }

    s.resizeWithoutConstraints(
      Math.max(...kids.map((k) => k.x + k.width)) + PAD,
      Math.max(...kids.map((k) => k.y + k.height)) + PAD,
    );

    if (origin) {
      s.x = origin.x - PAD;
      s.y = origin.y - PAD;
    } else {
      s.x = x;
      s.y = y - PAD;
      x += s.width + 200;
    }

    return s;
  };

  const flows = [...new Set(pages.map((p) => flowOf(p.name)))].map((flow) =>
    pages.filter((p) => flowOf(p.name) === flow),
  );

  const landing = wrap(
    spec.screens ? "Screens" : "Landing Page",
    (s) => {
      let top = 0;

      for (const row of flows) {
        let left = 0;

        for (const page of row) {
          s.appendChild(page);
          page.x = left;
          page.y = top;
          left += page.width + 120;
        }

        top += Math.max(...row.map((p) => p.height)) + 240;
      }
    },
    anchor,
  );

  if (anchor) write(landing, "anchor", JSON.stringify(anchor));

  const sections = wrap("Sections", (s) => {
    let top = 0;

    for (const rule of new Set(sectionEls.map((e) => e.rule))) {
      const node = resolved.get(rule)!.node;
      s.appendChild(node);
      node.y = top;
      top += node.height + 120;
    }
  });

  const components = wrap("Components", (s) => {
    const groups = layoutComponentsPage(s, {
      [ICONS_GROUP]: Object.values(kit.iconSet),
      ...Object.fromEntries(libraryRules.map((r) => [r.name, [resolved.get(r)!.node]])),
    });

    for (const group of groups) {
      const rule = libraryRules.find((r) => r.name === group.name);

      if (!rule) continue;
      const backdrops = [...resolved.get(rule)!.variants.values()].map((v) => kit.backdropOf(v.el));

      const dark = backdrops
        .filter((p): p is SolidPaint => !!p && luminance(p.color) < 0.4)
        .sort((a, b) => luminance(a.color) - luminance(b.color));

      if (dark.length * 2 > backdrops.length) group.fills = [{ ...dark[0], opacity: 1 }];
    }
  });

  return { ours: [landing, sections, components], source };
}

function resolvePageBackground(root: El, viewport: [number, number], kit: Kit): Paint[] {
  let background: Paint[] = [
    kit.solidOf(root.style.bg, root) ??
      kit.solidOf("rgb(255, 255, 255)", root) ?? { type: "SOLID", color: { r: 1, g: 1, b: 1 } },
  ];

  walk(root, (el) => {
    const bg = el.box[2] >= viewport[0] && el.box[3] >= viewport[1] - 1 && kit.solidOf(el.style.bg, el);

    if (bg) background = [bg];
  });

  return background;
}

function buildImportSummary(
  kit: Kit,
  ours: SectionNode[],
  root: El,
  reached: Set<El>,
  fallbacks: { rule: string; reason: string }[],
  unknownTextProperties: string[],
  textMismatches: string[],
  warnings: Set<string>,
): ImportSummary {
  const all = ours.flatMap((s) => s.findAll(() => true));
  const dropped = droppedContent(root, reached);
  kit.flushGuessWarnings();

  return {
    variables: kit.variableCount,
    textStyles: kit.textStyleCount,
    effectStyles: kit.effectStyleCount,
    components: all.filter((n) => n.type === "COMPONENT").length,
    componentSets: all.filter((n) => n.type === "COMPONENT_SET").length,
    instances: all.filter((n) => n.type === "INSTANCE" && !insideInstance(n)).length,
    fallbacks: fallbacks.length,
    fallbackRules: [...new Set(fallbacks.map((f) => f.rule))],
    fallbackReasons: [...new Set(fallbacks.map((f) => `${f.rule}: ${f.reason}`))],
    unknownTextProperties,
    textMismatches,
    dropped: dropped.sections,
    lost: dropped.elements,
    warnings: [...warnings, ...dropped.sections, ...dropped.elements],
  };
}

async function loadFontMatcher() {
  const fonts = new Map<string, string[]>();

  for (const { fontName } of await figma.listAvailableFontsAsync()) {
    const list = fonts.get(fontName.family);

    if (list) list.push(fontName.style);
    else fonts.set(fontName.family, [fontName.style]);
  }

  return fontMatcher(fonts);
}

async function importInto(
  spec: ImportSpec,
  root: El,
  rules: ReturnType<typeof assignRules>,
  others: SceneNode[],
  kept?: Vector,
) {
  const tag = <N extends BaseNode>(n: N) => own(n, spec.name);
  const { libraryRules, sectionRules, assignments } = rules;
  const warnings = new Set(rules.warnings);
  const fonts = await loadFontMatcher();
  const foundations = foundationsOf(spec, root, fonts.style, fonts.family);
  const { font } = foundations.theme;

  const fontNames = Object.values(foundations.theme.textStyles).map((t) => ({
    family: t.family ?? font,
    style: t.style,
  }));

  await Promise.all(
    [...new Map(fontNames.map((f) => [`${f.family}|${f.style}`, f])).values()].map((f) => figma.loadFontAsync(f)),
  );

  if (foundations.missingFamilies.length)
    warnings.add(
      `Figma has no font ${foundations.missingFamilies.map((f) => `"${f}"`).join(", ")}, so text the page sets in ${foundations.missingFamilies.length > 1 ? "them" : "it"} is set in ${font}. Install the font, or pick an available one with the spec's font.`,
    );

  const parentOf = new Map<El, FrameEl>();
  walk(root, (el, parent) => parent?.kind === "frame" && parentOf.set(el, parent));
  const kit = createKit(spec, foundations, parentOf, warnings);

  const usedVideos = new Set<string>();
  const recordVideos = (node: El) => walk(node, (el) => el.kind === "image" && el.video && usedVideos.add(el.video));

  for (const variants of rules.mains.values()) for (const main of variants.values()) recordVideos(main);
  walk(root, (el) => {
    const a = assignments.get(el);

    if (a && sectionRules.includes(a.rule)) recordVideos(el);
  });
  await kit.uploadVideos(usedVideos);

  const iconOf = new Map<string, ComponentNode>();
  const reached = new Set<El>();
  const built = new Map<ComponentRule, Promise<BuiltRule>>();
  const fallbacks: { rule: string; reason: string }[] = [];
  const unknownTextProperties: string[] = [];

  const ensureRule = (rule: ComponentRule) => {
    if (!built.has(rule)) built.set(rule, buildRule(rule));

    return built.get(rule)!;
  };

  const variantOf = async (a: Assigned) => (await ensureRule(a.rule)).variants.get(a.value)!;

  async function textNode(el: TextEl, parent: El | undefined, scope: Scope) {
    const t = figma.createText();
    const first = foundations.theme.textStyles[foundations.textStyleNames.get(typeKey(el.runs[0]))!];
    t.fontName = { family: first.family ?? font, style: first.style };
    t.characters = textOf(el);
    await kit.styleRuns(t, el);
    t.textAlignHorizontal = TEXT_ALIGN.get(el.style.textAlign) ?? "LEFT";
    t.name = textName(el, parent, scope.library);

    return t;
  }

  function svgNode(el: SvgEl) {
    const comp = kit.iconComponent(el);

    if (!comp) {
      const f = kit.buildComplexSvg(el);
      f.name = nameOf(el);

      return f;
    }

    const inst = comp.createInstance();
    inst.name = "Icon";
    inst.resize(el.box[2], el.box[3]);
    kit.tintIcon(inst, el);
    inst.opacity = el.style.opacity;
    iconOf.set(inst.id, comp);

    return inst;
  }

  async function imageNode(el: ImageEl) {
    const [w, h] = ownSize(el);
    const mask = maskOf(el.style, w, h);
    const r = mask && "layers" in mask ? figma.createFrame() : figma.createRectangle();
    r.name = nameOf(el);
    r.resize(Math.max(w, 0.01), Math.max(h, 0.01));
    await kit.applyBox(r, el);

    if (r.type === "FRAME") await kit.applyMask(r, el);
    else if (mask && "problem" in mask)
      warnings.add(`${selectorOf(el)}: its mask was left out, since ${mask.problem}.`);

    return r;
  }

  async function frameNode(el: FrameEl, layout: Layout, path: number[], scope: Scope) {
    const asComponent = el === scope.root && scope.component;
    const f = asComponent ? figma.createComponent() : figma.createFrame();
    f.name = nameOf(el);
    const [w, h] = ownSize(el);
    f.resize(Math.max(w, 0.01), Math.max(h, 0.01));
    await kit.applyBox(f, el);
    f.clipsContent = /hidden|clip|auto|scroll/.test(el.style.overflow);
    const container = layout.container!;
    kit.applyContainer(f, container, el);
    size(f, el, "FIXED", "FIXED");
    const self: Parent = { el, container, flow: layout.flow, w: layout.place.w, h: layout.place.h };
    const nodes: SceneNode[] = [];

    for (const [i, c] of el.children.entries()) {
      const child = await build(c, self, [...path, i], scope);
      nodes.push(child.node);
      const position = child.layout.place;

      if (position.positioning === "ABSOLUTE") {
        const rows = f.layoutMode === "GRID" ? f.gridRowCount : undefined;
        f.appendChild(child.node);
        child.node.layoutPositioning = "ABSOLUTE";

        if (rows !== undefined) {
          if (f.gridRowCount > rows) f.gridRowCount = rows;
          size(f, el, "FIXED", "FIXED");
        }
      } else if (position.cell) f.appendChildAt(child.node, position.cell.row, position.cell.col);
      else f.appendChild(child.node);
      place(child.node, c, child.layout);
    }

    reorderChildren(f, el, nodes);
    await kit.applyMask(f, el);
    await kit.castShadows(f, el);

    return f;
  }

  async function build(
    el: El,
    parent: Parent | undefined,
    path: number[],
    scope: Scope,
  ): Promise<{ node: Built; layout: Layout }> {
    reached.add(el);
    const layout = layoutOf(el, parent);
    const assigned = el === scope.root ? undefined : assignments.get(el);

    const node = assigned
      ? await instanceNode(el, assigned, parent, path, scope)
      : el.kind === "text"
        ? await textNode(el, parent?.el, scope)
        : el.kind === "svg"
          ? svgNode(el)
          : el.kind === "image"
            ? await imageNode(el)
            : await frameNode(el, layout, path, scope);

    if (!assigned && (el.style.mask || el.style.clipPath) && (node.type === "INSTANCE" || node.type === "TEXT"))
      warnings.add(
        `${selectorOf(el)}: its mask was left out, since it imports as ${node.type === "INSTANCE" ? "an icon instance" : "a text layer"}, and figdriver masks only frames.`,
      );

    scope.paths.set(node.id, path);

    if (spec.annotations && !assigned) annotate(node, el);

    return { node, layout };
  }

  function annotate(node: Built, el: El) {
    if (!("annotations" in node) || el.tag.startsWith("#")) return;
    const label = [`From \`${selectorOf(el)}\``, ...approximations(el).map((n) => `- ${n}`)].join("\n");

    try {
      node.annotations = [{ labelMarkdown: label }];
    } catch (e) {
      warnings.add(`Dev Mode annotations were left out: ${messageOf(e)}`);
    }
  }

  async function buildMain(el: El, scope: Scope): Promise<ComponentNode> {
    const layout = layoutOf(el);

    if (el.kind === "frame") {
      // SAFETY: buildMain's scope has `el` as its root and `component` set, and frameNode makes such a root a component.
      const comp = (await frameNode(el, layout, [], scope)) as ComponentNode;
      size(comp, el, layout.place.w, layout.place.h);

      return comp;
    }

    const comp = figma.createComponent();
    comp.layoutMode = "VERTICAL";
    comp.fills = [];
    const child = await build(el, undefined, [], scope);
    comp.appendChild(child.node);
    place(child.node, el, child.layout);
    comp.layoutSizingHorizontal = comp.layoutSizingVertical = "HUG";

    return comp;
  }

  async function buildRule(rule: ComponentRule): Promise<BuiltRule> {
    const library = libraryRules.includes(rule);
    const variants = new Map<string, Variant>();

    for (const [value, el] of rules.mains.get(rule)!) {
      const paths = new Map<string, number[]>();
      const comp = tag(await buildMain(el, { root: el, component: true, library, paths }));
      comp.name = rule.variant ? `${rule.variant.property}=${value}` : rule.name;
      variants.set(value, { comp, el, paths });
    }

    const comps = [...variants.values()].map((v) => v.comp);
    const node = rule.variant ? tag(kit.variantSet(rule.name, comps, rule.description ?? "")) : comps[0];

    if (!rule.variant && rule.description) node.description = rule.description;

    const elOf = (n: SceneNode) => {
      const v = [...variants.values()].find((x) => x.paths.has(n.id));
      const path = v?.paths.get(n.id);

      return v && path && { el: at(v.el, path), parent: path.length ? at(v.el, path.slice(0, -1)) : undefined };
    };

    if (library) exposeProperties(rule, rules, node, comps, kit.iconComps, iconOf, unknownTextProperties, elOf);
    else exposeBooleans(rule, node, comps, elOf);

    return { node, variants };
  }

  async function restyle(n: FrameNode | RectangleNode | InstanceNode, s: El, w: El) {
    if (boxKey(s) !== boxKey(w)) {
      const bg =
        (s.style.mask || s.style.clipPath) && n.type !== "RECTANGLE"
          ? n.children.find((c): c is RectangleNode => c.type === "RECTANGLE" && c.name === "Background")
          : undefined;

      if (bg) {
        await kit.applyBox(bg, w);
        bg.opacity = 1;
        bg.blendMode = "NORMAL";
        n.opacity = w.style.opacity;
        n.blendMode = blendModeOf(w.style.mixBlendMode) ?? "PASS_THROUGH";
      } else await kit.applyBox(n, w);
    }

    if (s.style.clipPath !== w.style.clipPath || JSON.stringify(s.style.mask) !== JSON.stringify(w.style.mask))
      warnings.add(
        `${selectorOf(w)}: its mask differs from its component's, so the instance shows the component's mask.`,
      );

    if (n.type !== "RECTANGLE" && s.style.overflow !== w.style.overflow)
      n.clipsContent = /hidden|clip|auto|scroll/.test(w.style.overflow);
  }

  async function diff(owner: InstanceNode, n: SceneNode, s: El, w: El) {
    reached.add(w);

    if (n.type === "TEXT" && s.kind === "text" && w.kind === "text") {
      const key = n.componentPropertyReferences?.characters;

      if (n.characters !== textOf(w)) {
        if (key) owner.setProperties({ [key]: textOf(w) });
        else n.characters = textOf(w);
      }

      if (s.runs.map(runKey).join() !== w.runs.map(runKey).join() || varsKey(s) !== varsKey(w))
        await kit.styleRuns(n, w);

      if (s.style.textAlign !== w.style.textAlign) n.textAlignHorizontal = TEXT_ALIGN.get(w.style.textAlign) ?? "LEFT";

      return;
    }

    if (s === w) return;

    const comp = s.kind === "svg" && w.kind === "svg" ? kit.iconComponent(w) : undefined;

    if (n.type === "INSTANCE" && comp && s.kind === "svg" && w.kind === "svg") {
      const swap = (await n.getMainComponentAsync())?.id !== comp.id;

      if (swap) {
        const key = n.componentPropertyReferences?.mainComponent;

        if (key) owner.setProperties({ [key]: comp.id });
        else n.swapComponent(comp);
      }

      if (swap || svgColor(s) !== svgColor(w) || strokeWidth(s) !== strokeWidth(w) || varsKey(s) !== varsKey(w))
        kit.tintIcon(n, w);

      if (s.style.opacity !== w.style.opacity) n.opacity = w.style.opacity;

      return;
    }

    const nested = assignments.get(w);

    if (n.type === "INSTANCE" && nested) {
      const v = await variantOf(nested);

      if (assignments.get(s)?.value !== nested.value) {
        n.swapComponent(v.comp);
        await override(n, v.el, v.el, w, v.paths);
      } else await override(n, v.el, s, w, v.paths);

      return;
    }

    if (n.type === "FRAME" || n.type === "RECTANGLE") await restyle(n, s, w);
  }

  async function override(inst: InstanceNode, main: El, shown: El, want: El, paths: Map<string, number[]>) {
    if (shown.kind === "frame") await restyle(inst, shown, want);
    const optional = optionalIn(assignments.get(want)?.rule);

    const visit = async (n: SceneNode): Promise<void> => {
      const path = paths.get(mainIdOf(n.id));
      const w = path && counterpart(main, want, path, optional);

      if (path && !w) {
        const key = n.componentPropertyReferences?.visible;

        if (key) inst.setProperties({ [key]: false });
        else n.visible = false;

        return;
      }

      if (path && w) {
        const s = shown === main ? at(main, path) : counterpart(main, shown, path, optional);

        if (!s) {
          const key = n.componentPropertyReferences?.visible;

          if (key) inst.setProperties({ [key]: true });
          else n.visible = true;
        }

        await diff(inst, n, s ?? at(main, path), w);
      }

      if (n.type !== "INSTANCE" && "children" in n) for (const c of n.children) await visit(c);
    };

    for (const c of inst.children) await visit(c);
  }

  async function instanceNode(
    el: El,
    a: Assigned,
    parent: Parent | undefined,
    path: number[],
    scope: Scope,
  ): Promise<Built> {
    const v = await variantOf(a);
    const gap = reuseGap(v.el, el, rules);

    if (gap) {
      fallbacks.push({ rule: `${a.rule.name} ${a.value}`.trim(), reason: gap });

      return (await build(el, parent, path, { ...scope, root: el, component: false })).node;
    }

    const inst = v.comp.createInstance();
    reached.add(el);
    await override(inst, v.el, v.el, el, v.paths);

    return inst;
  }

  async function checkTexts(screens: Screen[]) {
    const out: string[] = [];

    for (const { node, el, paths, page, left } of screens) {
      const pageX = page.absoluteTransform[0][2];
      const top = node.absoluteTransform[1][2];

      const instance = async (inst: InstanceNode, want: El) => {
        const a = assignments.get(want);

        if (!a) return;
        const v = await variantOf(a);

        for (const c of inst.children) await visit(c, v.el, want, v.paths, optionalIn(a.rule));
      };

      const visit = async (
        n: SceneNode,
        main: El,
        want: El,
        paths: Map<string, number[]>,
        optional: ReturnType<typeof optionalIn>,
      ): Promise<void> => {
        if (!n.visible) return;

        if (n.type !== "TEXT" && n.type !== "INSTANCE") {
          if ("children" in n) for (const c of n.children) await visit(c, main, want, paths, optional);

          return;
        }

        const path = paths.get(mainIdOf(n.id));
        const w = path && counterpart(main, want, path, optional);

        if (n.type === "INSTANCE") return w && instance(n, w);
        const rotated = Math.abs(n.absoluteTransform[1][0]) > 0.001;

        if (w?.kind !== "text" || rotated || n.textTruncation === "ENDING") return;
        const holder = path?.length ? counterpart(main, want, path.slice(0, -1), optional) : undefined;

        if (holder?.tag.startsWith("::")) return;
        const ink = n.absoluteRenderBounds;
        const middle = n.absoluteTransform[1][2] + n.height / 2 - top - (w.content[1] + w.content[3] / 2 - el.box[1]);
        const problem = ink && textMismatch(w, [ink.x - pageX, ink.y, ink.width, ink.height], left, middle);

        if (problem) out.push(`"${textOf(w).replace(/\s+/g, " ").slice(0, 40)}" ${problem}`);
      };

      if (node.type === "INSTANCE") await instance(node, el);
      else await visit(node, el, el, paths, () => false);
    }

    return out;
  }

  const sectionEls: { el: El; rule: ComponentRule }[] = [];
  walk(root, (el) => {
    const a = assignments.get(el);

    if (a && sectionRules.includes(a.rule)) sectionEls.push({ el, rule: a.rule });
  });
  const resolved = new Map<ComponentRule, BuiltRule>();

  for (const rule of [...libraryRules, ...sectionRules]) resolved.set(rule, await ensureRule(rule));

  kit.fitInlineWords();
  const background = resolvePageBackground(root, spec.snapshot.viewport, kit);

  const drawn: Screen[] = [];

  const frameOf = async (name: string, els: typeof sectionEls, left: number, width: number) => {
    const page = tag(figma.createFrame());
    page.name = name;
    page.layoutMode = "VERTICAL";
    page.fills = background;
    page.resize(width, spec.snapshot.viewport[1]);

    const ordered = [...els.filter(({ el }) => !isAbsolute(el)), ...els.filter(({ el }) => isAbsolute(el))];

    for (const { el } of ordered) {
      const paths = new Map<string, number[]>();

      const node = await instanceNode(el, assignments.get(el)!, undefined, [], {
        root: el,
        component: false,
        library: false,
        paths,
      });

      drawn.push({ node, el, paths, page, left });
      write(node, "box", JSON.stringify(el.box));
      const under = kit.backdropOf(el) ?? background.find((p): p is SolidPaint => p.type === "SOLID");

      if (under) write(node, "bg", hexOf(under.color));
      page.appendChild(node);

      if (isAbsolute(el) && els.length > 1) {
        node.layoutPositioning = "ABSOLUTE";
        node.x = el.box[0] - root.box[0];
        node.y = el.box[1] - root.box[1];
        node.constraints = { horizontal: "STRETCH", vertical: "MIN" };
      } else node.layoutSizingHorizontal = "FILL";
    }

    page.layoutSizingHorizontal = "FIXED";
    page.layoutSizingVertical = "HUG";

    if (spec.grid) {
      page.layoutGrids = [
        {
          pattern: "COLUMNS",
          alignment: "STRETCH",
          count: spec.grid.count,
          gutterSize: spec.grid.gutter,
          offset: spec.grid.margin,
          visible: true,
          color: { r: 1, g: 0, b: 0, a: 0.06 },
        },
      ];
    }

    return page;
  };

  const pages: FrameNode[] = [];

  if (!spec.screens) pages.push(await frameOf("Landing Page", sectionEls, root.box[0], spec.snapshot.viewport[0]));
  else
    for (const s of sectionEls)
      pages.push(await frameOf(s.rule.name.slice("Section/".length), [s], s.el.box[0], s.el.box[2]));

  if (spec.slides) await slidesOf(sectionEls);

  async function slidesOf(els: typeof sectionEls) {
    if (figma.editorType !== "slides" || !("createSlide" in figma)) {
      warnings.add("The spec asks for slides, but this is not a Figma Slides file, so no slides were made.");

      return;
    }

    for (const { el } of els) {
      const slide = tag(figma.createSlide());
      slide.name = nameOf(el);
      const v = await variantOf(assignments.get(el)!);
      const inst = v.comp.createInstance();
      slide.appendChild(inst);
      inst.x = inst.y = 0;
    }

    warnings.add(
      `Made ${els.length} slides. A rerun adds a fresh set and leaves these, so delete them before you run again.`,
    );
  }

  const { ours, source } = arrangeCanvas(spec, kit, pages, sectionEls, libraryRules, resolved, others, kept, warnings);

  const textMismatches = await checkTexts(drawn);

  if (textMismatches.length)
    warnings.add(
      `${textMismatches.length} text layer${textMismatches.length > 1 ? "s differ" : " differs"} from the page: ${truncateList(textMismatches, 5, "; ")}.`,
    );

  const undrawn = await kit.undrawnImages();

  if (undrawn.length)
    warnings.add(
      `${undrawn.length} image${undrawn.length > 1 ? "s" : ""} drew nothing before the screens were exported: ${truncateList(undrawn, 5)}. They are fully transparent or were still loading. If a screen misses an image, export it again with figdriver export <dir> --screens.`,
    );

  if (spec.links) await linkScreens(spec.name, spec.links, pages, sectionRules, resolved);

  return {
    summary: buildImportSummary(kit, ours, root, reached, fallbacks, unknownTextProperties, textMismatches, warnings),
    source,
  };
}

type Slot = Omit<Options, "hook"> & { calls: (() => Promise<Imported>)[] };

export function importDesign(spec: ImportSpec) {
  // SAFETY: `figdriver import run` sets figdriverImport, and `bun run e2e` sets figdriverHook, in these shapes. Either may be unset.
  const holder = globalThis as { figdriverImport?: Slot; figdriverHook?: Hook };
  const slot = holder.figdriverImport;

  const start = async (options: Options) => {
    const root = normalize(spec.snapshot.root);
    const rules = assignRules(spec, root);

    return run(spec.name, { ...options, renames: spec.renames }, (others, kept) =>
      importInto(spec, root, rules, others, kept),
    );
  };

  if (slot) {
    slot.calls.push(() => {
      const hook = holder.figdriverHook;
      delete holder.figdriverHook;

      return start({ force: slot.force, page: slot.page, hook });
    });

    return;
  }

  const result = start({ force: false });

  if (typeof IS_PLUGIN !== "undefined" && IS_PLUGIN) {
    result.then(
      (r) => figma.closePlugin(r.message),
      (e: Error) => figma.closePlugin(`Failed: ${e.message}`),
    );
  }

  Object.assign(globalThis, { figdriverResult: result });
}
