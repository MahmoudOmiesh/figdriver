# Import a web page

```bash
export FIGDRIVER_FILE="<link>"
npx figdriver import capture ./landing https://example.com
npx figdriver import outline ./landing
npx figdriver import preview ./landing
npx figdriver import run ./landing
npx figdriver import audit ./landing
npx figdriver import parity ./landing --json
```

1. `import capture` writes `snapshot.json`, `assets/` (`img/`, `icons/`, `video/`), `assets.gen.ts`, `ref/page.png`, and a starter `index.ts`. Starter sections match top-level elements. Starter components match repeated elements that can be instances, with variants and default labels. Recapture keeps an existing spec, so use a new folder when you change `--root`. Inactive scroll animations do not block capture. `!` lines list dropped or approximated CSS.
   - To capture one part of the page, capture the whole page first and pick the element in `import outline`. Then capture into a new folder with `--root '<selector>'`. Use a CSS selector, such as `'[data-slot=sidebar-wrapper]'`, or copy the selector from the outline. It must match one visible element. Capture waits up to 5 seconds for it to appear and fill in. The build is one frame of that element's size, and `ref/page.png` is cropped to it. If a scrolling container cuts the element off, capture warns, because the image shows only the drawn part.
   - Pick a `--viewport` that shows the design's desktop layout. The default is `1440x900`. With several viewports, capture reads every page before it writes a file.
   - For a Figma Make embed, omit the source and export `ref/page.png` before `import run` hides it:
     ```bash
     npx figdriver find --type CODE_INSTANCE
     npx figdriver export ./landing/ref/page.png <id>
     ```
