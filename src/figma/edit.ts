import { hexOf, rgb } from "../core/css";
import { propertyEdits, textEdit } from "../core/edit";
import type { EditAction, EditChange, EditedLayer, NodeTarget } from "../core/protocol";
import { fd } from "./helpers";
import { hasAncestor } from "./owned";
import { pageOf, resolveTarget } from "./read";

async function setProperties(instance: InstanceNode, assignments: [string, string][], dryRun: boolean) {
  const props = instance.componentProperties;
  const changes = propertyEdits(props, assignments);

  const variants = changes.filter((c) => props[c.field].type === "VARIANT");

  if (variants.length) {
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
  }

  if (!dryRun && changes.length) {
    const actual = await fd.setProps(instance, Object.fromEntries(changes.map((c) => [c.field, c.after])));

    for (const change of changes)
      if (actual[change.field] !== change.after)
        throw new Error(
          `Figma did not retain ${change.field}. Inspect ${instance.id} for partial changes before retrying.`,
        );
  }

  return changes;
}

function editFill(node: SceneNode, color: string, dryRun: boolean): EditChange[] {
  if (!("fills" in node) || node.fills === figma.mixed || node.fills.length !== 1 || node.fills[0].type !== "SOLID")
    throw new Error("Expected one solid fill. Use eval for mixed, gradient or multiple fills.");
  const paint = node.fills[0];

  if (node.fillStyleId || paint.boundVariables?.color || node.boundVariables?.fills?.length)
    throw new Error("Fill uses a style or variable. Edit the style or variable to preserve the binding.");
  const before = hexOf(paint.color);

  if (before === color) return [];

  if (!dryRun) node.fills = [{ ...paint, color: rgb(color) }];

  return [{ field: "fill", before, after: color }];
}

function textOwner(node: TextNode, key: string, scope?: string) {
  let owner = node.parent;

  while (owner && owner.type !== "INSTANCE" && owner.type !== "COMPONENT") owner = owner.parent;

  if (
    owner?.type !== "INSTANCE" ||
    owner.componentProperties[key]?.type !== "TEXT" ||
    owner.componentProperties[key].value !== node.characters
  )
    throw new Error("Cannot safely resolve the bound text property. Inspect its instance and use edit props.");

  if (scope && !hasAncestor(owner, (n) => n.id === scope))
    throw new Error(`Bound property belongs to ${owner.id} outside --under. Inspect the instance before editing.`);

  return owner;
}

export async function edit(target: NodeTarget, action: EditAction, dryRun: boolean): Promise<EditedLayer> {
  const { roots } = await resolveTarget(target);

  if (roots.length !== 1) throw new Error("Select exactly one layer.");
  let node = roots[0];

  if (action.kind === "text" && action.under) {
    if (node.type === "DOCUMENT") throw new Error("Choose a frame or page for --under.");
    const matches = await fd.find(node, (n) => n.type === "TEXT" && n.characters === action.expect);

    if (matches.length !== 1)
      throw new Error(
        `Found ${matches.length} exact matches under ${node.id}. Use find --under ${node.id} --type TEXT and pass --node for one label.`,
      );
    node = matches[0];
  }

  if (node.type === "PAGE" || node.type === "DOCUMENT") throw new Error("Select exactly one layer.");

  if (hasAncestor(node, (n) => "locked" in n && n.locked))
    throw new Error(`Layer ${node.id} or an ancestor is locked.`);
  const page = pageOf(node);
  const result = { page: { id: page.id, name: page.name }, node: node.id, target: node.id };

  if (action.kind === "fill") return { ...result, changes: editFill(node, action.color, dryRun) };

  if (action.kind === "props") {
    if (node.type !== "INSTANCE")
      throw new Error(`Expected an instance, got ${node.type}. Find instances with find --component.`);

    return { ...result, changes: await setProperties(node, action.assignments, dryRun) };
  }

  if (node.type !== "TEXT") throw new Error(`Expected a text layer, got ${node.type}. Use edit props for instances.`);

  if (node.boundVariables?.characters) throw new Error("Text is variable-bound. Edit the variable instead.");
  const before = node.characters;
  const after = textEdit(before, action);

  const key = node.componentPropertyReferences?.characters;

  if (key) {
    const owner = textOwner(node, key, action.under ? roots[0].id : undefined);
    const changes = await setProperties(owner, [[key, after]], dryRun);

    return { ...result, target: owner.id, changes };
  }

  if (before === after) return { ...result, changes: [] };

  if (!dryRun) {
    const actual = await fd.replaceText(node, action.value, { replace: action.replace });

    if (actual !== after) throw new Error(`Text changed during the edit. Inspect ${node.id} before retrying.`);
  }

  return { ...result, changes: [{ field: "text", before, after }] };
}
