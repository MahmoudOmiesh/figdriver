// What a design's index.ts imports. `d2f build` and `d2f run` bundle the spec with the engine, which runs inside a Figma file.
// tests/public-types.ts fails when these drift from src/spec.ts and src/snapshot.ts.

export type Box = [x: number, y: number, w: number, h: number];

/** Computed CSS, kept as the browser reports it. */
export type Style = {
  display: string; position: string; zIndex: string;
  flexDirection: string; flexWrap: string; justify: string; align: string; alignSelf: string; flexGrow: string;
  /** [row, column] */
  gap: [number, number];
  /** [top, right, bottom, left] */
  pad: [number, number, number, number];
  /** [top, right, bottom, left] */
  margin: [number, number, number, number];
  maxWidth: string;
  gridCols: string; gridRows: string;
  textAlign: string;
  bg: string; bgImage: string; bgSize: string; bgPos: string;
  /** [topLeft, topRight, bottomRight, bottomLeft], percentages resolved to px. */
  radius: [number, number, number, number];
  /** [top, right, bottom, left] */
  border: [number, number, number, number]; borderColor: string; borderStyle: string;
  shadow: string; opacity: number; overflow: string; transform: string; backdrop: string; objectFit: string;
};

export type Run = {
  text: string; weight: number; size: number; lineHeight: number; letterSpacing: number;
  color: string; upper: boolean; underline: boolean; italic: boolean;
};

/** A ::before or ::after box that paints something, resolved to a box in page space. */
/** The `:root` token each color an element paints came from, keyed by the color as captured, for tokens that share a value. */
export type Vars = Record<string, string>;

export type Pseudo = { which: "before" | "after"; box: Box; style: Style; flow: boolean; vars?: Vars };

type Common = { tag: string; cls: string[]; box: Box; style: Style; label?: string; vars?: Vars };

/** One element of the captured page. Coordinates are CSS px in page space. */
export type El =
  | (Common & { kind: "frame"; children: El[]; pseudos: Pseudo[]; bgImages: string[] })
  | (Common & { kind: "text"; runs: Run[]; /** Bounds of the glyph lines, narrower than `box` when a block stretches. */ content: Box })
  | (Common & { kind: "image"; image: string })
  | (Common & { kind: "svg"; svg: string });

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
   * Placeholder text for the component's TEXT properties, by property name, such as { Label: "Button" }. An instance whose text
   * equals the default carries no override and follows the main, so a placeholder keeps real labels independent of the main.
   * A property is named after its text layer: the BEM element of its class ("card__title" gives "Title"), or else Heading,
   * Paragraph or Label. A second layer of the same name gets " 2". A run reports placeholders that name no layer.
   */
  text?: Record<string, string>;
};

export type ImportSpec = {
  /** Names the import and owns its output: a rerun replaces what an earlier run of the same name built. */
  name: string;
  /** The captured page, `import snapshot from "./snapshot.json"`. Loosely typed, since a JSON import has no tuples or literal kinds. */
  snapshot: { url: string; viewport: number[]; tokens: Record<string, string>; root: object; assets: object };
  /** Base64 bytes by asset name, from the design's assets.gen.ts. */
  images: Record<string, string>;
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
  /**
   * Put the rebuilt page in place of the Figma Make embed it was captured from and hide that embed. When the capture names no
   * embed on the page, the output lands beside what the page holds. Defaults to true for a capture of a Figma Make embed, and to
   * false for any other page.
   */
  replace?: boolean;
  /** Dimension variables by name. Paddings and gaps bind to the spacing variable of equal value, corners to the radius of equal value. */
  spacing?: Record<string, number>;
  radii?: Record<string, number>;
  /** A column layout grid on each rebuilt page or screen. */
  grid?: { count: number; gutter: number; margin: number };
  /** Prototype links: clicking an element with this class navigates to the screen of this name. Needs `screens`. */
  links?: Record<string, string>;
};

/** Builds the design in the open Figma file. Runs only in a bundle from `d2f build` or `d2f run`. */
export declare function importDesign(spec: ImportSpec): void;
