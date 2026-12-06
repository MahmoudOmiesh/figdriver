/** Which part of a text node's characters `fd.replaceText` replaces: a `[start, end)` range, the first match of `replace`, or all. */
export type TextTarget = { replace?: string | RegExp; range?: [number, number] };

/** The `[start, end)` span of `text` that `target` names. Throws when the range is out of bounds or the pattern does not occur. */
export function textSpan(text: string, target: TextTarget = {}): [number, number] {
  const { replace, range } = target;

  if (replace !== undefined && range !== undefined) throw new Error("Pass either replace or range, not both.");

  if (range) {
    const [start, end] = range;

    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > text.length)
      throw new Error(`range [${start}, ${end}] is outside the text, which has ${text.length} characters.`);

    return [start, end];
  }

  if (replace instanceof RegExp) {
    // A global or sticky pattern starts at its lastIndex, so search a copy without those flags from the start.
    const match = new RegExp(replace.source, replace.flags.replace(/[gy]/g, "")).exec(text);

    if (!match) throw new Error(`${replace} does not match the text.`);

    return [match.index, match.index + match[0].length];
  }

  if (replace !== undefined) {
    const at = text.indexOf(replace);

    if (at < 0) throw new Error(`"${replace}" does not occur in the text.`);

    return [at, at + replace.length];
  }

  return [0, text.length];
}
