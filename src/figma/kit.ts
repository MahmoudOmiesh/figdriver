import {
  blendModeOf,
  blurOf,
  gradientOf,
  hexAlphaOf,
  hexOf,
  maskOf,
  parseColor,
  rgb,
  splitTop,
  svgWithSrgbColors,
  type MaskLayer,
} from "../core/css";
import {
  filled,
  iconKey,
  isSimpleIcon,
  mergeRuns,
  strokeWidth,
  svgColor,
  typeKey,
  viewBox,
  type Foundations,
  type PaintUse,
} from "../core/foundations";
import { bordersOverlay, isAbsolute, type Container } from "../core/layout";
import { settle } from "../core/settle";
import {
  messageOf,
  ownSize,
  selectorOf,
  type Box,
  type El,
  type FrameEl,
  type SvgEl,
  type TextEl,
} from "../core/snapshot";
import type { ImportSpec } from "../core/spec";
import { own, write } from "./owned";

type Theme = Foundations["theme"];

const covers = (a: El, b: El) =>
  a.box[0] <= b.box[0] &&
  a.box[1] <= b.box[1] &&
  a.box[0] + a.box[2] >= b.box[0] + b.box[2] &&
  a.box[1] + a.box[3] >= b.box[1] + b.box[3];

function createVariables(owner: string, theme: Theme, warnings: Set<string>) {
  const colorCol = own(figma.variables.createVariableCollection("Color"), owner);
  const light = colorCol.modes[0].modeId;
  colorCol.renameMode(light, "Light");
  const color: Record<string, Variable> = {};

  const colorEntries = Object.entries(theme.colors).sort(
    ([a], [b]) => Number(a in theme.colorAliases) - Number(b in theme.colorAliases),
  );

  for (const [name, hex] of colorEntries) {
    const v = figma.variables.createVariable(name, colorCol, "COLOR");
    const target = theme.colorAliases[name];
    v.setValueForMode(light, target ? figma.variables.createVariableAlias(color[target]) : { ...rgb(hex), a: 1 });
    const cssName = theme.cssNames[name];

    if (cssName) v.setVariableCodeSyntax("WEB", `var(--${cssName})`);
    color[name] = v;
  }

  for (const [mode, values] of Object.entries(theme.colorModes)) {
    let modeId: string;

    try {
      modeId = colorCol.addMode(mode);
    } catch (e) {
      warnings.add(
        `The page's ${mode} theme was left out: Figma could not add a "${mode}" mode to the Color collection: ${messageOf(e)} Figma's Starter plan allows one mode per collection.`,
      );
      continue;
    }

    for (const [name, hex] of Object.entries(values)) color[name]?.setValueForMode(modeId, { ...rgb(hex), a: 1 });
  }

  let dimCol: VariableCollection | undefined;

  const dimensions = () => {
    if (!dimCol) {
      dimCol = own(figma.variables.createVariableCollection("Dimension"), owner);
      dimCol.renameMode(dimCol.modes[0].modeId, "Default");
    }

    return dimCol;
  };

  const dimension = (entries: Record<string, number>, scopes: VariableScope[]) =>
    new Map(
      Object.entries(entries).map(([name, value]) => {
        const col = dimensions();
        const v = figma.variables.createVariable(name, col, "FLOAT");
        v.setValueForMode(col.modes[0].modeId, value);
        v.scopes = scopes;

        return [value, v];
      }),
    );

  return {
    color,
    spaceByValue: dimension(theme.spacing, ["GAP"]),
    radiusByValue: dimension(theme.radii, ["CORNER_RADIUS"]),
  };
}

function createTextStyles(owner: string, theme: Theme, textStyleNames: Map<string, string>) {
  const textStyles: Record<string, TextStyle> = {};

  for (const [name, t] of Object.entries(theme.textStyles)) {
    const s = own(figma.createTextStyle(), owner);
    s.name = name;
    s.fontName = { family: t.family ?? theme.font, style: t.style };
    s.fontSize = t.size;
    s.lineHeight = { unit: "PIXELS", value: t.line };
    s.letterSpacing = { unit: "PERCENT", value: t.tracking ?? 0 };

    if (t.case) s.textCase = t.case;
    textStyles[name] = s;
  }

  return {
    textStyles,
    textStyleIds: new Map([...textStyleNames].map(([key, name]) => [key, textStyles[name].id])),
  };
}

