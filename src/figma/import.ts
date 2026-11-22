import { gradientOf, hexOf, parseColor, splitTop } from "./css";
import { filled, fontStyle, foundationsOf, iconKey, runKey, strokeWidth, svgColor, typeKey, viewBox, type PaintUse } from "./foundations";
import { createKit } from "./kit";
import { isAbsolute, layoutOf, normalize, paintOrder, type Container, type Layout, type Parent, type Place } from "./layout";
import { nameOf, textName } from "./naming";
import { designOf, own, ownedBy, ownedItems, outputOf, read, write } from "./owned";
import { migrate, partsOf, usesOf } from "./migrate";
import { blockers, decide, drafted, why, type Outcome } from "./rerun";
import { reuseGap } from "./reuse";
import { auditOf, fingerprintOf } from "./review";
import { selectorOf, textOf, walk, type El, type FrameEl, type ImageEl, type Run, type SvgEl, type TextEl } from "./snapshot";
import { assignRules, droppedContent, type Assigned, type ComponentRule, type ImportSpec } from "./spec";

export type { ComponentRule, ImportSpec, Match } from "./spec";
export type { El } from "./snapshot";

declare const IS_PLUGIN: boolean | undefined;

type Variant = { comp: ComponentNode; el: El; paths: Map<string, number[]> };
type BuiltRule = { node: ComponentNode | ComponentSetNode; variants: Map<string, Variant> };
/** `paths` maps each built node id to its El path from `root`, so instances can be matched to other occurrences. */
type Scope = { root: El; component: boolean; library: boolean; paths: Map<string, number[]> };

const TEXT_ALIGN: Record<string, "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED"> = { center: "CENTER", right: "RIGHT", end: "RIGHT", justify: "JUSTIFIED" };

function mergeRuns(runs: Run[]) {
  const out: Run[] = [];
  for (const r of runs) {
    const prev = out[out.length - 1];
    if (prev && (runKey(prev) === runKey(r) || r.text === "\n")) prev.text += r.text;
    else out.push({ ...r });
  }
  return out;
}

const varsKey = (el: El) => JSON.stringify(el.vars ?? {});
const at = (el: El, path: number[]) => path.reduce((e, i) => (e as FrameEl).children[i], el);
const mainIdOf = (id: string) => id.slice(id.lastIndexOf(";") + 1);
/** Everything applyBox() draws from an element. */
const boxKey = ({ style: s, ...el }: El) =>
  JSON.stringify([s.bg, s.bgImage, s.bgSize, s.bgPos, s.objectFit, el.kind === "frame" ? el.bgImages : el.kind === "image" ? el.image : 0,
    s.border, s.borderColor, s.borderStyle, s.radius, s.opacity, s.shadow, s.backdrop, el.vars]);

const ICONS_GROUP = "Icons";

/** Lays component groups out as stacked sections inside `parent`, icons in a compact grid and the rest in rows. */
function layoutComponentsPage(parent: BaseNode & ChildrenMixin, groups: Record<string, SceneNode[]>) {
  let sectionY = 0;
  for (const [title, nodes] of Object.entries(groups)) {
    const section = figma.createSection();
    section.name = title;
    parent.appendChild(section);
    const compact = title === ICONS_GROUP;
    const gap = compact ? 40 : 120;
    const maxRow = compact ? 9 * 64 : 1600;
    let x = 40, y = 80, rowH = 0;
    for (const n of nodes) {
      if (x + n.width > maxRow + 40 && x > 40) {
        x = 40;
        y += rowH + gap;
        rowH = 0;
      }
      section.appendChild(n);
      n.x = x;
      n.y = y;
      x += n.width + gap;
      rowH = Math.max(rowH, n.height);
    }
    section.resizeWithoutConstraints(Math.max(maxRow, x) + 80, y + rowH + 80);
    section.x = 0;
    section.y = sectionY;
    sectionY += section.height + 120;
  }
}

/** Whether `roots` and `owner`'s variables and styles, leaving out the ids in `skip`, are as the run that built them left them. */
const unedited = async (roots: SceneNode[], owner: string, skip?: ReadonlySet<string>) => read(roots[0], "fingerprint") === (await fingerprintOf(roots, owner, skip));

/** A step of a replace, with how to take it back. */
type Step = { key: string; done: string; run(): unknown; undo(): unknown };
type Summary = Awaited<ReturnType<typeof importInto>>["summary"];
type Audit = Awaited<ReturnType<typeof auditOf>>;
/**
 * Called with "check" and the build's summary before the edit check, before each step of a replace with its key, with "moved" after
 * each use a replace moves, and with "removed" once the old output is gone, so `bun run e2e` can edit, throw or lose content there.
 */
type Hook = (key: string, summary?: Summary) => unknown;
/** `page` names the page to build on when the file has no page of that name yet. */
type Options = { force: boolean; page?: string; hook?: Hook };

const NOTHING: Summary = {
  variables: 0, textStyles: 0, effectStyles: 0, components: 0, componentSets: 0, instances: 0, fallbacks: 0, fallbackRules: [], fallbackReasons: [],
  unknownTextProperties: [], dropped: [], lost: [], warnings: [],
};
const NO_AUDIT: Audit = {
  frames: 0, texts: 0, instances: 0, problems: { framesWithoutAutoLayout: [], textsWithoutStyle: [], detachedInstances: [], rawPaintsOnTokenColors: [] },
  rawPaints: { translucentTokenColors: 0, offToken: 0, offTokenColors: [] },
};

/** A page for the build. A file at its plan's page limit has no room for one. */
function addPage(name: string) {
  const count = figma.root.children.length;
  try {
    const page = figma.createPage();
    page.name = name;
    return page;
  } catch (e) {
    throw new Error(
      `Figma could not add a page: ${e instanceof Error ? e.message : e}. A run builds on a page of its own, so it needs one page more than the ` +
      `${count} this file has, and Figma's Starter plan allows 3. Delete a page you no longer need, or build in another file, and run again.`,
    );
  }
}

/**
 * Builds on a page of its own, checks the build, and replaces the previous import of this spec only as `decide` allows. Until then
 * the destination page is left as it was. Otherwise the build page becomes the draft. When the destination page does not exist yet,
 * the build page becomes it, so a run never needs more than one free page. Every change after the checks is recorded: a failure
 * anywhere returns outcome "failed" with what stayed changed and where the new build is, and leaves no empty page. A replace removes
 * the old output last, and undoes its steps when one before that throws.
 */
