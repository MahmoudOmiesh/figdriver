import { blendModeOf, blurOf, gradientOf, hexOf, parseColor, rgb, splitTop, svgWithSrgbColors } from "../core/css";
import {
  filled,
  iconKey,
  isSimpleIcon,
  runKey,
  strokeWidth,
  svgColor,
  typeKey,
  viewBox,
  type Foundations,
  type PaintUse,
} from "../core/foundations";
import { isAbsolute, type Container } from "../core/layout";
import { messageOf, selectorOf, type El, type FrameEl, type Run, type SvgEl, type TextEl } from "../core/snapshot";
import type { ImportSpec } from "../core/spec";
import { own } from "./owned";

type Theme = Foundations["theme"];

function mergeRuns(runs: Run[]) {
  const out: Run[] = [];

  for (const r of runs) {
    const prev = out[out.length - 1];

    if (prev && (runKey(prev) === runKey(r) || r.text === "\n")) prev.text += r.text;
    else out.push({ ...r });
  }

  return out;
}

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

  // Aliases go last, after the variables they point at exist.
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

  // A new mode starts with the first mode's values, so it sets only the colors it changes.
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

  // Created on first use, so a theme without spacing or radii gets no empty collection.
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

// One component per icon holding a single flattened "Vector" so recolors survive instance swaps.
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
    iconComps: new Map([...iconNames].map(([key, name]) => [key, iconSet[name]])),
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

    return solid(token);
  }

  /**
   * Adds each video the build uses to the file, once. Figma takes video only in a paid team's file outside Drafts, so after a
   * plan refusal every remaining video shows its still frame and one warning says why.
   */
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
    const [, , w, h] = el.box;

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
    const paint = (t || r || b || l) && solidOf(el.style.borderColor, el, "stroke");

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

  async function applyBox(n: FrameNode | ComponentNode | RectangleNode | InstanceNode, el: El) {
    n.fills = fillsOf(el);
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

    if (style && !blurs.length) await n.setEffectStyleIdAsync(style.id);
    else n.effects = [...(style?.effects ?? []), ...blurs];
  }

  async function styleRuns(t: TextNode, el: TextEl) {
    let from = 0;

    for (const r of mergeRuns(el.runs)) {
      const to = from + r.text.length;
      await t.setRangeTextStyleIdAsync(from, to, textStyleIds.get(typeKey(r))!);
      const fill = solidOf(r.color, el, "text");
      t.setRangeFills(from, to, fill ? [fill] : []);
      t.setRangeTextDecoration(from, to, r.underline ? "UNDERLINE" : r.strike ? "STRIKETHROUGH" : "NONE");
      t.setRangeHyperlink(from, to, r.href && /^https?:/.test(r.href) ? { type: "URL", value: r.href } : null);
      from = to;
    }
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

  function applyContainer(f: FrameNode | ComponentNode, c: Container) {
    f.layoutMode = c.mode;
    [f.paddingTop, f.paddingRight, f.paddingBottom, f.paddingLeft] = c.pad;
    (["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"] as const).forEach((field, i) =>
      bindSpace(f, field, c.pad[i]),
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
      bindSpace(f, "gridRowGap", c.gap[0]);
      bindSpace(f, "gridColumnGap", c.gap[1]);
    } else {
      f.itemSpacing = c.gap;
      bindSpace(f, "itemSpacing", c.gap);
      f.primaryAxisAlignItems = c.main;
      f.counterAxisAlignItems = c.mode === "VERTICAL" && c.cross === "BASELINE" ? "MIN" : c.cross;
      f.layoutWrap = c.wrap ? "WRAP" : "NO_WRAP";

      // Figma spaces wrapped lines only once the frame wraps.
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

  /** An SVG that is no icon, such as a logo or a chart, as a vector frame in its own colors, bound to tokens where they match. */
  function buildComplexSvg(el: SvgEl) {
    const f = figma.createNodeFromSvg(svgWithSrgbColors(el.svg));
    f.resize(Math.max(el.box[2], 0.01), Math.max(el.box[3], 0.01));
    f.fills = [];

    const bind = (paints: readonly Paint[], use: PaintUse) =>
      paints.map((p) => (p.type === "SOLID" && (p.opacity ?? 1) === 1 ? (solidOf(hexOf(p.color), el, use) ?? p) : p));

    for (const n of f.findAll()) {
      if ("fills" in n && n.fills !== figma.mixed) n.fills = bind(n.fills, "fill");

      if ("strokes" in n) n.strokes = bind(n.strokes, "stroke");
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
    solidOf,
    uploadVideos,
    applyBox,
    styleRuns,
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
