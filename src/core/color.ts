/**
 * CSS Color 4 colors: every color space CSS names, parsing a computed color into one model, and interpolating between two colors
 * the way a CSS gradient does.
 */

type Vec = [number, number, number];

type Matrix = [Vec, Vec, Vec];

/** A color as coordinates in the space it was written in, so it converts only when drawn or blended elsewhere, and alpha. */
export type Color = { space: Space; coords: Vec; alpha: number };

export type RGBA = { r: number; g: number; b: number; a: number };

function times(m: Matrix, v: Vec): Vec {
  const dot = (row: Vec) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2];

  return [dot(m[0]), dot(m[1]), dot(m[2])];
}

const product = (a: Matrix, b: Matrix): Matrix => {
  const column = (j: number): Vec => [b[0][j], b[1][j], b[2][j]];
  const [c0, c1, c2] = [times(a, column(0)), times(a, column(1)), times(a, column(2))];

  return [
    [c0[0], c1[0], c2[0]],
    [c0[1], c1[1], c2[1]],
    [c0[2], c1[2], c2[2]],
  ];
};

function inverse([[a, b, c], [d, e, f], [g, h, i]]: Matrix): Matrix {
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);

  return [
    [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}

const map = (v: Vec, f: (c: number) => number): Vec => [f(v[0]), f(v[1]), f(v[2])];

/** A transfer function applied to a channel's magnitude, mirrored for negative channels, which a wide-gamut color has. */
const mirrored = (f: (c: number) => number) => (c: number) => Math.sign(c) * f(Math.abs(c));

const srgbLinear = mirrored((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));

const srgbGamma = mirrored((c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));

const same = (c: number) => c;

// Matrices from CSS Color 4, each from a space's linear channels into XYZ with a D65 white point.
const XYZ_FROM_SRGB: Matrix = [
  [0.41239079926595934, 0.357584339383878, 0.1804807884018343],
  [0.21263900587151027, 0.715168678767756, 0.07219231536073371],
  [0.01933081871559182, 0.11919477979462598, 0.9505321522496607],
];

const SRGB_FROM_XYZ = inverse(XYZ_FROM_SRGB);

const D65_FROM_D50: Matrix = [
  [0.955473421488075, -0.02309845494876471, 0.06325924320057072],
  [-0.0283697093338637, 1.0099953980813041, 0.021041441191917323],
  [0.012314014864481998, -0.020507649298898964, 1.330365926242124],
];

const D50_FROM_D65 = inverse(D65_FROM_D50);

const IDENTITY: Matrix = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/** How a space's coordinates map to and from linear sRGB, and which coordinate is a hue, for a polar space. */
type Space = { from: (v: Vec) => Vec; to: (linear: Vec) => Vec; hue?: { at: 0 | 2; powerless: (v: Vec) => boolean } };

const clean = ([x, y, z]: Vec): Vec => [x || 0, y || 0, z || 0];

/** Linear sRGB is the hub every space converts through. It is unclamped, so a wide-gamut color keeps its gamut until it is drawn. */
function inSpace(c: Color, space: Space): Vec {
  if (c.space === space) return c.coords;
  const out = space.to(c.space.from(clean(c.coords)));

  if (space.hue && space.hue.powerless(out)) out[space.hue.at] = NaN;

  return out;
}

/** An RGB or XYZ space: a transfer function each way and the matrix from its linear channels to XYZ D65. */
function rgbSpace(toXyz: Matrix, linear: (c: number) => number, gamma: (c: number) => number): Space {
  const toSrgb = product(SRGB_FROM_XYZ, toXyz);
  const fromSrgb = inverse(toSrgb);

  return { from: (v) => times(toSrgb, map(v, linear)), to: (v) => map(times(fromSrgb, v), gamma) };
}

const REC2020 = { alpha: 1.09929682680944, beta: 0.018053968510807 };

const D50_WHITE: Vec = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];

const LAB = { k: 24389 / 27, e: 216 / 24389 };