function createElevations(owner: string, theme: Theme) {
  const elevation: Record<string, EffectStyle> = {};

  for (const [key, e] of Object.entries(theme.elevations)) {
    const s = own(figma.createEffectStyle(), owner);
    s.name = e.name;
    s.effects = e.shadows.map((l): Effect => {
      const base = "token" in l.color ? rgb(theme.colors[l.color.token]) : l.color;

      const shadow = {
        color: { ...base, a: l.alpha },
        offset: { x: l.x, y: l.y },
        radius: l.radius,
        spread: l.spread,
        visible: true,
        blendMode: "NORMAL",
      } as const;

      return l.type === "DROP_SHADOW"
        ? { ...shadow, type: "DROP_SHADOW", showShadowBehindNode: false }
        : { ...shadow, type: "INNER_SHADOW" };
    });
    elevation[key] = s;
  }

  return elevation;
}

function createIconLibrary(
  owner: string,
  theme: Theme,
  iconNames: Map<string, string>,
  solid: (token: string) => SolidPaint,
) {
  const iconSet: Record<string, ComponentNode> = {};

  const iconPaint: SolidPaint =
    "token" in theme.iconColor ? solid(theme.iconColor.token) : { type: "SOLID", color: theme.iconColor };

  for (const [name, def] of Object.entries(theme.icons)) {
    const svg = figma.createNodeFromSvg(theme.svgs[def.svg]);

    if (!svg.children.length) {
      svg.remove();
      continue;
    }

    const vector = figma.flatten(svg.children, svg);
    vector.name = "Vector";
    vector.constraints = { horizontal: "SCALE", vertical: "SCALE" };
    vector.strokes = def.filled ? [] : [iconPaint];
    vector.fills = def.filled ? [iconPaint] : [];
    const c = own(figma.createComponentFromNode(svg), owner);
    c.name = `Icon/${name}`;
    c.fills = [];
    c.description = `${theme.iconLibrary} "${def.svg}". Recolor the Vector layer; swap via instance swap.`;
    iconSet[name] = c;
  }

  return {
    iconSet,
    iconComps: new Map([...iconNames].flatMap(([key, name]) => (iconSet[name] ? [[key, iconSet[name]] as const] : []))),
  };
}

function variantSet(name: string, variants: ComponentNode[], description: string) {
  const set = figma.combineAsVariants(variants, figma.currentPage);
  set.name = name;
  set.description = description;
  set.layoutMode = "HORIZONTAL";
  set.itemSpacing = 16;
  set.paddingTop = set.paddingRight = set.paddingBottom = set.paddingLeft = 16;
  set.layoutSizingHorizontal = set.layoutSizingVertical = "HUG";
  set.counterAxisAlignItems = "CENTER";
  set.strokes = [{ type: "SOLID", color: { r: 0.59, g: 0.28, b: 1 } }];
  set.dashPattern = [10, 5];
  set.cornerRadius = 5;

  return set;
}

/** A 1×1 transparent PNG. */
const CLEAR_PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNgYGBgAAAABQABeqhXUAAAAABJRU5ErkJggg==";

