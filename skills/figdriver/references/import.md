# Import a web page or Make embed

Import only pages the user owns or has permission to use. For local HTML, see [authoring rules](#authoring-rules). Run these commands in stages, reviewing each result before continuing.

```bash
export FIGDRIVER_FILE="<link>"
npx figdriver import capture ./landing https://example.com
npx figdriver import outline ./landing
npx figdriver import preview ./landing
npx figdriver import run ./landing
npx figdriver import audit ./landing
npx figdriver import parity ./landing --json
```

## Capture and preview

1. **Capture** into a fresh folder. Recapture keeps an existing `index.ts`. Pick a `--viewport` that shows the intended layout. With several viewports, capture reads all pages before writing files. Check `!` lines for approximated or dropped CSS and `skippedImages` for missing media.
   - For one region, capture the full page, find the element in `import outline`, then recapture into a new folder with `--root '<selector>'`. Use the outline selector or CSS matching one visible element. The result is one frame sized to that element. Capture waits up to 5 seconds for it to fill in. Confirm the cropped `ref/page.png` shows the full region. Scrolling containers can clip it.
   - For a Make embed, [connect](../SKILL.md#connect), find its `CODE_INSTANCE` with `find --type CODE_INSTANCE` and omit the source argument. Select with `--embed <id>`. Run `npx figdriver export ./landing/ref/page.png <id>` before the build hides it. Embeds lack `resize` and iframe screenshots fail.
2. **Preview** only trusted specs. `import preview` regenerates `assets.gen.ts` and executes bundled `index.ts` in a blank tab. Check instance counts, variants and default labels against groups a person would edit together. For unmatched repeats, read the reason. If wrapping differs, try a wider viewport in a new folder before splitting variants.
3. **Refine** the [spec](#spec-format). Starter sections match top-level elements. Name components after what they show and rename the design and sections as needed before the first build. Later renames need `renames`. Define any extra helpers you call. Preview after each change until the intended groups share components and `PREVIEW_FAILED` clears. Fix `gaps` (matches that cannot be instances) and `problems` (missing text layers or unmatched content).

## Build and review

1. [Connect](../SKILL.md#connect) and follow the [write safeguards](../SKILL.md#before-writing). Allow one spare staging page. Starter allows 3 pages and 1 mode per collection. Extra modes trigger a warning and the build keeps light values.
2. Before replacing earlier work, check [reruns](#reruns). Run `import run`, then `import audit` on the same folder. Check the target page for `Screens`, `Sections` and `Components`. For offline use, `import plugin` prints the script and plugin manifest paths.
3. Run `import parity`. Open the screen exports and comparison PNGs listed by this run. Old files can remain in `out/parity/`. Without thresholds, success just confirms the comparison ran. JSON `mismatch` is a fraction. Limits are percentages for the whole section (`--max-mismatch`) and worst 32×32 window (`--max-local-mismatch`). Locate that window at `hotspot` relative to the section.
4. Check every button label, missing font or media warning and entry in `built.textMismatches` (different line count or displacement over 4 px). Fix the spec or viewport and repeat through visual review. Hand edits send the next build to a draft.

## Reruns

`import run` replaces output with the same `name` only for a clean build, unedited output on the same page and successful migration of all external references. Otherwise check `<name> (figdriver draft)` and the exit 1 report.

**Ask the user before `import run --force`.** It can overwrite human edits or replace in-use output. Fallbacks, lost content and audit failures stay on the draft even with `--force`.

For cleanup, check top-level nodes' `getSharedPluginData("figdriver", "owner")` against the design name. Follow the [ownership and removal precautions](figma-api.md#script-boundaries).

## Spec format

Predicates take `(el: El, parent?: El) => boolean` where `el` is `{ kind: "frame" | "text" | "image" | "svg", tag, cls: string[], slot?, box: [x, y, w, h], style, label? }`. `slot` is the element's `data-slot` attribute.

```ts
import { importDesign, type Match } from "figdriver";
import { images, videos } from "./assets.gen";
import snapshot from "./snapshot.json";

const has =
  (cls: string): Match =>
  (el) =>
    el.cls.includes(cls);

importDesign({
  name: "Acme",
  snapshot,
  images,
  videos,
  sections: [{ name: "Hero", match: has("hero") }],
  components: [
    {
      name: "Button",
      match: has("button"),
      text: { Label: "Button" },
      variant: { property: "Style", value: (el) => (el.cls.includes("button--ghost") ? "Ghost" : "Primary") },
      booleans: { Icon: (el) => el.kind === "svg" },
    },
  ],
  icons: { "M5 12h14": "Arrow Right" },
});
```

- Give each section and component a unique name. `sections` become `Section/<name>` components with instances under `Landing Page` (search with `find --type INSTANCE`). Use `screens: true` for side-by-side frames.
- `components` group by variant value. A variant needs common child structure, padding and fixed sizes. Text, icons, colors, borders, corners and shadows can vary. A link and button drawn alike can share a component. Mismatches fall back to plain frames and name the difference.
- `booleans` maps property names to optional child matches. The occurrence with the most matching optional children becomes the variant's main.
- `text` sets defaults by layer name. Read `text="…"` in the outline. A `<p class="price">` uses `Paragraph`, a heading `Heading`, a button `Label`, `card__price` gives `Price` and `data-slot="card-title"` gives `Card Title`. Variants share one default per name unless at least two variants each repeat their own label. Then each gets its own property and default. Check preview for names.
- `icons` maps outline `icon="…"` fragments to names for monochrome SVGs up to 64px, all filled or all stroked. Mixed outlines and fills import as vectors in their own colors and need no entry.
- Other fields include `videos` (from `assets.gen.ts`), `font` (overrides the captured primary family, which falls back to Inter), `spacing`, `radii`, `grid` (`{ count, gutter, margin }`), `links` (requires `screens: true`), `replace` (hides Make embed, default `true`), `renames`, `annotations` and `slides`. Under Yarn Plug'n'Play, import only `figdriver` and relative files.

## Authoring rules

- Use BEM classes (`card__media`, `button--ghost`) for names and variants. Give each `links` target its own element.
- Use `:root` custom properties with `var(--token)`, including inline SVG fills. Translucent tokens stay raw because instances render bound solid paints at full opacity.
- Load the family named in `font`. Check balanced headline breaks and spacing between separately positioned words. Use auto height for multiline text. Keep text in the DOM and backgrounds off inline spans in wrapped paragraphs.
- Use flex or grid gaps and distinct cells. Children keep auto layout only where it reproduces browser positions. Uneven gaps, negative margins, `space-around` or a translated carousel can require absolute positioning.
- For `clip-path`, use `inset()` with nonnegative px or percentage offsets and px corner radii. A separate `mask-image` takes priority.

## Fidelity limits

- **Masks.** The element's fill, border and shadow sit on a Background layer below its mask. Direct children that clip get a Clip mask. `mask-composite: subtract` or `exclude` requires opaque layers. SVG references (`url(#id)`) and tiled gradient masks are omitted with a warning. Image layers draw one tile.
- **Color and text.** Capture uses the light scheme, clips wide gamut to sRGB and omits visually hidden text. Text uses the family Chromium drew locally. Figma lacks synthesized faces, so missing faces use CSS fallback, such as upright Regular for a missing italic.
- **Images.** CSS color filters are baked in. If fetch is blocked, cross-origin images need anonymous access. SVG, WebP, AVIF and GIF images rasterize to PNG. SVG text cutouts can also rasterize. Check warnings for editable lettering.
- **Motion.** Capture waits up to 5 seconds for entrance animations. Inactive scroll animations do not block it. It freezes loops, `requestAnimationFrame` and resize callbacks for the page, reference and static canvases. Transforms support `translateY`, rotation, ancestor uniform `scale()` and CSS `zoom`. Skew is dropped.
- **Video.** Video and moving canvases become video fills. Capture records 5 seconds of WebM for canvases and live streams, checking another frame after two identical canvas samples before keeping a still. Only paid team files accept video. Elsewhere the build warns and shows a still. Unloaded or unreadable cross-origin video uses its poster. In Make embeds, figdriver reads the already loaded page. A WebGL canvas drawn once without `preserveDrawingBuffer` reads back blank and is omitted with a warning.
