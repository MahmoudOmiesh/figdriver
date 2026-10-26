import type { Built, Kit } from "../../src/kit";
import { tabs } from "./content";
import { theme, type ColorToken } from "./theme";

export const SCREEN = { w: 375, h: 812, gutter: 20 };

export type SwimKit = Kit<typeof theme>;
export type SwimIcons = ReturnType<SwimKit["buildIcons"]>;
export type Lib = ReturnType<typeof buildComponents>;

export function buildComponents(kit: SwimKit, icons: SwimIcons) {
  const { solid, text, box, component, size, float, append, instance, variantSet, imagePaint, gradient, elevation } = kit;
  const { components: iconSet, ids: iconIds, icon } = icons;

  // Status bar
  const statusSvg = {
    Signal: `<svg width="18" height="12" viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>`,
    Wifi: `<svg width="16" height="12" viewBox="0 0 16 12"><path d="M8 2.6c2.2 0 4.2.85 5.7 2.25l1.1-1.15A9.6 9.6 0 0 0 8 1 9.6 9.6 0 0 0 1.2 3.7l1.1 1.15A8 8 0 0 1 8 2.6zm0 3.2c1.3 0 2.5.5 3.4 1.3l1.1-1.15A6.4 6.4 0 0 0 8 4.2c-1.7 0-3.3.65-4.5 1.75L4.6 7.1A4.8 4.8 0 0 1 8 5.8zm0 3.2c.5 0 .95.18 1.3.48L8 10.8 6.7 9.48c.35-.3.8-.48 1.3-.48z"/></svg>`,
    Battery: `<svg width="27" height="13" viewBox="0 0 27 13"><rect x="0.5" y="0.5" width="22" height="12" rx="3.5" fill="none" stroke="black" stroke-opacity="0.35"/><rect x="2" y="2" width="19" height="9" rx="2"/><path d="M24 4.5v4c.8-.3 1.5-1.1 1.5-2s-.7-1.7-1.5-2z" fill-opacity="0.4"/></svg>`,
  };
  const statusIcons = Object.entries(statusSvg).map(([name, svg]) => {
    const n = figma.createNodeFromSvg(svg);
    n.name = name;
    for (const v of n.findAll((c) => c.type === "VECTOR") as VectorNode[]) {
      if (v.fills !== figma.mixed && v.fills.length) v.fills = [solid("text/primary", (v.fills[0] as SolidPaint).opacity)];
      if (v.strokes.length) v.strokes = [solid("text/primary", v.strokes[0].opacity)];
    }
    return n;
  });
  const time = text("9:41", "Status/Time", "text/primary", "Time");
  const statusBar = component(
    { name: "Status Bar", dir: "HORIZONTAL", main: "SPACE_BETWEEN", cross: "CENTER", pad: [14, 24, 12, 34], w: SCREEN.w, h: 47, description: "iOS status bar. Stretch to the screen width." },
    time,
    box({ name: "Levels", dir: "HORIZONTAL", gap: 6, cross: "CENTER" }, ...statusIcons),
  );
  const statusProps = { Time: statusBar.addComponentProperty("Time", "TEXT", "9:41") };
  time.componentPropertyReferences = { characters: statusProps.Time };

  const homeIndicator = component(
    { name: "Home Indicator", main: "MAX", cross: "CENTER", pad: [0, 0, 8, 0], w: SCREEN.w, h: 34 },
    box({ name: "Bar", w: 134, h: 5, radius: "radius/full", fill: "neutral/black" }),
  );

  const avatar = component({ name: "Avatar", w: 44, h: 44, radius: "radius/full", fill: [imagePaint("avatar")], clip: true, description: "Override the fill image per user." });

  // Price tag, favorite, rating: the pieces a product card exposes.
  const priceText = text("$135.00", "Price/Tag", "text/on-brand", "Price");
  const priceTag = component({ name: "Price Tag", dir: "HORIZONTAL", pad: [4, 8], radius: "radius/sm", fill: gradient.brand }, priceText);
  priceTag.strokes = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 }, opacity: 0.3 }];
  priceTag.strokeWeight = 1;
  priceTag.strokeAlign = "INSIDE";
  const priceProps = { Price: priceTag.addComponentProperty("Price", "TEXT", "$135.00") };
  priceText.componentPropertyReferences = { characters: priceProps.Price };

  const favorite = variantSet(
    "Favorite",
    [true, false].map((active) =>
      component(
        { name: `Active=${active ? "True" : "False"}`, main: "CENTER", cross: "CENTER", w: 24, h: 24, radius: "radius/sm", fill: "surface/card" },
        icon(active ? "Heart Filled" : "Heart", 14, active ? "status/danger" : "text/secondary", "Heart"),
      ),
    ),
    "Wishlist toggle shown on product media.",
  );

  const ratingValue = text("4.5", "Caption/Strong", "text/primary", "Value");
  const ratingCount = text("(201)", "Caption/Regular", "text/tertiary", "Count");
  const rating = component(
    { name: "Rating", dir: "HORIZONTAL", gap: 4, cross: "CENTER" },
    icon("Star Filled", 14, "status/rating", "Star"),
    ratingValue,
    ratingCount,
  );
  const ratingProps = {
    Value: rating.addComponentProperty("Value", "TEXT", "4.5"),
    Count: rating.addComponentProperty("Count", "TEXT", "(201)"),
  };
  ratingValue.componentPropertyReferences = { characters: ratingProps.Value };
  ratingCount.componentPropertyReferences = { characters: ratingProps.Count };

  // Icon button
  const iconButton = component(
    { name: "Icon Button", main: "CENTER", cross: "CENTER", w: 44, h: 44, radius: "radius/full", fill: "surface/card", effect: elevation.card, description: "Circular 44pt hit target. Swap the icon; toggle the badge." },
    icon("Bag", 20, "text/primary"),
  );
  const badge = icon("Heart Filled", 9, "status/danger", "Badge");
  iconButton.appendChild(badge);
  float(badge, 25, 25, { horizontal: "CENTER", vertical: "CENTER" });
  const iconButtonProps = {
    Icon: iconButton.addComponentProperty("Icon", "INSTANCE_SWAP", iconSet.Bag.id, { preferredValues: iconIds }),
    Badge: iconButton.addComponentProperty("Badge", "BOOLEAN", false),
  };
  (iconButton.findOne((n) => n.name === "Icon") as InstanceNode).componentPropertyReferences = { mainComponent: iconButtonProps.Icon };
  badge.componentPropertyReferences = { visible: iconButtonProps.Badge };

  // Segment select, nested in the search field
  const segmentLabel = text("Men", "Label/Medium", "text/primary", "Label");
  const segment = component(
    { name: "Segment Select", dir: "HORIZONTAL", gap: 6, cross: "CENTER", pad: [5, 10, 5, 6], radius: "radius/full", fill: "surface/muted" },
    box({ name: "Thumbnail", w: 22, h: 22, fill: [imagePaint("men-tee", "FIT")] }),
    segmentLabel,
    icon("Chevron Down", 16, "text/primary", "Chevron"),
  );
  const segmentProps = { Label: segment.addComponentProperty("Label", "TEXT", "Men") };
  segmentLabel.componentPropertyReferences = { characters: segmentProps.Label };

  const placeholder = size(text("What's on your list?", "Body/Regular", "text/tertiary", "Placeholder"), { w: "fill" });
  const segmentInst = segment.createInstance();
  const searchField = component(
    { name: "Search Field", dir: "HORIZONTAL", gap: 10, cross: "CENTER", pad: [0, 6, 0, 14], w: 280, h: 44, radius: "radius/full", fill: "surface/card", stroke: "border/subtle", effect: elevation.card, description: "Set width to Fill. Toggle the trailing segment select." },
    icon("Search", 20, "text/secondary", "Search Icon"),
    placeholder,
    segmentInst,
  );
  placeholder.textTruncation = "ENDING";
  placeholder.maxLines = 1;
  segmentInst.isExposedInstance = true;
  const searchProps = {
    Placeholder: searchField.addComponentProperty("Placeholder", "TEXT", "What's on your list?"),
    Segment: searchField.addComponentProperty("Show segment", "BOOLEAN", false),
  };
  placeholder.componentPropertyReferences = { characters: searchProps.Placeholder };
  segmentInst.componentPropertyReferences = { visible: searchProps.Segment };

  // Chip
  const chipSet = variantSet(
    "Chip",
    (["Default", "Selected"] as const).map((state) => {
      const on = state === "Selected";
      const fg: ColorToken = on ? "text/on-brand" : "text/primary";
      return component(
        {
          name: `State=${state}`, dir: "HORIZONTAL", gap: 6, cross: "CENTER", pad: [6, 12, 6, 10], radius: "radius/md",
          fill: on ? gradient.brand : "surface/card", stroke: on ? "brand/600" : "border/subtle", effect: on ? elevation.brand : undefined,
        },
        icon("Package", 16, fg, "Leading Icon"),
        text("All Products", "Label/Small", fg, "Label"),
        icon("Chevron Down", 14, fg, "Chevron"),
      );
    }),
    "Filter and category pill. Leading icon and chevron are optional.",
  );
  const chipProps = {
    Label: chipSet.addComponentProperty("Label", "TEXT", "All Products"),
    ShowIcon: chipSet.addComponentProperty("Leading icon", "BOOLEAN", true),
    Icon: chipSet.addComponentProperty("Icon", "INSTANCE_SWAP", iconSet.Package.id, { preferredValues: iconIds }),
    Chevron: chipSet.addComponentProperty("Chevron", "BOOLEAN", false),
  };
  for (const v of chipSet.children as ComponentNode[]) {
    (v.findOne((n) => n.name === "Label") as TextNode).componentPropertyReferences = { characters: chipProps.Label };
    (v.findOne((n) => n.name === "Leading Icon") as InstanceNode).componentPropertyReferences = { visible: chipProps.ShowIcon, mainComponent: chipProps.Icon };
    (v.findOne((n) => n.name === "Chevron") as InstanceNode).componentPropertyReferences = { visible: chipProps.Chevron };
  }

  // Accent button
  const buttonLabel = text("Shop Now", "Label/Small", "text/on-accent", "Label");
  const buttonIcon = icon("Basket", 16, "text/on-accent");
  const button = component(
    { name: "Button/Accent", dir: "HORIZONTAL", gap: 6, cross: "CENTER", pad: [8, 14, 8, 12], radius: "radius/md", fill: gradient.accent, stroke: "accent/500" },
    buttonIcon,
    buttonLabel,
  );
  const buttonProps = {
    Label: button.addComponentProperty("Label", "TEXT", "Shop Now"),
    Icon: button.addComponentProperty("Icon", "INSTANCE_SWAP", iconSet.Basket.id, { preferredValues: iconIds }),
  };
  buttonLabel.componentPropertyReferences = { characters: buttonProps.Label };
  buttonIcon.componentPropertyReferences = { mainComponent: buttonProps.Icon };

  // Pagination
  const pagination = variantSet(
    "Pagination",
    [1, 2, 3, 4].map((active) =>
      component(
        { name: `Active=${active}`, dir: "HORIZONTAL", gap: 4, cross: "CENTER" },
        ...[1, 2, 3, 4].map((i) =>
          box({ name: i === active ? "Dot/Active" : "Dot", w: 6, h: 6, radius: "radius/full", fill: i === active ? "brand/500" : "neutral/indicator" }),
        ),
      ),
    ),
    "Carousel position indicator.",
  );

  // Product card
  const cardStock = text("15 Stocks Left", "Caption/Stock", "status/stock", "Stock");
  const cardTitle = size(text("FORM Smart Swim Goggles 2", "Body/Product", "text/primary", "Title"), { w: "fill" });
  const favInst = instance({ main: favorite, props: {} });
  const priceInst = priceTag.createInstance();
  const ratingInst = rating.createInstance();
  const card = component(
    { name: "Product Card", gap: 8, pad: 8, w: 152, radius: "radius/lg", fill: "surface/card", stroke: "border/subtle", description: "Set width to Fill inside grids. Override the Media fill with the product shot." },
    box(
      { name: "Media", main: "SPACE_BETWEEN", pad: 6, w: "fill", h: 124, radius: "radius/md", fill: [solid("surface/media"), imagePaint("goggles-zone3")], clip: true },
      box({ name: "Top", dir: "HORIZONTAL", main: "MAX", w: "fill" }, favInst),
      box({ name: "Bottom", dir: "HORIZONTAL", w: "fill" }, priceInst),
    ),
    box({ name: "Details", gap: 4, pad: [0, 4, 4, 4], w: "fill" }, cardStock, ratingInst, cardTitle),
  );
  cardTitle.textAutoResize = "HEIGHT";
  cardTitle.textTruncation = "ENDING";
  cardTitle.maxLines = 2;
  for (const i of [favInst, priceInst, ratingInst]) i.isExposedInstance = true;
  const cardProps = {
    Title: card.addComponentProperty("Title", "TEXT", "FORM Smart Swim Goggles 2"),
    Stock: card.addComponentProperty("Stock", "TEXT", "15 Stocks Left"),
  };
  cardTitle.componentPropertyReferences = { characters: cardProps.Title };
  cardStock.componentPropertyReferences = { characters: cardProps.Stock };

  // Category tile
  const tileSet = variantSet(
    "Category Tile",
    (["Default", "Selected"] as const).map((state) => {
      const on = state === "Selected";
      return component(
        { name: `State=${state}`, gap: 8, cross: "CENTER", pad: [10, 6, 10, 6], w: 68, radius: "radius/lg", fill: on ? gradient.brand : "surface/muted", effect: on ? elevation.brand : undefined },
        box(
          { name: "Thumb", main: "CENTER", cross: "CENTER", w: 44, h: 44, radius: "radius/full", fill: "surface/card", clip: true },
          box({ name: "Image", w: 32, h: 32, fill: [imagePaint("cat-goggles", "FIT")] }),
        ),
        text("Goggles", "Label/Tile", on ? "text/on-brand" : "text/primary", "Label"),
      );
    }),
    "Category shortcut. Override the Image fill.",
  );
  const tileProps = { Label: tileSet.addComponentProperty("Label", "TEXT", "Goggles") };
  for (const v of tileSet.children as ComponentNode[]) {
    (v.findOne((n) => n.name === "Label") as TextNode).componentPropertyReferences = { characters: tileProps.Label };
  }

  // Tab bar
  const tabSet = variantSet(
    "Tab Item",
    (["Active", "Inactive"] as const).map((state) => {
      const on = state === "Active";
      const fg: ColorToken = on ? "brand/600" : "text/tertiary";
      const dot = box({ name: "Indicator", w: 5, h: 5, radius: "radius/full", fill: "brand/600" });
      dot.opacity = on ? 1 : 0;
      return component(
        { name: `State=${state}`, gap: 4, cross: "CENTER", w: 64 },
        dot,
        icon(on ? "Home Filled" : "Home", 24, fg),
        text("Home", "Label/Tab", fg, "Label"),
      );
    }),
    "Bottom navigation destination.",
  );
  const tabProps = {
    Label: tabSet.addComponentProperty("Label", "TEXT", "Home"),
    Icon: tabSet.addComponentProperty("Icon", "INSTANCE_SWAP", iconSet["Home Filled"].id, { preferredValues: iconIds }),
  };
  for (const v of tabSet.children as ComponentNode[]) {
    (v.findOne((n) => n.name === "Label") as TextNode).componentPropertyReferences = { characters: tabProps.Label };
    (v.findOne((n) => n.name === "Icon") as InstanceNode).componentPropertyReferences = { mainComponent: tabProps.Icon };
  }
  const tabBuilt: Built<keyof typeof tabProps> = { main: tabSet, props: tabProps };
  const tabItems = tabs.map((t, i) => {
    const inst = instance(tabBuilt, { Label: t.label, Icon: iconSet[i === 0 ? t.activeIcon : t.icon].id }, { State: i === 0 ? "Active" : "Inactive" });
    inst.name = `Tab/${t.label}`;
    return inst;
  });
  const tabBar = component(
    { name: "Tab Bar", pad: [10, 0, 0, 0], w: SCREEN.w, fill: "surface/card", effect: elevation.bar, description: "Pin to the bottom of the screen. Each tab is exposed; set State on the current one." },
    box({ name: "Tabs", dir: "HORIZONTAL", main: "SPACE_BETWEEN", pad: [0, 24], w: "fill" }, ...tabItems),
    size(homeIndicator.createInstance(), { w: "fill" }),
  );
  for (const i of tabItems) i.isExposedInstance = true;

  // Promo banner
  const promoTitle = text("Get 30% OFF on Swimwear!", "Heading/Promo", "text/on-brand", "Title");
  const promoSubtitle = text("Limited time offer. Shop now!", "Body/Regular", "text/on-brand", "Subtitle");
  const promoButton = button.createInstance();
  const pageInst = instance({ main: pagination, props: {} });
  const promo = component(
    { name: "Promo Banner", gap: 2, pad: [16, 16, 16, 16], w: 335, h: 150, radius: "radius/xl", fill: gradient.promo, clip: true, description: "Carousel slide. Override the Product image fill." },
  );
  const wave = figma.createNodeFromSvg(
    `<svg width="360" height="150" viewBox="0 0 360 150"><path d="M-10 120 C 60 40, 120 40, 180 95 S 300 150, 370 60" fill="none" stroke="white" stroke-width="26" stroke-linecap="round" stroke-opacity="0.08"/></svg>`,
  );
  wave.name = "Wave";
  const product = box({ name: "Product", w: 96, h: 118, fill: [imagePaint("shorts", "FIT")] });
  const notch = box(
    { name: "Notch", dir: "HORIZONTAL", main: "CENTER", cross: "CENTER", w: 64, h: 18, fill: "surface/page" },
    pageInst,
  );
  notch.topLeftRadius = notch.topRightRadius = 12;
  append(promo, [wave, product, promoTitle, promoSubtitle, box({ name: "Actions", pad: [14, 0, 0, 0] }, promoButton), notch]);
  float(wave, -10, 0, { horizontal: "STRETCH", vertical: "STRETCH" });
  float(product, 224, 26, { horizontal: "MAX", vertical: "MAX" });
  float(notch, (335 - 64) / 2, 150 - 18, { horizontal: "CENTER", vertical: "MAX" });
  for (const i of [promoButton, pageInst]) i.isExposedInstance = true;
  const promoProps = {
    Title: promo.addComponentProperty("Title", "TEXT", "Get 30% OFF on Swimwear!"),
    Subtitle: promo.addComponentProperty("Subtitle", "TEXT", "Limited time offer. Shop now!"),
  };
  promoTitle.componentPropertyReferences = { characters: promoProps.Title };
  promoSubtitle.componentPropertyReferences = { characters: promoProps.Subtitle };
  promoSubtitle.opacity = 0.9;

  // Cart bar
  const cartLabel = text("View your cart", "Label/Medium", "text/on-brand", "Label");
  const cartCount = text("3x", "Caption/Strong", "text/on-accent", "Count");
  const cartTotal = text("$256.00", "Price/Total", "text/on-brand", "Total");
  const cartBar = component(
    { name: "Cart Bar", dir: "HORIZONTAL", main: "SPACE_BETWEEN", cross: "CENTER", pad: [0, 20], w: 335, h: 52, radius: "radius/xl", fill: gradient.brand, effect: elevation.brand, description: "Floating cart summary. Set width to Fill." },
    box(
      { name: "Summary", dir: "HORIZONTAL", gap: 8, cross: "CENTER" },
      cartLabel,
      box({ name: "Count Pill", dir: "HORIZONTAL", pad: [2, 8], radius: "radius/full", fill: "surface/card" }, cartCount),
    ),
    cartTotal,
  );
  const cartProps = {
    Label: cartBar.addComponentProperty("Label", "TEXT", "View your cart"),
    Count: cartBar.addComponentProperty("Count", "TEXT", "3x"),
    Total: cartBar.addComponentProperty("Total", "TEXT", "$256.00"),
  };
  cartLabel.componentPropertyReferences = { characters: cartProps.Label };
  cartCount.componentPropertyReferences = { characters: cartProps.Count };
  cartTotal.componentPropertyReferences = { characters: cartProps.Total };


  return {
    groups: {
      "System & Media": [statusBar, homeIndicator, avatar],
      Controls: [iconButton, searchField, segment, chipSet, button, favorite, pagination],
      Commerce: [priceTag, rating, card, tileSet, promo, cartBar],
      Navigation: [tabSet, tabBar],
    },
    statusBar: { main: statusBar, props: statusProps } as Built<keyof typeof statusProps>,
    homeIndicator: { main: homeIndicator, props: {} } as Built,
    avatar: { main: avatar, props: {} } as Built,
    iconButton: { main: iconButton, props: iconButtonProps } as Built<keyof typeof iconButtonProps>,
    searchField: { main: searchField, props: searchProps } as Built<keyof typeof searchProps>,
    segment: { main: segment, props: segmentProps } as Built<keyof typeof segmentProps>,
    chip: { main: chipSet, props: chipProps } as Built<keyof typeof chipProps>,
    price: { main: priceTag, props: priceProps } as Built<keyof typeof priceProps>,
    rating: { main: rating, props: ratingProps } as Built<keyof typeof ratingProps>,
    card: { main: card, props: cardProps } as Built<keyof typeof cardProps>,
    tile: { main: tileSet, props: tileProps } as Built<keyof typeof tileProps>,
    tabBar: { main: tabBar, props: {} } as Built,
    promo: { main: promo, props: promoProps } as Built<keyof typeof promoProps>,
    cartBar: { main: cartBar, props: cartProps } as Built<keyof typeof cartProps>,
  };
}
