// Parsers for the computed CSS values a snapshot carries. Pure: no Figma calls.

export type RGBA = RGB & { a: number };

export const rgb = (hex: string): RGB => ({
  r: parseInt(hex.slice(1, 3), 16) / 255,
  g: parseInt(hex.slice(3, 5), 16) / 255,
  b: parseInt(hex.slice(5, 7), 16) / 255,
});

export const hexOf = (c: RGB) => `#${[c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;

export function parseColor(css: string): RGBA | undefined {
  const fn = css.match(/rgba?\(([^)]+)\)/);
  if (fn) {
    const [r, g, b, a = 1] = fn[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: r / 255, g: g / 255, b: b / 255, a };
  }
  const hex = css.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (hex) return { ...rgb(`#${hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex}`), a: 1 };
  if (css === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
}

/** Splits on commas that are not inside parentheses. */
export function splitTop(s: string) {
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

/** One `linear-gradient()` layer as a Figma paint for a box of `w` by `h`. Other layer kinds give undefined. */
export function gradientOf(layer: string, w: number, h: number): GradientPaint | undefined {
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

/** A computed `box-shadow` with a single outer layer. Multi-layer and inset shadows give undefined. */
export function shadowOf(css: string): { color: RGBA; y: number; radius: number } | undefined {
  const m = css.match(SHADOW);
  if (m) return { color: parseColor(m[1])!, y: parseFloat(m[3]), radius: parseFloat(m[4]) };
}
