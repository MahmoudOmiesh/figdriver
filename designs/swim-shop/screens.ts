import { rgb } from "../../src/css";
import type { Size } from "../../src/kit";
import { type Lib, SCREEN, type SwimIcons, type SwimKit } from "./components";
import { categories, featured, filterChips, goggles, homeChips, type Product } from "./content";
import { theme } from "./theme";

export function buildScreens(kit: SwimKit, icons: SwimIcons, lib: Lib) {
  const { solid, text, box, size, float, imagePaint, instance, nested, tint } = kit;

  function productCard(p: Product, w: Size) {
    const inst = instance(lib.card, { Title: p.title, Stock: p.stock });
    inst.name = `Product Card/${p.title}`;
    const media = inst.findOne((n) => n.name === "Media") as FrameNode;
    media.fills = [solid("surface/media"), imagePaint(p.image)];
    nested(inst, "Price Tag").setProperties({ [lib.price.props.Price]: p.price });
    nested(inst, "Rating").setProperties({ [lib.rating.props.Value]: p.rating, [lib.rating.props.Count]: p.reviews });
    nested(inst, "Favorite").setProperties({ Active: p.favorite ? "True" : "False" });
    return size(inst, { w });
  }

  const gutter = (name: string, dir: "HORIZONTAL" | "VERTICAL", gap: number, ...children: SceneNode[]) =>
    box({ name, dir, gap, pad: [0, SCREEN.gutter], w: "fill", cross: dir === "HORIZONTAL" ? "CENTER" : "MIN", clip: dir === "HORIZONTAL" }, ...children);

  function screen(name: string, ...children: SceneNode[]) {
    const s = box({ name, w: SCREEN.w, h: SCREEN.h, fill: "surface/page", clip: true }, ...children);
    s.overflowDirection = "VERTICAL";
    return s;
  }

  function homeScreen() {
    const chips = homeChips.map((c, i) =>
      instance(lib.chip, { Label: c.label, Icon: icons.components[c.icon].id }, { State: i === 0 ? "Selected" : "Default" }),
    );
    const filterButton = instance(lib.iconButton, { Icon: icons.components.Sliders.id });
    tint(nested(filterButton, "Icon"), "brand/500");
    const slides = [0, 1, 2].map(() => instance(lib.promo));

    const chipRow = gutter("Categories", "HORIZONTAL", 8, ...chips);
    chipRow.overflowDirection = "HORIZONTAL";
    const carousel = box({ name: "Promo Carousel", dir: "HORIZONTAL", gap: 10, main: "CENTER", w: "fill", clip: true }, ...slides);
    carousel.overflowDirection = "HORIZONTAL";
    const cards = gutter("Products", "HORIZONTAL", 12, ...featured.map((p) => productCard(p, 152)));
    cards.overflowDirection = "HORIZONTAL";

    const tabBar = instance(lib.tabBar);
    const s = screen(
      "Home",
      size(instance(lib.statusBar), { w: "fill" }),
      box(
        { name: "Content", gap: 20, pad: [8, 0, 120, 0], w: "fill" },
        box(
          { name: "Header", dir: "HORIZONTAL", main: "SPACE_BETWEEN", cross: "CENTER", pad: [0, SCREEN.gutter], w: "fill" },
          box(
            { name: "User", dir: "HORIZONTAL", gap: 10, cross: "CENTER" },
            instance(lib.avatar),
            box(
              { name: "Greeting", gap: 2 },
              text("Welcome Back", "Caption/Regular", "text/secondary", "Eyebrow"),
              box(
                { name: "Name", dir: "HORIZONTAL", gap: 4, cross: "CENTER" },
                text("uix.vikram", "Title/Username", "text/primary", "Username"),
                (() => {
                  const pin = icons.components.Pin.createInstance();
                  pin.resize(14, 14);
                  tint(pin, "status/danger");
                  pin.rotation = -30;
                  return pin;
                })(),
              ),
            ),
          ),
          instance(lib.iconButton, { Badge: true }),
        ),
        gutter("Search", "HORIZONTAL", 12, size(instance(lib.searchField), { w: "fill" }), filterButton),
        chipRow,
        carousel,
        box(
          { name: "Featured", gap: 12, w: "fill" },
          gutter("Section Header", "HORIZONTAL", 0, text("Featured Products", "Heading/Section", "text/primary", "Title")),
          cards,
        ),
      ),
      tabBar,
    );
    float(tabBar, 0, SCREEN.h - tabBar.height, { horizontal: "STRETCH", vertical: "MAX" });
    return s;
  }

  function shopScreen() {
    const search = size(instance(lib.searchField, { Placeholder: "Men's Fashion", Segment: true }), { w: "fill" });
    const filters = [
      instance(lib.chip, { Label: "Filter", Icon: icons.components.Filter.id }),
      ...filterChips.map((label) => instance(lib.chip, { Label: label, ShowIcon: false, Chevron: true })),
    ];
    const tiles = categories.map((c, i) => {
      const t = instance(lib.tile, { Label: c.label }, { State: i === 0 ? "Selected" : "Default" });
      t.name = `Category/${c.label}`;
      (t.findOne((n) => n.name === "Image") as FrameNode).fills = [imagePaint(c.image, "FIT")];
      return t;
    });
    const filterRow = gutter("Filters", "HORIZONTAL", 8, ...filters);
    const tileRow = gutter("Categories", "HORIZONTAL", 12, ...tiles);
    for (const row of [filterRow, tileRow]) row.overflowDirection = "HORIZONTAL";
    tileRow.paddingTop = tileRow.paddingBottom = 6;

    const grid = box({ name: "Product Grid", dir: "GRID", gap: 12, pad: [0, SCREEN.gutter], w: "fill" }, ...goggles.map((p) => productCard(p, "fill")));

    const cart = box(
      {
        name: "Cart Dock", gap: 8, pad: [28, SCREEN.gutter, 0, SCREEN.gutter], w: SCREEN.w,
        fill: [{
          type: "GRADIENT_LINEAR",
          gradientTransform: [[0, 1, 0], [-1, 0, 1]],
          gradientStops: [
            { position: 0, color: { ...rgb(theme.colors["surface/page"]), a: 0 } },
            { position: 0.35, color: { ...rgb(theme.colors["surface/page"]), a: 1 } },
            { position: 1, color: { ...rgb(theme.colors["surface/page"]), a: 1 } },
          ],
        }],
      },
      size(instance(lib.cartBar), { w: "fill" }),
      size(instance(lib.homeIndicator), { w: "fill" }),
    );
    const s = screen(
      "Shop / Goggles",
      size(instance(lib.statusBar), { w: "fill" }),
      box(
        { name: "Content", gap: 16, pad: [8, 0, 140, 0], w: "fill" },
        gutter("Top Bar", "HORIZONTAL", 10, instance(lib.iconButton, { Icon: icons.components["Arrow Left"].id }), search),
        filterRow,
        tileRow,
        grid,
      ),
      cart,
    );
    float(cart, 0, SCREEN.h - cart.height, { horizontal: "STRETCH", vertical: "MAX" });
    // Tracks created while the grid still hugged its content default to HUG; columns must flex to share the width.
    for (const col of grid.gridColumnSizes) col.type = "FLEX";
    return s;
  }

  return [homeScreen(), shopScreen()];
}
