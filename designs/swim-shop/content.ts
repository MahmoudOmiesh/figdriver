import type { ImageName } from "./assets.gen";
import type { IconName } from "./theme";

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
