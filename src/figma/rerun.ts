// A run in the file: reads what earlier runs of the spec name left, builds, then replaces their output or keeps the build as a draft.
import type { Audit, HookKey, Imported, ImportSummary } from "../core/protocol";
import { blockers, cleanup, decide, drafted, transact, why, type Outcome, type Step } from "../core/rerun";
import { migrate, partsOf, usesOf } from "./migrate";
import { ownedBy, ownedItems, outputOf, read, write } from "./owned";
import { auditOf, fingerprintOf } from "./review";

export type Hook = (key: HookKey, summary?: ImportSummary) => void | Promise<void>;

/** `page` names the page to build on when the file has no page of that name yet. */
export type Options = { force: boolean; page?: string; hook?: Hook };

/** Builds on the current page, beside `others`, at `kept` when an earlier run left its place. `source` is an embed it rebuilt. */
type Draw = (others: SceneNode[], kept?: Vector) => Promise<{ summary: ImportSummary; source?: SceneNode }>;

const NOTHING: ImportSummary = {
  variables: 0,
  textStyles: 0,
  effectStyles: 0,
  components: 0,
  componentSets: 0,
  instances: 0,
  fallbacks: 0,
  fallbackRules: [],
  fallbackReasons: [],
  unknownTextProperties: [],
  dropped: [],
  lost: [],
  warnings: [],
};

const NO_AUDIT: Audit = {
  frames: 0,
  texts: 0,
  instances: 0,
  problems: { framesWithoutAutoLayout: [], textsWithoutStyle: [], detachedInstances: [], rawPaintsOnTokenColors: [] },
  rawPaints: { translucentTokenColors: 0, offToken: 0, offTokenColors: [] },
};

// A file at its plan's page limit has no room for the build page.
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

/** Whether `roots` and `owner`'s variables and styles, leaving out the ids in `skip`, are as the run that built them left them. */
const unedited = async (roots: SceneNode[], owner: string, skip?: ReadonlySet<string>) =>
  read(roots[0], "fingerprint") === (await fingerprintOf(roots, owner, skip));

async function otherPageOf(owner: string, home?: PageNode) {
  for (const page of figma.root.children) {
    if (page === home) continue;
    await page.loadAsync();

    if (page.children.some(outputOf(owner))) return page.name;
  }
}

/** `owner`'s draft pages, each with whether it is as figwright built it, and whether layers elsewhere use what the unchanged ones hold. */
async function draftsOf(owner: string) {
  const drafts = [];

  for (const page of figma.root.children.filter(ownedBy(owner)))
    drafts.push({
      page,
      unchanged:
        page.children.every(outputOf(owner)) && (!page.children.length || (await unedited([...page.children], owner))),
    });
  const parts = await ownedItems(owner);
  const unchanged = drafts.flatMap((d) => (d.unchanged ? [d.page] : []));

  const used =
    unchanged.length > 0 && (await usesOf([...unchanged.flatMap((p) => p.children), ...parts], unchanged)).length > 0;

  return { drafts, parts, used };
}

/**
 * Builds on a page of its own, then replaces `name`'s previous output as `decide` allows, or keeps the build page as the draft. A new
 * destination page is the build page itself, so a run needs one free page. A replace removes the old output last and undoes its steps
 * when one throws, and any failure returns "failed" with what stayed changed, leaving no empty page.
 */
