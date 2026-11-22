import { gradientOf, hexOf, parseColor, splitTop } from "../core/css";
import {
  filled,
  fontStyle,
  foundationsOf,
  iconKey,
  runKey,
  strokeWidth,
  svgColor,
  typeKey,
  viewBox,
  type PaintUse,
} from "../core/foundations";
import { createKit } from "./kit";
import {
  isAbsolute,
  layoutOf,
  normalize,
  paintOrder,
  type Container,
  type Layout,
  type Parent,
  type Place,
} from "../core/layout";
import { nameOf, textName } from "../core/naming";
import { own, write } from "./owned";
import { run, type Hook, type Options } from "./rerun";
import { reuseGap } from "../core/reuse";
import { insideInstance } from "./review";
import {
  selectorOf,
  textOf,
  walk,
  type El,
  type FrameEl,
  type ImageEl,
  type Run,
  type SvgEl,
  type TextEl,
} from "../core/snapshot";
import { assignRules, droppedContent, type Assigned, type ComponentRule, type ImportSpec } from "../core/spec";
import type { Imported, ImportSummary } from "../core/protocol";

export type { ComponentRule, ImportSpec, Match } from "../core/spec";

export type { El } from "../core/snapshot";

declare const IS_PLUGIN: boolean | undefined;

type Variant = { comp: ComponentNode; el: El; paths: Map<string, number[]> };

type BuiltRule = { node: ComponentNode | ComponentSetNode; variants: Map<string, Variant> };

/** `paths` maps each built node id to its El path from `root`, so instances can be matched to other occurrences. */
type Scope = { root: El; component: boolean; library: boolean; paths: Map<string, number[]> };

type Built = FrameNode | ComponentNode | InstanceNode | TextNode | RectangleNode;

const TEXT_ALIGN = new Map(
  Object.entries({ center: "CENTER", right: "RIGHT", end: "RIGHT", justify: "JUSTIFIED" } as const),
);

function mergeRuns(runs: Run[]) {
  const out: Run[] = [];

  for (const r of runs) {
    const prev = out[out.length - 1];

    if (prev && (runKey(prev) === runKey(r) || r.text === "\n")) prev.text += r.text;
    else out.push({ ...r });
  }

  return out;
}

const varsKey = (el: El) => JSON.stringify(el.vars ?? {});

// SAFETY: a path in `paths` steps only through frames, the one kind of El with children.
const at = (el: El, path: number[]) => path.reduce((e, i) => (e as FrameEl).children[i], el);
const mainIdOf = (id: string) => id.slice(id.lastIndexOf(";") + 1);

/** Everything applyBox() draws from an element. */
const boxKey = ({ style: s, ...el }: El) =>
  JSON.stringify([
    s.bg,
    s.bgImage,
    s.bgSize,
    s.bgPos,
    s.objectFit,
    el.kind === "frame" ? el.bgImages : el.kind === "image" ? el.image : 0,
    s.border,
    s.borderColor,
    s.borderStyle,
    s.radius,
    s.opacity,
    s.shadow,
    s.backdrop,
    el.vars,
  ]);

const ICONS_GROUP = "Icons";

/** Lays component groups out as stacked sections inside `parent`, icons in a compact grid and the rest in rows. */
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

