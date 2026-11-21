import { importDesign, type Match } from "../../src/import";
import type { El } from "../../src/snapshot";
import { images } from "./assets.gen";
import snapshot from "./snapshot.json";

const has = (cls: string): Match => (el) => el.cls.includes(cls);
/** The BEM modifier of `block` on `el`, in Title Case. */
const modifier = (block: string, fallback: string) => (el: El) => {
  const mod = el.cls.find((c) => c.startsWith(`${block}--`))?.slice(block.length + 2);
  return mod ? mod[0].toUpperCase() + mod.slice(1) : fallback;
};
const flag = (cls: string) => (el: El) => (el.cls.includes(cls) ? "True" : "False");

importDesign({
  name: "Creova",
  snapshot,
  images,
  font: "Readex Pro",
  screens: true,
  replace: false,
  grid: { count: 12, gutter: 24, margin: 12 },
  spacing: Object.fromEntries([2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64].map((v) => [`space/${v}`, v])),
  radii: { "radius/12": 12, "radius/16": 16, "radius/20": 20, "radius/24": 24, "radius/32": 32, "radius/full": 999 },
  sections: [
    { name: "Auth/Sign In", match: has("screen--sign-in") },
    { name: "Auth/Sign Up", match: has("screen--sign-up") },
    { name: "Brand Onboarding/Brand Profile", match: has("screen--brand-profile") },
    { name: "Brand Onboarding/Brand Profile, Categories Open", match: has("screen--brand-categories") },
    { name: "Supplier Onboarding/Supplier Profile", match: has("screen--supplier-profile") },
    { name: "Supplier Onboarding/Your Offering", match: has("screen--supplier-offering") },
    { name: "Supplier Onboarding/Portfolio", match: has("screen--supplier-portfolio") },
  ],
  links: {
    "link--sign-in": "Auth/Sign In",
    "link--sign-up": "Auth/Sign Up",
    "link--brand-profile": "Brand Onboarding/Brand Profile",
    "link--brand-categories": "Brand Onboarding/Brand Profile, Categories Open",
    "link--supplier-profile": "Supplier Onboarding/Supplier Profile",
    "link--supplier-offering": "Supplier Onboarding/Your Offering",
    "link--supplier-portfolio": "Supplier Onboarding/Portfolio",
  },
  components: [
    { name: "Brand/Logo", match: has("wordmark") },
    { name: "Mood Board", match: has("panel__art"), description: "Two columns of sketches that drift in opposite directions, 80s per loop. Static under reduced motion." },
    { name: "Sketch Card", match: has("sketch"), text: { Caption: "Caption" } },
    { name: "Onboarding/Step", match: has("step"), variant: { property: "State", value: modifier("step", "Upcoming") }, text: { Title: "Step" } },
    { name: "Button", match: has("button"), variant: { property: "Style", value: modifier("button", "Primary") }, text: { Label: "Button" } },
    { name: "Form/Input", match: has("input"), variant: { property: "Type", value: modifier("input", "Text") }, text: { Label: "Placeholder", Suffix: "Unit" } },
    { name: "Form/Select", match: has("select"), text: { Label: "Select an option" } },
    { name: "Form/Textarea", match: has("textarea"), text: { Label: "Placeholder" } },
    { name: "Form/Multi Select", match: has("combobox"), variant: { property: "Open", value: flag("combobox--open") }, text: { Placeholder: "Placeholder" } },
    { name: "Form/Chip", match: has("chip"), text: { Label: "Chip" } },
    { name: "Form/Menu", match: has("menu"), text: { Search: "Search" } },
    { name: "Form/Menu Item", match: has("menu__item"), variant: { property: "Checked", value: flag("menu__item--checked") }, text: { Item: "Option" } },
    { name: "Form/Choice Card", match: has("choice"), variant: { property: "Selected", value: flag("choice--selected") }, text: { Title: "Title", Desc: "Description" } },
    { name: "Form/Logo Upload", match: has("logo-upload"), variant: { property: "State", value: modifier("logo-upload", "Empty") }, text: { Label: "Logo", "Label 2": "Hint" } },
    { name: "Form/Dropzone", match: has("dropzone"), text: { Label: "Hint" } },
    { name: "Form/File", match: has("file"), variant: { property: "Type", value: modifier("file", "Image") }, text: { Name: "file-name.jpg" } },
  ],
  icons: {
    "M2.062 12.348": "Eye",
    "M20.38 3.46": "Shirt",
    "M2 20a2 2 0 0 0 2 2h16": "Factory",
    "m6 9 6 6 6-6": "Chevron Down",
    "m18 15-6-6-6 6": "Chevron Up",
    "m15 18-6-6 6-6": "Chevron Left",
    "M20 6 9 17l-5-5": "Check",
    "M18 6 6 18": "X",
    "M12 3v12": "Upload",
    'cx="9" cy="9" r="2"': "Image",
    "M15 2H6": "File",
    "m21 21-4.34-4.34": "Search",
    "M10 13a5 5 0 0 0 7.54.54": "Link",
    "M413.72,258.15": "Creova Logo",
    "M460.87,165.53": "Creova Mark",
  },
});