export async function run(name: string, { force, page, hook = () => {} }: Options, draw: Draw): Promise<Imported> {
  const draftName = drafted(name);
  const start = figma.currentPage;
  const home = page === undefined ? start : undefined;

  if (ownedBy(draftName)(start))
    throw new Error(
      `"${start.name}" holds a draft. Open the page with ${name}'s output, or another page, and run again.`,
    );
  const previous = await ownedItems(name, home);
  const anchored = previous.find((x) => read(x, "anchor"));
  const anchor: Vector | undefined = anchored && JSON.parse(read(anchored, "anchor"));
  const otherPage = await otherPageOf(name, home);
  const ids = new Set(previous.map((x) => x.id));
  // Earlier drafts go before the build page is made, so they make room for it.
  const earlier = await draftsOf(draftName);
  const { remove, letGo, removeParts } = cleanup(earlier.drafts, earlier.used);

  const committed: string[] = [];
  const warnings: string[] = [];
  const stageName = `${name} (figwright build in progress)`;
  let stage: PageNode | undefined;
  let built: Awaited<ReturnType<Draw>> | undefined;
  let audit: Audit | undefined;
  let output: SceneNode[] = [];
  let fresh: Awaited<ReturnType<typeof ownedItems>> = [];
  let landed = false;

  const pageRef = () =>
    home
      ? { name: home.name, id: home.id }
      : landed && stage
        ? { name: stage.name, id: stage.id }
        : { name: page!, id: null };

  const result = (outcome: Outcome, message: string | undefined, draft: PageNode | null): Imported => {
    const summary = built?.summary ?? NOTHING;
    const live = output.filter((n) => !n.removed);

    return {
      ...summary,
      warnings: [...warnings, ...summary.warnings],
      design: name,
      owner: draft ? draftName : name,
      outcome,
      committed,
      message,
      page: pageRef(),
      output: live.map((n) => n.id),
      draft: draft && { name: draft.name, id: draft.id },
      audit: { owners: live.length ? [draft ? draftName : name] : [], ...(audit ?? NO_AUDIT) },
    };
  };

  /** Makes the build page the draft, its build owned by the draft's name. */
  const toDraft = async (p: PageNode) => {
    p.name = draftName;
    write(p, "owner", draftName);

    for (const x of fresh) write(x, "owner", draftName);
    const fingerprint = await fingerprintOf(output, draftName);

    for (const n of output) write(n, "fingerprint", fingerprint);
  };

  try {
    if (remove.length) {
      for (const p of remove) p.remove();
      committed.push(`removed the earlier draft page "${draftName}"`);
    }

    if (removeParts) for (const x of earlier.parts) x.remove();
    else {
      for (const p of letGo) if (p.name === draftName) p.name = `${name} (edited draft)`;

      for (const x of [...letGo, ...letGo.flatMap((p) => p.children.filter(outputOf(draftName))), ...earlier.parts])
        write(x, "owner", "");
      committed.push(
        `let go of the earlier draft, kept as page "${name} (edited draft)", since someone edited it or uses its parts`,
      );

      if (earlier.used)
        warnings.push(
          `Layers, variables or styles elsewhere in the file use parts of the earlier draft, so it stays, as page "${name} (edited draft)", and is no longer figwright's.`,
        );
    }

    const build = (stage = addPage(stageName));
    await figma.setCurrentPageAsync(build);
    built = await draw(home?.children.filter((n) => !outputOf(name)(n)) ?? [], anchor);
    await figma.setCurrentPageAsync(start);
    const { summary, source } = built;

    fresh = (await ownedItems(name, build)).filter((x) => !ids.has(x.id));
    output = build.children.filter(outputOf(name));
    audit = await auditOf(output);
    // Checked after the build, so an edit made while it ran counts.
    await hook("check", summary);

    const clean =
      !summary.fallbacks &&
      !summary.unknownTextProperties.length &&
      !summary.dropped.length &&
      !summary.lost.length &&
      Object.values(audit.problems).every((p) => !p.length);

    const roots = home?.children.filter(outputOf(name)) ?? [];
    const edited = roots.length > 0 && !(await unedited(roots, name, new Set(fresh.map((x) => x.id))));
    const uses = previous.length ? await usesOf(previous, [build]) : [];
    const keys = async (items: typeof fresh) => (await partsOf(items)).map(([key]) => key);
    const observed = { otherPage, edited, ...blockers(uses, await keys(fresh), await keys(previous)), clean, force };
    const decided = decide(observed);

    if (decided !== "replace") {
      await toDraft(build);
      const message = why(decided, name, observed);
      figma.notify(message, { error: true });

      return result(decided, message, build);
    }

    const flows = build.flowStartingPoints;
    const homeFlows = home?.flowStartingPoints ?? [];
    const parts = ["component", "variable", "style"];

    const inPrevious = (n: BaseNode) => {
      for (let p: BaseNode | null = n; p; p = p.parent) if (ids.has(p.id)) return true;

      return false;
    };

    const steps: (Step | false | undefined)[] = [
      previous.length > 0 && {
        key: "migrate",
        done: "moved the layers, variables and styles that used the old output to the new one",
        run: () => migrate(previous, fresh, [build], parts, () => hook("moved")),
        undo: () => migrate(fresh, previous, [build], parts),
      },
      !home && {
        key: "place",
        done: `made the build page into page "${page}"`,
        run: () => {
          build.name = page!;
        },
        undo: () => {
          build.name = stageName;
        },
      },
      home && {
        key: "place",
        done: "placed the new output on the page",
        run: () => output.forEach((n) => home.appendChild(n)),
        undo: () => {
          output.forEach((n) => build.appendChild(n));
          build.flowStartingPoints = flows;
        },
      },
      // Prototype links reach only layers on their own page, so they move once the new screens are on it.
      home &&
        previous.length > 0 && {
          key: "links",
          done: "moved the prototype links and flows that led to the old screens to the new ones",
          run: () => migrate(previous, fresh, [build], ["screen"]),
          undo: () => migrate(fresh, previous, [build], ["screen"]),
        },
      home && {
        key: "flows",
        done: "merged its prototype flows into the page's",
        async run() {
          // Only the flows an earlier run made go: each starts at a screen of its output that carries the flow's name. A page holds one
          // flow per start, so at a screen where this run starts one, its own takes the place of a flow moved there.
          const kept = [];

          for (const f of home.flowStartingPoints) {
            const start = await figma.getNodeByIdAsync(f.nodeId);

            if (
              start &&
              !(inPrevious(start) && read(start, "flow") === f.name) &&
              !flows.some((g) => g.nodeId === f.nodeId)
            )
              kept.push(f);
          }

          home.flowStartingPoints = [...kept, ...flows];
        },
        undo: () => {
          home.flowStartingPoints = homeFlows;
        },
      },
      home &&
        source && {
          key: "hide",
          done: "hid the Figma Make embed it rebuilt",
          run: () => {
            source.visible = false;
          },
          undo: () => {
            source.visible = true;
          },
        },
    ];

    const replaced = await transact(
      steps.filter((s) => !!s),
      hook,
      async () => {
        // Fingerprinted before the old output goes, without the old variables and styles, so little that can fail is left after it goes.
        const fingerprint = await fingerprintOf(output, name, ids);

        for (const n of output) write(n, "fingerprint", fingerprint);
        await hook("remove");
      },
    );

    committed.push(...replaced.stayed);

    if ("error" in replaced) throw replaced.error;
    landed = true;

    for (const [i, x] of previous.entries()) {
      try {
        x.remove();
      } catch (e) {
        if (i)
          committed.push(`removed ${i} of the old output's ${previous.length} layers, variable collections and styles`);

        throw e;
      }
    }

    if (previous.length) committed.push("removed the old output");
    await hook("removed");

    if (home) build.remove();
    await figma.setCurrentPageAsync(home ?? build);
    figma.viewport.scrollAndZoomIntoView(output);
    figma.notify(`${name} imported: ${summary.components} components, ${summary.instances} instances`);

    return result("replace", undefined, null);
  } catch (e) {
    const failure = e instanceof Error ? e.message : String(e);

    /** Discards a build that never finished, drafts one that did until it lands, and removes a build page a replace emptied. */
    const recover = async () => {
      await figma.setCurrentPageAsync(landed && !home && stage ? stage : start);

      if (!stage || stage.removed) return null;

      if (!built) {
        for (const x of (await ownedItems(name, stage)).filter((x) => !ids.has(x.id))) x.remove();
        stage.remove();
      } else if (!landed && output.some((n) => n.parent === stage)) {
        await toDraft(stage);

        return stage;
      } else if (home && !stage.children.length) stage.remove();

      return null;
    };

    const draft = await recover().catch(() => null);

    const where = draft
      ? ` The new build is on page "${draftName}".`
      : landed
        ? ` The new output is on page "${pageRef().name}".`
        : "";

    const message =
      `${built ? `Replacing ${name}'s output` : `Building ${name}`} failed: ${failure}. ` +
      (committed.length
        ? `What stayed changed: ${committed.join("; ")}.`
        : "Every change was undone, so the file is as it was.") +
      where;

    figma.notify(message, { error: true });

    return result("failed", message, draft);
  }
}
