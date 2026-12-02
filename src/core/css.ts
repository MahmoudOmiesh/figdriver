import type { El } from "./types";

export type RGB = { r: number; g: number; b: number };

export type RGBA = RGB & { a: number };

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

function channel(v: string, percent = 1) {
  if (v === "none") return 0;

  const n = parseFloat(v);

  return v.endsWith("%")
    ? (n / 100) * percent
    : v.endsWith("turn")
      ? n * 360
      : v.endsWith("grad")
        ? n * 0.9
        : v.endsWith("rad")
          ? (n * 180) / Math.PI
          : n;
}

const encode = (c: number) => Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));

function fromOklab(L: number, a: number, b: number) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;

  return {
    r: encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  };
}

function fromHsl(h: number, s: number, l: number) {
  const k = (n: number) => (n + h / 30) % 12;
  const f = (n: number) => l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));

  return { r: f(0), g: f(8), b: f(4) };
}

export function parseColor(css: string): RGBA | undefined {
  const fn = css.match(/^(rgba?|hsla?|oklch|oklab)\(([^)]+)\)$/);

  if (fn) {
    const [x = "0", y = "0", z = "0", alpha = "1"] = fn[2].split(/[\s,/]+/).filter(Boolean);
    const a = channel(alpha);

    if (fn[1].startsWith("rgb"))
      return { r: channel(x, 255) / 255, g: channel(y, 255) / 255, b: channel(z, 255) / 255, a };

    if (fn[1].startsWith("hsl")) return { ...fromHsl(channel(x), channel(y, 1), channel(z, 1)), a };

    if (fn[1] === "oklab") return { ...fromOklab(channel(x), channel(y, 0.4), channel(z, 0.4)), a };

    const [L, C, H] = [channel(x), channel(y, 0.4), (channel(z) * Math.PI) / 180];

    return { ...fromOklab(L, C * Math.cos(H), C * Math.sin(H)), a };
  }

  const hex = css.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];

  if (hex) return { ...rgb(`#${hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex}`), a: 1 };

  if (css === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
}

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

/** A gradient's direction in degrees. A corner keyword's angle depends on the box, so its 50% line joins the other two corners. */
function angleOf(arg: string, w: number, h: number) {
  const [, n, unit = ""] = arg.match(/^(-?[\d.]+)([a-z]+)$/) ?? [];
  const scale = UNITS.get(unit);

  if (scale !== undefined) return parseFloat(n) * scale;
  const sides = arg.match(/^to (\w+)(?: (\w+))?$/);

  if (!sides) return;

  if (!sides[2]) return SIDES.get(sides[1]);

  const x = sides.includes("right") ? 1 : -1,
    y = sides.includes("bottom") ? 1 : -1;

  return (Math.atan2(x * h, -y * w) * 180) / Math.PI;
}

/**
 * A gradient's stops, positioned from 0 to 1. `positionOf` reads one position, such as `40%` or `12px`, and gives nothing for one it
 * cannot read, which leaves the whole gradient out instead of drawing a wrong one.
 */
function stopsOf(args: string[], positionOf: (v: string) => number | undefined): Stop[] | undefined {
  const stops: { color: RGBA; at?: number }[] = [];

  for (const arg of args) {
    const [, color = "", rest = ""] = arg.match(/^([\w-]+\([^)]*\)|\S+)\s*(.*)$/) ?? [];
    const at = rest.split(/\s+/).filter(Boolean);
    const c = parseColor(color);
    const positions = at.map(positionOf);

    // Figma has no color hints, so a hint between two stops is dropped.
    if (!c && !at.length && positionOf(color) !== undefined) continue;

    if (!c || positions.includes(undefined)) return;

    if (!positions.length) stops.push({ color: c });

    for (const p of positions) stops.push({ color: c, at: p });
  }

  if (stops.length < 2) return;
  stops[0].at ??= 0;
  stops[stops.length - 1].at ??= 1;
  // A stop placed before an earlier one sits on it, as in CSS.
  let floor = -Infinity;

  for (const s of stops) if (s.at !== undefined) floor = s.at = Math.max(s.at, floor);
  stops.forEach((s, i) => {
    if (s.at !== undefined) return;
    const next = stops.findIndex((n, j) => j > i && n.at !== undefined);
    s.at = stops[i - 1].at! + (stops[next].at! - stops[i - 1].at!) / (next - i + 1);
  });

  // CSS fades through premultiplied color; Figma does not, so a clear stop takes its neighbor's hue instead of black.
  const color = (i: number) => {
    const c = stops[i].color;

    if (c.a > 0) return c;
    const n = stops[i - 1]?.color.a ? stops[i - 1].color : (stops[i + 1]?.color ?? c);

    return { ...n, a: 0 };
  };

  return stops.map((s, i) => ({ position: Math.min(1, Math.max(0, s.at!)), color: color(i) }));
}