const lab: Space = {
  from([L, a, b]) {
    const fy = (L + 16) / 116;
    const cube = (f: number) => (f ** 3 > LAB.e ? f ** 3 : (116 * f - 16) / LAB.k);
    const xyz: Vec = [cube(a / 500 + fy), L > LAB.k * LAB.e ? fy ** 3 : L / LAB.k, cube(fy - b / 200)];

    return times(SRGB_FROM_XYZ, times(D65_FROM_D50, [xyz[0] * D50_WHITE[0], xyz[1], xyz[2] * D50_WHITE[2]]));
  },
  to(v) {
    const xyz = times(D50_FROM_D65, times(XYZ_FROM_SRGB, v));
    const f = (c: number) => (c > LAB.e ? Math.cbrt(c) : (LAB.k * c + 16) / 116);
    const [fx, fy, fz] = [f(xyz[0] / D50_WHITE[0]), f(xyz[1]), f(xyz[2] / D50_WHITE[2])];

    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  },
};

const LMS_FROM_OKLAB: Matrix = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
];

const OKLAB_FROM_LMS = inverse(LMS_FROM_OKLAB);

const SRGB_FROM_LMS: Matrix = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];

const LMS_FROM_SRGB = inverse(SRGB_FROM_LMS);

const oklab: Space = {
  from: (v) =>
    times(
      SRGB_FROM_LMS,
      map(times(LMS_FROM_OKLAB, v), (c) => c ** 3),
    ),
  to: (v) => times(OKLAB_FROM_LMS, map(times(LMS_FROM_SRGB, v), Math.cbrt)),
};

const radians = (deg: number) => (deg * Math.PI) / 180;
const turn = (h: number) => ((h % 360) + 360) % 360;

/** The polar form of a Lab-like space, its hue powerless once chroma falls under `gray`. */
function polar(base: Space, gray: number): Space {
  return {
    from: ([L, C, H]) => base.from([L, C * Math.cos(radians(H)), C * Math.sin(radians(H))]),
    to(v) {
      const [L, a, b] = base.to(v);

      return [L, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360];
    },
    hue: { at: 2, powerless: ([, C]) => C < gray },
  };
}

/** HSL and HWB, which CSS defines over gamma-encoded sRGB with saturation and lightness from 0 to 1. */
function fromHsl([h, s, l]: Vec): Vec {
  const hue = turn(h);
  const k = (n: number) => (n + hue / 30) % 12;
  const f = (n: number) => l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));

  return [f(0), f(8), f(4)];
}

function toHsl([r, g, b]: Vec): Vec {
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    d = max - min,
    l = (max + min) / 2;

  const s = d === 0 || l === 0 || l === 1 ? 0 : (max - l) / Math.min(l, 1 - l);
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;

  return [h * 60, s, l];
}

const hsl: Space = {
  from: (v) => map(fromHsl(v), srgbLinear),
  to: (v) => toHsl(map(v, srgbGamma)),
  hue: { at: 0, powerless: ([, s]) => s < 1e-6 },
};

const hwb: Space = {
  from([h, w, b]) {
    if (w + b >= 1) return map([w / (w + b), w / (w + b), w / (w + b)], srgbLinear);

    return map(
      map(fromHsl([h, 1, 0.5]), (c) => c * (1 - w - b) + w),
      srgbLinear,
    );
  },
  to(v) {
    const rgb = map(v, srgbGamma);

    return [toHsl(rgb)[0], Math.min(...rgb), 1 - Math.max(...rgb)];
  },
  hue: { at: 0, powerless: ([, w, b]) => w + b >= 1 - 1e-6 },
};

const SRGB: Space = { from: (v) => map(v, srgbLinear), to: (v) => map(v, srgbGamma) };