async function run(spec: ImportSpec, { force, page, hook }: Options) {
  const root = normalize(spec.snapshot.root);
  const rules = assignRules(spec, root);
  const draftName = drafted(spec.name);
  const isDraft = ownedBy(draftName);
  const start = figma.currentPage;
  const home = page === undefined ? start : undefined;
  if (isDraft(start)) throw new Error(`"${start.name}" holds a draft. Open the page with ${spec.name}'s output, or another page, and run again.`);
  const previous = await ownedItems(spec.name, home);
  const anchored = previous.find((x) => read(x, "anchor"));
  const anchor: Vector | undefined = anchored && JSON.parse(read(anchored, "anchor"));
  const otherPage = await otherPageOf(spec.name, home);
  const ids = new Set(previous.map((x) => x.id));

  // An earlier draft goes, unless someone changed it or uses its parts elsewhere: then it is theirs, and d2f lets go of it. It goes
  // before the build page is made, so it makes room for that page.
  const drafts = figma.root.children.filter(isDraft);
  const unchanged: PageNode[] = [];
  for (const p of drafts) if (p.children.every(outputOf(draftName)) && (!p.children.length || (await unedited([...p.children], draftName)))) unchanged.push(p);
  const draftParts = await ownedItems(draftName);
  const used = unchanged.length > 0 && (await usesOf([...unchanged.flatMap((p) => p.children), ...draftParts], unchanged)).length > 0;
  const stale = used ? [] : unchanged;
  const adopted = drafts.filter((p) => !stale.includes(p));

  const committed: string[] = [];
  const warnings: string[] = [];
  const stageName = `${spec.name} (d2f build in progress)`;
  let stage: PageNode | undefined;
  let built: Awaited<ReturnType<typeof importInto>> | undefined;
  let audit: Audit | undefined;
  let output: SceneNode[] = [];
  let fresh: Awaited<ReturnType<typeof ownedItems>> = [];
  let landed = false;
  let removed = 0;
  const pageRef = () => (home ? { name: home.name, id: home.id } : landed && stage ? { name: stage.name, id: stage.id } : { name: page!, id: null });
  const result = (outcome: Outcome, message: string | undefined, draft: PageNode | null) => {
    const summary = built?.summary ?? NOTHING;
    const live = output.filter((n) => !n.removed);
    return {
      ...summary, warnings: [...warnings, ...summary.warnings], design: spec.name, outcome, committed, message, page: pageRef(), output: live.map((n) => n.id),
      draft: draft && { name: draft.name, id: draft.id }, audit: { owners: live.length ? [draft ? draftName : spec.name] : [], ...(audit ?? NO_AUDIT) },
    };
  };
  /** Makes the build page the draft, its build owned by the draft's name. */
  const toDraft = async (p: PageNode) => {
    p.name = draftName;
    write(p, "owner", draftName);
    for (const x of fresh) {
      write(x, "owner", draftName);
      if (designOf(x)) write(x, "design", drafted(designOf(x)));
    }
    const fingerprint = await fingerprintOf(output, draftName);
    for (const n of output) write(n, "fingerprint", fingerprint);
  };

  try {
    if (stale.length) {
      for (const p of stale) p.remove();
      committed.push(`removed the earlier draft page "${draftName}"`);
    }
    if (adopted.length) {
      for (const p of adopted) if (p.name === draftName) p.name = `${spec.name} (edited draft)`;
      for (const x of [...adopted, ...adopted.flatMap((p) => p.children.filter(outputOf(draftName))), ...draftParts]) {
        write(x, "owner", "");
        write(x, "design", "");
      }
      committed.push(`let go of the earlier draft, kept as page "${spec.name} (edited draft)", since someone edited it or uses its parts`);
      if (used) warnings.push(`Layers, variables or styles elsewhere in the file use parts of the earlier draft, so it stays, as page "${spec.name} (edited draft)", and is no longer d2f's.`);
    } else for (const x of draftParts) x.remove();

    const build = (stage = addPage(stageName));
    await figma.setCurrentPageAsync(build);
    built = await importInto(spec, root, rules, home?.children.filter((n) => !outputOf(spec.name)(n)) ?? [], anchor);
    await figma.setCurrentPageAsync(start);
    const { summary, source } = built;

    fresh = (await ownedItems(spec.name, build)).filter((x) => !ids.has(x.id));
    output = build.children.filter(outputOf(spec.name));
    audit = await auditOf(output);
    // Checked after the build, so an edit made while it ran counts.
    await hook?.("check", summary);
    const clean = !summary.fallbacks && !summary.unknownTextProperties.length && !summary.dropped.length && !summary.lost.length &&
      Object.values(audit.problems).every((p) => !p.length);
    const roots = home?.children.filter(outputOf(spec.name)) ?? [];
    const edited = roots.length > 0 && !(await unedited(roots, spec.name, new Set(fresh.map((x) => x.id))));
    const uses = previous.length ? await usesOf(previous, [build]) : [];
    const keys = async (items: typeof fresh) => (await partsOf(items)).map(([key]) => key);
    const observed = { otherPage, edited, ...blockers(uses, await keys(fresh), await keys(previous)), clean, force };
    const decided = decide(observed);

    if (decided !== "replace") {
      await toDraft(build);
      const message = why(decided, spec.name, observed);
      figma.notify(message, { error: true });
      return result(decided, message, build);
    }

    const flows = build.flowStartingPoints;
    const homeFlows = home?.flowStartingPoints ?? [];
    const parts = ["component", "variable", "style"];
    const migration: Step[] = previous.length ? [{ key: "migrate", done: "moved the layers, variables and styles that used the old output to the new one",
      run: () => migrate(previous, fresh, [build], parts, () => hook?.("moved")), undo: () => migrate(fresh, previous, [build], parts) }] : [];
    const inPrevious = (n: BaseNode) => {
      for (let p: BaseNode | null = n; p; p = p.parent) if (ids.has(p.id)) return true;
      return false;
    };
    const steps: Step[] = !home ? [...migration, { key: "place", done: `made the build page into page "${page}"`, run: () => (build.name = page!), undo: () => (build.name = stageName) }] : [
      ...migration,
      { key: "place", done: "placed the new output on the page", run: () => output.forEach((n) => home.appendChild(n)),
        undo: () => (output.forEach((n) => build.appendChild(n)), (build.flowStartingPoints = flows)) },
      // Prototype links reach only layers on their own page, so they move once the new screens are on it.
      ...(previous.length ? [{ key: "links", done: "moved the prototype links and flows that led to the old screens to the new ones",
        run: () => migrate(previous, fresh, [build], ["screen"]), undo: () => migrate(fresh, previous, [build], ["screen"]) }] : []),
      { key: "flows", done: "merged its prototype flows into the page's",
        async run() {
          // Only the flows an earlier run made go: each starts at a screen of its output that carries the flow's name. A page holds one
          // flow per start, so at a screen where this run starts one, its own takes the place of a flow moved there.
          const kept = [];
          for (const f of home.flowStartingPoints) {
            const start = await figma.getNodeByIdAsync(f.nodeId);
            if (start && !(inPrevious(start) && read(start, "flow") === f.name) && !flows.some((g) => g.nodeId === f.nodeId)) kept.push(f);
          }
          home.flowStartingPoints = [...kept, ...flows];
        },
        undo: () => (home.flowStartingPoints = homeFlows) },
      ...(source ? [{ key: "hide", done: "hid the Figma Make embed it rebuilt", run: () => (source.visible = false), undo: () => (source.visible = true) }] : []),
    ];
    const taken: Step[] = [];
    try {
      for (const step of steps) {
        await hook?.(step.key);
        // Listed before it runs, so a step that throws part way, such as a migration after its first move, is undone too.
        taken.unshift(step);
        await step.run();
      }
      // Fingerprinted before the old output goes, without the old variables and styles, so little that can fail is left after it goes.
      const fingerprint = await fingerprintOf(output, spec.name, ids);
      for (const n of output) write(n, "fingerprint", fingerprint);
      await hook?.("remove");
    } catch (e) {
      for (const step of [...taken]) {
        try {
          await step.undo();
          taken.shift();
        } catch {
          break;
        }
      }
      throw e;
    } finally {
      committed.push(...taken.reverse().map((s) => s.done));
    }
    landed = true;
    for (const x of previous) {
      x.remove();
      removed++;
    }
    if (previous.length) committed.push("removed the old output");
    await hook?.("removed");
    if (home) build.remove();
    await figma.setCurrentPageAsync(home ?? build);
    figma.viewport.scrollAndZoomIntoView(output);
    figma.notify(`${spec.name} imported: ${summary.components} components, ${summary.instances} instances`);
    return result("replace", undefined, null);
  } catch (e) {
    const failure = e instanceof Error ? e.message : String(e);
    if (removed < previous.length && removed) committed.push(`removed ${removed} of the old output's ${previous.length} layers, variable collections and styles`);
    let draft: PageNode | null = null;
    try {
      await figma.setCurrentPageAsync(landed && !home && stage ? stage : start);
      if (stage && !stage.removed) {
        if (!built) {
          for (const x of (await ownedItems(spec.name, stage)).filter((x) => !ids.has(x.id))) x.remove();
          stage.remove();
        } else if (!landed && output.some((n) => n.parent === stage)) {
          await toDraft(stage);
          draft = stage;
        } else if (home && !stage.children.length) stage.remove();
      }
    } catch {}
    const where = draft ? ` The new build is on page "${draftName}".` : landed ? ` The new output is on page "${pageRef().name}".` : "";
    const message = `${built ? `Replacing ${spec.name}'s output` : `Building ${spec.name}`} failed: ${failure}. ` +
      (committed.length ? `What stayed changed: ${committed.join("; ")}.` : "Every change was undone, so the file is as it was.") + where;
    figma.notify(message, { error: true });
    return result("failed", message, draft);
  }
}

