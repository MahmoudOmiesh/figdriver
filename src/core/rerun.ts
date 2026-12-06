import type { HookKey, Outcome } from "./protocol";
import { truncateList } from "./snapshot";

export type { Outcome };

export type Observed = {
  otherPage?: string;
  edited: boolean;
  /** Where the output was edited, such as "Pricing › Title", when the edits are to layers. */
  edits?: string[];
  inUse: string[];
  ambiguous: string[];
  clean: boolean;
  force: boolean;
};

export function decide({ otherPage, edited, inUse, ambiguous, clean, force }: Observed): Exclude<Outcome, "failed"> {
  if (otherPage && !force) return "refuse-other-page";

  if (edited && !force) return "refuse-edited";

  if (inUse.length && !force) return "refuse-in-use";

  return clean && !ambiguous.length ? "replace" : "keep-and-draft";
}

export type Use = { what: string; where: string; key: string | null };

const KINDS = /^(component|variable|style|screen):/;

/**
 * The key a part has after the spec's `renames`, such as `component:Button/Style=Main` for `component:Button/Style=Primary`. A rename
 * names a part by its key or by its bare name. `back` maps a renamed key to its old one, to undo a migration.
 */
export function renamer(renames: Record<string, string> = {}, back = false) {
  const pairs = Object.entries(renames).map(([from, to]) => (back ? [to, from] : [from, to]));

  return (key: string) => {
    const kind = key.slice(0, key.indexOf(":"));
    const keyed = (name: string) => (KINDS.test(name) ? name : `${kind}:${name}`);
    const hit = pairs.find(([from]) => keyed(from) === key);

    return hit ? keyed(hit[1]) : key;
  };
}

export function blockers(
  uses: Use[],
  counterparts: string[],
  previous: string[],
  rename: (key: string) => string = (key) => key,
) {
  const count = (keys: string[]) => keys.reduce((n, k) => n.set(k, (n.get(k) ?? 0) + 1), new Map<string, number>());

  const fresh = count(counterparts),
    old = count(previous);

  const lines = (list: Use[]) => [...new Set(list.map((u) => `${u.where} uses ${u.what}`))];
  const movable = uses.filter((u) => u.key && fresh.has(rename(u.key)));

  return {
    inUse: lines(uses.filter((u) => !movable.includes(u))),
    ambiguous: lines(movable.filter((u) => fresh.get(rename(u.key!))! > 1 || (old.get(u.key!) ?? 0) > 1)),
  };
}

export const drafted = (name: string) => `${name} (figdriver draft)`;

export function why(
  outcome: Exclude<Outcome, "replace" | "failed">,
  name: string,
  { otherPage, inUse, ambiguous, edits = [] }: Pick<Observed, "otherPage" | "inUse" | "ambiguous" | "edits">,
) {
  const list = (lines: string[]) => truncateList(lines, 5, "; ");

  const kept = `The new build is on page "${drafted(name)}", and the next run of ${name} replaces it.`;

  const reason = {
    "refuse-other-page": `Page "${otherPage}" already holds ${name}'s output, and shares its variables and styles. Run on that page, or give the spec a new name. --force builds here anyway and replaces those variables and styles.`,
    "refuse-edited": `${name}'s output on this page changed since figdriver built it${edits.length ? ` (edited: ${list(edits)})` : ""}. To keep those edits, give the spec a new name and run again. --force replaces it, edits included.`,
    "refuse-in-use": `Layers outside ${name}'s output use parts of it that the new build has nothing of the same name for: ${list(inUse)}. Restore those names in the spec, map each old name to its new one in the spec's renames, or move the layers off them. --force replaces it anyway, and those layers keep pointing at the removed parts.`,
    "keep-and-draft": ambiguous.length
      ? `Layers outside ${name}'s output use parts that share their name with another part of the old output or the new build, so figdriver cannot tell which new part takes each one's place: ${list(ambiguous)}. ${name}'s previous output was left as it was. Give those parts names of their own, or move the layers off them, and run again.`
      : `The build has the problems listed above, so ${name}'s previous output was left as it was. Fix the spec and run again.`,
  }[outcome];

  return `${reason} ${kept}`;
}

export function cleanup<P>(drafts: { page: P; unchanged: boolean }[], used: boolean) {
  const remove = used ? [] : drafts.flatMap((d) => (d.unchanged ? [d.page] : []));
  const letGo = drafts.flatMap((d) => (remove.includes(d.page) ? [] : [d.page]));

  return { remove, letGo, removeParts: !letGo.length };
}

export type Step = { key: HookKey; done: string; run(): void | Promise<void>; undo(): void | Promise<void> };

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
