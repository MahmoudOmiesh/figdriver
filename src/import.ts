import { ICONS_GROUP, layoutComponentsPage } from "./generate";
import { createKit, rgb, type ElevationSpec, type IconSpec, type TextStyleSpec, type Theme } from "./kit";
import { isAbsolute, layoutOf, normalize, paintOrder, SYNTHETIC_TAGS, type Container, type Layout, type Parent, type Place } from "./layout";
import type { El, FrameEl, Run, Snapshot } from "./snapshot";

declare const IS_PLUGIN: boolean | undefined;

/** `parent` is the parent in the normalized tree, so synthetic stacks can sit between an element and its DOM parent. */
export type Match = (el: El, parent?: El) => boolean;
export type ComponentRule = {
  name: string;
  match: Match;
  variant?: { property: string; value: (el: El) => string };
  description?: string;
  /**
   * Placeholder text for the component's TEXT properties, by property name, such as { Label: "Button" }. An instance whose text
   * equals the default carries no override and follows the main, so a placeholder keeps real labels independent of the main.
   */
  text?: Record<string, string>;
};
export type ImportSpec = {
  name: string;
  snapshot: Snapshot;
  /** Base64 bytes by asset name, from the design's assets.gen.ts. */
  images: Record<string, string>;
  sections: { name: string; match: Match }[];
  components: ComponentRule[];
  /** Icon names keyed by a fragment of their normalized SVG markup. Icons that match none are named after their context. */
  icons?: Record<string, string>;
  /** Font family for every text node and style. Weights map to the family's own style names. Defaults to Inter. */
  font?: string;
  /** Each section becomes its own top-level frame, side by side, instead of one page that stacks them. */
  screens?: boolean;
  /** Put the rebuilt page in place of the largest node on the page and hide that node. Defaults to true. */
  replace?: boolean;
  /** Dimension variables by name. Paddings and gaps bind to the spacing variable of equal value, corners to the radius of equal value. */
  spacing?: Record<string, number>;
  radii?: Record<string, number>;
  /** A column layout grid on each rebuilt page or screen. */
  grid?: { count: number; gutter: number; margin: number };
  /** Prototype links: clicking an element with this class navigates to the screen of this name. Needs `screens`. */
  links?: Record<string, string>;
};

type TextEl = Extract<El, { kind: "text" }>;
type SvgEl = Extract<El, { kind: "svg" }>;
type ImageEl = Extract<El, { kind: "image" }>;
type RGBA = RGB & { a: number };
type Assigned = { rule: ComponentRule; value: string };
type Variant = { comp: ComponentNode; el: El; paths: Map<string, number[]> };
type BuiltRule = { node: ComponentNode | ComponentSetNode; variants: Map<string, Variant> };
/** `paths` maps each built node id to its El path from `root`, so instances can be matched to other occurrences. */
type Scope = { root: El; component: boolean; library: boolean; paths: Map<string, number[]> };

const PLUGIN_NS = "designtofigma";
const PLUGIN_KEY = "import";
const ANCHOR_KEY = "anchor";
const WEIGHTS: Record<number, string> = { 100: "Thin", 200: "Extra Light", 300: "Light", 400: "Regular", 500: "Medium", 600: "Semi Bold", 700: "Bold", 800: "Extra Bold", 900: "Black" };
const TAG_ROLES: Record<string, string> = {
  h1: "Heading", h2: "Heading", h3: "Heading", h4: "Heading", h5: "Heading", h6: "Heading", p: "Paragraph", a: "Link", button: "Button",
  nav: "Navigation", ul: "List", ol: "List", li: "Item", img: "Image", svg: "Icon", header: "Header", footer: "Footer", section: "Section", article: "Card", main: "Main",
};
const TEXT_ALIGN: Record<string, "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED"> = { center: "CENTER", right: "RIGHT", end: "RIGHT", justify: "JUSTIFIED" };

// ---------- CSS parsing ----------

function parseColor(css: string): RGBA | undefined {
  const fn = css.match(/rgba?\(([^)]+)\)/);
  if (fn) {
    const [r, g, b, a = 1] = fn[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: r / 255, g: g / 255, b: b / 255, a };
  }
  const hex = css.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (hex) return { ...rgb(`#${hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex}`), a: 1 };
  if (css === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
}

