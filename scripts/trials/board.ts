export default async function () {
  const page = figma.currentPage;

  if (page.children.length) throw new Error("Open an empty scratch page for edit trials.");
  const regular = { family: "Inter", style: "Regular" };
  const bold = { family: "Inter", style: "Bold" };
  await Promise.all([figma.loadFontAsync(regular), figma.loadFontAsync(bold)]);
  const root = figma.createFrame();
  root.name = "Edit trial";
  root.resize(800, 600);

  try {
    const title = figma.createText();
    root.appendChild(title);
    title.fontName = regular;
    title.characters = "Monthly billing. Cancel anytime.";
    title.setRangeFontName(17, title.characters.length, bold);
    const note = figma.createText();
    root.appendChild(note);
    note.y = 50;
    note.fontName = regular;
    note.characters = "Details";
    const main = figma.createComponent();
    root.appendChild(main);
    main.name = "Card";
    main.y = 100;
    const price = main.addComponentProperty("Price", "TEXT", "$29");
    const enabled = main.addComponentProperty("Show badge", "BOOLEAN", true);
    const label = figma.createText();
    main.appendChild(label);
    label.fontName = regular;
    label.characters = "$29";
    label.componentPropertyReferences = { characters: price };
    const badge = figma.createRectangle();
    main.appendChild(badge);
    badge.y = 30;
    badge.resize(16, 16);
    badge.componentPropertyReferences = { visible: enabled };
    const card = main.createInstance();
    root.appendChild(card);
    card.x = 200;
    card.y = 100;
    const sibling = main.createInstance();
    root.appendChild(sibling);
    sibling.x = 400;
    sibling.y = 100;
    const swatch = figma.createRectangle();
    root.appendChild(swatch);
    swatch.y = 300;
    swatch.fills = [{ type: "SOLID", color: { r: 0, g: 0, b: 0 }, opacity: 0.5 }];
    const locked = swatch.clone();
    root.appendChild(locked);
    locked.x = 200;
    locked.locked = true;
    const multi = swatch.clone();
    root.appendChild(multi);
    multi.x = 400;
    multi.fills = [...swatch.fills, ...swatch.fills];
    const small = figma.createComponent();
    root.appendChild(small);
    const large = figma.createComponent();
    root.appendChild(large);
    small.name = "Size=Small";
    large.name = "Size=Large";
    const variants = figma.combineAsVariants([small, large], root);
    variants.y = 450;
    const variant = small.createInstance();
    root.appendChild(variant);
    variant.y = 450;
    variant.x = 500;
    const archive = figma.createFrame();
    root.appendChild(archive);
    archive.name = "Archive";
    archive.x = 600;
    const forms: string[] = [];

    for (let i = 0; i < 24; i++) {
      const folder = figma.createFrame();
      archive.appendChild(folder);
      folder.name = i === 0 ? "Personal" : i === 23 ? "Team" : `مشروع 🎨 ${i}`;
      folder.y = i * 120;

      if (i !== 0 && i !== 23) continue;
      const form = figma.createFrame();
      folder.appendChild(form);
      form.name = "Form";
      forms.push(form.id);

      for (const value of ["Save", "Draft"]) {
        const text = figma.createText();
        form.appendChild(text);
        text.fontName = regular;
        text.y = value === "Save" ? 0 : 30;
        text.characters = value;
      }
    }

    const literal = figma.createFrame();
    root.appendChild(literal);
    literal.name = "Personal / Form";
    page.selection = [swatch];

    return {
      root: root.id,
      archive: archive.id,
      folders: archive.children.map((n) => n.id),
      forms,
      title: title.id,
      note: note.id,
      main: main.id,
      card: card.id,
      price,
      label: card.children[0].id,
      sibling: sibling.id,
      swatch: swatch.id,
      locked: locked.id,
      multi: multi.id,
      variant: variant.id,
      large: large.id,
    };
  } catch (e) {
    root.remove();
    throw e;
  }
}
