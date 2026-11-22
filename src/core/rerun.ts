// When a run may replace the output an earlier run of the same spec name built. Anything but "replace" leaves that
// output as it was and keeps the new build on a draft page.

export type Observed = {
  /** A page other than this one that holds output of the same name. Variables and styles are shared with it. */
  otherPage?: string;
  /** The output on this page no longer matches the fingerprint stored when it was built. */
  edited: boolean;
  /** Layers outside the output that use a component, variable or style of it the new build has no counterpart for. */
  inUse: string[];
  /** Layers outside the output that use a part whose name another part of the old or the new build shares, so its counterpart is unknown. */
  ambiguous: string[];
  /** The new build has no fallbacks, no unknown text placeholders, no lost content and no audit problems. */
  clean: boolean;
  force: boolean;
};

/** "failed" is a replace that threw part way, which `decide` never returns. */
export type Outcome = "replace" | "refuse-other-page" | "refuse-edited" | "refuse-in-use" | "keep-and-draft" | "failed";

export function decide({ otherPage, edited, inUse, ambiguous, clean, force }: Observed): Exclude<Outcome, "failed"> {
  if (otherPage && !force) return "refuse-other-page";
  if (edited && !force) return "refuse-edited";
  if (inUse.length && !force) return "refuse-in-use";
  return clean && !ambiguous.length ? "replace" : "keep-and-draft";
}

/**
 * A layer outside the output that uses one of its components, variables or styles. `key` names the counterpart a replacing build
 * must have to take the use over, such as `component:Button/Style=Primary`, and is null when the use cannot be moved at all.
 */
export type Use = { what: string; where: string; key: string | null };

/**
 * The uses a build cannot take over, one line each, from the keys of the new build's parts and of the old output's. `inUse` has no
 * counterpart or cannot move. `ambiguous` uses a part whose key two parts of either build share, so which part takes its place is unknown.
 */
export function blockers(uses: Use[], counterparts: string[], previous: string[]) {
  const count = (keys: string[]) => keys.reduce((n, k) => n.set(k, (n.get(k) ?? 0) + 1), new Map<string, number>());
  const fresh = count(counterparts), old = count(previous);
  const lines = (list: Use[]) => [...new Set(list.map((u) => `${u.where} uses ${u.what}`))];
  const movable = uses.filter((u) => u.key && fresh.has(u.key));
  return {
    inUse: lines(uses.filter((u) => !movable.includes(u))),
    ambiguous: lines(movable.filter((u) => fresh.get(u.key!)! > 1 || (old.get(u.key!) ?? 0) > 1)),
  };
}

/** The owner, design and page name of a build that did not replace `name`'s output. */
export const drafted = (name: string) => `${name} (d2f draft)`;

export function why(outcome: Exclude<Outcome, "replace" | "failed">, name: string, { otherPage, inUse, ambiguous }: Pick<Observed, "otherPage" | "inUse" | "ambiguous">) {
  const list = (lines: string[]) => `${lines.slice(0, 5).join("; ")}${lines.length > 5 ? `; and ${lines.length - 5} more` : ""}`;
  const kept = `The new build is on page "${drafted(name)}", and the next run of ${name} replaces it.`;
  const reason = {
    "refuse-other-page": `Page "${otherPage}" already holds ${name}'s output, and shares its variables and styles. Run on that page, or give the spec a new name. --force builds here anyway and replaces those variables and styles.`,
    "refuse-edited": `${name}'s output on this page changed since d2f built it. To keep those edits, give the spec a new name and run again. --force replaces it, edits included.`,
    "refuse-in-use": `Layers outside ${name}'s output use parts of it that the new build has nothing of the same name for: ${list(inUse)}. Restore those names in the spec, or move the layers off them. --force replaces it anyway, and those layers keep pointing at the removed parts.`,
    "keep-and-draft": ambiguous.length
      ? `Layers outside ${name}'s output use parts that share their name with another part of the old output or the new build, so d2f cannot tell which new part takes each one's place: ${list(ambiguous)}. ${name}'s previous output was left as it was. Give those parts names of their own, or move the layers off them, and run again.`
      : `The build has the problems listed above, so ${name}'s previous output was left as it was. Fix the spec and run again.`,
  }[outcome];
  return `${reason} ${kept}`;
}

/** FNV-1a, enough to tell whether output changed. */
export function hash(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

export type Path = (string | number)[];

/** Every variable alias inside `value`, with the path that leads to it. */
export function aliasesIn(value: unknown, path: Path = []): { path: Path; id: string }[] {
  if (!value || typeof value !== "object") return [];
  if ("type" in value && value.type === "VARIABLE_ALIAS" && "id" in value && typeof value.id === "string") return [{ path, id: value.id }];
  return Object.entries(value).flatMap(([key, v]) => aliasesIn(v, [...path, Array.isArray(value) ? Number(key) : key]));
}

const MOVABLE_ALIASES = [/^valuesByMode\/[^/]+$/, /^boundVariables\/\w+$/, /^paints\/\d+\/boundVariables\/color$/, /^(effects|layoutGrids)\/\d+\/boundVariables\/\w+$/];

/**
 * Whether an alias at `path`, inside a variable's `valuesByMode`, a text style's `boundVariables`, or a paint, effect or grid style's
 * own list, can be pointed at another variable.
 */
export const movableAlias = (path: Path) => MOVABLE_ALIASES.some((r) => r.test(path.join("/")));
