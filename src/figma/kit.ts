import { gradientOf, hexOf, parseColor, rgb, splitTop } from "../core/css";
import {
  filled,
  iconKey,
  runKey,
  strokeWidth,
  svgColor,
  typeKey,
  viewBox,
  type Foundations,
  type PaintUse,
} from "../core/foundations";
import { isAbsolute, type Container } from "../core/layout";
import { selectorOf, type El, type FrameEl, type Run, type SvgEl, type TextEl } from "../core/snapshot";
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

function createVariables(owner: string, theme: Theme) {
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
    color[name] = v;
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
    s.fontName = { family: theme.font, style: t.style };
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
    const base = "token" in e.color ? rgb(theme.colors[e.color.token]) : e.color;
    s.effects = [
      {
        type: "DROP_SHADOW",
        color: { ...base, a: e.alpha },
        offset: { x: 0, y: e.y },
        radius: e.radius,
        spread: 0,
        visible: true,
        blendMode: "NORMAL",
        showShadowBehindNode: false,
      },
    ];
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
  const { color, spaceByValue, radiusByValue } = createVariables(owner, theme);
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

  function imageFill(name: string, fit: string, position: string, w: number, h: number): ImagePaint {
    const paint = imagePaint(name, fit === "contain" ? "FIT" : "FILL");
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
    const blur = el.style.backdrop.match(/blur\(([\d.]+)px\)/);
    const style = elevation[el.style.shadow];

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
    }
  }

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
    iconComponent: (el: SvgEl) => iconComps.get(iconKey(el))!,
    solidOf,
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
