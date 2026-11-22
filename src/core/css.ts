// Parsers for the computed CSS values a snapshot carries, and the colors variables hold. Pure: no Figma calls.

export type RGB = { r: number; g: number; b: number };

export type RGBA = RGB & { a: number };

/** The shape of Figma's GradientPaint that a linear CSS gradient fills in. */
export type LinearGradient = {
  type: "GRADIENT_LINEAR";
  gradientTransform: [[number, number, number], [number, number, number]];
  gradientStops: { position: number; color: RGBA }[];
};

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

/** A CSS number, percentage or angle as a plain number. `percent` is what 100% stands for. "none" reads as 0. */
function channel(v: string, percent = 1) {
  if (v === "none") return 0;

  const n = parseFloat(v);

  return v.endsWith("%")
    ? (n / 100) * percent
    : v.endsWith("turn")
      ? n * 360
      : v.endsWith("rad")
        ? (n * 180) / Math.PI
        : n;
}

const encode = (c: number) => Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));

/** OKLab to sRGB, clipped to the sRGB gamut, as Chromium clips when it paints. */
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

/** A color as Chromium computes it: rgb(), hex, oklch(), oklab(), hsl() or transparent. Other forms give undefined. */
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

/** Splits on commas that are not inside parentheses. */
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
 * One `linear-gradient()` layer as a Figma paint for a `w` by `h` box. Other layers, and gradients with a calc() position or a color
 * it cannot parse, give undefined.
 */
export function gradientOf(layer: string, w: number, h: number): LinearGradient | undefined {
  const body = layer.match(/^linear-gradient\((.*)\)$/)?.[1];

  if (!body) return;
  const args = splitTop(body);
  const direction = angleOf(args[0], w, h);

  if (direction !== undefined) args.shift();
  const angle = direction ?? 180;
  const t = (angle * Math.PI) / 180;
  const length = Math.abs(w * Math.sin(t)) + Math.abs(h * Math.cos(t));

  const positionOf = (v: string) => {
    const m = v.match(/^(-?[\d.]+)(%|px)$/);

    if (m) return m[2] === "%" ? parseFloat(m[1]) / 100 : parseFloat(m[1]) / length;
  };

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

  const a = (w * Math.sin(t)) / length,
    b = (-h * Math.cos(t)) / length;

  return {
    type: "GRADIENT_LINEAR",
    gradientTransform: [
      [a, b, 0.5 - 0.5 * a - 0.5 * b],
      [-b, a, 0.5 + 0.5 * b - 0.5 * a],
    ],
    gradientStops: stops.map((s, i) => ({ position: Math.min(1, Math.max(0, s.at!)), color: color(i) })),
  };
}

const SHADOW =
  /^((?:rgba?|hsla?|oklch|oklab)\([^)]+\)|#[0-9a-f]{3,6}) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px(?: (-?[\d.]+)px)?$/;

/** A computed `box-shadow` with a single outer layer. Multi-layer and inset shadows give undefined. */
export function shadowOf(css: string): { color: RGBA; y: number; radius: number } | undefined {
  const m = css.match(SHADOW);

  if (m) return { color: parseColor(m[1])!, y: parseFloat(m[3]), radius: parseFloat(m[4]) };
}
