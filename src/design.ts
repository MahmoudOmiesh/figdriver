import type { IconSvgName, ImageName } from "./assets.gen";

export const PAGE = { components: "🧩 Components", screens: "📱 Screens" } as const;

export const colors = {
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
} as const;
export type ColorToken = keyof typeof colors;

export const spacing = { "space/2": 2, "space/4": 4, "space/6": 6, "space/8": 8, "space/10": 10, "space/12": 12, "space/16": 16, "space/20": 20, "space/24": 24 } as const;
export const radii = { "radius/sm": 8, "radius/md": 10, "radius/lg": 16, "radius/xl": 20, "radius/full": 999 } as const;
export type RadiusToken = keyof typeof radii;

export type FontStyle = "Regular" | "Medium" | "Semi Bold" | "Bold";
export const textStyles = {
  "Status/Time": { size: 15, line: 20, style: "Semi Bold" },
  "Heading/Section": { size: 18, line: 24, style: "Bold" },
  "Heading/Promo": { size: 18, line: 24, style: "Bold" },
  "Title/Username": { size: 16, line: 22, style: "Semi Bold" },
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
  "Price/Total": { size: 18, line: 24, style: "Bold" },
} as const satisfies Record<string, { size: number; line: number; style: FontStyle }>;
export type TextStyleName = keyof typeof textStyles;

/** Icon registry: component name -> source SVG and whether the glyph is solid. */
export const iconDefs = {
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
} as const satisfies Record<string, { svg: IconSvgName; filled: boolean }>;
export type IconName = keyof typeof iconDefs;

export type Product = { title: string; price: string; stock: string; rating: string; reviews: string; image: ImageName; favorite: boolean };

export const featured: Product[] = [
  { title: "FORM Smart Swim Goggles 2", price: "$135.00", stock: "15 Stocks Left", rating: "4.5", reviews: "(201)", image: "swimmer", favorite: true },
  { title: "FORM Smart Swim Goggles 2", price: "$95.00", stock: "15 Stocks Left", rating: "4.5", reviews: "(201)", image: "tshirt-man", favorite: true },
  { title: "Zone3 Attack Swim Goggles", price: "$135.00", stock: "15 Stocks Left", rating: "4.5", reviews: "(201)", image: "goggles-zone3", favorite: true },
];

export const goggles: Product[] = [
  { title: "Zone3 Attack Swim Goggles", price: "$135.00", stock: "15 Stocks Left", rating: "4.5", reviews: "(201)", image: "goggles-zone3", favorite: true },
  { title: "Big Frame Competition Swim Goggles", price: "$145.00", stock: "10 Stocks Left", rating: "4.0", reviews: "(185)", image: "goggles-bigframe", favorite: true },
  { title: "Xbase Easy Fit Swim Goggles", price: "$105.00", stock: "12 Stocks Left", rating: "4.3", reviews: "(151)", image: "goggles-blue", favorite: true },
  { title: "Mirrored Racing Swim Goggles", price: "$94.00", stock: "4 Stocks Left", rating: "4.5", reviews: "(207)", image: "goggles-mirror", favorite: true },
];

export const homeChips: { label: string; icon: IconName }[] = [
  { label: "All Products", icon: "Package" },
  { label: "Swimming", icon: "Waves" },
  { label: "Goggles", icon: "Glasses" },
  { label: "Swimwear", icon: "Shirt" },
];

export const filterChips = ["Rating", "Size", "Color", "Brand"];

export const categories: { label: string; image: ImageName }[] = [
  { label: "Goggles", image: "cat-goggles" },
  { label: "T-Shirts", image: "cat-tshirt" },
  { label: "Trunks", image: "cat-trunks" },
  { label: "Swim Bag", image: "cat-bag" },
  { label: "Kickboard", image: "cat-kick" },
];

export const tabs: { label: string; icon: IconName; activeIcon: IconName }[] = [
  { label: "Home", icon: "Home", activeIcon: "Home Filled" },
  { label: "Orders", icon: "Package", activeIcon: "Package" },
  { label: "Favorites", icon: "Heart", activeIcon: "Heart Filled" },
  { label: "Profile", icon: "Profile", activeIcon: "Profile" },
];
