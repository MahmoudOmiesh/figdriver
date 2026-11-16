import { importDesign, type Match } from "../../src/import";
import type { El } from "../../src/snapshot";
import { images } from "./assets.gen";
import snapshot from "./snapshot.json";

const has = (cls: string): Match => (el) => el.cls.includes(cls);
const imageIn = (el: El): string | undefined =>
  el.kind === "image" ? el.image : el.kind === "frame" ? el.children.map(imageIn).find(Boolean) : undefined;
/** The BEM modifier of `block` on `el`, in Title Case. */
const modifier = (block: string, fallback: string) => (el: El) => {
  const mod = el.cls.find((c) => c.startsWith(`${block}--`))?.slice(block.length + 2);
  return mod ? mod[0].toUpperCase() + mod.slice(1) : fallback;
};

importDesign({
  name: "Takamol Tech",
  snapshot,
  images,
  sections: [
    { name: "Navbar", match: has("navbar") },
    { name: "Hero", match: has("hero") },
    { name: "About", match: has("about") },
    { name: "Opportunities", match: has("opportunities") },
    { name: "Challenge", match: has("challenge") },
    { name: "Process", match: has("process") },
    { name: "Benefits", match: has("benefits") },
    { name: "Closing", match: has("closing") },
    { name: "Footer", match: has("footer") },
  ],
  components: [
    { name: "Logo", match: has("brand-logo"), variant: { property: "Theme", value: (el) => (imageIn(el)?.endsWith("dark") ? "Dark" : "Light") } },
    { name: "Button", match: has("button"), variant: { property: "Style", value: modifier("button", "Blue") } },
    { name: "Nav Link", match: (el, parent) => el.tag === "a" && !!parent?.cls.includes("desktop-nav") },
    { name: "Section Title", match: has("section-title"), variant: { property: "Align", value: modifier("section-title", "Left") } },
    { name: "Discovery Item", match: has("discovery-item"), variant: { property: "Size", value: modifier("discovery-item", "Default") } },
    { name: "Opportunity Card", match: has("opportunity") },
    { name: "Challenge Card", match: has("challenge-card") },
    { name: "Process Step", match: has("process-step") },
    { name: "Benefit Card", match: has("benefit-card") },
    { name: "Footer Column", match: has("footer__column") },
  ],
  icons: {
    "M5 12h14": "Arrow Right",
    'r="7"': "Search",
    "M8 7V5": "Briefcase",
    "m9 18 6-6-6-6": "Chevron Right",
    "m2 10 10-5": "Graduation Cap",
    "M16 15l1.3": "Clipboard Check",
    "m12 3-1.2": "Sparkles",
    'r="5"': "Target",
    'cx="6" cy="18"': "Route",
    "M8 2v4": "Calendar",
    "m16 8-2.3": "Compass",
    "M14 2H6": "File Text",
    "m5 12 4 4L19 6": "Check",
  },
});