const SPACES = new Map<string, Space>([
  ["srgb", SRGB],
  ["srgb-linear", { from: (v) => v, to: (v) => v }],
  [
    "display-p3",
    rgbSpace(
      [
        [0.4865709486482162, 0.26566769316909306, 0.1982172852343625],
        [0.2289745640697488, 0.6917385218365064, 0.079286914093745],
        [0, 0.04511338185890264, 1.043944368900976],
      ],
      srgbLinear,
      srgbGamma,
    ),
  ],
  [
    "a98-rgb",
    rgbSpace(
      [
        [0.5766690429101305, 0.1855582379065463, 0.1882286462349947],
        [0.29734497525053605, 0.6273635662554661, 0.0752914584939979],
        [0.02703136138641234, 0.07068885253582723, 0.9913375368376388],
      ],
      mirrored((c) => c ** (563 / 256)),
      mirrored((c) => c ** (256 / 563)),
    ),
  ],
  [
    "prophoto-rgb",
    rgbSpace(
      product(D65_FROM_D50, [
        [0.7977604896723027, 0.13518583717574031, 0.0313493495815248],
        [0.2880711282292934, 0.7118432178101014, 0.00008565396060525902],
        [0, 0, 0.8251046025104602],
      ]),
      mirrored((c) => (c <= 16 / 512 ? c / 16 : c ** 1.8)),
      mirrored((c) => (c < 1 / 512 ? 16 * c : c ** (1 / 1.8))),
    ),
  ],
  [
    "rec2020",
    rgbSpace(
      [
        [0.6369580483012914, 0.14461690358620832, 0.1688809751641721],
        [0.2627002120112671, 0.6779980715188708, 0.05930171646986196],
        [0, 0.028072693049087428, 1.060985057710791],
      ],
      mirrored((c) => (c < REC2020.beta * 4.5 ? c / 4.5 : ((c + REC2020.alpha - 1) / REC2020.alpha) ** (1 / 0.45))),
      mirrored((c) => (c < REC2020.beta ? 4.5 * c : REC2020.alpha * c ** 0.45 - (REC2020.alpha - 1))),
    ),
  ],
  ["xyz", rgbSpace(IDENTITY, same, same)],
  ["xyz-d65", rgbSpace(IDENTITY, same, same)],
  ["xyz-d50", rgbSpace(D65_FROM_D50, same, same)],
  ["lab", lab],
  ["lch", polar(lab, 0.0015)],
  ["oklab", oklab],
  ["oklch", polar(oklab, 0.000004)],
  ["hsl", hsl],
  ["hwb", hwb],
]);

const CHANNEL = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|turn|grad|rad)?$/i;

/** Reads one CSS channel; returns NaN for the missing keyword `none`, or undefined for invalid syntax. */
function channel(v: string, percent = 1): number | undefined {
  if (v.toLowerCase() === "none") return NaN;
  const m = v.match(CHANNEL);

  if (!m) return;
  const n = parseFloat(m[1]);
  const unit = m[2]?.toLowerCase();

  return unit === "%"
    ? (n / 100) * percent
    : unit === "turn"
      ? n * 360
      : unit === "grad"
        ? n * 0.9
        : unit === "rad"
          ? (n * 180) / Math.PI
          : n;
}

type Channels = (x: string, y: string, z: string) => Vec | undefined;

const vec = (
  x: number | undefined,
  y: number | undefined,
  z: number | undefined,
  scale: Vec = [1, 1, 1],
): Vec | undefined =>
  x === undefined || y === undefined || z === undefined ? undefined : [x / scale[0], y / scale[1], z / scale[2]];

const rgbChannels: Channels = (x, y, z) => vec(channel(x, 255), channel(y, 255), channel(z, 255), [255, 255, 255]);

const hslChannels: Channels = (x, y, z) => vec(channel(x), channel(y, 100), channel(z, 100), [1, 100, 100]);

/** Each color function: the space its coordinates are in, and how it reads them, a percentage of each channel's reference range. */
const FUNCTIONS = new Map<string, [space: string, read: Channels]>([
  ["rgb", ["srgb", rgbChannels]],
  ["rgba", ["srgb", rgbChannels]],
  ["hsl", ["hsl", hslChannels]],
  ["hsla", ["hsl", hslChannels]],
  ["hwb", ["hwb", hslChannels]],
  ["lab", ["lab", (x, y, z) => vec(channel(x, 100), channel(y, 125), channel(z, 125))]],
  ["lch", ["lch", (x, y, z) => vec(channel(x, 100), channel(y, 150), channel(z))]],
  ["oklab", ["oklab", (x, y, z) => vec(channel(x), channel(y, 0.4), channel(z, 0.4))]],
  ["oklch", ["oklch", (x, y, z) => vec(channel(x), channel(y, 0.4), channel(z))]],
]);

const hex = (h: string): Vec => {
  const byte = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;

  return [byte(0), byte(2), byte(4)];
};

