import type { ElevationSpec, GradientSpec, IconSpec, Theme } from "../../src/kit";
import { icons as svgs, images, type IconSvgName } from "./assets.gen";

const colors = {
  "brand/400": "#4F7CFA",
  "brand/500": "#2F62E0",
  "brand/600": "#1E4FC9",
  "brand/700": "#163FA6",
  "surface/page": "#F7F8FA",
  "surface/card": "#FFFFFF",
  "surface/muted": "#F1F2F5",
  "surface/media": "#EAEAEA",
  "border/subtle": "#E8EAEF",
  "text/primary": "#16181D",
  "text/secondary": "#6B7280",
  "text/tertiary": "#A0A4AD",
  "text/on-brand": "#FFFFFF",
  "text/on-accent": "#1B1B1F",
  "status/danger": "#EE2C26",
  "status/stock": "#C8424F",
  "status/rating": "#F5B82E",
  "accent/300": "#FFF06A",
  "accent/500": "#FAD93C",
  "neutral/indicator": "#D5D9E0",
  "neutral/black": "#000000",
};
export type ColorToken = keyof typeof colors;

const icons = {
  Search: { svg: "search", filled: false },
  Sliders: { svg: "sliders-vertical", filled: false },
  Bag: { svg: "shopping-bag", filled: false },
  Basket: { svg: "shopping-basket", filled: false },
  Package: { svg: "package", filled: false },
  Waves: { svg: "waves", filled: false },
  Glasses: { svg: "glasses", filled: false },
  Shirt: { svg: "shirt", filled: false },
  "Arrow Left": { svg: "arrow-left", filled: false },
  "Chevron Down": { svg: "chevron-down", filled: false },
  Filter: { svg: "list-filter", filled: false },
  Heart: { svg: "heart", filled: false },
  "Heart Filled": { svg: "heart", filled: true },
  "Star Filled": { svg: "star", filled: true },
  Home: { svg: "house", filled: false },
  "Home Filled": { svg: "house", filled: true },
  Profile: { svg: "circle-user-round", filled: false },
  Pin: { svg: "pin", filled: false },
} satisfies Record<string, IconSpec<IconSvgName>>;
export type IconName = keyof typeof icons;

const shadow = { r: 0.06, g: 0.09, b: 0.16 };

export const theme = {
  font: "Inter",
  colors,
  colorScopes: { "surface/": ["FRAME_FILL", "SHAPE_FILL"], "border/": ["STROKE_COLOR"] },
  spacing: { "space/2": 2, "space/4": 4, "space/6": 6, "space/8": 8, "space/10": 10, "space/12": 12, "space/16": 16, "space/20": 20, "space/24": 24 },
  radii: { "radius/sm": 8, "radius/md": 10, "radius/lg": 16, "radius/xl": 20, "radius/full": 999 },
  textStyles: {
    "Status/Time": { size: 15, line: 20, style: "Semi Bold" },
    "Heading/Section": { size: 18, line: 24, style: "Bold", tracking: -1 },
    "Heading/Promo": { size: 18, line: 24, style: "Bold", tracking: -1 },
    "Title/Username": { size: 16, line: 22, style: "Semi Bold", tracking: -1 },
    "Body/Regular": { size: 14, line: 20, style: "Regular" },
    "Body/Product": { size: 13, line: 18, style: "Regular" },
    "Label/Medium": { size: 14, line: 20, style: "Medium" },
    "Label/Small": { size: 13, line: 18, style: "Medium" },
    "Label/Tab": { size: 12, line: 16, style: "Medium" },
    "Label/Tile": { size: 11, line: 14, style: "Medium" },
    "Caption/Regular": { size: 12, line: 16, style: "Regular" },
    "Caption/Strong": { size: 12, line: 16, style: "Semi Bold" },
    "Caption/Stock": { size: 11, line: 14, style: "Medium" },
    "Price/Tag": { size: 13, line: 16, style: "Semi Bold" },
    "Price/Total": { size: 18, line: 24, style: "Bold", tracking: -1 },
  },
  gradients: {
    brand: { name: "Gradient/Brand", from: "brand/400", to: "brand/600", diagonal: true },
    promo: { name: "Gradient/Promo", from: "brand/400", to: "brand/700", diagonal: true },
    accent: { name: "Gradient/Accent", from: "accent/300", to: "accent/500", diagonal: false },
  } satisfies Record<string, GradientSpec<ColorToken>>,
  elevations: {
    card: { name: "Elevation/Card", color: shadow, alpha: 0.06, y: 4, radius: 16 },
    brand: { name: "Elevation/Brand", color: "brand/500", alpha: 0.3, y: 6, radius: 14 },
    bar: { name: "Elevation/Bar", color: shadow, alpha: 0.06, y: -4, radius: 20 },
  } satisfies Record<string, ElevationSpec<ColorToken>>,
  icons,
  iconColor: "text/primary" satisfies ColorToken,
  iconLibrary: "Lucide",
  svgs,
  images,
} satisfies Theme;