const hexOf = (c: RGB) => `#${[c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;

/** Splits on commas that are not inside parentheses. */
function splitTop(s: string) {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === "," && depth === 0) {
      out.push(s.slice(from, i).trim());
      from = i + 1;
    }
  }
  out.push(s.slice(from).trim());
  return out;
}

const DIRECTIONS: Record<string, number> = { "to top": 0, "to right": 90, "to bottom": 180, "to left": 270 };

function gradientOf(layer: string, w: number, h: number): GradientPaint | undefined {
  const body = layer.match(/^linear-gradient\((.*)\)$/)?.[1];
  if (!body) return;
  const args = splitTop(body);
  let angle = 180;
  if (/deg$/.test(args[0])) angle = parseFloat(args.shift()!);
  else if (args[0] in DIRECTIONS) angle = DIRECTIONS[args.shift()!];
  const stops = args.map((a) => {
    const m = a.match(/^(.*?\)|#\w+|transparent)\s*([\d.]+%)?$/)!;
    return { color: parseColor(m[1]) ?? { r: 0, g: 0, b: 0, a: 0 }, at: m[2] ? parseFloat(m[2]) / 100 : undefined };
  });
  stops[0].at ??= 0;
  stops[stops.length - 1].at ??= 1;
  stops.forEach((s, i) => {
    if (s.at !== undefined) return;
    const next = stops.findIndex((n, j) => j > i && n.at !== undefined);
    s.at = stops[i - 1].at! + (stops[next].at! - stops[i - 1].at!) / (next - i + 1);
  });
  // CSS fades through premultiplied color; Figma does not, so a clear stop takes its neighbor's hue instead of black.
  const color = (i: number) => {
    const c = stops[i].color;
    if (c.a > 0) return c;
    const n = stops[i - 1]?.color.a ? stops[i - 1].color : stops[i + 1]?.color ?? c;
    return { ...n, a: 0 };
  };
  const t = (angle * Math.PI) / 180;
  const length = Math.abs(w * Math.sin(t)) + Math.abs(h * Math.cos(t));
  const a = (w * Math.sin(t)) / length, b = (-h * Math.cos(t)) / length;
  return {
    type: "GRADIENT_LINEAR",
    gradientTransform: [[a, b, 0.5 - 0.5 * a - 0.5 * b], [-b, a, 0.5 + 0.5 * b - 0.5 * a]],
    gradientStops: stops.map((s, i) => ({ position: s.at!, color: color(i) })),
  };
}

const SHADOW = /^(rgba?\([^)]+\)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px(?: (-?[\d.]+)px)?$/;

// ---------- Naming ----------

const titleCase = (s: string) => s.split(/[-_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

function nameOf(el: El): string {
  if (el.tag in SYNTHETIC_TAGS) return SYNTHETIC_TAGS[el.tag as keyof typeof SYNTHETIC_TAGS];
  if (el.tag.startsWith("::")) return "Decoration";
  const element = el.cls.find((c) => c.includes("__"));
  if (element) return titleCase(element.split("__")[1].split("--")[0]);
  const block = el.cls.find((c) => !c.includes("--"));
  if (block) return titleCase(block);
  return TAG_ROLES[el.tag] ?? (el.kind === "text" ? "Label" : "Frame");
}

const textOf = (el: TextEl) => el.runs.map((r) => r.text).join("");

/** Components name text layers by role so their properties read well; elsewhere a short text names itself. */
function textName(el: TextEl, parent: El | undefined, library: boolean) {
  const host = el.tag === "#text" && parent ? parent : el;
  const role = host.cls.some((c) => c.includes("__")) ? nameOf(host) : /^h\d$/.test(host.tag) ? "Heading" : host.tag === "p" ? "Paragraph" : "Label";
  if (library) return role;
  const text = textOf(el).replace(/\n/g, " ");
  return text.length <= 32 ? text : role;
}

function textRole(el: El, parent: El | undefined, r: Run) {
  const host = el.tag === "#text" && parent ? parent : el;
  if (/^h\d$/.test(host.tag)) return "Heading";
  if (host.tag === "button" || host.cls.some((c) => c === "button" || c.startsWith("button--"))) return "Button";
  if (host.tag === "p" || host.tag === "li") return "Body";
  if (host.tag === "a") return "Link";
  if (r.upper) return r.letterSpacing > 0 ? "Eyebrow" : "Label";
  return "Text";
}

// ---------- Text runs and icons ----------

const fontStyle = (r: Run) => (r.italic ? `${r.weight === 400 ? "" : `${WEIGHTS[r.weight]} `}Italic` : WEIGHTS[r.weight] ?? "Regular");
const typeKey = (r: Run) => [r.weight, r.size, r.lineHeight, r.letterSpacing, r.upper, r.italic].join("|");
const runKey = (r: Run) => `${typeKey(r)}|${r.color}|${r.underline}`;

function mergeRuns(runs: Run[]) {
  const out: Run[] = [];
  for (const r of runs) {
    const prev = out[out.length - 1];
    if (prev && (runKey(prev) === runKey(r) || r.text === "\n")) prev.text += r.text;
    else out.push({ ...r });
  }
  return out;
}

const svgInner = (svg: string) => svg.replace(/^<svg[^>]*>|<\/svg>$/g, "");
/** Markup with size and color stripped, so one icon drawn at two sizes or colors dedupes. */
const iconKey = (el: SvgEl) => svgInner(el.svg).replace(/ (stroke|fill|style|color)="[^"]*"/g, "");
const svgColor = (el: SvgEl) => el.svg.match(/stroke="(rgba?\([^)]+\)|#\w+)"/)?.[1] ?? el.svg.match(/fill="(rgba?\([^)]+\)|#\w+)"/)?.[1] ?? "rgb(0, 0, 0)";
const viewBox = (el: SvgEl) => el.svg.match(/viewBox="([^"]+)"/)?.[1] ?? `0 0 ${el.box[2]} ${el.box[3]}`;
/** Shapes painted by fill alone, such as a logo, rather than a stroked line icon. */
const filled = (el: SvgEl) => !/stroke="(rgb|#)/.test(el.svg);
const strokeWidth = (el: SvgEl) => parseFloat(el.svg.match(/stroke-width="([\d.]+)"/)?.[1] ?? "2");

function walk(el: El, visit: (el: El, parent: El | undefined, context: string) => void, parent?: El, context = "") {
  visit(el, parent, context);
  if (el.kind !== "frame") return;
  const own = el.cls.find((c) => c.includes("__")) ?? el.cls[0];
  for (const c of el.children) walk(c, visit, el, own ?? context);
}

const at = (el: El, path: number[]) => path.reduce((e, i) => (e as FrameEl).children[i], el);
const mainIdOf = (id: string) => id.slice(id.lastIndexOf(";") + 1);
const signature = (el: El): string => (el.kind === "frame" ? `${el.tag}(${el.children.map(signature).join(",")})` : el.kind);
const paintKey = (el: El) => JSON.stringify([el.style.bg, el.style.bgImage, el.kind === "frame" ? el.bgImages : el.kind === "image" ? el.image : 0]);
const strokeKey = (el: El) => JSON.stringify([el.style.border, el.style.borderColor, el.style.borderStyle]);

// ---------- Run ----------

const ownedBy = (name: string) => (n: BaseNode | VariableCollection | BaseStyle) => n.getSharedPluginData(PLUGIN_NS, PLUGIN_KEY) === name;

async function removeOwned(name: string) {
  const owned = ownedBy(name);
  for (const n of figma.currentPage.children) if (owned(n)) n.remove();
  for (const c of await figma.variables.getLocalVariableCollectionsAsync()) if (owned(c)) c.remove();
  for (const s of [...(await figma.getLocalTextStylesAsync()), ...(await figma.getLocalEffectStylesAsync()), ...(await figma.getLocalPaintStylesAsync())]) {
    if (owned(s)) s.remove();
  }
}

/** Replaces the previous import of this spec. A failed run removes everything it created, so the file is left as it was. */
async function run(spec: ImportSpec) {
  const previous = figma.currentPage.children.find((n) => ownedBy(spec.name)(n) && n.getSharedPluginData(PLUGIN_NS, ANCHOR_KEY));
  const anchor: Vector | undefined = previous && JSON.parse(previous.getSharedPluginData(PLUGIN_NS, ANCHOR_KEY));
  await removeOwned(spec.name);
  const before = new Set(figma.currentPage.children.map((n) => n.id));
  try {
    return await importInto(spec, anchor);
  } catch (e) {
    for (const n of figma.currentPage.children) if (!before.has(n.id)) n.remove();
    await removeOwned(spec.name);
    throw e;
  }
}

/** `kept` is where an earlier run put the rebuilt page. Without it, the page takes the place of the largest node on the page, which is hidden. */
async function importInto(spec: ImportSpec, kept?: Vector) {
  const owned = ownedBy(spec.name);
  const tag = <N extends { setSharedPluginData(ns: string, key: string, value: string): void }>(n: N) => {
    n.setSharedPluginData(PLUGIN_NS, PLUGIN_KEY, spec.name);
    return n;
  };
  const root = normalize(spec.snapshot.root);
  const font = spec.font ?? "Inter";
  const fontStyles = (await figma.listAvailableFontsAsync()).filter((f) => f.fontName.family === font).map((f) => f.fontName.style);
  const squash = (s: string) => s.replace(/\s/g, "").toLowerCase();
  /** The family's name for a run's style, so "Semi Bold" finds a family that spells it "SemiBold". */
  const styleOf = (r: Run) => fontStyles.find((s) => squash(s) === squash(fontStyle(r))) ?? fontStyle(r);

  // ---------- Foundations ----------

  // A token declared as var(--other) becomes an alias variable, and the tokens it points at are filed under palette/.
  const tokens = spec.snapshot.tokens;
  const targetOf = (name: string): string => {
    const ref = tokens[name]?.match(/^var\(--([\w-]+)\)$/)?.[1];
    return ref ? targetOf(ref) : name;
  };
  const aliased = new Set(Object.keys(tokens).filter((n) => targetOf(n) !== n).map(targetOf));
  const varName = (name: string) => (aliased.has(name) ? `palette/${name}` : name);
  const colors: Record<string, string> = {};
  const colorAliases: Record<string, string> = {};
  for (const name of Object.keys(tokens)) {
    const c = parseColor(tokens[targetOf(name)]);
    if (!c || c.a !== 1) continue;
    colors[varName(name)] = hexOf(c);
    if (targetOf(name) !== name) colorAliases[name] = varName(targetOf(name));
  }
  const tokensByHex = new Map<string, string[]>();
  for (const [name, hex] of Object.entries(colors)) tokensByHex.set(hex, [...(tokensByHex.get(hex) ?? []), name]);
  /**
   * Picks among tokens that share a color by where the paint goes: text prefers a "foreground" token, strokes a "border" or
   * "ring" token, and fills avoid both. Semantic aliases win over the palette entries they point at.
   */
  const tokenFor = (hex: string, use: "fill" | "text" | "stroke" = "fill") => {
    const names = tokensByHex.get(hex);
    if (!names) return;
    const hint = { text: /foreground/, stroke: /border|ring/, fill: /^$/ }[use];
    const fits = names.filter((n) => hint.test(n));
    const pool = fits.length ? fits : use === "fill" ? names.filter((n) => !/foreground|border|ring/.test(n)) : names;
    const candidates = pool.length ? pool : names;
    return candidates.find((n) => n in colorAliases) ?? candidates[0];
  };

  const typeRuns = new Map<string, { run: Run; roles: Map<string, number> }>();
  const shadows = new Map<string, ElevationSpec>();
  const icons = new Map<string, { name: string; el: SvgEl }>();
  const iconNames = new Set<string>();
  walk(root, (el, parent, context) => {
    if (el.kind === "text") {
      for (const r of el.runs) {
        const entry = typeRuns.get(typeKey(r)) ?? { run: r, roles: new Map() };
        const role = textRole(el, parent, r);
        entry.roles.set(role, (entry.roles.get(role) ?? 0) + 1);
        typeRuns.set(typeKey(r), entry);
      }
    }
    const m = el.style.shadow.match(SHADOW);
    if (m && !shadows.has(el.style.shadow)) {
      const c = parseColor(m[1])!;
      shadows.set(el.style.shadow, { name: "", color: tokenFor(hexOf(c)) ?? { r: c.r, g: c.g, b: c.b }, alpha: c.a, y: parseFloat(m[3]), radius: parseFloat(m[4]) });
    }
    if (el.kind === "svg" && !icons.has(iconKey(el))) {
      const key = iconKey(el);
      const base = Object.entries(spec.icons ?? {}).find(([fragment]) => key.includes(fragment))?.[1] ?? titleCase(context.split("__").pop() ?? "Icon");
      let name = base;
      for (let i = 2; iconNames.has(name); i++) name = `${base} ${i}`;
      iconNames.add(name);
      icons.set(key, { name, el });
    }
  });

  const ROLE_ORDER = ["Heading", "Body", "Eyebrow", "Label", "Button", "Link", "Text"];
  const typeEntries = [...typeRuns.values()]
    .map(({ run, roles }) => ({ run, role: [...roles].sort((a, b) => b[1] - a[1] || ROLE_ORDER.indexOf(a[0]) - ROLE_ORDER.indexOf(b[0]))[0][0] }))
    .sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || b.run.size - a.run.size || a.run.weight - b.run.weight || a.run.lineHeight - b.run.lineHeight);
  const textStyles: Record<string, TextStyleSpec> = {};
  const styleNameByType = new Map<string, string>();
  for (const { run, role } of typeEntries) {
    const base = `${role}/${+run.size.toFixed(2)} ${styleOf(run)}`;
    let name = base;
    for (let i = 2; name in textStyles; i++) name = `${base} ${i}`;
    textStyles[name] = { size: run.size, line: run.lineHeight, style: styleOf(run), tracking: (run.letterSpacing / run.size) * 100, case: run.upper ? "UPPER" : undefined };
    styleNameByType.set(typeKey(run), name);
  }

  const elevations: Record<string, ElevationSpec> = {};
  [...shadows.entries()].sort((a, b) => a[1].radius - b[1].radius).forEach(([css, e], i) => {
    e.name = `Elevation/${i + 1}`;
    elevations[css] = e;
  });

  const iconColorCounts = new Map<string, number>();
  const themeIcons: Record<string, IconSpec> = {};
  const svgs: Record<string, string> = {};
  for (const { name, el } of icons.values()) {
    const solid = filled(el);
    themeIcons[name] = { svg: name, filled: solid };
    // A filled shape keeps its own aspect ratio; a line icon is drawn on the usual 24px square.
    const [w, h] = solid ? [el.box[2], el.box[3]] : [24, 24];
    const paint = solid ? `fill="#000000" stroke="none"` : `fill="none" stroke="#000000"`;
    svgs[name] = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${viewBox(el)}" ${paint}>${svgInner(el.svg).replace(/ (stroke|fill)="(?!none)[^"]*"/g, "")}</svg>`;
    const token = tokenFor(hexOf(parseColor(svgColor(el)) ?? { r: 0, g: 0, b: 0 }), "text");
    if (token) iconColorCounts.set(token, (iconColorCounts.get(token) ?? 0) + 1);
  }
  const iconColor = [...iconColorCounts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? Object.keys(colors)[0];

  const theme: Theme = {
    font, colors, colorAliases, colorScopes: {}, spacing: spec.spacing ?? {}, radii: spec.radii ?? {}, textStyles, gradients: {}, elevations,
    icons: themeIcons, iconColor, iconLibrary: spec.name, svgs, images: spec.images,
  };
  await Promise.all([...new Set(Object.values(textStyles).map((t) => t.style))].map((style) => figma.loadFontAsync({ family: font, style })));
  const kit = createKit(theme);
  const firstVariable = Object.values(kit.color)[0];
  if (firstVariable) tag((await figma.variables.getVariableCollectionByIdAsync(firstVariable.variableCollectionId))!);
  Object.values(kit.textStyles).forEach(tag);
  Object.values(kit.elevation).forEach(tag);
  const textStyleIds = new Map([...styleNameByType].map(([key, name]) => [key, kit.textStyles[name].id]));

  const iconSet = kit.buildIcons();
  Object.values(iconSet.components).forEach(tag);
  const iconComps = new Map([...icons].map(([key, { name }]) => [key, iconSet.components[name]]));
  const iconOf = new Map<string, ComponentNode>();

  // ---------- Paints ----------

  function solidOf(css: string, use?: "fill" | "text" | "stroke"): SolidPaint | undefined {
    const c = parseColor(css);
    if (!c || c.a === 0) return;
    const token = tokenFor(hexOf(c), use);
    // Instances render a variable-bound paint at full opacity whatever the main says, so translucent token colors stay raw.
    return token && c.a === 1 ? kit.solid(token) : { type: "SOLID", color: { r: c.r, g: c.g, b: c.b }, opacity: c.a };
  }

  function imageFill(name: string, fit: string, position: string, w: number, h: number): ImagePaint {
    const paint = kit.imagePaint(name, fit === "contain" ? "FIT" : "FILL");
    const [iw, ih] = spec.snapshot.assets[name].size;
    if (fit === "fill" && Math.abs(iw / ih - w / h) > 0.01) return { ...paint, scaleMode: "CROP", imageTransform: [[1, 0, 0], [0, 1, 0]] };
    const [fx = 0.5, fy = 0.5] = position.split(" ").map((v) => (v.endsWith("%") ? parseFloat(v) / 100 : 0.5));
    if (fit !== "cover" || (fx === 0.5 && fy === 0.5)) return paint;
    const scale = Math.max(w / iw, h / ih);
    const [dw, dh] = [iw * scale, ih * scale];
    return { ...paint, scaleMode: "CROP", imageTransform: [[w / dw, 0, (-(w - dw) * fx) / dw], [0, h / dh, (-(h - dh) * fy) / dh]] };
  }

  function fillsOf(el: El): Paint[] {
    const s = el.style;
    const [, , w, h] = el.box;
    if (el.kind === "image") return [imageFill(el.image, s.objectFit, "50% 50%", w, h)];
    const out: Paint[] = [];
    const bg = solidOf(s.bg);
    if (bg) out.push(bg);
    if (s.bgImage === "none") return out;
    const sizes = splitTop(s.bgSize), positions = splitTop(s.bgPos);
    let url = 0;
    const layers = splitTop(s.bgImage).map((layer, i) =>
      layer.startsWith("url(") && el.kind === "frame"
        ? imageFill(el.bgImages[url++], sizes[i] ?? sizes[0], positions[i] ?? positions[0], w, h)
        : gradientOf(layer, w, h));
    return [...out, ...layers.filter((p) => p !== undefined).reverse()];
  }

  function applyStrokes(n: FrameNode | ComponentNode | RectangleNode | InstanceNode, el: El) {
    const [t, r, b, l] = el.style.border;
    const paint = solidOf(el.style.borderColor, "stroke");
    if (!paint || !(t || r || b || l)) {
      n.strokes = [];
      return;
    }
    n.strokes = [paint];
    n.strokeAlign = "INSIDE";
    if (t === r && r === b && b === l) n.strokeWeight = t;
    else Object.assign(n, { strokeTopWeight: t, strokeRightWeight: r, strokeBottomWeight: b, strokeLeftWeight: l });
    if (el.style.borderStyle === "dashed") n.dashPattern = [3 * t, 3 * t];
  }

  async function applyBox(n: FrameNode | ComponentNode | RectangleNode, el: El) {
    n.fills = fillsOf(el);
    applyStrokes(n, el);
    [n.topLeftRadius, n.topRightRadius, n.bottomRightRadius, n.bottomLeftRadius] = el.style.radius;
    kit.bindRadius(n);
    n.opacity = el.style.opacity;
    const blur = el.style.backdrop.match(/blur\(([\d.]+)px\)/);
    const style = kit.elevation[el.style.shadow];
    if (style && !blur) await n.setEffectStyleIdAsync(style.id);
    else if (blur) n.effects = [...(style?.effects ?? []), { type: "BACKGROUND_BLUR", blurType: "NORMAL", radius: 2 * parseFloat(blur[1]), visible: true }];
  }

  // ---------- Nodes ----------

  async function styleRuns(t: TextNode, el: TextEl) {
    let from = 0;
    for (const r of mergeRuns(el.runs)) {
      const to = from + r.text.length;
      await t.setRangeTextStyleIdAsync(from, to, textStyleIds.get(typeKey(r))!);
      const fill = solidOf(r.color, "text");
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
    t.textAlignHorizontal = TEXT_ALIGN[el.style.textAlign] ?? "LEFT";
    t.name = textName(el, parent, scope.library);
    return t;
  }

  function tintIcon(inst: InstanceNode, el: SvgEl) {
    const paint = solidOf(svgColor(el), "text");
    const weight = (strokeWidth(el) * el.box[2]) / parseFloat(viewBox(el).split(" ")[2]);
    for (const v of inst.findAll((n) => n.type === "VECTOR") as VectorNode[]) {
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
    (["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"] as const).forEach((field, i) => kit.bindSpace(f, field, c.pad[i]));
    f.strokesIncludedInLayout = true;
    if (c.mode === "GRID") {
      f.layoutSizingHorizontal = f.layoutSizingVertical = "FIXED";
      f.gridColumnCount = c.cols.length;
      f.gridRowCount = c.rows.length;
      f.gridColumnSizes = c.cols.map((t) => (t.type === "FIXED" ? { type: "FIXED", value: t.px } : { type: "FLEX", value: 1 }));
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
    if (w === "FIXED" || h === "FIXED") node.resize(w === "FIXED" ? el.box[2] : node.width, h === "FIXED" ? el.box[3] : node.height);
  }

  /** Sizes a node and positions it inside its auto-layout parent. Runs after the node is appended. */
  function place(node: SceneNode, el: El, layout: Layout) {
    const p: Place = layout.place;
    if (p.positioning === "ABSOLUTE") {
      (node as FrameNode).layoutPositioning = "ABSOLUTE";
      (node as FrameNode).constraints = p.constraints;
    }
    if (node.type === "TEXT") {
      if (p.w === "HUG") node.textAutoResize = "WIDTH_AND_HEIGHT";
      else {
        node.resize(el.box[2], node.height);
        node.textAutoResize = "HEIGHT";
        if (p.w === "FILL") node.layoutSizingHorizontal = "FILL";
      }
    } else if ("layoutSizingHorizontal" in node) size(node as FrameNode, el, p.w, p.h);
    if (p.positioning === "ABSOLUTE") {
      node.x = p.x;
      node.y = p.y;
    } else if (p.cell) {
      const n = node as FrameNode;
      if (p.cell.colSpan > 1) n.gridColumnSpan = p.cell.colSpan;
      if (p.cell.rowSpan > 1) n.gridRowSpan = p.cell.rowSpan;
      if (p.w !== "FILL") n.gridChildHorizontalAlign = p.cell.h;
      if (p.h !== "FILL") n.gridChildVerticalAlign = p.cell.v;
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
    const above = (a: number, b: number) => paintOrder(el.children[a]) > paintOrder(el.children[b]) || (paintOrder(el.children[a]) === paintOrder(el.children[b]) && a > b);
    for (const i of el.children.map((_, i) => i).filter((i) => isAbsolute(el.children[i]))) {
      let at = order.length;
      while (at > 0 && above(order[at - 1], i)) at--;
      order.splice(at, 0, i);
    }
    order.forEach((i, at) => f.insertChild(at, nodes[i]));
    return f;
  }

  async function build(el: El, parent: Parent | undefined, path: number[], scope: Scope): Promise<{ node: SceneNode; layout: Layout }> {
    const layout = layoutOf(el, parent);
    const assigned = el === scope.root ? undefined : assignments.get(el);
    const node = assigned ? await instanceNode(el, assigned, parent, path, scope)
      : el.kind === "text" ? await textNode(el, parent?.el, scope)
      : el.kind === "svg" ? iconNode(el)
      : el.kind === "image" ? await imageNode(el)
      : await frameNode(el, layout, path, scope);
    scope.paths.set(node.id, path);
    return { node, layout };
  }

  // ---------- Components ----------

  const libraryRules = spec.components;
  const sectionRules: ComponentRule[] = spec.sections.map((s) => ({ name: `Section/${s.name}`, match: s.match }));
  const rules = [...libraryRules, ...sectionRules];
  const assignments = new Map<El, Assigned>();
  const occurrences = new Map<ComponentRule, (Assigned & { el: El })[]>();
  walk(root, (el, parent) => {
    const rule = rules.find((r) => r.match(el, parent));
    if (!rule) return;
    const a = { rule, value: rule.variant?.value(el) ?? "" };
    assignments.set(el, a);
    occurrences.set(rule, [...(occurrences.get(rule) ?? []), { ...a, el }]);
  });

  const built = new Map<ComponentRule, Promise<BuiltRule>>();
  const ensureRule = (rule: ComponentRule) => {
    if (!built.has(rule)) built.set(rule, buildRule(rule));
    return built.get(rule)!;
  };
  const variantOf = async (a: Assigned) => (await ensureRule(a.rule)).variants.get(a.value)!;
  const fallbacks: string[] = [];

  async function buildMain(el: El, scope: Scope): Promise<ComponentNode> {
    const layout = layoutOf(el);
    if (el.kind === "frame") {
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
        const dest = at(v.el, path).cls.map((c) => screenByName.get(links[c])).find(Boolean);
        if (!dest) continue;
        const node = await figma.getNodeByIdAsync(id);
        if (!node || !("setReactionsAsync" in node)) continue;
        // The DOM lib that src/capture.ts references declares its own `Navigation`, which shadows Figma's string union here.
        const navigate = { type: "NODE", destinationId: dest.id, navigation: "NAVIGATE",
          transition: { type: "DISSOLVE", easing: { type: "EASE_OUT" }, duration: 0.2 }, resetScrollPosition: true } as unknown as Action;
        await node.setReactionsAsync([{ trigger: { type: "ON_CLICK" }, actions: [navigate] }]);
      }
    }
    const live = [];
    for (const f of figma.currentPage.flowStartingPoints) if (await figma.getNodeByIdAsync(f.nodeId)) live.push(f);
    figma.currentPage.flowStartingPoints = [...live, { nodeId: pages[0].id, name: spec.name }];
  }

  async function buildRule(rule: ComponentRule): Promise<BuiltRule> {
    const library = libraryRules.includes(rule);
    const variants = new Map<string, Variant>();
    for (const { el, value } of occurrences.get(rule) ?? []) {
      if (variants.has(value)) continue;
      const paths = new Map<string, number[]>();
      const comp = tag(await buildMain(el, { root: el, component: true, library, paths }));
      comp.name = rule.variant ? `${rule.variant.property}=${value}` : rule.name;
      variants.set(value, { comp, el, paths });
    }
    const comps = [...variants.values()].map((v) => v.comp);
    const node = rule.variant ? tag(kit.variantSet(rule.name, comps, rule.description ?? "")) : comps[0];
    if (!rule.variant && rule.description) node.description = rule.description;
    if (library) exposeProperties(node, comps, rule.text ?? {});
    return { node, variants };
  }

  /**
   * TEXT properties for text layers and INSTANCE_SWAP for icons, named by layer and shared across variants.
   * A shared INSTANCE_SWAP property shows one icon in every variant, so an icon layer whose icon differs between variants stays unbound.
   */
  function exposeProperties(owner: ComponentNode | ComponentSetNode, comps: ComponentNode[], text: Record<string, string>) {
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
        const key = keys.get(id) ?? owner.addComponentProperty(name, "INSTANCE_SWAP", iconOf.get(n.id)!.id, { preferredValues });
        n.componentPropertyReferences = { mainComponent: key };
        keys.set(id, key);
      }
    }
  }

  async function instanceNode(el: El, a: Assigned, parent: Parent | undefined, path: number[], scope: Scope): Promise<SceneNode> {
    const v = await variantOf(a);
    if (signature(el) !== signature(v.el)) {
      fallbacks.push(`${a.rule.name} ${a.value}`.trim());
      return (await build(el, parent, path, { ...scope, root: el, component: false })).node;
    }
    const inst = v.comp.createInstance();
    await override(inst, v.el, el, v.paths);
    return inst;
  }

  /** Walks an instance in parallel with the occurrence it stands for and overrides what differs from the main's own occurrence. */
  async function override(inst: InstanceNode, shown: El, want: El, paths: Map<string, number[]>) {
    const visit = async (n: SceneNode): Promise<void> => {
      const path = paths.get(mainIdOf(n.id));
      if (path) await diff(inst, n, at(shown, path), at(want, path));
      if (n.type !== "INSTANCE" && "children" in n) for (const c of n.children) await visit(c);
    };
    for (const c of inst.children) await visit(c);
  }

  async function diff(owner: InstanceNode, n: SceneNode, s: El, w: El) {
    if (n.type === "TEXT" && s.kind === "text" && w.kind === "text") {
      const key = n.componentPropertyReferences?.characters;
      // Against the node, not the main's occurrence: a shared TEXT property gives every variant the first variant's text.
      if (n.characters !== textOf(w)) {
        if (key) owner.setProperties({ [key]: textOf(w) });
        else n.characters = textOf(w);
      }
      if (s.runs.map(runKey).join() !== w.runs.map(runKey).join()) await styleRuns(n, w);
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
      if (swap || svgColor(s) !== svgColor(w)) tintIcon(n, w);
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
    if ((n.type === "FRAME" || n.type === "RECTANGLE" || n.type === "INSTANCE") && paintKey(s) !== paintKey(w)) n.fills = fillsOf(w);
    if ((n.type === "FRAME" || n.type === "RECTANGLE" || n.type === "INSTANCE") && strokeKey(s) !== strokeKey(w)) applyStrokes(n, w);
  }

  // ---------- Page ----------

  const sectionEls: { el: El; rule: ComponentRule }[] = [];
  walk(root, (el) => {
    const a = assignments.get(el);
    if (a && sectionRules.includes(a.rule)) sectionEls.push({ el, rule: a.rule });
  });
  const resolved = new Map<ComponentRule, BuiltRule>();
  for (const rule of rules) resolved.set(rule, await ensureRule(rule));

  let background: Paint[] = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }];
  walk(root, (el) => {
    const bg = solidOf(el.style.bg);
    if (bg && el.box[2] >= spec.snapshot.viewport[0] && el.box[3] >= spec.snapshot.viewport[1] - 1) background = [bg];
  });
  const frameOf = (name: string, els: typeof sectionEls, width: number) => {
    const page = tag(figma.createFrame());
    page.name = name;
    page.layoutMode = "VERTICAL";
    page.fills = background;
    page.resize(width, spec.snapshot.viewport[1]);
    for (const { el, rule } of els) {
      const inst = resolved.get(rule)!.variants.get("")!.comp.createInstance();
      inst.setSharedPluginData(PLUGIN_NS, "box", JSON.stringify(el.box));
      page.appendChild(inst);
      inst.layoutSizingHorizontal = "FILL";
    }
    page.layoutSizingHorizontal = "FIXED";
    page.layoutSizingVertical = "HUG";
    if (spec.grid) {
      page.layoutGrids = [{ pattern: "COLUMNS", alignment: "STRETCH", count: spec.grid.count, gutterSize: spec.grid.gutter, offset: spec.grid.margin,
        visible: true, color: { r: 1, g: 0, b: 0, a: 0.06 } }];
    }
    return page;
  };
  const pages = spec.screens
    ? sectionEls.map((s) => frameOf(s.rule.name.slice("Section/".length), [s], s.el.box[2]))
    : [frameOf("Landing Page", sectionEls, spec.snapshot.viewport[0])];

  // ---------- Placement ----------

  const parentOf = new Map<El, FrameEl>();
  walk(root, (el, parent) => parent?.kind === "frame" && parentOf.set(el, parent));
  const covers = (a: El, b: El) => a.box[0] <= b.box[0] && a.box[1] <= b.box[1] && a.box[0] + a.box[2] >= b.box[0] + b.box[2] && a.box[1] + a.box[3] >= b.box[1] + b.box[3];
  /** The color an element is painted over: the nearest opaque paint among its ancestors and the absolute layers stacked under it. */
  function backdropOf(el: El): RGB | undefined {
    for (let child = el, a = parentOf.get(el); a; child = a, a = parentOf.get(a)) {
      const under = a.children.slice(0, a.children.indexOf(child)).filter((c) => isAbsolute(c) && covers(c, el));
      for (const layer of [...under.reverse(), a]) {
        const fills = fillsOf(layer);
        const top = fills[fills.length - 1];
        if (top?.type === "SOLID" && (top.opacity ?? 1) >= 0.5) return top.color;
        if (top?.type === "GRADIENT_LINEAR" && top.gradientStops[0].color.a >= 0.5) return top.gradientStops[0].color;
      }
    }
  }
  const luminance = (c: RGB) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

  const others = figma.currentPage.children.filter((n) => !owned(n));
  let x = Math.max(0, ...others.map((n) => n.x + n.width)) + 400;
  const source = kept || spec.replace === false ? undefined : others.reduce<SceneNode | undefined>((big, n) => (!big || n.width * n.height > big.width * big.height ? n : big), undefined);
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
    s.resizeWithoutConstraints(Math.max(...kids.map((k) => k.x + k.width)) + PAD, Math.max(...kids.map((k) => k.y + k.height)) + PAD);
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
  const flows = [...new Set(pages.map((p) => flowOf(p.name)))].map((flow) => pages.filter((p) => flowOf(p.name) === flow));
  const landing = wrap(spec.screens ? "Screens" : "Landing Page", (s) => {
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
  }, anchor);
  if (anchor) landing.setSharedPluginData(PLUGIN_NS, ANCHOR_KEY, JSON.stringify(anchor));
  if (source) source.visible = false;
  const sections = wrap("Sections", (s) => {
    let top = 0;
    for (const { rule } of sectionEls) {
      const node = resolved.get(rule)!.node;
      s.appendChild(node);
      node.y = top;
      top += node.height + 120;
    }
  });
  const components = wrap("Components", (s) => {
    layoutComponentsPage(s, {
      [ICONS_GROUP]: Object.values(iconSet.components),
      ...Object.fromEntries(libraryRules.map((r) => [r.name, [resolved.get(r)!.node]])),
    });
    // A group whose mains mostly came from dark backdrops is shown on the darkest of them, so light-on-dark components stay legible.
    for (const group of s.children as SectionNode[]) {
      const rule = libraryRules.find((r) => r.name === group.name);
      if (!rule) continue;
      const backdrops = [...resolved.get(rule)!.variants.values()].map((v) => backdropOf(v.el));
      const dark = backdrops.filter((c): c is RGB => !!c && luminance(c) < 0.4).sort((a, b) => luminance(a) - luminance(b));
      if (dark.length * 2 > backdrops.length) group.fills = [solidOf(`rgb(${[dark[0].r, dark[0].g, dark[0].b].map((v) => v * 255).join(", ")})`)!];
    }
  });
  if (spec.links) await linkScreens(spec.links, pages);
  figma.viewport.scrollAndZoomIntoView([landing, sections, components]);
  await kit.flush();

  const ours = [landing, sections, components];
  const all = ours.flatMap((s) => s.findAll(() => true));
  const insideInstance = (n: BaseNode) => {
    for (let p = n.parent; p; p = p.parent) if (p.type === "INSTANCE") return true;
    return false;
  };
  const summary = {
    variables: kit.variableCount,
    textStyles: kit.textStyleCount,
    effectStyles: Object.keys(kit.elevation).length,
    components: all.filter((n) => n.type === "COMPONENT").length,
    componentSets: all.filter((n) => n.type === "COMPONENT_SET").length,
    instances: all.filter((n) => n.type === "INSTANCE" && !insideInstance(n)).length,
    fallbacks: fallbacks.length,
    fallbackRules: [...new Set(fallbacks)],
  };
  figma.notify(`${spec.name} imported: ${summary.components} components, ${summary.instances} instances`);
  return summary;
}

/** Entry point for an import bundle. Exposes the run as `designToFigma` for console and CDP callers. */
export function importDesign(spec: ImportSpec) {
  const result = run(spec);
  if (typeof IS_PLUGIN !== "undefined" && IS_PLUGIN) {
    result.then(() => figma.closePlugin(), (e: Error) => figma.closePlugin(`Failed: ${e.message}`));
  }
  Object.assign(globalThis, { designToFigma: result });
}