export function createKit(
  spec: ImportSpec,
  foundations: Foundations,
  parentOf: Map<El, FrameEl>,
  warnings: Set<string>,
) {
  const { theme, tokenFor, guessedAmong, textStyleNames, iconNames } = foundations;
  const owner = spec.name;
  const { color, spaceByValue, radiusByValue } = createVariables(owner, theme, warnings);
  const { textStyles, textStyleIds } = createTextStyles(owner, theme, textStyleNames);
  const elevation = createElevations(owner, theme);

  const solid = (token: string): SolidPaint =>
    figma.variables.setBoundVariableForPaint(
      { type: "SOLID", color: rgb(theme.colors[token]), opacity: 1 },
      "color",
      color[token],
    );

  const { iconSet, iconComps } = createIconLibrary(owner, theme, iconNames, solid);
  const imageHashes = new Map<string, string>();
  const videoHashes = new Map<string, string>();
  const guesses = new Map<string, { among: string[]; at: Set<string> }>();

  function imagePaint(name: string, scaleMode: ImagePaint["scaleMode"]): ImagePaint {
    let hash = imageHashes.get(name);

    if (!hash) {
      hash = figma.createImage(figma.base64Decode(theme.images[name])).hash;
      imageHashes.set(name, hash);
    }

    return { type: "IMAGE", imageHash: hash, scaleMode };
  }

  // createImage returns before the image can be drawn. Until then exportAsync draws it as if it were transparent.
  async function undrawnImages(): Promise<string[]> {
    if (!imageHashes.size) return [];
    const probes: { name: string; node: RectangleNode }[] = [];

    const probe = (name: string, imageHash: string) => {
      const node = figma.createRectangle();
      const made = { name, node };
      probes.push(made);
      node.resize(16, 16);
      node.fills = [{ type: "IMAGE", imageHash, scaleMode: "FILL" }];

      return made;
    };

    const draw = async (node: RectangleNode) => figma.base64Encode(await node.exportAsync({ format: "PNG" }));

    try {
      const blank = await draw(probe("", figma.createImage(figma.base64Decode(CLEAR_PIXEL)).hash).node);

      const left = await settle(
        [...imageHashes].map(([name, hash]) => probe(name, hash)),
        (pending) => Promise.all(pending.map(async ({ node }) => (await draw(node)) !== blank)),
        3000,
        { now: Date.now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
      );

      return left.map((x) => x.name);
    } finally {
      for (const { node } of probes) node.remove();
    }
  }

  function bindSpace(node: FrameNode | ComponentNode, field: VariableBindableNodeField, value: number) {
    const v = spaceByValue.get(value);

    if (v) node.setBoundVariable(field, v);
  }

  function bindRadius(node: FrameNode | ComponentNode | RectangleNode | InstanceNode) {
    for (const corner of ["topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius"] as const) {
      const v = radiusByValue.get(node[corner]);

      if (v) node.setBoundVariable(corner, v);
    }
  }

  function solidOf(css: string, el: El, use?: PaintUse): SolidPaint | undefined {
    const c = parseColor(css);

    if (!c || c.a === 0) return;
    const hex = hexOf(c);
    const declared = el.vars?.[css];
    const token = tokenFor(hex, use, declared);

    if (!token || c.a !== 1) return { type: "SOLID", color: { r: c.r, g: c.g, b: c.b }, opacity: c.a };
    const among = guessedAmong(hex, declared);

    if (among.length) {
      const key = `${hex} ${token}`;
      const guess = guesses.get(key) ?? { among, at: new Set<string>() };
      const parent = parentOf.get(el);
      guess.at.add(el.tag === "#text" && parent ? `text in ${selectorOf(parent)}` : selectorOf(el));
      guesses.set(key, guess);
    }

    return solid(token);
  }

  async function uploadVideos(used?: ReadonlySet<string>) {
    for (const [name, bytes] of Object.entries(spec.videos ?? {})) {
      if (used && !used.has(name)) continue;

      try {
        videoHashes.set(name, (await figma.createVideoAsync(figma.base64Decode(bytes))).hash);
      } catch (e) {
        const msg = messageOf(e);

        if (/paid|pro team|drafts|permission|plan/i.test(msg)) {
          warnings.add(`Videos show their still frame, since Figma would not add one to this file: ${msg}`);

          return;
        }

        warnings.add(`Video "${name}" shows its still frame, since Figma rejected it: ${msg}`);
      }
    }
  }

  function mediaScale([iw, ih]: [number, number], fit: string, position: string, w: number, h: number) {
    const base = fit === "contain" ? ("FIT" as const) : ("FILL" as const);

    if (!iw || !ih || !w || !h) return { scaleMode: base };

    if (fit === "fill" && Math.abs(iw / ih - w / h) > 0.01) {
      const transform: Transform = [
        [1, 0, 0],
        [0, 1, 0],
      ];

      return { scaleMode: "CROP" as const, transform };
    }

    const [fx = 0.5, fy = 0.5] = position.split(" ").map((v) => (v.endsWith("%") ? parseFloat(v) / 100 : 0.5));

    if (fit !== "cover" || (fx === 0.5 && fy === 0.5)) return { scaleMode: base };
    const scale = Math.max(w / iw, h / ih);
    const [dw, dh] = [iw * scale, ih * scale];

    const transform: Transform = [
      [w / dw, 0, (-(w - dw) * fx) / dw],
      [0, h / dh, (-(h - dh) * fy) / dh],
    ];

    return { scaleMode: "CROP" as const, transform };
  }

  function imageFill(name: string, fit: string, position: string, w: number, h: number): ImagePaint {
    const { scaleMode, transform } = mediaScale(spec.snapshot.assets[name].size, fit, position, w, h);

    return { ...imagePaint(name, scaleMode), ...(transform && { imageTransform: transform }) };
  }

  function fillsOf(el: El): Paint[] {
    const s = el.style;
    const [w, h] = ownSize(el);

    if (el.kind === "image") {
      const bg = solidOf(s.bg, el);
      const videoHash = el.video && videoHashes.get(el.video);
      let media: Paint;

      if (videoHash && el.video) {
        const videoSize = spec.snapshot.assets[el.video]?.size;
        const size = videoSize?.[0] && videoSize[1] ? videoSize : spec.snapshot.assets[el.image].size;
        const { scaleMode, transform } = mediaScale(size, s.objectFit, "50% 50%", w, h);
        media = { type: "VIDEO", videoHash, scaleMode, ...(transform && { videoTransform: transform }) };
      } else media = imageFill(el.image, s.objectFit, "50% 50%", w, h);

      return bg ? [bg, media] : [media];
    }

    const out: Paint[] = [];
    const bg = solidOf(s.bg, el);

    if (bg) out.push(bg);

    if (s.bgImage === "none") return out;

    const sizes = splitTop(s.bgSize),
      positions = splitTop(s.bgPos);

    let url = 0;

    const layers = splitTop(s.bgImage).map((layer, i) => {
      if (layer === "none") return;
      const layerSize = sizes[i % sizes.length];
      const layerPos = positions[i % positions.length];

      if (layer.startsWith("url(") && el.kind === "frame")
        return imageFill(el.bgImages[url++], layerSize, layerPos, w, h);
      const paint = gradientOf(layer, w, h, layerSize, layerPos);

      if (!paint) warnings.add(`${selectorOf(el)}: background ${layer} cannot be drawn in Figma and was left out.`);

      return paint;
    });

    return [...out, ...layers.filter((p) => p !== undefined).reverse()];
  }

  function applyStrokes(n: FrameNode | ComponentNode | RectangleNode | InstanceNode, el: El) {
    const [t, r, b, l] = el.style.border;
    const [w, h] = ownSize(el);
    const image = el.style.borderImage && gradientOf(el.style.borderImage, w, h);
    const paint = (t || r || b || l) && (image ?? solidOf(el.style.borderColor, el, "stroke"));

    if (!paint) {
      n.strokes = [];

      return;
    }

    n.strokes = [paint];
    n.strokeAlign = "INSIDE";

    if (t === r && r === b && b === l) n.strokeWeight = t;
    else Object.assign(n, { strokeTopWeight: t, strokeRightWeight: r, strokeBottomWeight: b, strokeLeftWeight: l });

    if (el.style.borderStyle === "dashed") {
      const dash = 3 * Math.max(t, r, b, l);
      n.dashPattern = [dash, dash];
    }
  }

  const isSolidRing = (e: Effect): e is DropShadowEffect =>
    e.type === "DROP_SHADOW" &&
    e.visible !== false &&
    e.offset.x === 0 &&
    e.offset.y === 0 &&
    e.radius === 0 &&
    (e.spread ?? 0) > 0;

  async function applyBox(n: FrameNode | ComponentNode | RectangleNode | InstanceNode, el: El) {
    const fills = fillsOf(el);
    n.fills = fills;
    applyStrokes(n, el);
    [n.topLeftRadius, n.topRightRadius, n.bottomRightRadius, n.bottomLeftRadius] = el.style.radius;
    bindRadius(n);
    n.opacity = el.style.opacity;
    n.blendMode = blendModeOf(el.style.mixBlendMode) ?? (n.type === "RECTANGLE" ? "NORMAL" : "PASS_THROUGH");

    const blurs = (
      [
        ["BACKGROUND_BLUR", blurOf(el.style.backdrop)],
        ["LAYER_BLUR", blurOf(el.style.filter)],
      ] as const
    ).flatMap(([type, px]): Effect[] =>
      px === undefined ? [] : [{ type, blurType: "NORMAL", radius: 2 * px, visible: true }],
    );

    const style = elevation[el.style.shadow];
    const effects = [...(style?.effects ?? []), ...blurs];
    const bare = !fills.length && !n.strokes.length;
    const ring = bare ? effects.find(isSolidRing) : undefined;
    const ringPaint = ring && solidOf(hexAlphaOf(ring.color), el, "stroke");

    const fit = (list: Effect[]) =>
      !fills.length && n.type !== "RECTANGLE"
        ? list.map((e) => (e.type === "INNER_SHADOW" && e.spread ? { ...e, spread: 0 } : e))
        : list;

    if (ring && ringPaint) {
      n.strokes = [ringPaint];
      n.strokeAlign = "OUTSIDE";
      n.strokeWeight = ring.spread ?? 0;
      await n.setEffectStyleIdAsync("");
      n.effects = fit(effects.filter((e) => e !== ring));

      return;
    }

    const fitted = fit(effects);
    const changed = fitted.some((e, i) => e !== effects[i]);

    if (style && !blurs.length && !changed) await n.setEffectStyleIdAsync(style.id);
    else {
      await n.setEffectStyleIdAsync("");
      n.effects = fitted;
    }
  }

  const pin = (n: FrameNode | RectangleNode, into: FrameNode | ComponentNode, at: number) => {
    into.insertChild(at, n);

    if (into.layoutMode !== "NONE") n.layoutPositioning = "ABSOLUTE";
    [n.x, n.y] = [0, 0];
    n.constraints = { horizontal: "STRETCH", vertical: "STRETCH" };
  };

  function maskFrame(into: FrameNode | ComponentNode, name: string) {
    const m = figma.createFrame();
    m.name = name;
    m.fills = [];
    m.clipsContent = false;
    m.resize(Math.max(into.width, 0.01), Math.max(into.height, 0.01));
    pin(m, into, 0);

    if (into.clipsContent)
      [m.topLeftRadius, m.topRightRadius, m.bottomRightRadius, m.bottomLeftRadius] = [
        into.topLeftRadius,
        into.topRightRadius,
        into.bottomRightRadius,
        into.bottomLeftRadius,
      ];

    return m;
  }

  function unclipChildren(n: FrameNode | ComponentNode, el: El) {
    for (const c of n.children) {
      if (!("clipsContent" in c) || !c.clipsContent || ("isMask" in c && c.isMask)) continue;

      if (c.type === "INSTANCE") {
        warnings.add(
          `${selectorOf(el)}: its mask does not reach the clipped instance ${c.name}, since Figma masks no clipping layer.`,
        );
        continue;
      }

      if (c.type !== "FRAME" && c.type !== "COMPONENT") continue;
      const own = c.children[0];

      if (!own || !("isMask" in own) || !own.isMask) {
        const clip = maskFrame(c, "Clip");
        clip.fills = [{ type: "SOLID", color: { r: 0, g: 0, b: 0 } }];
        clip.isMask = true;
        unclipChildren(c, el);
      }

      c.clipsContent = false;
    }
  }

  function drawMaskLayers(m: FrameNode, layers: MaskLayer[]) {
    const leaf = ({ box: [x, y, w, h], radius, paint }: MaskLayer) => {
      const r = figma.createRectangle();
      m.appendChild(r);
      r.resize(Math.max(w, 0.01), Math.max(h, 0.01));
      [r.x, r.y] = [x, y];
      [r.topLeftRadius, r.topRightRadius, r.bottomRightRadius, r.bottomLeftRadius] = radius;
      r.fills = [
        "solid" in paint
          ? { type: "SOLID", color: { r: 0, g: 0, b: 0 } }
          : "gradient" in paint
            ? paint.gradient
            : imageFill(paint.image, paint.size, paint.pos, w, h),
      ];

      return r;
    };

    const unit = (nodes: SceneNode[]) => {
      const f = figma.createFrame();
      m.appendChild(f);
      f.fills = [];
      f.clipsContent = false;
      f.resize(m.width, m.height);

      for (const n of nodes) f.appendChild(n);

      return f;
    };

    let acc: SceneNode = leaf(layers[0]);
    let opaque = layers[0].opaque;

    for (const layer of layers.slice(1)) {
      const top = leaf(layer);
      const booleans = opaque && layer.opaque;

      if (layer.composite === "subtract") acc = figma.subtract([top, acc], m);
      else if (layer.composite === "exclude") acc = figma.exclude([acc, top], m);
      else if (layer.composite === "add") acc = booleans ? figma.union([acc, top], m) : unit([acc, top]);
      else if (booleans) acc = figma.intersect([acc, top], m);
      else {
        top.isMask = true;
        acc = unit([top, acc]);
      }

      opaque = booleans;
    }
  }

  async function applyMask(n: FrameNode | ComponentNode, el: El) {
    const [w, h] = ownSize(el);

    if (el.style.mask && el.style.clipPath)
      warnings.add(`${selectorOf(el)}: kept mask-image and omitted the additional clip-path.`);
    const mask = maskOf(el.style, w, h);

    if (!mask) return;

    if ("problem" in mask) {
      warnings.add(`${selectorOf(el)}: its mask was left out, since ${mask.problem}.`);

      return;
    }

    unclipChildren(n, el);

    if ((n.fills !== figma.mixed && n.fills.length) || n.strokes.length || n.effects.length) {
      const bg = figma.createRectangle();
      bg.name = "Background";
      bg.resize(Math.max(n.width, 0.01), Math.max(n.height, 0.01));
      await applyBox(bg, el);
      bg.opacity = 1;
      bg.blendMode = "NORMAL";
      pin(bg, n, 0);
      n.fills = [];
      n.strokes = [];
      await n.setEffectStyleIdAsync("");
      n.effects = [];
    }

    const m = maskFrame(n, "Mask");
    m.clipsContent = true;
    drawMaskLayers(m, mask.layers);
    m.isMask = true;
    m.maskType = mask.luminance ? "LUMINANCE" : "ALPHA";
  }

  async function castShadows(f: FrameNode | ComponentNode, el: FrameEl) {
    const drops = f.effects.flatMap((e) =>
      e.type === "DROP_SHADOW" && e.visible ? [{ ...e, spread: e.spread ?? 0 }] : [],
    );

    if (!drops.length || f.clipsContent || (f.fills !== figma.mixed && f.fills.length)) return;
    const [w, h] = ownSize(el);
    const radii = el.style.radius;

    const rect = (name: string, [x, y, rw, rh]: Box, grow = 0) => {
      const r = figma.createRectangle();
      r.name = name;
      r.resize(Math.max(rw, 0.01), Math.max(rh, 0.01));
      [r.x, r.y] = [x, y];
      [r.topLeftRadius, r.topRightRadius, r.bottomRightRadius, r.bottomLeftRadius] = radii.map((v) =>
        v ? Math.max(0, v + grow) : 0,
      );

      return r;
    };

    const reach = Math.max(...drops.map((d) => Math.abs(d.offset.x) + Math.abs(d.offset.y) + d.spread + 2 * d.radius));

    const outside = figma.subtract(
      [rect("Area", [-reach, -reach, w + 2 * reach, h + 2 * reach]), rect("Box", [0, 0, w, h])],
      figma.currentPage,
    );

    outside.name = "Outside";
    outside.isMask = true;

    const shades = drops.map((d) => {
      const shade = rect(
        "Shade",
        [d.offset.x - d.spread, d.offset.y - d.spread, w + 2 * d.spread, h + 2 * d.spread],
        d.spread,
      );

      const paint = solidOf(hexAlphaOf(d.color), el);
      shade.fills = paint ? [paint] : [];
      shade.effects = d.radius ? [{ type: "LAYER_BLUR", blurType: "NORMAL", radius: d.radius, visible: true }] : [];

      return shade;
    });

    const group = figma.group([outside, ...shades], figma.currentPage);
    group.name = "Shadow";
    const [x, y] = [group.x, group.y];
    f.insertChild(0, group);

    if (f.layoutMode !== "NONE") group.layoutPositioning = "ABSOLUTE";
    [group.x, group.y] = [x, y];

    const rest = f.effects.filter((e) => e.type !== "DROP_SHADOW");
    await f.setEffectStyleIdAsync("");
    f.effects = rest;
  }

  const fragments = new Map<string, { excess: number; letters: number; count: number } | null>();

  function fitInlineWords() {
    for (const [key, sample] of fragments) {
      if (!sample || sample.count < 2 || sample.excess <= sample.count) continue;
      const style = textStyles[textStyleNames.get(key)!];
      const value = style.letterSpacing.value - (100 * sample.excess) / (sample.letters * style.fontSize);

      if (value >= -10) style.letterSpacing = { unit: "PERCENT", value };
    }
  }

  async function styleRuns(t: TextNode, el: TextEl) {
    let from = 0;
    const fills = new Map<string, Paint[]>();

    for (const r of mergeRuns(el.runs)) {
      const to = from + r.text.length;
      await t.setRangeTextStyleIdAsync(from, to, textStyleIds.get(typeKey(r))!);
      const fill = solidOf(r.color, el, "text");
      const paints = fill ? [fill] : [];
      fills.set(JSON.stringify(paints), paints);
      t.setRangeFills(from, to, paints);
      t.setRangeTextDecoration(from, to, r.underline ? "UNDERLINE" : r.strike ? "STRIKETHROUGH" : "NONE");
      t.setRangeHyperlink(from, to, r.href && /^https?:/.test(r.href) ? { type: "URL", value: r.href } : null);
      from = to;
    }

    if (fills.size === 1) t.fills = [...fills.values()][0];

    if (
      el.tag !== "#text" ||
      parentOf.get(el)?.style.display !== "inline-block" ||
      el.runs.length !== 1 ||
      /\s/.test(t.characters)
    ) {
      for (const r of el.runs) fragments.set(typeKey(r), null);

      return;
    }

    const key = typeKey(el.runs[0]);
    const sample = fragments.get(key);

    if (sample === null) return;
    fragments.set(key, {
      letters: (sample?.letters ?? 0) + Array.from(t.characters).length,
      count: (sample?.count ?? 0) + 1,
      excess: (sample?.excess ?? 0) + t.width - el.content[2],
    });
  }

  function tintIcon(inst: InstanceNode, el: SvgEl) {
    const paint = solidOf(svgColor(el), el, "text");
    const vb = viewBox(el).trim();
    const vbWidth = parseFloat(vb.split(/[\s,]+/)[2]);
    const weight = vbWidth > 0 ? (strokeWidth(el) * el.box[2]) / vbWidth : strokeWidth(el);

    for (const v of inst.findAllWithCriteria({ types: ["VECTOR"] })) {
      if (filled(el)) {
        v.fills = paint ? [paint] : [];
        continue;
      }

      v.strokes = paint ? [paint] : [];
      v.strokeWeight = weight;
    }
  }

  function applyContainer(f: FrameNode | ComponentNode, c: Container, el: FrameEl) {
    f.layoutMode = c.mode;
    [f.paddingTop, f.paddingRight, f.paddingBottom, f.paddingLeft] = c.pad;
    (["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"] as const).forEach((field, i) =>
      bindSpace(f, field, c.pad[i]),
    );
    f.strokesIncludedInLayout = !bordersOverlay(el);

    if (c.mode === "GRID") {
      f.layoutSizingHorizontal = f.layoutSizingVertical = "FIXED";
      f.gridColumnCount = c.cols.length;
      f.gridRowCount = c.rows.length;
      f.gridColumnSizes = c.cols.map((t) =>
        t.type === "HUG" ? { type: "HUG" } : { type: t.type, value: t.type === "FLEX" ? t.fr : t.px },
      );
      f.gridRowSizes = c.rows.map((t) => ({ type: "FIXED", value: t.px }));
      f.gridRowGap = c.gap[0];
      f.gridColumnGap = c.gap[1];
      bindSpace(f, "gridRowGap", c.gap[0]);
      bindSpace(f, "gridColumnGap", c.gap[1]);
    } else {
      f.itemSpacing = c.gap;
      bindSpace(f, "itemSpacing", c.gap);
      f.primaryAxisAlignItems = c.main;
      f.counterAxisAlignItems = c.mode === "VERTICAL" && c.cross === "BASELINE" ? "MIN" : c.cross;
      f.layoutWrap = c.wrap ? "WRAP" : "NO_WRAP";

      if (c.wrap && c.rowGap !== undefined) {
        f.counterAxisSpacing = c.rowGap;
        bindSpace(f, "counterAxisSpacing", c.rowGap);
      }
    }
  }

  function backdropOf(el: El): SolidPaint | undefined {
    for (let child = el, a = parentOf.get(el); a; child = a, a = parentOf.get(a)) {
      const under = a.children.slice(0, a.children.indexOf(child)).filter((c) => isAbsolute(c) && covers(c, el));

      for (const layer of [...under.reverse(), a]) {
        const fills = fillsOf(layer);
        const top = fills[fills.length - 1];

        if (top?.type === "SOLID" && (top.opacity ?? 1) >= 0.5) return top;

        if (top && "gradientStops" in top && top.gradientStops[0].color.a >= 0.5) {
          const { r, g, b } = top.gradientStops[0].color;

          return { type: "SOLID", color: { r, g, b } };
        }
      }
    }
  }

  function buildComplexSvg(el: SvgEl) {
    const f = figma.createNodeFromSvg(svgWithSrgbColors(el.svg));
    write(f, "artwork", "svg");
    f.resize(Math.max(el.box[2], 0.01), Math.max(el.box[3], 0.01));
    f.fills = [];
    f.opacity = el.style.opacity;

    const bind = (paints: readonly Paint[], use: PaintUse) => {
      const bound = paints.map((p) =>
        p.type === "SOLID" && (p.opacity ?? 1) === 1 ? (solidOf(hexOf(p.color), el, use) ?? p) : p,
      );

      return bound.some((p, i) => p !== paints[i]) ? bound : undefined;
    };

    for (const n of f.findAll()) {
      const fills = "fills" in n && n.fills !== figma.mixed ? bind(n.fills, "fill") : undefined;

      if (fills && "fills" in n) n.fills = fills;
      const strokes = "strokes" in n ? bind(n.strokes, "stroke") : undefined;

      if (strokes && "strokes" in n) n.strokes = strokes;
    }

    return f;
  }

  function flushGuessWarnings() {
    for (const [key, { among, at }] of guesses) {
      const [hex, token] = key.split(" ");
      warnings.add(
        `${at.size} element${at.size > 1 ? "s paint" : " paints"} ${hex}, which the page names ${among.join(", ")}, and the capture did not record which token ` +
          `${at.size > 1 ? "they use" : "it uses"}, so ${at.size > 1 ? "they bind" : "it binds"} to ${token} by value: ${[...at].slice(0, 5).join(", ")}${at.size > 5 ? ", …" : ""}. ` +
          "Set the color with var(--token) in the page and capture it again.",
      );
    }
  }

  return {
    iconSet,
    iconComps,
    iconComponent: (el: SvgEl) => (isSimpleIcon(el) ? iconComps.get(iconKey(el)) : undefined),
    buildComplexSvg,
    applyMask,
    castShadows,
    solidOf,
    uploadVideos,
    undrawnImages,
    applyBox,
    styleRuns,
    fitInlineWords,
    tintIcon,
    applyContainer,
    backdropOf,
    variantSet,
    flushGuessWarnings,
    variableCount: Object.keys(color).length + spaceByValue.size + radiusByValue.size,
    textStyleCount: Object.keys(textStyles).length,
    effectStyleCount: Object.keys(elevation).length,
  };
}

export type Kit = ReturnType<typeof createKit>;