/**
 * Builds on the current page, beside `others`. `kept` is where an earlier run put the rebuilt page. Without it, a rebuild of a Figma
 * Make embed takes the embed's place, and returns the embed as `source` for the caller to hide.
 */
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
  const font = spec.font ?? "Inter";

  const fontStyles = (await figma.listAvailableFontsAsync())
    .filter((f) => f.fontName.family === font)
    .map((f) => f.fontName.style);

  const squash = (s: string) => s.replace(/\s/g, "").toLowerCase();
  /** The family's name for a run's style, so "Semi Bold" finds a family that spells it "SemiBold". */
  const styleOf = (r: Run) => fontStyles.find((s) => squash(s) === squash(fontStyle(r))) ?? fontStyle(r);

  const { theme, tokenFor, guessedAmong, textStyleNames, iconNames } = foundationsOf(spec, root, font, styleOf);
  await Promise.all(
    [...new Set(Object.values(theme.textStyles).map((t) => t.style))].map((style) =>
      figma.loadFontAsync({ family: font, style }),
    ),
  );
  const kit = createKit(theme, spec.name);
  const textStyleIds = new Map([...textStyleNames].map(([key, name]) => [key, kit.textStyles[name].id]));

  const iconSet = kit.buildIcons();
  Object.values(iconSet).forEach(tag);
  const iconComps = new Map([...iconNames].map(([key, name]) => [key, iconSet[name]]));
  const iconOf = new Map<string, ComponentNode>();
  const parentOf = new Map<El, FrameEl>();
  walk(root, (el, parent) => parent?.kind === "frame" && parentOf.set(el, parent));

  /** Paints bound by value to one of several tokens of their color, because the capture did not record which, by color and token. */
  const guesses = new Map<string, { among: string[]; at: Set<string> }>();

  /** `el` paints `css`, so the token it was set with, when the capture recorded one, decides the variable. */
  function solidOf(css: string, el: El, use?: PaintUse): SolidPaint | undefined {
    const c = parseColor(css);

    if (!c || c.a === 0) return;
    const hex = hexOf(c);
    const declared = el.vars?.[css];
    const token = tokenFor(hex, use, declared);

    // Instances render a variable-bound paint at full opacity whatever the main says, so translucent token colors stay raw.
    if (!token || c.a !== 1) return { type: "SOLID", color: { r: c.r, g: c.g, b: c.b }, opacity: c.a };
    const among = guessedAmong(hex, declared);

    if (among.length) {
      const key = `${hex} ${token}`;
      const guess = guesses.get(key) ?? { among, at: new Set<string>() };
      const parent = parentOf.get(el);
      guess.at.add(el.tag === "#text" && parent ? `text in ${selectorOf(parent)}` : selectorOf(el));
      guesses.set(key, guess);
    }

    return kit.solid(token);
  }

  function imageFill(name: string, fit: string, position: string, w: number, h: number): ImagePaint {
    const paint = kit.imagePaint(name, fit === "contain" ? "FIT" : "FILL");
    const [iw, ih] = spec.snapshot.assets[name].size;

    if (fit === "fill" && Math.abs(iw / ih - w / h) > 0.01)
      return {
        ...paint,
        scaleMode: "CROP",
        imageTransform: [
          [1, 0, 0],
          [0, 1, 0],
        ],
      };
    const [fx = 0.5, fy = 0.5] = position.split(" ").map((v) => (v.endsWith("%") ? parseFloat(v) / 100 : 0.5));

    if (fit !== "cover" || (fx === 0.5 && fy === 0.5)) return paint;
    const scale = Math.max(w / iw, h / ih);
    const [dw, dh] = [iw * scale, ih * scale];

    return {
      ...paint,
      scaleMode: "CROP",
      imageTransform: [
        [w / dw, 0, (-(w - dw) * fx) / dw],
        [0, h / dh, (-(h - dh) * fy) / dh],
      ],
    };
  }

  /** Layers it cannot draw, such as a radial gradient, are left out and reported. */
  function fillsOf(el: El): Paint[] {
    const s = el.style;
    const [, , w, h] = el.box;

    if (el.kind === "image") return [imageFill(el.image, s.objectFit, "50% 50%", w, h)];
    const out: Paint[] = [];
    const bg = solidOf(s.bg, el);

    if (bg) out.push(bg);

    if (s.bgImage === "none") return out;

    const sizes = splitTop(s.bgSize),
      positions = splitTop(s.bgPos);

    let url = 0;

    const layers = splitTop(s.bgImage).map((layer, i) => {
      if (layer.startsWith("url(") && el.kind === "frame")
        return imageFill(el.bgImages[url++], sizes[i] ?? sizes[0], positions[i] ?? positions[0], w, h);
      const paint = gradientOf(layer, w, h);

      if (!paint) warnings.add(`${selectorOf(el)}: background ${layer} cannot be drawn in Figma and was left out.`);

      return paint;
    });

    return [...out, ...layers.filter((p) => p !== undefined).reverse()];
  }

  function applyStrokes(n: FrameNode | ComponentNode | RectangleNode | InstanceNode, el: El) {
    const [t, r, b, l] = el.style.border;
    const paint = (t || r || b || l) && solidOf(el.style.borderColor, el, "stroke");

    if (!paint) {
      n.strokes = [];

      return;
    }

    n.strokes = [paint];
    n.strokeAlign = "INSIDE";

    if (t === r && r === b && b === l) n.strokeWeight = t;
    else Object.assign(n, { strokeTopWeight: t, strokeRightWeight: r, strokeBottomWeight: b, strokeLeftWeight: l });

    if (el.style.borderStyle === "dashed") n.dashPattern = [3 * t, 3 * t];
  }

  async function applyBox(n: FrameNode | ComponentNode | RectangleNode | InstanceNode, el: El) {
    n.fills = fillsOf(el);
    applyStrokes(n, el);
    [n.topLeftRadius, n.topRightRadius, n.bottomRightRadius, n.bottomLeftRadius] = el.style.radius;
    kit.bindRadius(n);
    n.opacity = el.style.opacity;
    const blur = el.style.backdrop.match(/blur\(([\d.]+)px\)/);
    const style = kit.elevation[el.style.shadow];

    if (style && !blur) await n.setEffectStyleIdAsync(style.id);
    else
      n.effects = blur
        ? [
            ...(style?.effects ?? []),
            { type: "BACKGROUND_BLUR", blurType: "NORMAL", radius: 2 * parseFloat(blur[1]), visible: true },
          ]
        : [];
  }

  async function styleRuns(t: TextNode, el: TextEl) {
    let from = 0;

    for (const r of mergeRuns(el.runs)) {
      const to = from + r.text.length;
      await t.setRangeTextStyleIdAsync(from, to, textStyleIds.get(typeKey(r))!);
      const fill = solidOf(r.color, el, "text");
      t.setRangeFills(from, to, fill ? [fill] : []);
      t.setRangeTextDecoration(from, to, r.underline ? "UNDERLINE" : "NONE");
      from = to;
    }
  }

  async function textNode(el: TextEl, parent: El | undefined, scope: Scope) {
    const t = figma.createText();
    t.fontName = { family: font, style: styleOf(el.runs[0]) };
    t.characters = textOf(el);
    await styleRuns(t, el);
    t.textAlignHorizontal = TEXT_ALIGN.get(el.style.textAlign) ?? "LEFT";
    t.name = textName(el, parent, scope.library);

    return t;
  }

  function tintIcon(inst: InstanceNode, el: SvgEl) {
    const paint = solidOf(svgColor(el), el, "text");
    const weight = (strokeWidth(el) * el.box[2]) / parseFloat(viewBox(el).split(" ")[2]);

    for (const v of inst.findAllWithCriteria({ types: ["VECTOR"] })) {
      if (filled(el)) {
        v.fills = paint ? [paint] : [];
        continue;
      }

      v.strokes = paint ? [paint] : [];
      v.strokeWeight = weight;
    }
  }

  function iconNode(el: SvgEl) {
    const comp = iconComps.get(iconKey(el))!;
    const inst = comp.createInstance();
    inst.name = "Icon";
    inst.resize(el.box[2], el.box[3]);
    tintIcon(inst, el);
    iconOf.set(inst.id, comp);

    return inst;
  }

  async function imageNode(el: ImageEl) {
    const r = figma.createRectangle();
    r.name = nameOf(el);
    r.resize(el.box[2], el.box[3]);
    await applyBox(r, el);

    return r;
  }

  function applyContainer(f: FrameNode | ComponentNode, c: Container) {
    f.layoutMode = c.mode;
    [f.paddingTop, f.paddingRight, f.paddingBottom, f.paddingLeft] = c.pad;
    (["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"] as const).forEach((field, i) =>
      kit.bindSpace(f, field, c.pad[i]),
    );
    f.strokesIncludedInLayout = true;

    if (c.mode === "GRID") {
      f.layoutSizingHorizontal = f.layoutSizingVertical = "FIXED";
      f.gridColumnCount = c.cols.length;
      f.gridRowCount = c.rows.length;
      f.gridColumnSizes = c.cols.map((t) =>
        t.type === "FIXED" ? { type: "FIXED", value: t.px } : { type: "FLEX", value: 1 },
      );
      f.gridRowSizes = c.rows.map((t) => ({ type: "FIXED", value: t.px }));
      f.gridRowGap = c.gap[0];
      f.gridColumnGap = c.gap[1];
      kit.bindSpace(f, "gridRowGap", c.gap[0]);
      kit.bindSpace(f, "gridColumnGap", c.gap[1]);
    } else {
      f.itemSpacing = c.gap;
      kit.bindSpace(f, "itemSpacing", c.gap);
      f.primaryAxisAlignItems = c.main;
      f.counterAxisAlignItems = c.mode === "VERTICAL" && c.cross === "BASELINE" ? "MIN" : c.cross;
      f.layoutWrap = c.wrap ? "WRAP" : "NO_WRAP";
    }
  }

  /** Sizing modes first: a hugging frame would undo a resize made before it turns FIXED. */
  function size(node: FrameNode | ComponentNode | InstanceNode | RectangleNode, el: El, w: Place["w"], h: Place["h"]) {
    node.layoutSizingHorizontal = w;
    node.layoutSizingVertical = h;

    if (w === "FIXED" || h === "FIXED")
      node.resize(w === "FIXED" ? el.box[2] : node.width, h === "FIXED" ? el.box[3] : node.height);
  }

  /** Sizes a node and positions it inside its auto-layout parent. Runs after the node is appended. */
  function place(node: Built, el: El, layout: Layout) {
    const p: Place = layout.place;

    if (p.positioning === "ABSOLUTE") {
      node.layoutPositioning = "ABSOLUTE";
      node.constraints = p.constraints;
    }

    if (node.type === "TEXT") {
      if (p.w === "HUG") node.textAutoResize = "WIDTH_AND_HEIGHT";
      else {
        node.resize(el.box[2], node.height);
        node.textAutoResize = "HEIGHT";

        if (p.w === "FILL") node.layoutSizingHorizontal = "FILL";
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

  async function frameNode(el: FrameEl, layout: Layout, path: number[], scope: Scope) {
    const asComponent = el === scope.root && scope.component;
    const f = asComponent ? figma.createComponent() : figma.createFrame();
    f.name = nameOf(el);
    f.resize(Math.max(el.box[2], 0.01), Math.max(el.box[3], 0.01));
    await applyBox(f, el);
    f.clipsContent = /hidden|clip/.test(el.style.overflow);
    const container = layout.container!;
    applyContainer(f, container);
    // Children may FILL, which a hugging parent would refuse. The caller sets the final sizing.
    size(f, el, "FIXED", "FIXED");
    const self: Parent = { el, container, w: layout.place.w, h: layout.place.h };

    for (const [i, c] of el.children.entries()) {
      const child = await build(c, self, [...path, i], scope);
      const cell = child.layout.place.positioning === "AUTO" ? child.layout.place.cell : undefined;

      if (cell) f.appendChildAt(child.node, cell.row, cell.col);
      else f.appendChild(child.node);
      place(child.node, c, child.layout);
    }

    // Only absolute children can move in the layer list without reflowing their siblings.
    const nodes = [...f.children];
    const order = el.children.map((_, i) => i).filter((i) => !isAbsolute(el.children[i]));

    const above = (a: number, b: number) =>
      paintOrder(el.children[a]) > paintOrder(el.children[b]) ||
      (paintOrder(el.children[a]) === paintOrder(el.children[b]) && a > b);

    for (const i of el.children.map((_, i) => i).filter((i) => isAbsolute(el.children[i]))) {
      let at = order.length;

      while (at > 0 && above(order[at - 1], i)) at--;
      order.splice(at, 0, i);
    }

    order.forEach((i, at) => f.insertChild(at, nodes[i]));

    return f;
  }

  /** The elements a layer stands for, so content that reached none is reported. */
  const reached = new Set<El>();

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
          ? iconNode(el)
          : el.kind === "image"
            ? await imageNode(el)
            : await frameNode(el, layout, path, scope);

    scope.paths.set(node.id, path);

    return { node, layout };
  }

  const built = new Map<ComponentRule, Promise<BuiltRule>>();

  const ensureRule = (rule: ComponentRule) => {
    if (!built.has(rule)) built.set(rule, buildRule(rule));

    return built.get(rule)!;
  };

  const variantOf = async (a: Assigned) => (await ensureRule(a.rule)).variants.get(a.value)!;
  /** Occurrences built as plain frames, each with what kept it from being an instance. */
  const fallbacks: { rule: string; reason: string }[] = [];
  /** Placeholders in a rule's `text` that name no text layer of its component. */
  const unknownTextProperties: string[] = [];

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

  /** Click-to-navigate reactions on the section mains, so every instance carries them, and a flow that starts at the first screen. */
  async function linkScreens(links: Record<string, string>, pages: FrameNode[]) {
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

    figma.currentPage.flowStartingPoints = [{ nodeId: pages[0].id, name: spec.name }];
    // A rerun removes only the flows it finds tagged so, and leaves a person's flows alone.
    write(pages[0], "flow", spec.name);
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

    if (library) exposeProperties(rule, node, comps);

    return { node, variants };
  }

  /**
   * TEXT properties for text layers and INSTANCE_SWAP for icons, named by layer and shared across variants.
   * A shared INSTANCE_SWAP property shows one icon in every variant, so an icon layer whose icon differs between variants stays unbound.
   */
  function exposeProperties(rule: ComponentRule, owner: ComponentNode | ComponentSetNode, comps: ComponentNode[]) {
    const text = rule.text ?? {};
    const keys = new Map<string, string>();
    const preferredValues = [...iconComps.values()].map((c) => ({ type: "COMPONENT" as const, key: c.key }));

    const layers = comps.flatMap((comp) => {
      const out: { n: SceneNode; name: string; id: string }[] = [];
      const seen = new Map<string, number>();

      const visit = (n: SceneNode) => {
        if (n.type === "TEXT" || iconOf.has(n.id)) {
          const count = (seen.get(n.name) ?? 0) + 1;
          seen.set(n.name, count);
          const name = count > 1 ? `${n.name} ${count}` : n.name;
          out.push({ n, name, id: `${n.type}:${name}` });
        }

        if (n.type !== "INSTANCE" && "children" in n) n.children.forEach(visit);
      };

      comp.children.forEach(visit);

      return out;
    });

    const iconsAt = new Map<string, Set<string>>();

    for (const { n, id } of layers) {
      const icon = iconOf.get(n.id);

      if (icon) iconsAt.set(id, (iconsAt.get(id) ?? new Set()).add(icon.id));
    }

    for (const { n, name, id } of layers) {
      if (n.type === "TEXT") {
        // Setting a TEXT property rewrites the whole layer in one style, so a mixed-style layer keeps its ranges unbound.
        if (n.getStyledTextSegments(["fills", "textStyleId", "textDecoration"]).length > 1) continue;
        const key = keys.get(id) ?? owner.addComponentProperty(name, "TEXT", text[name] ?? n.characters);
        n.componentPropertyReferences = { characters: key };
        keys.set(id, key);
      } else if (iconsAt.get(id)!.size === 1) {
        const key =
          keys.get(id) ?? owner.addComponentProperty(name, "INSTANCE_SWAP", iconOf.get(n.id)!.id, { preferredValues });

        n.componentPropertyReferences = { mainComponent: key };
        keys.set(id, key);
      }
    }

    const textLayers = new Set(layers.flatMap((l) => (l.n.type === "TEXT" ? [l.name] : [])));

    for (const name of Object.keys(text)) {
      if (!textLayers.has(name))
        unknownTextProperties.push(
          `${rule.name} has no text layer "${name}". Its text layers: ${[...textLayers].join(", ")}`,
        );
    }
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
    await override(inst, v.el, el, v.paths);

    return inst;
  }

  /** Walks an instance in parallel with the occurrence it stands for and overrides what differs from the main's own occurrence. */
  async function override(inst: InstanceNode, shown: El, want: El, paths: Map<string, number[]>) {
    // A frame main is the instance itself. Other mains wrap their element, which the walk below reaches at path [].
    if (shown.kind === "frame") await restyle(inst, shown, want);

    const visit = async (n: SceneNode): Promise<void> => {
      const path = paths.get(mainIdOf(n.id));

      if (path) await diff(inst, n, at(shown, path), at(want, path));

      if (n.type !== "INSTANCE" && "children" in n) for (const c of n.children) await visit(c);
    };

    for (const c of inst.children) await visit(c);
  }

  async function diff(owner: InstanceNode, n: SceneNode, s: El, w: El) {
    reached.add(w);

    if (n.type === "TEXT" && s.kind === "text" && w.kind === "text") {
      const key = n.componentPropertyReferences?.characters;

      // Against the node, not the main's occurrence: a shared TEXT property gives every variant the first variant's text.
      if (n.characters !== textOf(w)) {
        if (key) owner.setProperties({ [key]: textOf(w) });
        else n.characters = textOf(w);
      }

      if (s.runs.map(runKey).join() !== w.runs.map(runKey).join() || varsKey(s) !== varsKey(w)) await styleRuns(n, w);

      if (s.style.textAlign !== w.style.textAlign) n.textAlignHorizontal = TEXT_ALIGN.get(w.style.textAlign) ?? "LEFT";

      return;
    }

    if (s === w) return;

    if (n.type === "INSTANCE" && s.kind === "svg" && w.kind === "svg") {
      const comp = iconComps.get(iconKey(w))!;
      // Against the node, for the same reason as text: a shared INSTANCE_SWAP property resets every variant's icon.
      const swap = (await n.getMainComponentAsync())?.id !== comp.id;

      if (swap) {
        const key = n.componentPropertyReferences?.mainComponent;

        if (key) owner.setProperties({ [key]: comp.id });
        else n.swapComponent(comp);
      }

      if (swap || svgColor(s) !== svgColor(w) || strokeWidth(s) !== strokeWidth(w) || varsKey(s) !== varsKey(w))
        tintIcon(n, w);

      return;
    }

    const nested = assignments.get(w);

    if (n.type === "INSTANCE" && nested) {
      const v = await variantOf(nested);

      if (assignments.get(s)?.value !== nested.value) {
        n.swapComponent(v.comp);
        await override(n, v.el, w, v.paths);
      } else await override(n, s, w, v.paths);

      return;
    }

    if (n.type === "FRAME" || n.type === "RECTANGLE") await restyle(n, s, w);
  }

  async function restyle(n: FrameNode | RectangleNode | InstanceNode, s: El, w: El) {
    if (boxKey(s) !== boxKey(w)) await applyBox(n, w);

    if (n.type !== "RECTANGLE" && s.style.overflow !== w.style.overflow)
      n.clipsContent = /hidden|clip/.test(w.style.overflow);
  }

  const sectionEls: { el: El; rule: ComponentRule }[] = [];
  walk(root, (el) => {
    const a = assignments.get(el);

    if (a && sectionRules.includes(a.rule)) sectionEls.push({ el, rule: a.rule });
  });
  const resolved = new Map<ComponentRule, BuiltRule>();

  for (const rule of [...libraryRules, ...sectionRules]) resolved.set(rule, await ensureRule(rule));

  let background: Paint[] = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }];
  walk(root, (el) => {
    const bg =
      el.box[2] >= spec.snapshot.viewport[0] && el.box[3] >= spec.snapshot.viewport[1] - 1 && solidOf(el.style.bg, el);

    if (bg) background = [bg];
  });

  const frameOf = async (name: string, els: typeof sectionEls, width: number) => {
    const page = tag(figma.createFrame());
    page.name = name;
    page.layoutMode = "VERTICAL";
    page.fills = background;
    page.resize(width, spec.snapshot.viewport[1]);

    for (const { el } of els) {
      const node = await instanceNode(el, assignments.get(el)!, undefined, [], {
        root: el,
        component: false,
        library: false,
        paths: new Map(),
      });

      write(node, "box", JSON.stringify(el.box));
      page.appendChild(node);
      node.layoutSizingHorizontal = "FILL";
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

  if (!spec.screens) pages.push(await frameOf("Landing Page", sectionEls, spec.snapshot.viewport[0]));
  else for (const s of sectionEls) pages.push(await frameOf(s.rule.name.slice("Section/".length), [s], s.el.box[2]));

  const covers = (a: El, b: El) =>
    a.box[0] <= b.box[0] &&
    a.box[1] <= b.box[1] &&
    a.box[0] + a.box[2] >= b.box[0] + b.box[2] &&
    a.box[1] + a.box[3] >= b.box[1] + b.box[3];

  /** The paint an element is painted over: the nearest opaque paint among its ancestors and the absolute layers stacked under it. */
  function backdropOf(el: El): SolidPaint | undefined {
    for (let child = el, a = parentOf.get(el); a; child = a, a = parentOf.get(a)) {
      const under = a.children.slice(0, a.children.indexOf(child)).filter((c) => isAbsolute(c) && covers(c, el));

      for (const layer of [...under.reverse(), a]) {
        const fills = fillsOf(layer);
        const top = fills[fills.length - 1];

        if (top?.type === "SOLID" && (top.opacity ?? 1) >= 0.5) return top;

        if (top?.type === "GRADIENT_LINEAR" && top.gradientStops[0].color.a >= 0.5) {
          const { r, g, b } = top.gradientStops[0].color;

          return { type: "SOLID", color: { r, g, b } };
        }
      }
    }
  }

  const luminance = (c: RGB) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

  let x = Math.max(0, ...others.map((n) => n.x + n.width)) + 400;
  // A Make embed is the source of its own rebuild, so the rebuild takes its place. Any other page lands beside what the file holds.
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

  const wrap = (name: string, fill: (s: SectionNode) => void, at?: Vector) => {
    const s = tag(figma.createSection());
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

    if (at) {
      s.x = at.x - PAD;
      s.y = at.y - PAD;
    } else {
      s.x = x;
      s.y = y - PAD;
      x += s.width + 200;
    }

    return s;
  };

  // The rebuilt page takes the source's place; the source stays in the file, hidden, so it can be compared or restored.
  // Screens named "Flow/Screen" share a row per flow, the way a designer lays out a file.
  const flowOf = (name: string) => name.slice(0, Math.max(0, name.lastIndexOf("/")));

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

    for (const rule of new Set(sectionEls.map((s) => s.rule))) {
      const node = resolved.get(rule)!.node;
      s.appendChild(node);
      node.y = top;
      top += node.height + 120;
    }
  });

  const components = wrap("Components", (s) => {
    const groups = layoutComponentsPage(s, {
      [ICONS_GROUP]: Object.values(iconSet),
      ...Object.fromEntries(libraryRules.map((r) => [r.name, [resolved.get(r)!.node]])),
    });

    // A group whose mains mostly came from dark backdrops is shown on the darkest of them, so light-on-dark components stay legible.
    for (const group of groups) {
      const rule = libraryRules.find((r) => r.name === group.name);

      if (!rule) continue;
      const backdrops = [...resolved.get(rule)!.variants.values()].map((v) => backdropOf(v.el));

      const dark = backdrops
        .filter((p): p is SolidPaint => !!p && luminance(p.color) < 0.4)
        .sort((a, b) => luminance(a.color) - luminance(b.color));

      if (dark.length * 2 > backdrops.length) group.fills = [{ ...dark[0], opacity: 1 }];
    }
  });

  if (spec.links) await linkScreens(spec.links, pages);

  const ours = [landing, sections, components];
  const all = ours.flatMap((s) => s.findAll(() => true));
  const dropped = droppedContent(root, reached);

  for (const [key, { among, at }] of guesses) {
    const [hex, token] = key.split(" ");
    warnings.add(
      `${at.size} element${at.size > 1 ? "s paint" : " paints"} ${hex}, which the page names ${among.join(", ")}, and the capture did not record which token ` +
        `${at.size > 1 ? "they use" : "it uses"}, so ${at.size > 1 ? "they bind" : "it binds"} to ${token} by value: ${[...at].slice(0, 5).join(", ")}${at.size > 5 ? ", …" : ""}. ` +
        "Set the color with var(--token) in the page and capture it again.",
    );
  }

  const summary: ImportSummary = {
    variables: kit.variableCount,
    textStyles: kit.textStyleCount,
    effectStyles: Object.keys(kit.elevation).length,
    components: all.filter((n) => n.type === "COMPONENT").length,
    componentSets: all.filter((n) => n.type === "COMPONENT_SET").length,
    instances: all.filter((n) => n.type === "INSTANCE" && !insideInstance(n)).length,
    fallbacks: fallbacks.length,
    fallbackRules: [...new Set(fallbacks.map((f) => f.rule))],
    fallbackReasons: [...new Set(fallbacks.map((f) => `${f.rule}: ${f.reason}`))],
    unknownTextProperties,
    /** Blocks of the source no section holds. Any fails the run. */
    dropped: dropped.sections,
    /** Text and images lost inside a block the build drew. Any fails the run. */
    lost: dropped.elements,
    warnings: [...warnings, ...dropped.sections, ...dropped.elements],
  };

  return { summary, source };
}

/** What `figwright run` puts in the tab before it evaluates a bundle: how to run, and the run each importDesign call would start. */
type Slot = Omit<Options, "hook"> & { calls: (() => Promise<Imported>)[] };

/**
 * Entry point for an import bundle. Under `figwright run` it queues the run, which the CLI starts once the spec has called this exactly
 * once. In the console or a plugin it runs at once, as `figwrightResult`.
 */
export function importDesign(spec: ImportSpec) {
  // SAFETY: `figwright run` sets figwrightImport, and `bun run e2e` sets figwrightHook, in these shapes. Either may be unset.
  const holder = globalThis as { figwrightImport?: Slot; figwrightHook?: Hook };
  const slot = holder.figwrightImport;

  // Read when the run starts, so a spec that cannot build rejects it before the file changes.
  const start = async (options: Options) => {
    const root = normalize(spec.snapshot.root);
    const rules = assignRules(spec, root);

    return run(spec.name, options, (others, kept) => importInto(spec, root, rules, others, kept));
  };

  if (slot) {
    slot.calls.push(() => {
      const hook = holder.figwrightHook;
      delete holder.figwrightHook;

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

  Object.assign(globalThis, { figwrightResult: result });
}
