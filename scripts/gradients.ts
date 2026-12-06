// Draws each gradient in headless Chromium and in Figma's model of the paint `gradientOf` gives, then reports how far apart they land
// per pixel in 8-bit steps, both over white. Run after changing gradient or color code:   bun scripts/gradients.ts
import { PNG } from "pngjs";
import { ephemeralTab } from "../cli/browser";
import { gradientOf, type GradientPaintSpec } from "../src/core/css";

const [W, H] = [360, 48];

const CASES = [
  "linear-gradient(to right, rgb(255, 0, 0), rgb(0, 0, 255))",
  "linear-gradient(to right in oklab, rgb(255, 0, 0), rgb(0, 0, 255))",
  "linear-gradient(to right in oklch, rgb(255, 0, 0), rgb(0, 0, 255))",
  "linear-gradient(to right in oklch longer hue, rgb(255, 0, 0), rgb(0, 0, 255))",
  "linear-gradient(to right in hsl, rgb(255, 0, 0), rgb(0, 0, 255))",
  "linear-gradient(to right in hwb decreasing hue, rgb(255, 0, 0), rgb(0, 0, 255))",
  "linear-gradient(to right in lab, rgb(255, 0, 0), rgb(0, 0, 255))",
  "linear-gradient(to right in lch, rgb(255, 255, 0), rgb(0, 0, 255))",
  "linear-gradient(to right in srgb-linear, rgb(255, 0, 0), rgb(0, 0, 255))",
  "linear-gradient(to right in display-p3, rgb(255, 0, 0), rgb(0, 0, 255))",
  "linear-gradient(to right in xyz, rgb(255, 0, 0), rgb(0, 0, 255))",
  "linear-gradient(to right, oklch(0.6 0.2 260), oklch(0.8 0.15 150))",
  "linear-gradient(to right in oklab, oklch(0.623 0.214 259.815), oklch(0.792 0.209 151.711))",
  "linear-gradient(to left bottom, color(display-p3 0.275 0.306 0.8) 0%, color(display-p3 0.118 0.176 0.769) 100%)",
  "linear-gradient(to right, rgb(255, 0, 0), transparent)",
  "linear-gradient(to right, rgb(255, 0, 0), transparent, rgb(0, 0, 255))",
  "linear-gradient(to right, rgba(255, 0, 0, 0.8), rgba(0, 0, 255, 0.2))",
  "linear-gradient(to right, rgb(255, 0, 0), 20%, rgb(0, 0, 255))",
  "linear-gradient(to right, rgb(255, 0, 0) -50%, rgb(0, 0, 255) 150%)",
  "linear-gradient(30deg, rgb(255, 0, 0) 40%, rgb(0, 128, 0) 40% 60%, rgb(0, 0, 255) 60%)",
  "repeating-linear-gradient(to right, rgb(255, 0, 0) 0px 10px, rgb(0, 0, 255) 10px 20px)",
  "repeating-linear-gradient(45deg, rgb(255, 0, 0), rgb(0, 0, 255) 30px)",
  "radial-gradient(circle in oklch, rgb(255, 0, 0), rgb(0, 0, 255))",
  "radial-gradient(closest-side, rgb(255, 255, 0), rgb(0, 128, 0))",
  "repeating-radial-gradient(circle, rgb(255, 0, 0) 0px 10px, rgb(0, 0, 255) 10px 20px)",
  "repeating-radial-gradient(closest-side at 30% 50%, rgb(255, 0, 0), rgb(0, 0, 255) 40%)",
  "conic-gradient(from 0deg in oklch, rgb(255, 0, 0), rgb(0, 0, 255), rgb(255, 0, 0))",
  "repeating-conic-gradient(rgb(255, 0, 0) 0deg 15deg, rgb(0, 0, 255) 15deg 30deg)",
];

/** What Figma draws at box point (u, v): the gradient position the transform gives, between straight-blended sRGB stops. */
function figmaAt(paint: GradientPaintSpec, u: number, v: number) {
  const [[a, b, c], [d, e, f]] = paint.gradientTransform;
  const [gx, gy] = [a * u + b * v + c, d * u + e * v + f];

  const p =
    paint.type === "GRADIENT_LINEAR"
      ? gx
      : paint.type === "GRADIENT_RADIAL"
        ? Math.hypot(gx - 0.5, gy - 0.5) * 2
        : (((Math.atan2(gy - 0.5, gx - 0.5) / (2 * Math.PI)) % 1) + 1) % 1;

  const stops = paint.gradientStops;
  const i = stops.findIndex((s) => s.position >= p);
  const [lo, hi] = i <= 0 ? [stops[Math.max(i, 0)], stops[Math.max(i, 0)]] : [stops[i - 1], stops[i]];
  const t = hi.position === lo.position ? 1 : (p - lo.position) / (hi.position - lo.position);
  const mix = (k: "r" | "g" | "b" | "a") => lo.color[k] + (hi.color[k] - lo.color[k]) * t;
  const alpha = i === -1 ? stops[stops.length - 1].color.a : mix("a");
  const over = (k: "r" | "g" | "b") => (i === -1 ? stops[stops.length - 1].color[k] : mix(k)) * alpha + 1 - alpha;

  return [over("r"), over("g"), over("b")].map((x) => x * 255);
}

const tab = await ephemeralTab();

try {
  const page = tab.page;
  await page.send("Emulation.setDeviceMetricsOverride", {
    width: 800,
    height: 600,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const html = `<body style="margin:0;background:#fff">${CASES.map((css) => `<div style="width:${W}px;height:${H}px;margin-bottom:4px;background-image:${css}"></div>`).join("")}</body>`;
  await page.send("Page.navigate", { url: `data:text/html,${encodeURIComponent(html)}` });
  await new Promise((done) => setTimeout(done, 1500));

  const computed = await page.evaluate<string[]>(
    "[...document.body.children].map((d) => getComputedStyle(d).backgroundImage)",
  );

  let worst = 0;

  for (const [n, css] of computed.entries()) {
    const { data } = await page.send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: n * (H + 4), width: W, height: H, scale: 1 },
    });

    const png = PNG.sync.read(Buffer.from(data, "base64"));
    const paint = gradientOf(css, W, H);

    if (!paint) {
      console.log(`DROPPED  ${css}`);
      continue;
    }

    const diffs: number[] = [];

    for (let y = 1; y < H; y += 3)
      for (let x = 1; x < W; x += 2) {
        const want = [0, 1, 2].map((k) => png.data[(y * W + x) * 4 + k]);
        const got = figmaAt(paint, (x + 0.5) / W, (y + 0.5) / H);
        diffs.push(Math.max(...want.map((w, k) => Math.abs(w - got[k]))));
      }

    diffs.sort((a, b) => a - b);
    const [p99, max] = [diffs[Math.floor(diffs.length * 0.99)], diffs[diffs.length - 1]];
    worst = Math.max(worst, p99);
    console.log(
      `${p99.toFixed(1).padStart(5)} p99 ${max.toFixed(1).padStart(5)} max  ${String(paint.gradientStops.length).padStart(3)} stops  ${css}`,
    );
  }

  console.log(`worst p99: ${worst.toFixed(1)} of 255`);
} finally {
  await tab.close();
}
