import { SNAPSHOT_OPTIONS } from "../core/inspect";
import { hexOf, rgb } from "../core/css";
import { propertyEdits, textEdit } from "../core/edit";
import type { EditAction, EditFailure, EditOptions, EditReport, EditedLayer, NodeTarget } from "../core/protocol";
import { messageOf, textSpan } from "../core/snapshot";
import { loadTextFonts, replaceLoadedText } from "./helpers";
import { hasAncestor, nodePathOf, Refusal } from "./owned";
import { layers, pageOf, resolveTarget } from "./read";

type Plan = {
  edit: EditedLayer;
  target: SceneNode;
  prepare?: () => Promise<void>;
  apply: () => void;
};

function properties(
  instance: InstanceNode,
  assignments: [string, string][],
  result: EditedLayer,
  verify: boolean,
): Plan {
  const props = instance.componentProperties;
  const changes = propertyEdits(props, assignments);
  const variants = changes.filter((c) => props[c.field].type === "VARIANT");

  if (verify && variants.length)
    throw new Error(
      "Cannot verify a variant switch. Preview it with --dry-run and use snapshot and diff to review the new component.",
    );

  return {
    edit: { ...result, target: instance.id, changes },
    target: instance,
    prepare: !variants.length
      ? undefined
      : async () => {
          const main = await instance.getMainComponentAsync();
          const set = main?.parent;
          const values = { ...instance.variantProperties };

          for (const { field, after } of variants) values[field] = String(after);
          const entries = Object.entries(values);

          if (
            set?.type !== "COMPONENT_SET" ||
            !set.children.some(
              (child) => child.type === "COMPONENT" && entries.every(([k, v]) => child.variantProperties?.[k] === v),
            )
          )
            throw new Error("No variant has those values. Inspect the component set for valid combinations.");
        },
    apply() {
      instance.setProperties(Object.fromEntries(changes.map((c) => [c.field, c.after])));
      const actual = instance.componentProperties;

      for (const change of changes)
        if (actual[change.field]?.value !== change.after)
          throw new Error(
            `Figma did not retain ${change.field}. Inspect ${instance.id} for partial changes before retrying.`,
          );
    },
  };
}

type TextAction = Extract<EditAction, { kind: "text" }>;

const resultOf = (action: TextAction) => (action.expect === undefined ? action.value : textEdit(action.expect, action));

function plansFor(root: BaseNode, actions: EditAction[], verify: boolean) {
  const labels = new Map<string, TextNode[]>();

  for (const action of actions)
    if (action.kind === "text" && action.under) {
      labels.set(action.expect, []);
      labels.set(resultOf(action), []);
    }

  if (labels.size) {
    const texts =
      root.type === "TEXT"
        ? [root]
        : "findAllWithCriteria" in root
          ? root.findAllWithCriteria({ types: ["TEXT"] })
          : [];

    for (const node of texts) labels.get(node.characters)?.push(node);
  }

  return actions.map((action, index) => {
    if (action.kind !== "text" || !action.under) return plan(root, action, verify);
    const pending = labels.get(action.expect) ?? [];
    const done = labels.get(resultOf(action)) ?? [];
    const matches = pending.length || done.length !== 1 ? pending : done;

    if (matches.length !== 1) {
      const next = `figdriver find --under '${root.id}' --type TEXT`;
      const prefix = actions.length > 1 ? `Edit ${index + 1}: ` : "";
      throw new Refusal(
        `${prefix}Found ${matches.length} exact matches under ${root.id}. Use ${next} and pass --node for one label.`,
        matches.length ? "AMBIGUOUS_TARGET" : "TARGET_NOT_FOUND",
        matches.slice(0, 10).map((n) => ({ id: n.id, path: nodePathOf(n) })),
        next,
      );
    }

    return plan(matches[0], action, verify, root.id);
  });
}

