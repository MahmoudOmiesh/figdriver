import type { Audit, AuditReport } from "./result";

export class Problem extends Error {}

/** How many of a command's mutually exclusive flags were passed. */
export const chosen = (...on: boolean[]) => on.filter(Boolean).length;

export const maxMismatchOf = (flags: { "max-mismatch"?: string }) =>
  flags["max-mismatch"] === undefined ? undefined : Number(flags["max-mismatch"]);

/** A design named but absent from the file is an error, so an empty audit never reads as a clean one. */
export function auditReport(audit: Audit, design: string | null, found = audit.owners.length > 0): AuditReport {
  if (design && !audit.owners.length)
    throw new Problem(
      `The open file holds no output of the design "${design}", so there is nothing to audit. Build it first: figdriver import run <dir>`,
    );

  return {
    ...audit,
    found,
    clean: Object.values(audit.problems).every((paths) => !paths.length),
  };
}

export const slug = (name: string) =>
  name
    .replace(/[^\w]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

/** A file path per screen, no two alike: screens whose names slug alike add their node id, and a name already taken gets a number. */
export function screenFiles(dir: string, screens: { name: string; id: string }[], ext = "png") {
  const bases = screens.map((s) => slug(s.name) || "screen");
  const taken = new Set<string>();

  return screens.map((s, i) => {
    const raw = bases[i] ?? "screen";
    const base = bases.indexOf(raw) !== bases.lastIndexOf(raw) ? `${raw}-${slug(s.id)}` : raw;
    let name = base;

    for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
    taken.add(name);

    return `${dir}/${name}.${ext}`;
  });
}