2. `import outline` prints tags, classes, tokens, and `icon="..."` fragments. Use `text="…"` as the default component text property name. Omit `--depth` for short samples of repeated siblings. SVGs tagged `vector, imported in its own colors` need no `icons` entry.
3. Only preview specs you trust. `import preview` regenerates `assets.gen.ts`, runs the bundled `index.ts` in a blank browser tab without Figma and lists each component's variants, instance counts and default labels. It exits 1 with `PREVIEW_FAILED` when the spec would make `import run` leave the build on a draft page. `gaps` lists matched elements that cannot be instances. `problems` lists `text` names that match no layer and content that no section matches. It also lists repeated elements that no component matches and the reason they cannot share one.
   - Look for the repeated elements a person would edit together, such as metric cards. When preview says they cannot share a component, one of them often wraps its text at this width. Capture into a new folder with a wider `--viewport`, such as `1728x1100`, before you split them into variants.
   - Edit `./landing/index.ts` using the [spec format](#spec-format). The starter spec previews without gaps. Before the first run, rename its components after what they show, and the design and section if the folder name does not suit them. A later rename needs `renames`. The starter defines only the helpers it uses, so define any other helper you call. Preview again after each edit.
4. `import run` builds `Screens`, `Sections`, and `Components` on the target page. Re-check with `import audit ./landing`. `import plugin ./landing` prints the offline script and plugin manifest paths.
   - `built.textMismatches` lists text that wraps onto another number of lines or sits more than 4 px from its place in its section. Compare each one with the images. Fix the spec or the viewport and run again. A fix made by hand in Figma sends the next `import run` to a draft page.
5. Open the comparison PNGs listed in `files` for this run. Older files can remain in `out/parity/`. Check button labels even when the overall mismatch is low.
   - JSON reports `mismatch` as a fraction. A value of `0.02` means 2%. If the images differ, `hotspot` identifies the worst 32×32 window in section-relative pixels.
   - Set `--max-mismatch` for the whole section and `--max-local-mismatch` for the worst window. Both take percentages and fail only above the limit.

To design from scratch, write local HTML following [authoring rules](#authoring-rules) and capture `./new.html`.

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

- `name` owns the build across reruns. Give every section and component a unique name.
- `sections` become `Section/<name>` components. Without `screens: true`, `Landing Page` holds them as `INSTANCE` nodes (edit the components or search with `find --type INSTANCE`). `screens: true` emits side-by-side frames.
- `components` group by variant value. Occurrences in one variant may differ in text, icon, colors, borders, corners, and shadows, and must share child structure, padding, and fixed sizes. A link and a button drawn alike can share a component. Mismatches fall back to plain frames and name the difference.
- `booleans` maps a property name to a `Match` for an optional child, such as `(el) => el.kind === "svg"` for an optional icon. Each variant chooses the occurrence with the most matching optional children as its main.
- `text` sets default `TEXT` property values by layer name. A `<p class="price">` uses `Paragraph`, a heading uses `Heading`, and a button uses `Label`. A BEM class such as `card__price` gives `Price`, and `data-slot="card-title"` gives `Card Title`. Variants share one default per name. When each of two or more variants repeats one label of its own, such as `Done` and `In Process`, each gets its own property and default. Check `import preview` for the names.
- `icons` maps an `outline` markup fragment to a name for monochrome SVGs up to 64px that are all filled or all stroked. A monochrome SVG that mixes outlines and fills imports as a vector in its own colors.
- Optional fields: `videos` (from `assets.gen.ts`), `font` (override the captured primary family, which falls back to `Inter` when unavailable), `spacing`, `radii`, `grid` (`{ count, gutter, margin }`), `links` (requires `screens: true`), `replace` (hides Make embed, default `true`), `renames`, `annotations`, `slides`.

## Authoring rules

- Use BEM classes (`card__media`, `button--ghost`) for layer names and variants.
- Put colors in `:root` custom properties and apply them with `var(--token)`, including inline SVG fills.
- Load the family named in `font` so browser and Figma metrics match. Check line breaks in balanced headlines and spacing between separately positioned words.
- For `clip-path`, use `inset()` with nonnegative pixel or percentage offsets and pixel corner radii. A separate `mask-image` takes priority.
- Check `skippedImages` for missing media. If the page blocks fetch, cross-origin images need anonymous access. SVG text cutouts can import as PNGs. Check capture warnings if you need editable lettering.
- Use flex and grid, not negative margins. Avoid overlapping grid cells, pseudo-element text, inline span backgrounds in wrapped paragraphs, and fixed heights on multi-line text.
- Give each `links` target its own element.

## Reruns

`import run` stages on a temporary page and replaces earlier output with the same `name` only when the build is clean, the earlier output is unedited on the same page, and every external reference migrates.

- Edits, another page, or unmigrated references leave the new build on `<name> (figdriver draft)` and exit 1. `--force` overrides a refusal after user approval.
- Fallbacks, lost content, or audit failures always stay on the draft page and ignore `--force`.

## Limits

- Figma Starter allows 3 pages (staging needs 1 spare page) and 1 variable mode per collection (`import run` warns and keeps light values).
- A container keeps auto layout only where Figma's auto layout would put each child where the browser drew it. Elsewhere (uneven gaps, negative margins, `space-around`, a translated carousel track) its children are placed absolutely at their drawn positions. Use flex or grid gaps in the page to keep auto layout.
- A CSS mask becomes a Figma mask layer inside the element, with the element's own fill, border, and shadow on a Background layer under it. Figma masks no clipping layer, so a masked element's direct children that clip get a Clip mask instead. `mask-composite: subtract` or `exclude` works only between opaque layers. Masks that point into SVG markup (`url(#id)`) or tile a gradient are left out with a warning, and an image layer draws one tile.
- Capture reads the page in its light color scheme and leaves out visually hidden text, such as `sr-only` labels.
- CSS color filters such as `grayscale()` on an image are drawn into the image.
- Text takes the family Chromium drew it in on the capturing machine. Figma has no synthesized faces, so text whose face Figma lacks takes the face CSS would pick, such as upright Regular for italic text in a family with no italic.
- CSS and rAF-driven animations import as one frozen frame. Capture waits up to 5 seconds for entrance animations to end, then holds looping animations, `requestAnimationFrame`, and resize callbacks still while reading the page, taking `ref/page.png`, and reading static canvas frames.
- Transforms support `translateY`, rotation, and ancestor uniform `scale()` / CSS `zoom`; skew is dropped. Files stay sRGB, so wide-gamut colors clip to sRGB as Chromium draws them.
- SVG, WebP, AVIF, and GIF images rasterize to PNG.
- A `<video>` or a moving `<canvas>` becomes a video fill. Capture records a 5-second WebM clip for a canvas or live stream. If two canvas samples match, capture checks the next frame for motion before keeping only a still. Figma adds video only to files in a paid team. Elsewhere `import run` warns and shows a still of the frame. A video with no frame loaded yet (or a cross-origin video that cannot be read back) uses its poster. In a Figma Make embed, which figdriver does not load itself, a WebGL canvas that draws once without `preserveDrawingBuffer` reads back blank and is left out with a warning.
- Translucent color tokens stay raw paints, since Figma draws bound solid paints at 100% opacity in instances.
- Under Yarn Plug'n'Play, specs import only `figdriver` and relative files.