async function otherPageOf(owner: string, home?: PageNode) {
  for (const page of figma.root.children) {
    if (page === home) continue;
    await page.loadAsync();
    if (page.children.some(outputOf(owner))) return page.name;
  }
}

/**
 * Builds on the current page, placed beside `others`, what the page it lands on holds besides earlier output of this name. `kept` is
 * where an earlier run put the rebuilt page. Without it, a rebuild of a Figma Make embed takes the embed's place, and `source` is the
 * embed, for the caller to hide.
 */
async function importInto(spec: ImportSpec, root: El, rules: ReturnType<typeof assignRules>, others: SceneNode[], kept?: Vector) {
  const tag = <N extends BaseNode>(n: N) => own(n, spec.name);
  const { libraryRules, sectionRules, assignments } = rules;
  const warnings = new Set(rules.warnings);
  const font = spec.font ?? "Inter";
  const fontStyles = (await figma.listAvailableFontsAsync()).filter((f) => f.fontName.family === font).map((f) => f.fontName.style);
  const squash = (s: string) => s.replace(/\s/g, "").toLowerCase();
  /** The family's name for a run's style, so "Semi Bold" finds a family that spells it "SemiBold". */
  const styleOf = (r: Run) => fontStyles.find((s) => squash(s) === squash(fontStyle(r))) ?? fontStyle(r);

  const { theme, tokenFor, guessedAmong, textStyleNames, iconNames } = foundationsOf(spec, root, font, styleOf);
  await Promise.all([...new Set(Object.values(theme.textStyles).map((t) => t.style))].map((style) => figma.loadFontAsync({ family: font, style })));
  const kit = createKit(theme, spec.name);
  const textStyleIds = new Map([...textStyleNames].map(([key, name]) => [key, kit.textStyles[name].id]));

  const iconSet = kit.buildIcons();
  Object.values(iconSet).forEach(tag);
  const iconComps = new Map([...iconNames].map(([key, name]) => [key, iconSet[name]]));
  const iconOf = new Map<string, ComponentNode>();

  // ---------- Paints ----------

  const parentOf = new Map<El, FrameEl>();
  walk(root, (el, parent) => parent?.kind === "frame" && parentOf.set(el, parent));

  /** Paints bound by value to one of several tokens of their color, because the capture did not record which, by color and token. */
  const guesses = new Map<string, { among: string[]; at: Set<string> }>();

  /** `el` paints `css`, so the token it was set with, when the capture recorded one, decides the variable. */
  function solidOf(css: string, el: El, use?: PaintUse): SolidPaint | undefined {
    const c = parseColor(css);
    if (!c || c.a === 0) return;
    const hex = hexOf(c);
    const declared = el.vars?.[css];
    const token = tokenFor(hex, use, declared);
    // Instances render a variable-bound paint at full opacity whatever the main says, so translucent token colors stay raw.
    if (!token || c.a !== 1) return { type: "SOLID", color: { r: c.r, g: c.g, b: c.b }, opacity: c.a };
    const among = guessedAmong(hex, declared);
    if (among.length) {
      const key = `${hex} ${token}`;
      const guess = guesses.get(key) ?? { among, at: new Set<string>() };
      const parent = parentOf.get(el);
      guess.at.add(el.tag === "#text" && parent ? `text in ${selectorOf(parent)}` : selectorOf(el));
      guesses.set(key, guess);
    }
    return kit.solid(token);
  }

  function imageFill(name: string, fit: string, position: string, w: number, h: number): ImagePaint {
    const paint = kit.imagePaint(name, fit === "contain" ? "FIT" : "FILL");
    const [iw, ih] = spec.snapshot.assets[name].size;
    if (fit === "fill" && Math.abs(iw / ih - w / h) > 0.01) return { ...paint, scaleMode: "CROP", imageTransform: [[1, 0, 0], [0, 1, 0]] };
    const [fx = 0.5, fy = 0.5] = position.split(" ").map((v) => (v.endsWith("%") ? parseFloat(v) / 100 : 0.5));
    if (fit !== "cover" || (fx === 0.5 && fy === 0.5)) return paint;
    const scale = Math.max(w / iw, h / ih);
    const [dw, dh] = [iw * scale, ih * scale];
    return { ...paint, scaleMode: "CROP", imageTransform: [[w / dw, 0, (-(w - dw) * fx) / dw], [0, h / dh, (-(h - dh) * fy) / dh]] };
  }

  /** Layers it cannot draw, such as a radial gradient, are left out and reported. */
  function fillsOf(el: El): Paint[] {
    const s = el.style;
    const [, , w, h] = el.box;
    if (el.kind === "image") return [imageFill(el.image, s.objectFit, "50% 50%", w, h)];
    const out: Paint[] = [];
    const bg = solidOf(s.bg, el);
    if (bg) out.push(bg);
    if (s.bgImage === "none") return out;
    const sizes = splitTop(s.bgSize), positions = splitTop(s.bgPos);
    let url = 0;
    const layers = splitTop(s.bgImage).map((layer, i) => {
      if (layer.startsWith("url(") && el.kind === "frame") return imageFill(el.bgImages[url++], sizes[i] ?? sizes[0], positions[i] ?? positions[0], w, h);
      const paint = gradientOf(layer, w, h);
      if (!paint) warnings.add(`${selectorOf(el)}: background ${layer} cannot be drawn in Figma and was left out.`);
      return paint;
    });
    return [...out, ...layers.filter((p) => p !== undefined).reverse()];
  }

  function applyStrokes(n: FrameNode | ComponentNode | RectangleNode | InstanceNode, el: El) {
    const [t, r, b, l] = el.style.border;
    const paint = (t || r || b || l) && solidOf(el.style.borderColor, el, "stroke");
    if (!paint) {
      n.strokes = [];
      return;
    }
    n.strokes = [paint];
    n.strokeAlign = "INSIDE";
    if (t === r && r === b && b === l) n.strokeWeight = t;
    else Object.assign(n, { strokeTopWeight: t, strokeRightWeight: r, strokeBottomWeight: b, strokeLeftWeight: l });
    if (el.style.borderStyle === "dashed") n.dashPattern = [3 * t, 3 * t];
  }

  async function applyBox(n: FrameNode | ComponentNode | RectangleNode | InstanceNode, el: El) {
    n.fills = fillsOf(el);
    applyStrokes(n, el);
    [n.topLeftRadius, n.topRightRadius, n.bottomRightRadius, n.bottomLeftRadius] = el.style.radius;
    kit.bindRadius(n);
    n.opacity = el.style.opacity;
    const blur = el.style.backdrop.match(/blur\(([\d.]+)px\)/);
    const style = kit.elevation[el.style.shadow];
    if (style && !blur) await n.setEffectStyleIdAsync(style.id);
    else n.effects = blur ? [...(style?.effects ?? []), { type: "BACKGROUND_BLUR", blurType: "NORMAL", radius: 2 * parseFloat(blur[1]), visible: true }] : [];
  }

  // ---------- Nodes ----------

  async function styleRuns(t: TextNode, el: TextEl) {
    let from = 0;
    for (const r of mergeRuns(el.runs)) {
      const to = from + r.text.length;
      await t.setRangeTextStyleIdAsync(from, to, textStyleIds.get(typeKey(r))!);
      const fill = solidOf(r.color, el, "text");
      t.setRangeFills(from, to, fill ? [fill] : []);
      t.setRangeTextDecoration(from, to, r.underline ? "UNDERLINE" : "NONE");
      from = to;
    }
  }

  async function textNode(el: TextEl, parent: El | undefined, scope: Scope) {
    const t = figma.createText();
    t.fontName = { family: font, style: styleOf(el.runs[0]) };
    t.characters = textOf(el);
    await styleRuns(t, el);
    t.textAlignHorizontal = TEXT_ALIGN[el.style.textAlign] ?? "LEFT";
    t.name = textName(el, parent, scope.library);
    return t;
  }

  function tintIcon(inst: InstanceNode, el: SvgEl) {
    const paint = solidOf(svgColor(el), el, "text");
    const weight = (strokeWidth(el) * el.box[2]) / parseFloat(viewBox(el).split(" ")[2]);
    for (const v of inst.findAll((n) => n.type === "VECTOR") as VectorNode[]) {
      if (filled(el)) {
        v.fills = paint ? [paint] : [];
        continue;
      }
      v.strokes = paint ? [paint] : [];
      v.strokeWeight = weight;
    }
  }

  function iconNode(el: SvgEl) {
    const comp = iconComps.get(iconKey(el))!;
    const inst = comp.createInstance();
    inst.name = "Icon";
    inst.resize(el.box[2], el.box[3]);
    tintIcon(inst, el);
    iconOf.set(inst.id, comp);
    return inst;
  }

  async function imageNode(el: ImageEl) {
    const r = figma.createRectangle();
    r.name = nameOf(el);
    r.resize(el.box[2], el.box[3]);
    await applyBox(r, el);
    return r;
  }

  function applyContainer(f: FrameNode | ComponentNode, c: Container) {
    f.layoutMode = c.mode;
    [f.paddingTop, f.paddingRight, f.paddingBottom, f.paddingLeft] = c.pad;
    (["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"] as const).forEach((field, i) => kit.bindSpace(f, field, c.pad[i]));
    f.strokesIncludedInLayout = true;
    if (c.mode === "GRID") {
      f.layoutSizingHorizontal = f.layoutSizingVertical = "FIXED";
      f.gridColumnCount = c.cols.length;
      f.gridRowCount = c.rows.length;
      f.gridColumnSizes = c.cols.map((t) => (t.type === "FIXED" ? { type: "FIXED", value: t.px } : { type: "FLEX", value: 1 }));
      f.gridRowSizes = c.rows.map((t) => ({ type: "FIXED", value: t.px }));
      f.gridRowGap = c.gap[0];
      f.gridColumnGap = c.gap[1];
      kit.bindSpace(f, "gridRowGap", c.gap[0]);
      kit.bindSpace(f, "gridColumnGap", c.gap[1]);
    } else {
      f.itemSpacing = c.gap;
      kit.bindSpace(f, "itemSpacing", c.gap);
      f.primaryAxisAlignItems = c.main;
      f.counterAxisAlignItems = c.mode === "VERTICAL" && c.cross === "BASELINE" ? "MIN" : c.cross;
      f.layoutWrap = c.wrap ? "WRAP" : "NO_WRAP";
    }
  }

  /** Sizing modes first: a hugging frame would undo a resize made before it turns FIXED. */
  function size(node: FrameNode | ComponentNode | InstanceNode | RectangleNode, el: El, w: Place["w"], h: Place["h"]) {
    node.layoutSizingHorizontal = w;
    node.layoutSizingVertical = h;
    if (w === "FIXED" || h === "FIXED") node.resize(w === "FIXED" ? el.box[2] : node.width, h === "FIXED" ? el.box[3] : node.height);
  }

  /** Sizes a node and positions it inside its auto-layout parent. Runs after the node is appended. */
  function place(node: SceneNode, el: El, layout: Layout) {
    const p: Place = layout.place;
    if (p.positioning === "ABSOLUTE") {
      (node as FrameNode).layoutPositioning = "ABSOLUTE";
      (node as FrameNode).constraints = p.constraints;
    }
    if (node.type === "TEXT") {
      if (p.w === "HUG") node.textAutoResize = "WIDTH_AND_HEIGHT";
      else {
        node.resize(el.box[2], node.height);
        node.textAutoResize = "HEIGHT";
        if (p.w === "FILL") node.layoutSizingHorizontal = "FILL";
      }
    } else if ("layoutSizingHorizontal" in node) size(node as FrameNode, el, p.w, p.h);
    if (p.positioning === "ABSOLUTE") {
      node.x = p.x;
      node.y = p.y;
    } else if (p.cell) {
      const n = node as FrameNode;
      if (p.cell.colSpan > 1) n.gridColumnSpan = p.cell.colSpan;
      if (p.cell.rowSpan > 1) n.gridRowSpan = p.cell.rowSpan;
      if (p.w !== "FILL") n.gridChildHorizontalAlign = p.cell.h;
      if (p.h !== "FILL") n.gridChildVerticalAlign = p.cell.v;
    }
    if (layout.maxWidth && "maxWidth" in node) node.maxWidth = layout.maxWidth;
    if (layout.minHeight && "minHeight" in node) node.minHeight = layout.minHeight;
    if (layout.rotation && "rotation" in node) node.rotation = layout.rotation;
  }

  async function frameNode(el: FrameEl, layout: Layout, path: number[], scope: Scope) {
    const asComponent = el === scope.root && scope.component;
    const f = asComponent ? figma.createComponent() : figma.createFrame();
    f.name = nameOf(el);
    f.resize(Math.max(el.box[2], 0.01), Math.max(el.box[3], 0.01));
    await applyBox(f, el);
    f.clipsContent = /hidden|clip/.test(el.style.overflow);
    const container = layout.container!;
    applyContainer(f, container);
    // Children may FILL, which a hugging parent would refuse. The caller sets the final sizing.
    size(f, el, "FIXED", "FIXED");
    const self: Parent = { el, container, w: layout.place.w, h: layout.place.h };
    for (const [i, c] of el.children.entries()) {
      const child = await build(c, self, [...path, i], scope);
      const cell = child.layout.place.positioning === "AUTO" ? child.layout.place.cell : undefined;
      if (cell) f.appendChildAt(child.node, cell.row, cell.col);
      else f.appendChild(child.node);
      place(child.node, c, child.layout);
    }
    // Only absolute children can move in the layer list without reflowing their siblings.
    const nodes = [...f.children];
    const order = el.children.map((_, i) => i).filter((i) => !isAbsolute(el.children[i]));
    const above = (a: number, b: number) => paintOrder(el.children[a]) > paintOrder(el.children[b]) || (paintOrder(el.children[a]) === paintOrder(el.children[b]) && a > b);
    for (const i of el.children.map((_, i) => i).filter((i) => isAbsolute(el.children[i]))) {
      let at = order.length;
      while (at > 0 && above(order[at - 1], i)) at--;
      order.splice(at, 0, i);
    }
    order.forEach((i, at) => f.insertChild(at, nodes[i]));
    return f;
  }

  /** The elements a layer stands for, so content that reached none is reported. */
  const reached = new Set<El>();

  async function build(el: El, parent: Parent | undefined, path: number[], scope: Scope): Promise<{ node: SceneNode; layout: Layout }> {
    reached.add(el);
    const layout = layoutOf(el, parent);
    const assigned = el === scope.root ? undefined : assignments.get(el);
    const node = assigned ? await instanceNode(el, assigned, parent, path, scope)
      : el.kind === "text" ? await textNode(el, parent?.el, scope)
      : el.kind === "svg" ? iconNode(el)
      : el.kind === "image" ? await imageNode(el)
      : await frameNode(el, layout, path, scope);
    scope.paths.set(node.id, path);
    return { node, layout };
  }

  // ---------- Components ----------

  const built = new Map<ComponentRule, Promise<BuiltRule>>();
  const ensureRule = (rule: ComponentRule) => {
    if (!built.has(rule)) built.set(rule, buildRule(rule));
    return built.get(rule)!;
  };
  const variantOf = async (a: Assigned) => (await ensureRule(a.rule)).variants.get(a.value)!;
  /** Occurrences built as plain frames, each with what kept it from being an instance. */
  const fallbacks: { rule: string; reason: string }[] = [];
  /** Placeholders in a rule's `text` that name no text layer of its component. */
  const unknownTextProperties: string[] = [];

  async function buildMain(el: El, scope: Scope): Promise<ComponentNode> {
    const layout = layoutOf(el);
    if (el.kind === "frame") {
      const comp = (await frameNode(el, layout, [], scope)) as ComponentNode;
      size(comp, el, layout.place.w, layout.place.h);
      return comp;
    }
    const comp = figma.createComponent();
    comp.layoutMode = "VERTICAL";
    comp.fills = [];
    const child = await build(el, undefined, [], scope);
    comp.appendChild(child.node);
    place(child.node, el, child.layout);
    comp.layoutSizingHorizontal = comp.layoutSizingVertical = "HUG";
    return comp;
  }

  /** Click-to-navigate reactions on the section mains, so every instance carries them, and a flow that starts at the first screen. */
  async function linkScreens(links: Record<string, string>, pages: FrameNode[]) {
    const screenByName = new Map(pages.map((p) => [p.name, p]));
    for (const rule of sectionRules) {
      const v = resolved.get(rule)?.variants.get("");
      if (!v) continue;
      for (const [id, path] of v.paths) {
        const dest = at(v.el, path).cls.map((c) => screenByName.get(links[c])).find(Boolean);
        if (!dest) continue;
        const node = await figma.getNodeByIdAsync(id);
        if (!node || !("setReactionsAsync" in node)) continue;
        const navigate: Action = { type: "NODE", destinationId: dest.id, navigation: "NAVIGATE",
          transition: { type: "DISSOLVE", easing: { type: "EASE_OUT" }, duration: 0.2 }, resetScrollPosition: true };
        await node.setReactionsAsync([{ trigger: { type: "ON_CLICK" }, actions: [navigate] }]);
      }
    }
    figma.currentPage.flowStartingPoints = [{ nodeId: pages[0].id, name: spec.name }];
    // A rerun removes only the flows it finds tagged so, and leaves a person's flows alone.
    write(pages[0], "flow", spec.name);
  }

  async function buildRule(rule: ComponentRule): Promise<BuiltRule> {
    const library = libraryRules.includes(rule);
    const variants = new Map<string, Variant>();
    for (const [value, el] of rules.mains.get(rule)!) {
      const paths = new Map<string, number[]>();
      const comp = tag(await buildMain(el, { root: el, component: true, library, paths }));
      comp.name = rule.variant ? `${rule.variant.property}=${value}` : rule.name;
      variants.set(value, { comp, el, paths });
    }
    const comps = [...variants.values()].map((v) => v.comp);
    const node = rule.variant ? tag(kit.variantSet(rule.name, comps, rule.description ?? "")) : comps[0];
    if (!rule.variant && rule.description) node.description = rule.description;
    if (library) exposeProperties(rule, node, comps);
    return { node, variants };
  }

  /**
   * TEXT properties for text layers and INSTANCE_SWAP for icons, named by layer and shared across variants.
   * A shared INSTANCE_SWAP property shows one icon in every variant, so an icon layer whose icon differs between variants stays unbound.
   */
  function exposeProperties(rule: ComponentRule, owner: ComponentNode | ComponentSetNode, comps: ComponentNode[]) {
    const text = rule.text ?? {};
    const keys = new Map<string, string>();
    const preferredValues = [...iconComps.values()].map((c) => ({ type: "COMPONENT" as const, key: c.key }));
    const layers = comps.flatMap((comp) => {
      const out: { n: SceneNode; name: string; id: string }[] = [];
      const seen = new Map<string, number>();
      const visit = (n: SceneNode) => {
        if (n.type === "TEXT" || iconOf.has(n.id)) {
          const count = (seen.get(n.name) ?? 0) + 1;
          seen.set(n.name, count);
          const name = count > 1 ? `${n.name} ${count}` : n.name;
          out.push({ n, name, id: `${n.type}:${name}` });
        }
        if (n.type !== "INSTANCE" && "children" in n) n.children.forEach(visit);
      };
      comp.children.forEach(visit);
      return out;
    });
    const iconsAt = new Map<string, Set<string>>();
    for (const { n, id } of layers) {
      const icon = iconOf.get(n.id);
      if (icon) iconsAt.set(id, (iconsAt.get(id) ?? new Set()).add(icon.id));
    }
    for (const { n, name, id } of layers) {
      if (n.type === "TEXT") {
        // Setting a TEXT property rewrites the whole layer in one style, so a mixed-style layer keeps its ranges unbound.
        if (n.getStyledTextSegments(["fills", "textStyleId", "textDecoration"]).length > 1) continue;
        const key = keys.get(id) ?? owner.addComponentProperty(name, "TEXT", text[name] ?? n.characters);
        n.componentPropertyReferences = { characters: key };
        keys.set(id, key);
      } else if (iconsAt.get(id)!.size === 1) {
        const key = keys.get(id) ?? owner.addComponentProperty(name, "INSTANCE_SWAP", iconOf.get(n.id)!.id, { preferredValues });
        n.componentPropertyReferences = { mainComponent: key };
        keys.set(id, key);
      }
    }
    const textLayers = new Set(layers.filter((l) => l.n.type === "TEXT").map((l) => l.name));
    for (const name of Object.keys(text)) {
      if (!textLayers.has(name)) unknownTextProperties.push(`${rule.name} has no text layer "${name}". Its text layers: ${[...textLayers].join(", ")}`);
    }
  }

  async function instanceNode(el: El, a: Assigned, parent: Parent | undefined, path: number[], scope: Scope): Promise<SceneNode> {
    const v = await variantOf(a);
    const gap = reuseGap(v.el, el, rules);
    if (gap) {
      fallbacks.push({ rule: `${a.rule.name} ${a.value}`.trim(), reason: gap });
      return (await build(el, parent, path, { ...scope, root: el, component: false })).node;
    }
    const inst = v.comp.createInstance();
    reached.add(el);
    await override(inst, v.el, el, v.paths);
    return inst;
  }

  /** Walks an instance in parallel with the occurrence it stands for and overrides what differs from the main's own occurrence. */
  async function override(inst: InstanceNode, shown: El, want: El, paths: Map<string, number[]>) {
    // A frame main is the instance itself. Other mains wrap their element, which the walk below reaches at path [].
    if (shown.kind === "frame") await restyle(inst, shown, want);
    const visit = async (n: SceneNode): Promise<void> => {
      const path = paths.get(mainIdOf(n.id));
      if (path) await diff(inst, n, at(shown, path), at(want, path));
      if (n.type !== "INSTANCE" && "children" in n) for (const c of n.children) await visit(c);
    };
    for (const c of inst.children) await visit(c);
  }

  async function diff(owner: InstanceNode, n: SceneNode, s: El, w: El) {
    reached.add(w);
    if (n.type === "TEXT" && s.kind === "text" && w.kind === "text") {
      const key = n.componentPropertyReferences?.characters;
      // Against the node, not the main's occurrence: a shared TEXT property gives every variant the first variant's text.
      if (n.characters !== textOf(w)) {
        if (key) owner.setProperties({ [key]: textOf(w) });
        else n.characters = textOf(w);
      }
      if (s.runs.map(runKey).join() !== w.runs.map(runKey).join() || varsKey(s) !== varsKey(w)) await styleRuns(n, w);
      if (s.style.textAlign !== w.style.textAlign) n.textAlignHorizontal = TEXT_ALIGN[w.style.textAlign] ?? "LEFT";
      return;
    }
    if (s === w) return;
    if (n.type === "INSTANCE" && s.kind === "svg" && w.kind === "svg") {
      const comp = iconComps.get(iconKey(w))!;
      // Against the node, for the same reason as text: a shared INSTANCE_SWAP property resets every variant's icon.
      const swap = (await n.getMainComponentAsync())?.id !== comp.id;
      if (swap) {
        const key = n.componentPropertyReferences?.mainComponent;
        if (key) owner.setProperties({ [key]: comp.id });
        else n.swapComponent(comp);
      }
      if (swap || svgColor(s) !== svgColor(w) || strokeWidth(s) !== strokeWidth(w) || varsKey(s) !== varsKey(w)) tintIcon(n, w);
      return;
    }
    const nested = assignments.get(w);
    if (n.type === "INSTANCE" && nested) {
      const v = await variantOf(nested);
      if (assignments.get(s)?.value !== nested.value) {
        n.swapComponent(v.comp);
        await override(n, v.el, w, v.paths);
      } else await override(n, s, w, v.paths);
      return;
    }
    if (n.type === "FRAME" || n.type === "RECTANGLE") await restyle(n, s, w);
  }

  async function restyle(n: FrameNode | RectangleNode | InstanceNode, s: El, w: El) {
    if (boxKey(s) !== boxKey(w)) await applyBox(n, w);
    if (n.type !== "RECTANGLE" && s.style.overflow !== w.style.overflow) n.clipsContent = /hidden|clip/.test(w.style.overflow);
  }

  // ---------- Page ----------

  const sectionEls: { el: El; rule: ComponentRule }[] = [];
  walk(root, (el) => {
    const a = assignments.get(el);
    if (a && sectionRules.includes(a.rule)) sectionEls.push({ el, rule: a.rule });
  });
  const resolved = new Map<ComponentRule, BuiltRule>();
  for (const rule of [...libraryRules, ...sectionRules]) resolved.set(rule, await ensureRule(rule));

  let background: Paint[] = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }];
  walk(root, (el) => {
    const bg = el.box[2] >= spec.snapshot.viewport[0] && el.box[3] >= spec.snapshot.viewport[1] - 1 && solidOf(el.style.bg, el);
    if (bg) background = [bg];
  });
  const frameOf = async (name: string, els: typeof sectionEls, width: number) => {
    const page = tag(figma.createFrame());
    page.name = name;
    page.layoutMode = "VERTICAL";
    page.fills = background;
    page.resize(width, spec.snapshot.viewport[1]);
    for (const { el } of els) {
      const node = (await instanceNode(el, assignments.get(el)!, undefined, [], { root: el, component: false, library: false, paths: new Map() })) as FrameNode | InstanceNode;
      write(node, "box", JSON.stringify(el.box));
      page.appendChild(node);
      node.layoutSizingHorizontal = "FILL";
    }
    page.layoutSizingHorizontal = "FIXED";
    page.layoutSizingVertical = "HUG";
    if (spec.grid) {
      page.layoutGrids = [{ pattern: "COLUMNS", alignment: "STRETCH", count: spec.grid.count, gutterSize: spec.grid.gutter, offset: spec.grid.margin,
        visible: true, color: { r: 1, g: 0, b: 0, a: 0.06 } }];
    }
    return page;
  };
  const pages: FrameNode[] = [];
  if (!spec.screens) pages.push(await frameOf("Landing Page", sectionEls, spec.snapshot.viewport[0]));
  else for (const s of sectionEls) pages.push(await frameOf(s.rule.name.slice("Section/".length), [s], s.el.box[2]));

  // ---------- Placement ----------

  const covers = (a: El, b: El) => a.box[0] <= b.box[0] && a.box[1] <= b.box[1] && a.box[0] + a.box[2] >= b.box[0] + b.box[2] && a.box[1] + a.box[3] >= b.box[1] + b.box[3];
  /** The paint an element is painted over: the nearest opaque paint among its ancestors and the absolute layers stacked under it. */
  function backdropOf(el: El): SolidPaint | undefined {
    for (let child = el, a = parentOf.get(el); a; child = a, a = parentOf.get(a)) {
      const under = a.children.slice(0, a.children.indexOf(child)).filter((c) => isAbsolute(c) && covers(c, el));
      for (const layer of [...under.reverse(), a]) {
        const fills = fillsOf(layer);
        const top = fills[fills.length - 1];
        if (top?.type === "SOLID" && (top.opacity ?? 1) >= 0.5) return top;
        if (top?.type === "GRADIENT_LINEAR" && top.gradientStops[0].color.a >= 0.5) {
          const { r, g, b } = top.gradientStops[0].color;
          return { type: "SOLID", color: { r, g, b } };
        }
      }
    }
  }
  const luminance = (c: RGB) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

  let x = Math.max(0, ...others.map((n) => n.x + n.width)) + 400;
  // A Make embed is the source of its own rebuild, so the rebuild takes its place. Any other page lands beside what the file holds.
  // The plugin typings do not list the embed's node type.
  const replace = spec.replace ?? spec.snapshot.url.includes(".figma.site");
  const source = kept || !replace ? undefined : others.find((n) => (n.type as string) === "CODE_INSTANCE" && n.id === spec.snapshot.embed);
  if (replace && !kept && !source) {
    warnings.add("The rebuild was to take the place of the Figma Make embed it was captured from, but the capture names no embed on this page, so it lands beside the page's content and hides nothing.");
  }
  const anchor = kept ?? (source && { x: source.x, y: source.y });
  const y = anchor?.y ?? 0;
  const PAD = 80;
  const wrap = (name: string, fill: (s: SectionNode) => void, at?: Vector) => {
    const s = tag(figma.createSection());
    s.name = name;
    fill(s);
    const kids = s.children;
    for (const k of kids) {
      k.x += PAD;
      k.y += PAD;
    }
    s.resizeWithoutConstraints(Math.max(...kids.map((k) => k.x + k.width)) + PAD, Math.max(...kids.map((k) => k.y + k.height)) + PAD);
    if (at) {
      s.x = at.x - PAD;
      s.y = at.y - PAD;
    } else {
      s.x = x;
      s.y = y - PAD;
      x += s.width + 200;
    }
    return s;
  };
  // The rebuilt page takes the source's place; the source stays in the file, hidden, so it can be compared or restored.
  // Screens named "Flow/Screen" share a row per flow, the way a designer lays out a file.
  const flowOf = (name: string) => name.slice(0, Math.max(0, name.lastIndexOf("/")));
  const flows = [...new Set(pages.map((p) => flowOf(p.name)))].map((flow) => pages.filter((p) => flowOf(p.name) === flow));
  const landing = wrap(spec.screens ? "Screens" : "Landing Page", (s) => {
    let top = 0;
    for (const row of flows) {
      let left = 0;
      for (const page of row) {
        s.appendChild(page);
        page.x = left;
        page.y = top;
        left += page.width + 120;
      }
      top += Math.max(...row.map((p) => p.height)) + 240;
    }
  }, anchor);
  if (anchor) write(landing, "anchor", JSON.stringify(anchor));
  const sections = wrap("Sections", (s) => {
    let top = 0;
    for (const rule of new Set(sectionEls.map((s) => s.rule))) {
      const node = resolved.get(rule)!.node;
      s.appendChild(node);
      node.y = top;
      top += node.height + 120;
    }
  });
  const components = wrap("Components", (s) => {
    layoutComponentsPage(s, {
      [ICONS_GROUP]: Object.values(iconSet),
      ...Object.fromEntries(libraryRules.map((r) => [r.name, [resolved.get(r)!.node]])),
    });
    // A group whose mains mostly came from dark backdrops is shown on the darkest of them, so light-on-dark components stay legible.
    for (const group of s.children as SectionNode[]) {
      const rule = libraryRules.find((r) => r.name === group.name);
      if (!rule) continue;
      const backdrops = [...resolved.get(rule)!.variants.values()].map((v) => backdropOf(v.el));
      const dark = backdrops.filter((p): p is SolidPaint => !!p && luminance(p.color) < 0.4).sort((a, b) => luminance(a.color) - luminance(b.color));
      if (dark.length * 2 > backdrops.length) group.fills = [{ ...dark[0], opacity: 1 }];
    }
  });
  if (spec.links) await linkScreens(spec.links, pages);

  const ours = [landing, sections, components];
  const all = ours.flatMap((s) => s.findAll(() => true));
  const insideInstance = (n: BaseNode) => {
    for (let p = n.parent; p; p = p.parent) if (p.type === "INSTANCE") return true;
    return false;
  };
  const dropped = droppedContent(root, reached);
  for (const [key, { among, at }] of guesses) {
    const [hex, token] = key.split(" ");
    warnings.add(`${at.size} element${at.size > 1 ? "s paint" : " paints"} ${hex}, which the page names ${among.join(", ")}, and the capture did not record which token ` +
      `${at.size > 1 ? "they use" : "it uses"}, so ${at.size > 1 ? "they bind" : "it binds"} to ${token} by value: ${[...at].slice(0, 5).join(", ")}${at.size > 5 ? ", …" : ""}. ` +
      "Set the color with var(--token) in the page and capture it again.");
  }
  const summary = {
    variables: kit.variableCount,
    textStyles: kit.textStyleCount,
    effectStyles: Object.keys(kit.elevation).length,
    components: all.filter((n) => n.type === "COMPONENT").length,
    componentSets: all.filter((n) => n.type === "COMPONENT_SET").length,
    instances: all.filter((n) => n.type === "INSTANCE" && !insideInstance(n)).length,
    fallbacks: fallbacks.length,
    fallbackRules: [...new Set(fallbacks.map((f) => f.rule))],
    fallbackReasons: [...new Set(fallbacks.map((f) => `${f.rule}: ${f.reason}`))],
    unknownTextProperties,
    /** Blocks of the source no section holds. Any fails the run. */
    dropped: dropped.sections,
    /** Text and images lost inside a block the build drew. Any fails the run. */
    lost: dropped.elements,
    warnings: [...warnings, ...dropped.sections, ...dropped.elements],
  };
  return { summary, source };
}

/** What `d2f run` puts in the tab before it evaluates a bundle: how to run, and the run each importDesign call would start. */
type Slot = Omit<Options, "hook"> & { calls: (() => ReturnType<typeof run>)[] };

/**
 * Entry point for an import bundle. Under `d2f run`, it queues the run in the slot the CLI made for this invocation, and the CLI starts
 * it once the spec has called importDesign exactly once. In the console or a plugin, it runs at once and is exposed as `designToFigma`.
 */
export function importDesign(spec: ImportSpec) {
  // `bun run e2e` sets d2fHook before a run.
  const holder = globalThis as { d2fImport?: Slot; d2fHook?: Hook };
  const slot = holder.d2fImport;
  if (slot) {
    slot.calls.push(() => {
      const hook = holder.d2fHook;
      delete holder.d2fHook;
      return run(spec, { force: slot.force, page: slot.page, hook });
    });
    return;
  }
  const result = run(spec, { force: false });
  if (typeof IS_PLUGIN !== "undefined" && IS_PLUGIN) {
    result.then((r) => figma.closePlugin(r.message), (e: Error) => figma.closePlugin(`Failed: ${e.message}`));
  }
  Object.assign(globalThis, { designToFigma: result });
}
