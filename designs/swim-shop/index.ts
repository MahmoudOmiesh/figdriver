import { generate } from "../../src/generate";
import { buildComponents } from "./components";
import { buildScreens } from "./screens";
import { theme } from "./theme";

generate({
  name: "Swim Shop",
  section: "Swim Shop · iOS",
  theme,
  build(kit, icons) {
    const lib = buildComponents(kit, icons);
    return { components: lib.groups, screens: () => buildScreens(kit, icons, lib) };
  },
});