/** A CSS color: any function or `color()` space CSS Color 4 defines, a hex color, or `transparent`. */
export function colorOf(css: string): Color | undefined {
  const fn = css.match(/^([a-z]+)\(([^)]+)\)$/i);

  if (fn) {
    const args = fn[2].split(/[\s,/]+/).filter(Boolean);
    const kind = fn[1].toLowerCase();

    const [name, read] =
      kind === "color"
        ? [
            args.shift()?.toLowerCase() ?? "",
            (x: string, y: string, z: string) => vec(channel(x), channel(y), channel(z)),
          ]
        : (FUNCTIONS.get(kind) ?? []);

    const space = name && SPACES.get(name);

    if (!space || !read || args.length < 3 || args.length > 4) return;
    const [x, y, z, rawAlpha = "1"] = args;
    const coords = read(x, y, z);
    const alpha = channel(rawAlpha);

    if (!coords || alpha === undefined) return;

    return { space, coords, alpha };
  }

  const short = css.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];

  if (short)
    return { space: SRGB, coords: hex(short.length === 3 ? [...short].map((c) => c + c).join("") : short), alpha: 1 };

  if (css.toLowerCase() === "transparent") return { space: SRGB, coords: [0, 0, 0], alpha: 0 };
}

/** A color as gamma-encoded sRGB from 0 to 1, each channel clipped to the sRGB gamut, as Chromium draws it on an sRGB display. */
export function srgbOf(c: Color): RGBA {
  const [r, g, b] = map(inSpace(c, SRGB), (v) => Math.min(1, Math.max(0, v || 0)));

  return { r, g, b, a: Math.min(1, Math.max(0, c.alpha || 0)) };
}

const HUE_METHODS = ["shorter", "longer", "increasing", "decreasing"] as const;

type HueMethod = (typeof HUE_METHODS)[number];

/** A color interpolation method, such as `in oklch longer hue`, or nothing for a space or hue method CSS does not define. */
export function methodOf(space: string, hue = "shorter") {
  const s = SPACES.get(space.toLowerCase());
  const h = HUE_METHODS.find((m) => m === hue.toLowerCase());

  return s && h && { space: s, hue: h };
}

export type Method = NonNullable<ReturnType<typeof methodOf>>;

/** Hue angles adjusted so a straight line between them takes the path the hue method names. */
function hues(h1: number, h2: number, method: HueMethod): [number, number] {
  let [a, b] = [turn(h1), turn(h2)];
  const d = b - a;

  if (method === "shorter") {
    if (d > 180) a += 360;
    else if (d < -180) b += 360;
  } else if (method === "longer") {
    if (d > 0 && d < 180) a += 360;
    else if (d > -180 && d <= 0) b += 360;
  } else if (method === "increasing") {
    if (b < a) b += 360;
  } else if (a < b) a += 360;

  return [a, b];
}

/**
 * A function from 0 to 1 that blends `from` into `to` as CSS does: in the method's space, with alpha premultiplied, and a hue
 * along the method's path. Missing or powerless channels carry forward from the other color.
 */
export function blend(from: Color, to: Color, { space, hue }: Method) {
  const [a, b]: [Vec, Vec] = [[...inSpace(from, space)], [...inSpace(to, space)]];
  const at = space.hue?.at;

  if (space.hue && at !== undefined) {
    if (space.hue.powerless(a)) a[at] = NaN;

    if (space.hue.powerless(b)) b[at] = NaN;
  }

  for (let i = 0; i < 3; i++) {
    if (Number.isNaN(a[i]) && !Number.isNaN(b[i])) a[i] = b[i];
    else if (Number.isNaN(b[i]) && !Number.isNaN(a[i])) b[i] = a[i];
    else if (Number.isNaN(a[i])) a[i] = b[i] = 0;
  }

  if (at !== undefined) [a[at], b[at]] = hues(a[at], b[at], hue);
  const fa = Number.isNaN(from.alpha) ? (Number.isNaN(to.alpha) ? 0 : to.alpha) : from.alpha;
  const ta = Number.isNaN(to.alpha) ? fa : to.alpha;

  return (t: number): Color => {
    const alpha = fa + (ta - fa) * t;

    // A clear end has no color of its own, so the blend keeps the other end's color as it fades.
    if (alpha === 0) return { ...(fa ? from : to), alpha: 0 };

    const mix = (i: number) => (i === at ? a[i] + (b[i] - a[i]) * t : (a[i] * fa * (1 - t) + b[i] * ta * t) / alpha);

    return { space, coords: [mix(0), mix(1), mix(2)], alpha };
  };
}
