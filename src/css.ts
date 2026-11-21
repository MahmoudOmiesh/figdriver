// Parsers for the computed CSS values a snapshot carries, and the colors variables hold. Pure: no Figma calls.

export type RGBA = RGB & { a: number };

export const rgb = (hex: string): RGB => ({
  r: parseInt(hex.slice(1, 3), 16) / 255,
  g: parseInt(hex.slice(3, 5), 16) / 255,
  b: parseInt(hex.slice(5, 7), 16) / 255,
});

export const hexOf = (c: RGB) => `#${[c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;

/** The colors of the variables in `collections`, each alias followed to the variable it names, in any collection. */
export function colorTokens(variables: Pick<Variable, "id" | "variableCollectionId" | "resolvedType" | "valuesByMode">[], collections: ReadonlySet<string>) {
  const byId = new Map(variables.map((v) => [v.id, v]));
  const tokens = new Set<string>();
  for (const v of variables) {
    if (v.resolvedType !== "COLOR" || !collections.has(v.variableCollectionId)) continue;
    let value: VariableValue | undefined = Object.values(v.valuesByMode)[0];
    while (typeof value === "object" && "id" in value) value = Object.values(byId.get(value.id)?.valuesByMode ?? {})[0];
    if (typeof value === "object" && "r" in value) tokens.add(hexOf(value));
  }
  return tokens;
}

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

const SIDES: Record<string, number> = { top: 0, right: 90, bottom: 180, left: 270 };
const UNITS: Record<string, number> = { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };

/** A gradient's direction in degrees. A corner keyword's angle depends on the box, so its 50% line joins the other two corners. */
function angleOf(arg: string, w: number, h: number) {
  const unit = arg.match(/^(-?[\d.]+)(deg|grad|rad|turn)$/);
  if (unit) return parseFloat(unit[1]) * UNITS[unit[2]];
  const sides = arg.match(/^to (\w+)(?: (\w+))?$/);
  if (!sides) return;
  if (!sides[2]) return SIDES[sides[1]];
  const x = sides.includes("right") ? 1 : -1, y = sides.includes("bottom") ? 1 : -1;
  return (Math.atan2(x * h, -y * w) * 180) / Math.PI;
}

/**
 * One `linear-gradient()` layer as a Figma paint for a box of `w` by `h`. Other layer kinds, and linear gradients this cannot
 * read (a calc() position, a color it cannot parse), give undefined.
 */
export function gradientOf(layer: string, w: number, h: number): GradientPaint | undefined {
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
    const n = stops[i - 1]?.color.a ? stops[i - 1].color : stops[i + 1]?.color ?? c;
    return { ...n, a: 0 };
  };
  const a = (w * Math.sin(t)) / length, b = (-h * Math.cos(t)) / length;
  return {
    type: "GRADIENT_LINEAR",
    gradientTransform: [[a, b, 0.5 - 0.5 * a - 0.5 * b], [-b, a, 0.5 + 0.5 * b - 0.5 * a]],
    gradientStops: stops.map((s, i) => ({ position: Math.min(1, Math.max(0, s.at!)), color: color(i) })),
  };
}

const SHADOW = /^(rgba?\([^)]+\)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px(?: (-?[\d.]+)px)?$/;

/** A computed `box-shadow` with a single outer layer. Multi-layer and inset shadows give undefined. */
export function shadowOf(css: string): { color: RGBA; y: number; radius: number } | undefined {
  const m = css.match(SHADOW);
  if (m) return { color: parseColor(m[1])!, y: parseFloat(m[3]), radius: parseFloat(m[4]) };
}
