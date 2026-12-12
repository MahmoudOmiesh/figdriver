import { blend, colorOf, methodOf, srgbOf, type Color, type Method, type RGBA } from "./color";
import type { Box, El, Style } from "./types";

export type RGB = { r: number; g: number; b: number };

export type { RGBA };

type Transform = [[number, number, number], [number, number, number]];

type Stop = { position: number; color: RGBA };

type LinearGradient = { type: "GRADIENT_LINEAR"; gradientTransform: Transform; gradientStops: Stop[] };

type RadialGradient = { type: "GRADIENT_RADIAL"; gradientTransform: Transform; gradientStops: Stop[] };

type AngularGradient = { type: "GRADIENT_ANGULAR"; gradientTransform: Transform; gradientStops: Stop[] };

export type GradientPaintSpec = LinearGradient | RadialGradient | AngularGradient;

export const rgb = (hex: string): RGB => ({
  r: parseInt(hex.slice(1, 3), 16) / 255,
  g: parseInt(hex.slice(3, 5), 16) / 255,
  b: parseInt(hex.slice(5, 7), 16) / 255,
});

export const rgbaOf = (hex: string): RGBA => ({
  ...rgb(hex),
  a: hex.length === 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1,
});

export const hexOf = (c: RGB) =>
  `#${[c.r, c.g, c.b]
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

export function hexAlphaOf(c: RGB | RGBA, opacity = 1): string {
  const a = ("a" in c ? c.a : 1) * opacity;
  const byte = Math.round(a * 255);

  return byte < 255 ? hexOf(c) + byte.toString(16).padStart(2, "0") : hexOf(c);
}

export function parseColor(css: string): RGBA | undefined {
  const c = colorOf(css);

  return c && srgbOf(c);
}

const cssSrgb = (c: RGBA) =>
  c.a === 1 ? hexOf(c) : `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${c.a})`;

export const svgWithSrgbColors = (svg: string) =>
  svg.replace(/(\b(?:fill|stroke|stop-color|color)=")([^"]+)(")/g, (match, open, value, close) => {
    if (/^(?:none|transparent|currentColor|url\(|#|rgba?\()/i.test(value)) return match;
    const c = parseColor(value);

    return c ? `${open}${cssSrgb(c)}${close}` : match;
  });

export function splitTop(s: string, sep: "," | " " = ",") {
  const out: string[] = [];

  let depth = 0,
    from = 0;

  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (depth === 0 && (sep === "," ? s[i] === "," : /\s/.test(s[i]))) {
      out.push(s.slice(from, i).trim());
      from = i + 1;
    }
  }

  out.push(s.slice(from).trim());

  return sep === "," ? out : out.filter(Boolean);
}

const SIDES = new Map(Object.entries({ top: 0, right: 90, bottom: 180, left: 270 }));
const UNITS = new Map(Object.entries({ deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 }));
const NUMBER = "-?(?:\\d+\\.?\\d*|\\.\\d+)";
const ANGLE_RE = new RegExp(`^(${NUMBER})([a-z]+)$`);
const LENGTH_RE = new RegExp(`^(${NUMBER})(%|px)$`);
const CONIC_POS_RE = new RegExp(`^(${NUMBER})(%|deg|turn|grad|rad)$`);
const SHADOW_LEN_RE = new RegExp(`^${NUMBER}(px)?$`);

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

type Line = { stops: { at: number; color: Color }[]; hints: (number | undefined)[]; legacy: boolean };

const LEGACY_COLOR = /^(rgba?\(|hsla?\(|#|transparent$)/i;

function lineOf(args: string[], positionOf: (v: string) => number | undefined): Line | undefined {
  const entries: { color?: Color; at?: number }[] = [];
  let legacy = true;

  for (const arg of args) {
    const [, css = "", rest = ""] = arg.match(/^([\w-]+\([^)]*\)|\S+)\s*(.*)$/) ?? [];
    const at = splitTop(rest, " ");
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

  if (entries.some((e, i) => !e.color && !(entries[i - 1]?.color && entries[i + 1]?.color))) return;
  const stops = entries.filter((e) => e.color);

  if (stops.length < 2) return;
  stops[0].at ??= 0;
  stops[stops.length - 1].at ??= 1;
  let floor = -Infinity;

  for (const e of entries) if (e.at !== undefined) floor = e.at = Math.max(e.at, floor);
  stops.forEach((s, i) => {
    if (s.at !== undefined) return;
    const next = stops.findIndex((n, j) => j > i && n.at !== undefined);
    s.at = stops[i - 1].at! + (stops[next].at! - stops[i - 1].at!) / (next - i + 1);
  });

  const hints: (number | undefined)[] = [];

  for (let i = 0; i < entries.length; i++) {
    if (!entries[i].color) continue;
    const next = entries[i + 1];
    hints.push(next && !next.color ? next.at : undefined);
  }

  return { stops: stops.map((s) => ({ at: s.at!, color: s.color! })), hints, legacy };
}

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

  while (out.length > 2 && sameColor(out[0].color, out[1].color)) out.shift();

  while (out.length > 2 && sameColor(out[out.length - 1].color, out[out.length - 2].color)) out.pop();

  const EPS = 1e-5;

  for (let i = 1; i < out.length; i++) {
    if (out[i].position - out[i - 1].position < EPS) {
      if (out[i - 1].position + EPS <= 1) out[i].position = out[i - 1].position + EPS;
      else out[i - 1].position = Math.max(0, out[i].position - EPS);
    }
  }

  return out;
}

const lengthIn = (v: string, length: number): number | undefined => {
  const calc = v.match(/^calc\((.*)\)$/)?.[1];

  if (calc) {
    const [first, ...rest] = calc.trim().split(/\s+([+-])\s+/);
    let sum = lengthIn(first, length);

    for (let i = 0; i < rest.length && sum !== undefined; i += 2) {
      const term = lengthIn(rest[i + 1], length);
      sum = term === undefined ? undefined : sum + (rest[i] === "-" ? -term : term);
    }

    return sum;
  }

  const m = v.match(LENGTH_RE);

  if (m) return m[2] === "%" ? parseFloat(m[1]) / 100 : parseFloat(m[1]) / length;
};

const pxIn = (v: string, size: number) => {
  if (!size) return v.endsWith("%") ? 0 : lengthIn(v, 1);
  const f = lengthIn(v, size);

  return f === undefined ? undefined : f * size;
};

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

function centerOf(position: string | undefined, w: number, h: number): [number, number] | undefined {
  const words = position?.split(/\s+/).filter(Boolean) ?? [];

  if (words.length > 2) return;

  const [x = "center", y = "center"] = /^(top|bottom)$/.test(words[0] ?? "") ? [words[1], words[0]] : words;

  const along = (v: string, size: number) => {
    const k = KEYWORD_AT.get(v);

    return k === undefined ? pxIn(v, size) : k * size;
  };

  const cx = along(x, w),
    cy = along(y, h);

  return cx === undefined || cy === undefined ? undefined : [cx, cy];
}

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

type ShadowSpec = {
  type: "DROP_SHADOW" | "INNER_SHADOW";
  color: RGBA;
  x: number;
  y: number;
  radius: number;
  spread: number;
};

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

type BlendMode =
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

export const blendModeOf = (css?: string) => (css ? BLEND_MODES.get(css) : undefined);

export const blurOf = (filter?: string) => {
  const m = filter?.match(/blur\(([\d.]+)px\)/);

  return m ? parseFloat(m[1]) : undefined;
};

const FILTER_FN = /[\w-]+\([^)]*\)/g;

export function approximations(el: Pick<El, "style" | "box">) {
  const s = el.style;
  const notes: string[] = [];
  const mask = maskOf(s, el.box[2], el.box[3]);

  if (mask && "problem" in mask) notes.push(`mask: ${s.mask?.image ?? s.clipPath} (dropped, since ${mask.problem})`);

  if (s.borderImage && !gradientOf(s.borderImage, el.box[2], el.box[3]))
    notes.push(`border-image: ${s.borderImage} (border color kept)`);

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

const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

export function cssGradientAngle(
  transform: readonly (readonly number[])[],
  width: number,
  height: number,
): number | undefined {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined;

  if (transform.length !== 2 || transform[0]?.length !== 3 || transform[1]?.length !== 3) return undefined;
  const [a, b] = transform[0];

  if (!Number.isFinite(a) || !Number.isFinite(b)) return undefined;
  const dx = a / width;
  const dy = b / height;

  if (dx === 0 && dy === 0) return undefined;
  const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  const rounded = round2(((deg % 360) + 360) % 360);

  return rounded === 360 ? 0 : rounded;
}

export function cssCropTransform(
  transform: readonly (readonly number[])[],
  size?: readonly [number, number],
): string | undefined {
  if (transform.length !== 2 || transform[0]?.length !== 3 || transform[1]?.length !== 3) return undefined;
  const [[a, b, c], [d, e, f]] = transform;

  if (![a, b, c, d, e, f].every(Number.isFinite)) return undefined;
  const det = a * e - b * d;

  if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return undefined;
  const [i11, i12, i21, i22] = [e / det, -b / det, -d / det, a / det];
  const tx = round4(-(i11 * c + i12 * f) * 100);
  const ty = round4(-(i21 * c + i22 * f) * 100);
  const translate = `translate(${tx}%, ${ty}%)`;

  if (b === 0 && d === 0) return `${translate} scale(${round4(i11)}, ${round4(i22)})`;

  if (!size || size[0] <= 0 || size[1] <= 0 || !Number.isFinite(size[0]) || !Number.isFinite(size[1])) return undefined;
  const ratio = size[0] / size[1];
  const m = [i11, i21 / ratio, i12 * ratio, i22].map(round4).join(", ");

  return `${translate} matrix(${m}, 0, 0)`;
}

type MaskComposite = "add" | "subtract" | "intersect" | "exclude";

export type MaskLayer = {
  box: Box;
  radius: Style["radius"];
  paint: { solid: true } | { gradient: GradientPaintSpec } | { image: string; size: string; pos: string };
  opaque: boolean;
  composite: MaskComposite;
};

export type Mask = { layers: MaskLayer[]; luminance: boolean } | { problem: string };

const COMPOSITES = new Set<string>(["add", "subtract", "intersect", "exclude"]);

const isComposite = (c: string): c is MaskComposite => COMPOSITES.has(c);

const insetRadius = (
  [tl, tr, br, bl]: Style["radius"],
  [t, r, b, l]: [number, number, number, number],
): Style["radius"] => [
  tl ? Math.max(0, tl - (t + l) / 2) : 0,
  tr ? Math.max(0, tr - (t + r) / 2) : 0,
  br ? Math.max(0, br - (b + r) / 2) : 0,
  bl ? Math.max(0, bl - (b + l) / 2) : 0,
];

function insetMask(path: string, w: number, h: number): Mask {
  const inset = /^inset\(([^()]+?)(?: round ([^()]+))?\)$/.exec(path);
  const unsupported = { problem: "only rectangular inset() clip paths with pixel corner radii are supported" };

  if (!inset) return unsupported;

  const sides = (value: string, percentages: boolean): Box | undefined => {
    const parts = value.trim().split(/\s+/);

    if (parts.length > 4 || parts.some((v) => !/^(?:\d*\.)?\d+(?:px|%)$/.test(v) || (!percentages && v.endsWith("%"))))
      return;
    const [a, b = a, c = a, d = b] = parts;
    const px = (v: string, base: number) => parseFloat(v) * (v.endsWith("%") ? base / 100 : 1);

    return [px(a, h), px(b, w), px(c, h), px(d, w)];
  };

  const offsets = sides(inset[1], true);
  const radius = sides(inset[2] ?? "0px", false);

  if (!offsets || !radius) return unsupported;
  const [t, r, b, l] = offsets;

  if (l + r >= w || t + b >= h) return { problem: "the clip path has an empty interior" };

  return {
    luminance: false,
    layers: [
      {
        box: [l, t, w - l - r, h - t - b],
        radius,
        opaque: true,
        composite: "add",
        paint: { solid: true },
      },
    ],
  };
}

export function maskOf(s: Style, w: number, h: number): Mask | undefined {
  if (!s.mask) return s.clipPath ? insetMask(s.clipPath, w, h) : undefined;
  const m = s.mask;
  const [bt, br, bb, bl] = s.border;
  const [pt, pr, pb, pl] = s.pad;

  const area = (name: string): { box: Box; radius: Style["radius"] } =>
    name === "padding-box"
      ? { box: [bl, bt, w - bl - br, h - bt - bb], radius: insetRadius(s.radius, [bt, br, bb, bl]) }
      : name === "content-box"
        ? {
            box: [bl + pl, bt + pt, w - bl - br - pl - pr, h - bt - bb - pt - pb],
            radius: insetRadius(s.radius, [bt + pt, br + pr, bb + pb, bl + pl]),
          }
        : { box: [0, 0, w, h], radius: [...s.radius] };

  const at = (list: string, i: number) => {
    const items = splitTop(list);

    return items[i % items.length];
  };

  const modes = new Set(splitTop(m.mode).map((mode) => (mode === "luminance" ? "luminance" : "alpha")));

  if (modes.size > 1) return { problem: "it mixes alpha and luminance layers" };
  let url = 0;
  const layers: MaskLayer[] = [];

  for (const [i, layer] of splitTop(m.image).entries()) {
    if (layer === "none") continue;
    const size = at(m.size, i);
    const pos = at(m.pos, i);
    const { box, radius } = area(at(m.clip, i));
    const origin = area(at(m.origin, i)).box;
    const composite = at(m.composite, i);

    if (!isComposite(composite)) return { problem: `mask-composite ${composite} has no Figma equivalent` };

    if (layer.startsWith("url(")) {
      const image = m.images[url++];

      if (!image) return { problem: `${layer} refers to an SVG <mask>, which only SVG markup can hold` };

      if (origin.join() !== box.join())
        return { problem: "an image layer is clipped to another box than it is placed in" };
      layers.push({ box, radius, paint: { image, size, pos }, opaque: false, composite });
      continue;
    }

    const gradient = gradientOf(layer, box[2], box[3], size, pos);

    if (!gradient) return { problem: `${layer} cannot be drawn in Figma` };
    const alphas = new Set(gradient.gradientStops.map((stop) => stop.color.a));
    const covers = /^(auto|100%)( (auto|100%))?$/.test(size);

    if (!covers && at(m.repeat, i) !== "no-repeat")
      return { problem: `${layer} repeats in ${size} tiles, and a Figma gradient draws one` };

    if (origin.join() !== box.join() && !(alphas.size === 1 && covers))
      return { problem: "a gradient layer is clipped to another box than it is placed in" };
    layers.push({
      box,
      radius,
      paint: { gradient },
      opaque: covers && alphas.size === 1 && alphas.has(1),
      composite,
    });
  }

  if (!layers.length) return;
  layers.reverse();
  let opaque = layers[0].opaque;

  for (const layer of layers.slice(1)) {
    if ((layer.composite === "subtract" || layer.composite === "exclude") && !(opaque && layer.opaque))
      return { problem: `mask-composite ${layer.composite} of translucent layers has no Figma equivalent` };
    opaque = opaque && layer.opaque;
  }

  return { layers, luminance: modes.has("luminance") };
}