const lengthIn = (v: string, length: number) => {
  const m = v.match(/^(-?[\d.]+)(%|px)$/);

  if (m) return m[2] === "%" ? parseFloat(m[1]) / 100 : parseFloat(m[1]) / length;
};

function linearOf(body: string, w: number, h: number): LinearGradient | undefined {
  const args = splitTop(body);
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

  // One keyword names its own axis, and the other axis centers.
  const [x = "center", y = "center"] =
    words.length === 1 && /^(top|bottom)$/.test(words[0])
      ? ["center", words[0]]
      : words[0] && /^(top|bottom)$/.test(words[0])
        ? [words[1], words[0]]
        : words;

  const along = (v: string, size: number) => {
    const k = KEYWORD_AT.get(v);

    if (k !== undefined) return k * size;
    const f = lengthIn(v, 1);

    return f === undefined ? undefined : v.endsWith("%") ? f * size : f;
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
    const [rx, ry = rx] = lengths.map((v, i) =>
      v.endsWith("%") ? (parseFloat(v) / 100) * (i ? h : w) : lengthIn(v, 1),
    );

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

function radialOf(body: string, w: number, h: number): RadialGradient | undefined {
  const args = splitTop(body);
  const first = args[0].match(/^(.*?)\s*(?:\bat\s+(.*))?$/)!;
  const config = !parseColor(args[0].split(/\s+/)[0]) && !/^[\w-]+\(/.test(args[0]);

  if (config) args.shift();
  const center = centerOf(config ? first[2] : undefined, w, h);
  const radii = center && radiiOf(config ? first[1] : "", center, w, h);

  if (!center || !radii || !radii[0] || !radii[1]) return;

  const [cx, cy] = center,
    [rx, ry] = radii;

  const gradientStops = stopsOf(args, (v) => lengthIn(v, rx));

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

function conicOf(body: string, w: number, h: number): AngularGradient | undefined {
  const args = splitTop(body);
  const config = args[0].match(/^(?:from\s+(\S+))?\s*(?:at\s+(.*))?$/);

  if (config && args[0]) args.shift();
  const from = config?.[1] ? angleOf(config[1], w, h) : 0;
  const center = centerOf(config?.[2], w, h);

  if (from === undefined || !center || !w || !h) return;

  const gradientStops = stopsOf(args, (v) => {
    const m = v.match(/^(-?[\d.]+)(%|deg|turn|grad|rad)$/);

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

/** A `linear-`, `radial-` or `conic-gradient()` layer as a Figma gradient paint, or nothing for one it cannot draw. */
export function gradientOf(layer: string, w: number, h: number): GradientPaintSpec | undefined {
  const [, kind, body] = layer.match(/^(linear|radial|conic)-gradient\((.*)\)$/) ?? [];

  if (kind === "linear") return linearOf(body, w, h);

  if (kind === "radial") return radialOf(body, w, h);

  if (kind === "conic") return conicOf(body, w, h);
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
    const colors = rest.filter((v) => !/^-?[\d.]+(px)?$/.test(v));
    const lengths = rest.flatMap((v) => (/^-?[\d.]+(px)?$/.test(v) ? [parseFloat(v)] : []));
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
