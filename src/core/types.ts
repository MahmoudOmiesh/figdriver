export type Asset = { url: string; mime: string; size: [number, number] };

export type Box = [x: number, y: number, w: number, h: number];

/** Computed CSS, kept as the browser reports it. */
export type Style = {
  display: string;
  position: string;
  zIndex: string;
  flexDirection: string;
  flexWrap: string;
  justify: string;
  align: string;
  alignSelf: string;
  flexGrow: string;
  /** [row, column] */
  gap: [number, number];
  /** [top, right, bottom, left] */
  pad: [number, number, number, number];
  /** [top, right, bottom, left] */
  margin: [number, number, number, number];
  maxWidth: string;
  gridCols: string;
  gridRows: string;
  textAlign: string;
  bg: string;
  bgImage: string;
  bgSize: string;
  bgPos: string;
  /** [topLeft, topRight, bottomRight, bottomLeft], percentages resolved to px. */
  radius: [number, number, number, number];
  /** [top, right, bottom, left] */
  border: [number, number, number, number];
  borderColor: string;
  borderStyle: string;
  shadow: string;
  opacity: number;
  overflow: string;
  transform: string;
  backdrop: string;
  objectFit: string;
  /** CSS `filter`, absent when `none`. A `blur()` becomes a layer blur. */
  filter?: string;
  /** CSS `mix-blend-mode`, absent when `normal`. */
  mixBlendMode?: string;
};

export type Run = {
  text: string;
  weight: number;
  size: number;
  lineHeight: number;
  letterSpacing: number;
  color: string;
  upper: boolean;
  underline: boolean;
  italic: boolean;
  /** The first family of `font-family`, unquoted. */
  fontFamily?: string;
  strike?: boolean;
  /** The `href` of the link the run sits in. */
  href?: string;
};

/** The `:root` token each color an element paints came from, keyed by the color as captured, for tokens that share a value. */
export type Vars = Record<string, string>;

/** A ::before or ::after box that paints something, resolved to a box in page space. */
export type Pseudo = { which: "before" | "after"; box: Box; style: Style; flow: boolean; vars?: Vars };

type Common = { tag: string; cls: string[]; box: Box; style: Style; label?: string; vars?: Vars };

/** One element of the captured page. Coordinates are CSS px in page space. */
export type El =
  | (Common & { kind: "frame"; children: El[]; pseudos: Pseudo[]; bgImages: string[] })
  | (Common & {
      kind: "text";
      runs: Run[];
      /** Bounds of the glyph lines, narrower than `box` when a block stretches. */
      content: Box;
    })
  | (Common & {
      kind: "image";
      /** The asset drawn, and for a `<video>` or moving `<canvas>` the frame it showed at capture. */
      image: string;
      /** The video asset of a `<video>`, or a clip of a moving `<canvas>`, which Figma plays where a file can hold video. */
      video?: string;
    })
  | (Common & { kind: "svg"; svg: string });

export type FrameEl = Extract<El, { kind: "frame" }>;

export type TextEl = Extract<El, { kind: "text" }>;

export type SvgEl = Extract<El, { kind: "svg" }>;

export type ImageEl = Extract<El, { kind: "image" }>;

export type Snapshot = {
  url: string;
  viewport: [number, number];
  tokens: Record<string, string>;
  root: El;
  assets: Record<string, Asset>;
  embed?: string;
  /** Token overrides by color mode, such as `{ Dark: { background: "#0b1b2b" } }`, from `[data-theme]` and `prefers-color-scheme: dark` rules. */
  themes?: Record<string, Record<string, string>>;
};

export type Capture = {
  snapshot: Snapshot;
  bytes: Record<string, string>;
  skipped: { url: string; reason: string }[];
  notes?: string[];
  /** Whether the page has `<video>` or `<canvas>` elements waiting for `designClips()`. */
  hasClips?: boolean;
};

/** What `designClips()` records once motion is back on: assets and bytes by name, as a capture holds them. */
export type Clips = Pick<Capture, "bytes" | "skipped"> & { assets: Snapshot["assets"] };

/** `parent` is the parent in the normalized tree, so synthetic stacks can sit between an element and its DOM parent. */
export type Match = (el: El, parent?: El) => boolean;

export type ComponentRule = {
  /** The component's name in Figma. A slash groups it, as in "Form/Input". */
  name: string;
  /** Every element this matches becomes an instance. The first one seen, per variant value, becomes the main. */
  match: Match;
  /** One variant property. Elements that give the same value share a variant. */
  variant?: { property: string; value: (el: El) => string };
  description?: string;
  /**
   * Placeholder text for the component's TEXT properties, such as `{ Label: "Button" }`, so instances keep their own labels. A
   * property is named after its layer's BEM element (`card__title` gives "Title"), else Heading, Paragraph or Label, and " 2" for a repeat.
   */
  text?: Record<string, string>;
  /** Optional children: each matching child gets a BOOLEAN component property of this name that toggles its visibility. */
  booleans?: Record<string, Match>;
};

export type ImportSpec = {
  /** Names the import and owns its output: a rerun replaces what an earlier run of the same name built. */
  name: string;
  snapshot: Snapshot;
  /** Base64 bytes by asset name, from the design's assets.gen.ts. */
  images: Record<string, string>;
  /**
   * Base64 video bytes by asset name, from the design's assets.gen.ts. Figma plays them only in a paid team's file, so elsewhere
   * each video shows its still frame from `images`.
   */
  videos?: Record<string, string>;
  /** The page's top-level parts, in order. Each becomes a component under "Section/", and the rebuilt page stacks their instances. */
  sections: { name: string; match: Match }[];
  /** Reusable parts. When two rules match one element, the first listed wins, and every rule here wins over `sections`. */
  components: ComponentRule[];
  /** Icon names keyed by a fragment of their normalized SVG markup. Icons that match none are named after their context. */
  icons?: Record<string, string>;
  /** Font family for every text node and style. Weights map to the family's own style names. Defaults to Inter. */
  font?: string;
  /** Each section becomes its own top-level frame, side by side, instead of one page that stacks them. */
  screens?: boolean;
  /** Put the rebuilt page in place of the Figma Make embed it was captured from, and hide the embed. Defaults to true for a Make capture. */
  replace?: boolean;
  /** Dimension variables by name. Paddings and gaps bind to the spacing variable of equal value, corners to the radius of equal value. */
  spacing?: Record<string, number>;
  radii?: Record<string, number>;
  /** A column layout grid on each rebuilt page or screen. */
  grid?: { count: number; gutter: number; margin: number };
  /** Prototype links: clicking an element with this class navigates to the screen of this name. Needs `screens`. */
  links?: Record<string, string>;
  /**
   * Renamed parts, old name to new, so a rerun moves what used the old part to the renamed one instead of refusing. Keys are part keys
   * such as `component:Button/Style=Primary`, `variable:Color/accent` or `style:TEXT/Heading`, or bare names such as `Button/Style=Primary`.
   */
  renames?: Record<string, string>;
  /** Dev Mode annotations on rebuilt layers, recording their source selector and the CSS Figma could only approximate or had to drop. */
  annotations?: boolean;
  /** In a Figma Slides file, each section becomes a slide. */
  slides?: boolean;
};
