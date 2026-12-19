import type { EditAction, EditChange } from "./protocol";
import { textSpan } from "./snapshot";

export function textEdit(text: string, action: Extract<EditAction, { kind: "text" }>) {
  const { expect, replace, value } = action;

  if (expect !== undefined && text !== expect) throw new Error("Text has changed. Inspect the layer before retrying.");

  if (replace === undefined) return value;

  if (!replace) throw new Error("--replace needs nonempty text.");
  const [start, end] = textSpan(text, { replace });

  if (text.indexOf(replace, start + 1) !== -1) throw new Error("More than one match. Pass a longer --replace string.");

  const result = text.slice(0, start) + value + text.slice(end);

  if (expect === undefined && result.includes(replace))
    throw new Error("The edited label would still match --replace. Pass --expect with the full current text.");

  return result;
}

type Property = { type: string; value: string | boolean; boundVariables?: object };

export function propertyEdits(properties: Record<string, Property>, assignments: [string, string][]): EditChange[] {
  const keys = Object.keys(properties);
  const seen = new Set<string>();
  const changes: EditChange[] = [];

  for (const [name, value] of assignments) {
    const matches = keys.includes(name) ? [name] : keys.filter((key) => key.replace(/#\d+:\d+$/, "") === name);

    if (matches.length !== 1)
      throw new Error(
        `${matches.length ? "Ambiguous" : "Unknown"} property "${name}". Use an exact key: ${(matches.length ? matches : keys).join(", ") || "(none)"}.`,
      );
    const field = matches[0];

    if (seen.has(field)) throw new Error(`Set ${field} only once.`);
    seen.add(field);
    const prop = properties[field];

    if (prop.boundVariables && Object.keys(prop.boundVariables).length)
      throw new Error(`${field} is variable-bound. Edit the variable instead.`);

    if (prop.type !== "TEXT" && prop.type !== "BOOLEAN" && prop.type !== "VARIANT")
      throw new Error(`Use eval for ${prop.type} property ${field}.`);

    if (prop.type === "BOOLEAN" && value !== "true" && value !== "false")
      throw new Error(`${field} needs true or false.`);
    const after = prop.type === "BOOLEAN" ? value === "true" : value;

    if (prop.value !== after) changes.push({ field, before: prop.value, after });
  }

  return changes;
}
