// When a run may replace the output an earlier run of the same spec name built. Anything but "replace" leaves that
// output as it was and keeps the new build on a draft page.

export type Observed = {
  /** A page other than this one that holds output of the same name. Variables and styles are shared with it. */
  otherPage?: string;
  /** The output on this page no longer matches the fingerprint stored when it was built. */
  edited: boolean;
  /** The new build has no fallbacks, no unknown text placeholders and no audit problems. */
  clean: boolean;
  force: boolean;
};

export type Outcome = "replace" | "refuse-other-page" | "refuse-edited" | "keep-and-draft";

export function decide({ otherPage, edited, clean, force }: Observed): Outcome {
  if (otherPage && !force) return "refuse-other-page";
  if (edited && !force) return "refuse-edited";
  return clean ? "replace" : "keep-and-draft";
}

/** The owner, design and page name of a build that did not replace `name`'s output. */
export const drafted = (name: string) => `${name} (d2f draft)`;

export function why(outcome: Exclude<Outcome, "replace">, name: string, otherPage?: string) {
  const kept = `The new build is on page "${drafted(name)}", and the next run of ${name} replaces it.`;
  const reason = {
    "refuse-other-page": `Page "${otherPage}" already holds ${name}'s output, and shares its variables and styles. Run on that page, or give the spec a new name. --force builds here anyway and replaces those variables and styles.`,
    "refuse-edited": `${name}'s output on this page changed since d2f built it. To keep those edits, give the spec a new name and run again. --force replaces it, edits included.`,
    "keep-and-draft": `The build has the problems listed above, so ${name}'s previous output was left as it was. Fix the spec and run again.`,
  }[outcome];
  return `${reason} ${kept}`;
}

/** FNV-1a, enough to tell whether output changed. */
export function hash(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}