function plan(node: BaseNode, action: EditAction, verify: boolean, scope?: string): Plan {
  if (node.type === "PAGE" || node.type === "DOCUMENT") throw new Error("Select exactly one layer.");

  if (hasAncestor(node, (n) => "locked" in n && n.locked))
    throw new Refusal(`Layer ${node.id} or an ancestor is locked.`, "LOCKED");
  const page = pageOf(node);
  const edit: EditedLayer = { page: { id: page.id, name: page.name }, node: node.id, target: node.id, changes: [] };

  if (action.kind === "fill") {
    if (!("fills" in node) || node.fills === figma.mixed || node.fills.length !== 1 || node.fills[0].type !== "SOLID")
      throw new Error("Expected one solid fill. Use eval for mixed, gradient or multiple fills.");
    const paint = node.fills[0];

    if (node.fillStyleId || paint.boundVariables?.color || node.boundVariables?.fills?.length)
      throw new Refusal(
        "Fill uses a style or variable. Edit the style or variable to preserve the binding.",
        "BOUND_VALUE",
      );
    const before = hexOf(paint.color);

    if (before !== action.color) edit.changes.push({ field: "fill", before, after: action.color });

    return {
      edit,
      target: node,
      apply() {
        node.fills = [{ ...paint, color: rgb(action.color) }];
      },
    };
  }

  if (action.kind === "props") {
    if (node.type !== "INSTANCE")
      throw new Error(`Expected an instance, got ${node.type}. Find instances with find --component.`);

    return properties(node, action.assignments, edit, verify);
  }

  if (node.type !== "TEXT") throw new Error(`Expected a text layer, got ${node.type}. Use edit props for instances.`);

  if (node.boundVariables?.characters)
    throw new Refusal("Text is variable-bound. Edit the variable instead.", "BOUND_VALUE");
  const before = node.characters;

  const done = action.expect !== undefined && before !== action.expect && before === resultOf(action);

  if (action.expect !== undefined && before !== action.expect && !done)
    throw new Refusal(
      `${node.id} reads ${JSON.stringify(before)}, not ${JSON.stringify(action.expect)}, so nothing changed. Someone may have edited it. Ask before overwriting.`,
      "STALE_VALUE",
      undefined,
      `figdriver inspect --node '${node.id}' --json`,
    );
  const after = done ? before : textEdit(before, action);

  const key = node.componentPropertyReferences?.characters;

  if (before !== after && before.length) {
    const [start, end] = textSpan(before, key ? {} : action);

    const segments = node.getStyledTextSegments(
      [
        "fontName",
        "fontSize",
        "textStyleId",
        "fills",
        "textDecoration",
        "hyperlink",
        "letterSpacing",
        "lineHeight",
        "textCase",
      ],
      start,
      end,
    );

    if (segments.length > 1)
      throw new Refusal(
        key
          ? "The bound property updates the entire label and would flatten mixed text styles."
          : "The replacement crosses text styles. Use --replace within a single style to preserve formatting.",
        "MIXED_TEXT",
        undefined,
        `figdriver inspect --node '${node.id}' --include text-runs --json`,
      );
  }

  if (key) {
    let owner = node.parent;

    while (owner && owner.type !== "INSTANCE" && owner.type !== "COMPONENT") owner = owner.parent;

    if (
      owner?.type !== "INSTANCE" ||
      owner.componentProperties[key]?.type !== "TEXT" ||
      owner.componentProperties[key].value !== before
    )
      throw new Error("Cannot safely resolve the bound text property. Inspect its instance and use edit props.");

    if (scope && !hasAncestor(owner, (n) => n.id === scope))
      throw new Error(`Bound property belongs to ${owner.id} outside --under. Inspect the instance before editing.`);

    return properties(owner, [[key, after]], edit, verify);
  }

  if (before !== after) edit.changes.push({ field: "text", before, after });

  return {
    edit,
    target: node,
    async prepare() {
      try {
        await loadTextFonts(node);
      } catch (e) {
        throw new Refusal(
          `Cannot load the fonts on ${node.id}. ${messageOf(e)}`,
          "FONT_UNAVAILABLE",
          undefined,
          `figdriver inspect --node '${node.id}' --include text-runs --json`,
        );
      }
    },
    apply() {
      if (replaceLoadedText(node, action.value, { replace: action.replace }) !== after)
        throw new Error(`Text changed during the edit. Inspect ${node.id} before retrying.`);
    },
  };
}

async function snapshot(page: string) {
  const {
    layers: [root],
  } = await layers({ kind: "page", page }, Number.MAX_SAFE_INTEGER, { ...SNAPSHOT_OPTIONS, autoRename: true });

  return root;
}

export async function edit(
  target: NodeTarget,
  actions: EditAction[],
  options: EditOptions,
): Promise<EditReport | EditFailure> {
  const completed: EditedLayer[] = [];
  let writing = false;
  let applied = false;

  try {
    const scoped = actions.some((a) => a.kind === "text" && a.under);
    const { roots } = await resolveTarget(target, scoped ? "scope" : "nodes");

    if (roots.length !== 1) throw new Error("Select exactly one layer.");
    const root = roots[0];

    if (root.type === "PAGE") await root.loadAsync();
    const plans = plansFor(root, actions, options.verify);
    const edits = plans.map((p) => p.edit);

    if (new Set(edits.map((e) => e.node)).size !== edits.length)
      throw new Error("Each batch edit must target a different label.");

    for (const p of plans) if (p.edit.changes.length) await p.prepare?.();

    if (options.dryRun) return { edits };
    const page = edits[0].page.id;
    const imageNode = actions[0].kind === "text" && actions[0].under ? root : plans[0].target;

    const png = async () => {
      if (imageNode.type === "PAGE" || !("exportAsync" in imageNode))
        throw new Error("Choose an exportable frame for --out.");

      return figma.base64Encode(await imageNode.exportAsync({ format: "PNG" }));
    };

    const beforeImage = options.images ? await png() : undefined;
    const before = options.verify ? await snapshot(page) : undefined;
    const ready = plansFor(root, actions, options.verify);

    if (JSON.stringify(ready.map((p) => p.edit)) !== JSON.stringify(edits))
      throw new Refusal("Targets changed while preparing the edit. Inspect the layers before retrying.", "STALE_VALUE");

    for (const p of ready) {
      if (p.edit.changes.length) {
        writing = true;
        p.apply();
        applied = true;
        writing = false;
      }

      completed.push(p.edit);
    }

    const snapshots = before ? { before, after: await snapshot(page) } : undefined;
    const images = beforeImage ? { node: imageNode.id, before: beforeImage, after: await png() } : undefined;

    return { edits, snapshots, images };
  } catch (e) {
    if (writing || applied)
      return {
        code: writing ? "WRITE_UNCERTAIN" : "OUTPUT_FAILED",
        error: messageOf(e) + " Changes may already be applied. Inspect the affected layers before retrying.",
        next: "figdriver doctor --json",
        applied: applied || null,
        completed,
      };

    if (e instanceof Refusal)
      return { error: e.message, code: e.code, applied: false, candidates: e.candidates, next: e.next };

    return { code: "EDIT_REFUSED", error: messageOf(e), applied: false };
  }
}
