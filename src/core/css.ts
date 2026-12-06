import { blend, colorOf, methodOf, srgbOf, type Color, type Method, type RGBA } from "./color";
import type { El } from "./types";

export type RGB = { r: number; g: number; b: number };

export type { RGBA };

type Transform = [[number, number, number], [number, number, number]];

type Stop = { position: number; color: RGBA };

export type LinearGradient = { type: "GRADIENT_LINEAR"; gradientTransform: Transform; gradientStops: Stop[] };

export type RadialGradient = { type: "GRADIENT_RADIAL"; gradientTransform: Transform; gradientStops: Stop[] };

export type AngularGradient = { type: "GRADIENT_ANGULAR"; gradientTransform: Transform; gradientStops: Stop[] };

export type GradientPaintSpec = LinearGradient | RadialGradient | AngularGradient;

export const rgb = (hex: string): RGB => ({
  r: parseInt(hex.slice(1, 3), 16) / 255,
  g: parseInt(hex.slice(3, 5), 16) / 255,
  b: parseInt(hex.slice(5, 7), 16) / 255,
});

export const hexOf = (c: RGB) =>
  `#${[c.r, c.g, c.b]
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

/** A CSS color as gamma-encoded sRGB, clipped to the sRGB gamut as Chromium draws it on an sRGB display. */
export function parseColor(css: string): RGBA | undefined {
  const c = colorOf(css);

  return c && srgbOf(c);
}

const cssSrgb = (c: RGBA) =>
  c.a === 1 ? hexOf(c) : `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${c.a})`;

/** Replaces CSS Color 4 paint attributes in SVG markup with sRGB so Figma's SVG parser keeps their colors. */
export const svgWithSrgbColors = (svg: string) =>
  svg.replace(/(\b(?:fill|stroke|stop-color|color)=")([^"]+)(")/g, (match, open, value, close) => {
    if (/^(?:none|transparent|currentColor|url\(|#|rgba?\()/i.test(value)) return match;
    const c = parseColor(value);

    return c ? `${open}${cssSrgb(c)}${close}` : match;
  });

export function splitTop(s: string) {
  const out: string[] = [];

  let depth = 0,
    from = 0;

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

const SIDES = new Map(Object.entries({ top: 0, right: 90, bottom: 180, left: 270 }));
const UNITS = new Map(Object.entries({ deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 }));
const NUMBER = "-?(?:\\d+\\.?\\d*|\\.\\d+)";
const ANGLE_RE = new RegExp(`^(${NUMBER})([a-z]+)$`);
const LENGTH_RE = new RegExp(`^(${NUMBER})(%|px)$`);
const CONIC_POS_RE = new RegExp(`^(${NUMBER})(%|deg|turn|grad|rad)$`);
const SHADOW_LEN_RE = new RegExp(`^${NUMBER}(px)?$`);

/** A gradient's direction in degrees. A corner keyword's angle depends on the box, so its 50% line joins the other two corners. */
function angleOf(arg: string, w: number, h: number) {
  const [, n, unit = ""] = arg.match(ANGLE_RE) ?? [];
  const scale = UNITS.get(unit);

  if (scale !== undefined) return parseFloat(n) * scale;
  const sides = arg.match(/^to (\w+)(?: (\w+))?$/);

  if (!sides) return;

  if (!sides[2]) return SIDES.get(sides[1]);

  const x = sides.includes("right") ? 1 : -1,
    y = sides.includes("bottom") ? 1 : -1;

  return (Math.atan2(x * h, -y * w) * 180) / Math.PI;
}

/** A gradient's color stops along its line, where 0 and 1 are its ends, and the color hint after each stop, if any. */
type Line = { stops: { at: number; color: Color }[]; hints: (number | undefined)[]; legacy: boolean };

const LEGACY_COLOR = /^(rgba?\(|hsla?\(|#|transparent$)/i;

/**
 * Resolves stop and hint positions as CSS does. `positionOf` reads one position, such as `40%` or `12px`, and gives nothing for one
 * it cannot read, which leaves the whole gradient out instead of drawing a wrong one.
 */
function lineOf(args: string[], positionOf: (v: string) => number | undefined): Line | undefined {
  const entries: { color?: Color; at?: number }[] = [];
  let legacy = true;

  for (const arg of args) {
    const [, css = "", rest = ""] = arg.match(/^([\w-]+\([^)]*\)|\S+)\s*(.*)$/) ?? [];
    const at = rest.split(/\s+/).filter(Boolean);
    const color = colorOf(css);
    const positions = at.map(positionOf);

    if (!color && !at.length) {
      const hint = positionOf(css);

      if (hint === undefined) return;
      entries.push({ at: hint });
      continue;
    }

    if (!color || positions.includes(undefined) || positions.length > 2) return;
    legacy &&= LEGACY_COLOR.test(css);

    if (!positions.length) entries.push({ color });

    for (const p of positions) entries.push({ color, at: p });
  }

  // A hint sits between two stops.
  if (entries.some((e, i) => !e.color && !(entries[i - 1]?.color && entries[i + 1]?.color))) return;
  const stops = entries.filter((e) => e.color);

  if (stops.length < 2) return;
  stops[0].at ??= 0;
  stops[stops.length - 1].at ??= 1;
  // A stop or hint placed before an earlier one sits on it.
  let floor = -Infinity;

  for (const e of entries) if (e.at !== undefined) floor = e.at = Math.max(e.at, floor);
  stops.forEach((s, i) => {
    if (s.at !== undefined) return;
    const next = stops.findIndex((n, j) => j > i && n.at !== undefined);
    s.at = stops[i - 1].at! + (stops[next].at! - stops[i - 1].at!) / (next - i + 1);
  });

  const hints = stops.map((s) => entries[entries.indexOf(s) + 1]).map((e) => (e && !e.color ? e.at : undefined));

  return { stops: stops.map((s) => ({ at: s.at!, color: s.color! })), hints, legacy };
}

/**
 * The stops with each color hint replaced as Chromium replaces it: by nine stops on the CSS hint curve, packed toward the hint, so
 * the blend between them is straight. A hint at the midpoint changes nothing, and one on a stop takes that stop's far side.
 */
function hintless({ stops, hints }: Line, method: Method): Line["stops"] {
  return stops.flatMap((s, i) => {
    const hint = hints[i],
      next = stops[i + 1];

    if (hint === undefined || !next) return [s];
    const [left, right, total] = [hint - s.at, next.at - hint, next.at - s.at];

    if (left === right) return [s];

    if (left === 0 || right === 0) return [s, { at: hint, color: left === 0 ? next.color : s.color }];

    const at =
      left > right
        ? [7, 8, 9, 10, 11, 12, 13]
            .map((k) => s.at + (left * k) / 13)
            .concat([hint + right / 3, hint + (right * 2) / 3])
        : [s.at + left / 3, s.at + (left * 2) / 3].concat([0, 1, 2, 3, 4, 5, 6].map((k) => hint + (right * k) / 13));

    const mix = blend(s.color, next.color, method);

    return [
      s,
      ...at.map((x) => ({ at: x, color: mix(((x - s.at) / total) ** (Math.log(0.5) / Math.log(left / total))) })),
    ];
  });
}

// Figma blends neighboring stops in straight, gamma-encoded sRGB. A CSS gradient blends elsewhere, so Figma gets extra stops until
// every point of the gradient lands within one 8-bit step of the CSS color, premultiplied by alpha.
const TOLERANCE = 1 / 255;
const MAX_DEPTH = 10;
const MAX_MARKS = 1024;
const MAX_STOPS = 1024;
const PROBES = [1 / 32, 1 / 8, 0.25, 0.5, 0.75, 7 / 8, 31 / 32];

const off = (exact: RGBA, from: RGBA, to: RGBA, t: number) => {
  const mix = (k: keyof RGBA) => from[k] + (to[k] - from[k]) * t;
  const alpha = mix("a");

  return Math.max(
    Math.abs(alpha - exact.a),
    ...(["r", "g", "b"] as const).map((k) => Math.abs(mix(k) * alpha - exact[k] * exact.a)),
  );
};

const sameColor = (a: RGBA, b: RGBA) => a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;

/**
 * Figma stops that draw `line` over `[0, extent]` of the gradient as CSS draws it: blended by `method`, eased by hints, repeated for
 * a `repeating-` gradient, and sharp where two stops share a position. Positions are fractions of `extent`.
 */
function figmaStops(line: Line, method: Method, repeating: boolean, extent = 1): Stop[] | undefined {
  const stops = hintless(line, method);
  const [first, last] = [stops[0].at, stops[stops.length - 1].at];
  const period = last - first;

  if (repeating && period <= 0) return;
  const blends = stops.slice(1).map((s, i) => blend(stops[i].color, s.color, method));
  const shifts = repeating ? Math.ceil((extent - first) / period) - Math.floor(-last / period) + 1 : 1;

  if (shifts * stops.length > MAX_MARKS) return;
  const marks = new Set([0, extent]);

  for (let k = repeating ? Math.floor(-last / period) : 0, n = 0; n < shifts; k++, n++)
    for (const s of stops) if (s.at + k * period > 0 && s.at + k * period < extent) marks.add(s.at + k * period);

  /** The color function of the stretch of gradient around `x`, which no stop interrupts. */
  const pieceAt = (x: number): ((at: number) => Color) => {
    const shift = repeating ? Math.floor((x - first) / period) * period : 0;
    const local = x - shift;

    if (local <= first) return () => stops[0].color;

    if (local >= last) return () => stops[stops.length - 1].color;
    const i = stops.findIndex((s, j) => local >= s.at && local < stops[j + 1].at);
    const [from, length] = [stops[i].at, stops[i + 1].at - stops[i].at];

    return (at) => blends[i](Math.min(1, Math.max(0, (at - shift - from) / length)));
  };

  const out: Stop[] = [];

  const push = (x: number, color: RGBA) => {
    const prev = out[out.length - 1];

    if (!prev || prev.position !== x / extent || !sameColor(prev.color, color))
      out.push({ position: x / extent, color });
  };

  const sorted = [...marks].sort((a, b) => a - b).filter((x, i, arr) => i === 0 || x - arr[i - 1] > 1e-9);

  for (const [i, x0] of sorted.slice(0, -1).entries()) {
    const x1 = sorted[i + 1];
    const piece = pieceAt((x0 + x1) / 2);
    const at = (x: number) => srgbOf(piece(x));

    const refine = (a: number, ca: RGBA, b: number, cb: RGBA, depth: number) => {
      if (out.length > MAX_STOPS) return;
      const m = (a + b) / 2;
      const cm = at(m);
      // Gamma curves climb steepest at their ends, so the checks reach close to both ends of the span.
      const far = PROBES.some((t) => off(t === 0.5 ? cm : at(a + (b - a) * t), ca, cb, t) > TOLERANCE);

      if (far && depth < MAX_DEPTH) {
        refine(a, ca, m, cm, depth + 1);
        refine(m, cm, b, cb, depth + 1);
      } else push(b, cb);
    };

    const c0 = at(x0);
    push(x0, c0);
    refine(x0, c0, x1, at(x1), 0);

    if (out.length > MAX_STOPS) return;
  }

  // Figma holds the end colors past the first and last stops, so stops that only repeat them go.
  while (out.length > 2 && sameColor(out[0].color, out[1].color)) out.shift();

  while (out.length > 2 && sameColor(out[out.length - 1].color, out[out.length - 2].color)) out.pop();

  // Figma's renderer uses an unstable float32 sort above ~16 stops and can swap equal-position hard stops; keep positions strictly increasing.
  const EPS = 1e-5;

  for (let i = 1; i < out.length; i++) {
    if (out[i].position - out[i - 1].position < EPS) {
      if (out[i - 1].position + EPS <= 1) out[i].position = out[i - 1].position + EPS;
      else out[i - 1].position = Math.max(0, out[i].position - EPS);
    }
  }

  return out;
}

const lengthIn = (v: string, length: number) => {
  const m = v.match(LENGTH_RE);

  if (m) return m[2] === "%" ? parseFloat(m[1]) / 100 : parseFloat(m[1]) / length;
};

/** A px or % length in px, a % taken of `size`. */
const pxIn = (v: string, size: number) => {
  const f = lengthIn(v, 1);

  return f !== undefined && v.endsWith("%") ? f * size : f;
};

/** A gradient's Figma stops from the args after its configuration, each position read by `positionOf`, over `[0, extent]`. */
type StopsOf = (args: string[], positionOf: (v: string) => number | undefined, extent?: number) => Stop[] | undefined;

function linearOf(args: string[], w: number, h: number, stopsOf: StopsOf): LinearGradient | undefined {
  const direction = angleOf(args[0], w, h);

  if (direction !== undefined) args.shift();
  const angle = direction ?? 180;
  const t = (angle * Math.PI) / 180;
  const length = Math.abs(w * Math.sin(t)) + Math.abs(h * Math.cos(t));

  if (length === 0) return;
  const gradientStops = stopsOf(args, (v) => lengthIn(v, length));

  if (!gradientStops) return;

  const a = (w * Math.sin(t)) / length,
    b = (-h * Math.cos(t)) / length;

  return {
    type: "GRADIENT_LINEAR",
    gradientTransform: [
      [a, b, 0.5 - 0.5 * a - 0.5 * b],
      [-b, a, 0.5 + 0.5 * b - 0.5 * a],
    ],
    gradientStops,
  };
}

const KEYWORD_AT = new Map(Object.entries({ left: 0, top: 0, center: 0.5, right: 1, bottom: 1 }));

/** The center an `at <position>` names, in px from the box's top left. */
function centerOf(position: string | undefined, w: number, h: number): [number, number] | undefined {
  const words = position?.split(/\s+/).filter(Boolean) ?? [];

  if (words.length > 2) return;

  // A leading `top` or `bottom` names the y axis first. A lone keyword names its own axis, and the other axis centers.
  const [x = "center", y = "center"] = /^(top|bottom)$/.test(words[0] ?? "") ? [words[1], words[0]] : words;

  const along = (v: string, size: number) => {
    const k = KEYWORD_AT.get(v);

    return k === undefined ? pxIn(v, size) : k * size;
  };

  const cx = along(x, w),
    cy = along(y, h);

  return cx === undefined || cy === undefined ? undefined : [cx, cy];
}

/** The ellipse a `radial-gradient` ends on, as radii in px. Corner sizes keep the side sizes' proportions, as CSS does. */
function radiiOf(size: string, [cx, cy]: [number, number], w: number, h: number): [number, number] | undefined {
  const words = size.split(/\s+/).filter(Boolean);
  const lengths = words.filter((v) => /\d/.test(v));
  const circle = words.includes("circle") || (!words.includes("ellipse") && lengths.length === 1);
  const keyword = words.find((v) => /^(closest|farthest)-(side|corner)$/.test(v)) ?? "farthest-corner";

  if (words.some((v) => !/\d/.test(v) && !/^(circle|ellipse|(closest|farthest)-(side|corner))$/.test(v))) return;

  if (lengths.length) {
    const [rx, ry = rx] = lengths.map((v, i) => pxIn(v, i ? h : w));

    return rx === undefined || ry === undefined || (circle && lengths.length > 1) ? undefined : [rx, ry];
  }

  const xs = [cx, w - cx].map(Math.abs),
    ys = [cy, h - cy].map(Math.abs);

  const pick = keyword.startsWith("closest") ? Math.min : Math.max;
  const corner = keyword.endsWith("corner");

  if (circle) {
    const r = corner ? pick(...xs.flatMap((x) => ys.map((y) => Math.hypot(x, y)))) : pick(...xs, ...ys);

    return [r, r];
  }

  const scale = corner ? Math.SQRT2 : 1;

  return [pick(...xs) * scale, pick(...ys) * scale];
}

function radialOf(
  args: string[],
  w: number,
  h: number,
  stopsOf: StopsOf,
  repeating: boolean,
): RadialGradient | undefined {
  const first = args[0].match(/^(.*?)\s*(?:\bat\s+(.*))?$/)!;
  const config = !parseColor(args[0].split(/\s+/)[0]) && !/^[\w-]+\(/.test(args[0]);

  if (config) args.shift();
  const center = centerOf(config ? first[2] : undefined, w, h);
  const radii = center && radiiOf(config ? first[1] : "", center, w, h);

  if (!center || !radii || !radii[0] || !radii[1]) return;

  const [cx, cy] = center;
  // Figma holds the last color past the ending shape, but a repeating gradient keeps repeating out to the box's farthest corner.
  const corners = [0, w].flatMap((x) => [0, h].map((y) => Math.hypot((x - cx) / radii[0], (y - cy) / radii[1])));
  const extent = repeating ? Math.max(1, ...corners) : 1;
  const [rx, ry] = [radii[0] * extent, radii[1] * extent];
  const gradientStops = stopsOf(args, (v) => lengthIn(v, radii[0]), extent);

  if (!gradientStops) return;

  return {
    type: "GRADIENT_RADIAL",
    gradientTransform: [
      [w / (2 * rx), 0, 0.5 - cx / (2 * rx)],
      [0, h / (2 * ry), 0.5 - cy / (2 * ry)],
    ],
    gradientStops,
  };
}

function conicOf(args: string[], w: number, h: number, stopsOf: StopsOf): AngularGradient | undefined {
  const config = args[0].match(/^(?:from\s+(\S+))?\s*(?:at\s+(.*))?$/);

  if (config && args[0]) args.shift();
  const from = config?.[1] ? angleOf(config[1], w, h) : 0;
  const center = centerOf(config?.[2], w, h);

  if (from === undefined || !center || !w || !h) return;

  const gradientStops = stopsOf(args, (v) => {
    const m = v.match(CONIC_POS_RE);

    if (m) return m[2] === "%" ? parseFloat(m[1]) / 100 : (parseFloat(m[1]) * UNITS.get(m[2])!) / 360;
  });

  if (!gradientStops) return;
  // Figma sweeps clockwise from 3 o'clock, CSS from 12 o'clock, so the start turns back a quarter.
  const a = ((from - 90) * Math.PI) / 180;
  const [cx, cy] = center;
  const k = 1 / Math.max(w, h);
  const [cos, sin] = [Math.cos(a), Math.sin(a)];

  return {
    type: "GRADIENT_ANGULAR",
    gradientTransform: [
      [k * cos * w, k * sin * h, 0.5 - k * (cos * cx + sin * cy)],
      [-k * sin * w, k * cos * h, 0.5 - k * (cos * cy - sin * cx)],
    ],
    gradientStops,
  };
}

const INTERPOLATION = /(?:^|\s)in\s+([a-z0-9-]+)(?:\s+([a-z]+)\s+hue)?(?=\s|$)/;

/** Resolves a CSS `background-size` and `background-position` layer to its pixel rectangle inside a `w × h` box. */
function bgBoxOf(w: number, h: number, bgSize?: string, bgPos?: string): [number, number, number, number] {
  const size = bgSize?.trim().split(/\s+/).filter(Boolean) ?? [];
  const [rawW = "auto", rawH = "auto"] = size;
  const gw = rawW === "auto" || rawW === "cover" || rawW === "contain" ? w : pxIn(rawW, w);
  const gh = rawH === "auto" || rawH === "cover" || rawH === "contain" ? h : pxIn(rawH, h);

  if (!gw || !gh || gw <= 0 || gh <= 0) return [0, 0, w, h];

  const pos = bgPos?.trim().split(/\s+/).filter(Boolean) ?? [];
  const [rawX = "0%", rawY = pos.length ? "50%" : "0%"] = /^(top|bottom)$/.test(pos[0] ?? "") ? [pos[1], pos[0]] : pos;

  const offset = (v: string, box: number, layer: number) => {
    const k = KEYWORD_AT.get(v);

    if (k !== undefined) return (box - layer) * k;

    if (v.endsWith("%")) {
      const f = lengthIn(v, 1);

      return f === undefined ? 0 : (box - layer) * f;
    }

    return pxIn(v, box) ?? 0;
  };

  return [offset(rawX, w, gw), offset(rawY, h, gh), gw, gh];
}

/**
 * A `linear-`, `radial-` or `conic-gradient()` layer, repeating or not, as a Figma gradient paint, or nothing for one it cannot
 * draw. Its stops blend the way CSS blends them: in the space an `in` clause names, else sRGB when every stop is a legacy color and
 * oklab otherwise. Optional `bgSize` and `bgPos` place the gradient inside a sub-rectangle of the `w × h` box.
 */
export function gradientOf(
  layer: string,
  w: number,
  h: number,
  bgSize?: string,
  bgPos?: string,
): GradientPaintSpec | undefined {
  const [, repeating, kind, body] = layer.match(/^(repeating-)?(linear|radial|conic)-gradient\((.*)\)$/) ?? [];

  if (!kind) return;
  const args = splitTop(body);
  const [, space, hue] = args[0].match(INTERPOLATION) ?? [];
  args[0] = args[0].replace(INTERPOLATION, " ").trim();

  if (!args[0]) args.shift();

  if (!args.length) return;

  const [ox, oy, gw, gh] = bgBoxOf(w, h, bgSize, bgPos);

  const stopsOf: StopsOf = (stopArgs, positionOf, extent) => {
    const line = lineOf(stopArgs, positionOf);
    const method = line && methodOf(space ?? (line.legacy ? "srgb" : "oklab"), hue);

    return method && figmaStops(line, method, !!repeating, extent);
  };

  const paint =
    kind === "linear"
      ? linearOf(args, gw, gh, stopsOf)
      : kind === "radial"
        ? radialOf(args, gw, gh, stopsOf, !!repeating)
        : conicOf(args, gw, gh, stopsOf);

  if (!paint || (ox === 0 && oy === 0 && gw === w && gh === h)) return paint;

  const [[a, b, c], [d, e, f]] = paint.gradientTransform;
  const [sx, sy, tx, ty] = [w / gw, h / gh, -ox / gw, -oy / gh];

  return {
    ...paint,
    gradientTransform: [
      [a * sx, b * sy, a * tx + b * ty + c],
      [d * sx, e * sy, d * tx + e * ty + f],
    ],
  };
}

export type ShadowSpec = {
  type: "DROP_SHADOW" | "INNER_SHADOW";
  color: RGBA;
  x: number;
  y: number;
  radius: number;
  spread: number;
};

/** Every layer of a `box-shadow`, outer and inset, or none when any layer cannot be read, so a shadow is never drawn half. */
export function shadowsOf(css: string): ShadowSpec[] {
  if (!css || css === "none") return [];
  const out: ShadowSpec[] = [];

  for (const layer of splitTop(css)) {
    const words: string[] = layer.match(/[\w-]+\([^)]*\)|\S+/g) ?? [];
    const inset = words.includes("inset");
    const rest = words.filter((v) => v !== "inset");
    const colors = rest.filter((v) => !SHADOW_LEN_RE.test(v));
    const lengths = rest.flatMap((v) => (SHADOW_LEN_RE.test(v) ? [parseFloat(v)] : []));
    const color = colors.length === 1 ? parseColor(colors[0]) : undefined;

    if (!color || lengths.length < 2 || lengths.length > 4 || (lengths[2] ?? 0) < 0) return [];
    const [x, y, radius = 0, spread = 0] = lengths;
    out.push({ type: inset ? "INNER_SHADOW" : "DROP_SHADOW", color, x, y, radius, spread });
  }

  return out;
}

/** A single outer shadow, the shape 0.2's elevations held. */
export function shadowOf(css: string): { color: RGBA; y: number; radius: number } | undefined {
  const [only, ...more] = shadowsOf(css);

  if (only?.type === "DROP_SHADOW" && !more.length) return { color: only.color, y: only.y, radius: only.radius };
}

export type BlendMode =
  | "MULTIPLY"
  | "SCREEN"
  | "OVERLAY"
  | "DARKEN"
  | "LIGHTEN"
  | "COLOR_DODGE"
  | "COLOR_BURN"
  | "HARD_LIGHT"
  | "SOFT_LIGHT"
  | "DIFFERENCE"
  | "EXCLUSION"
  | "HUE"
  | "SATURATION"
  | "COLOR"
  | "LUMINOSITY"
  | "LINEAR_DODGE"
  | "LINEAR_BURN";

const BLEND_MODES = new Map<string, BlendMode>(
  Object.entries({
    multiply: "MULTIPLY",
    screen: "SCREEN",
    overlay: "OVERLAY",
    darken: "DARKEN",
    lighten: "LIGHTEN",
    "color-dodge": "COLOR_DODGE",
    "color-burn": "COLOR_BURN",
    "hard-light": "HARD_LIGHT",
    "soft-light": "SOFT_LIGHT",
    difference: "DIFFERENCE",
    exclusion: "EXCLUSION",
    hue: "HUE",
    saturation: "SATURATION",
    color: "COLOR",
    luminosity: "LUMINOSITY",
    "plus-lighter": "LINEAR_DODGE",
    "plus-darker": "LINEAR_BURN",
  } as const),
);

/** Figma's blend mode for a CSS `mix-blend-mode`, or nothing for `normal` and modes Figma lacks. */
export const blendModeOf = (css?: string) => (css ? BLEND_MODES.get(css) : undefined);

/** The radius of a `filter: blur()`, in px, or nothing when the filter has none. */
export const blurOf = (filter?: string) => {
  const m = filter?.match(/blur\(([\d.]+)px\)/);

  return m ? parseFloat(m[1]) : undefined;
};

const FILTER_FN = /[\w-]+\([^)]*\)/g;

/** What of an element's CSS Figma draws only roughly or not at all, one note per property, for a Dev Mode annotation. */
export function approximations(el: Pick<El, "style" | "box">) {
  const s = el.style;
  const notes: string[] = [];

  if (s.shadow !== "none" && !shadowsOf(s.shadow).length) notes.push(`box-shadow: ${s.shadow} (dropped)`);

  if (s.bgImage !== "none")
    for (const layer of splitTop(s.bgImage))
      if (layer !== "none" && !layer.startsWith("url(") && !gradientOf(layer, el.box[2], el.box[3]))
        notes.push(`background-image: ${layer} (dropped)`);

  for (const [property, value] of [
    ["filter", s.filter],
    ["backdrop-filter", s.backdrop],
  ] as const) {
    const other = (value && value !== "none" ? (value.match(FILTER_FN) ?? []) : []).filter(
      (f) => !f.startsWith("blur("),
    );

    if (other.length) notes.push(`${property}: ${other.join(" ")} (dropped${blurOf(value) ? "; blur() kept" : ""})`);
  }

  if (s.mixBlendMode && !blendModeOf(s.mixBlendMode)) notes.push(`mix-blend-mode: ${s.mixBlendMode} (dropped)`);

  const m = s.transform
    .match(/^matrix\(([^)]+)\)$/)?.[1]
    .split(",")
    .map(Number);

  if (m && (Math.abs(Math.hypot(m[0], m[1]) - 1) > 0.01 || Math.abs(Math.hypot(m[2], m[3]) - 1) > 0.01))
    notes.push(`transform: ${s.transform} (scale and skew dropped)`);

  return notes;
}
