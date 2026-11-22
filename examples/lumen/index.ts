import { importDesign, type El, type Match } from "figwright";
import { images } from "./assets.gen";
import snapshot from "./snapshot.json";

const has =
  (cls: string): Match =>
  (el) =>
    el.cls.includes(cls);

/** The BEM modifier of `block` on `el`, in Title Case. */
const modifier = (block: string, fallback: string) => (el: El) => {
  const mod = el.cls.find((c) => c.startsWith(`${block}--`))?.slice(block.length + 2);

  return mod ? mod.charAt(0).toUpperCase() + mod.slice(1) : fallback;
};

importDesign({
  name: "Lumen",
  snapshot,
  images,
  font: "Inter",
  sections: [
    { name: "Navbar", match: has("navbar") },
    { name: "Hero", match: has("hero") },
    { name: "Features", match: has("features") },
    { name: "Footer", match: has("footer") },
  ],
  components: [
    { name: "Nav Link", match: has("nav-link"), text: { Label: "Link" } },
    {
      name: "Button",
      match: has("button"),
      variant: { property: "Style", value: modifier("button", "Primary") },
      text: { Label: "Button" },
    },
    { name: "Feature Card", match: has("feature"), text: { Title: "Title", Body: "Description" } },
  ],
  icons: {
    "M22 12h-4l-3 9": "Activity",
    "M12 22s8-4 8-10": "Shield",
    "M18 8A6 6 0 0 0 6 8": "Bell",
  },
});
