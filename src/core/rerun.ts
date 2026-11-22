// Whether a run replaces an earlier run's output, what becomes of its drafts, and how a replace takes its steps back.
import type { HookKey } from "./protocol";

export type Observed = {
  /** A page other than this one that holds output of the same name. Variables and styles are shared with it. */
  otherPage?: string;
  /** The output on this page no longer matches the fingerprint stored when it was built. */
  edited: boolean;
  /** Layers outside the output that use a component, variable or style of it the new build has no counterpart for. */
  inUse: string[];
  /** Layers outside the output that use a part whose name another part of either build shares, so its counterpart is unknown. */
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
 * A use of the output from outside it. `key` names the counterpart that can take it over, such as `component:Button/Style=Primary`,
 * and is null when the use cannot move.
 */
export type Use = { what: string; where: string; key: string | null };

/**
 * The uses a build cannot take over, one line each. `inUse` has no counterpart or cannot move. `ambiguous` uses a part whose key two
 * parts of either build share.
 */
export function blockers(uses: Use[], counterparts: string[], previous: string[]) {
  const count = (keys: string[]) => keys.reduce((n, k) => n.set(k, (n.get(k) ?? 0) + 1), new Map<string, number>());

  const fresh = count(counterparts),
    old = count(previous);

  const lines = (list: Use[]) => [...new Set(list.map((u) => `${u.where} uses ${u.what}`))];
  const movable = uses.filter((u) => u.key && fresh.has(u.key));

  return {
    inUse: lines(uses.filter((u) => !movable.includes(u))),
    ambiguous: lines(movable.filter((u) => fresh.get(u.key!)! > 1 || (old.get(u.key!) ?? 0) > 1)),
  };
}

/** The owner, design and page name of a build that did not replace `name`'s output. */
export const drafted = (name: string) => `${name} (figwright draft)`;

export function why(
  outcome: Exclude<Outcome, "replace" | "failed">,
  name: string,
  { otherPage, inUse, ambiguous }: Pick<Observed, "otherPage" | "inUse" | "ambiguous">,
) {
  const list = (lines: string[]) =>
    `${lines.slice(0, 5).join("; ")}${lines.length > 5 ? `; and ${lines.length - 5} more` : ""}`;

  const kept = `The new build is on page "${drafted(name)}", and the next run of ${name} replaces it.`;

  const reason = {
    "refuse-other-page": `Page "${otherPage}" already holds ${name}'s output, and shares its variables and styles. Run on that page, or give the spec a new name. --force builds here anyway and replaces those variables and styles.`,
    "refuse-edited": `${name}'s output on this page changed since figwright built it. To keep those edits, give the spec a new name and run again. --force replaces it, edits included.`,
    "refuse-in-use": `Layers outside ${name}'s output use parts of it that the new build has nothing of the same name for: ${list(inUse)}. Restore those names in the spec, or move the layers off them. --force replaces it anyway, and those layers keep pointing at the removed parts.`,
    "keep-and-draft": ambiguous.length
      ? `Layers outside ${name}'s output use parts that share their name with another part of the old output or the new build, so figwright cannot tell which new part takes each one's place: ${list(ambiguous)}. ${name}'s previous output was left as it was. Give those parts names of their own, or move the layers off them, and run again.`
      : `The build has the problems listed above, so ${name}'s previous output was left as it was. Fix the spec and run again.`,
  }[outcome];

  return `${reason} ${kept}`;
}

/**
 * An unchanged draft goes, unless something elsewhere uses what the unchanged drafts hold. Every other draft stays as a person's. The
 * drafts' variables and styles go only when no draft stays to use them.
 */
export function cleanup<P>(drafts: { page: P; unchanged: boolean }[], used: boolean) {
  const remove = used ? [] : drafts.flatMap((d) => (d.unchanged ? [d.page] : []));
  const letGo = drafts.flatMap((d) => (remove.includes(d.page) ? [] : [d.page]));

  return { remove, letGo, removeParts: !letGo.length };
}

/** A step of a replace, with how to take it back. `done` says what it changed, for a failure to report while it stays. */
export type Step = { key: HookKey; done: string; run(): void | Promise<void>; undo(): void | Promise<void> };

/**
 * Runs each step after calling `hook` with its key, then `last`. When any throws, undoes the steps that ran, latest first, and stops at
 * the first undo that throws. `stayed` lists the `done` of each step still in effect.
 */
export async function transact(
  steps: Step[],
  hook: (key: HookKey) => void | Promise<void>,
  last: () => void | Promise<void>,
) {
  const taken: Step[] = [];

  try {
    for (const step of steps) {
      await hook(step.key);
      // Listed before it runs, so a step that throws part way, such as a migration after its first move, is undone too.
      taken.push(step);
      await step.run();
    }

    await last();

    return { stayed: taken.map((s) => s.done) };
  } catch (error) {
    while (taken.length) {
      try {
        await taken[taken.length - 1].undo();
      } catch {
        break;
      }

      taken.pop();
    }

    return { stayed: taken.map((s) => s.done), error };
  }
}
