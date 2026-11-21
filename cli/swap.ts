import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * Moves each staged path over its destination. If a move fails, every destination goes back to what it held before, and the
 * error is rethrown, so the previous files stay whole. Should putting them back fail too, they stay in the .d2f-old- folder.
 */
export function swapIn(moves: [from: string, to: string][]) {
  if (!moves.length) return;
  const base = dirname(resolve(moves[0][1]));
  mkdirSync(base, { recursive: true });
  const backup = mkdtempSync(join(base, ".d2f-old-"));
  const done: { to: string; old: string; had: boolean }[] = [];
  try {
    for (const [i, [from, to]] of moves.entries()) {
      const old = join(backup, String(i));
      const had = existsSync(to);
      mkdirSync(dirname(to), { recursive: true });
      if (had) renameSync(to, old);
      done.push({ to, old, had });
      renameSync(from, to);
    }
  } catch (e) {
    for (const { to, old, had } of done.reverse()) {
      rmSync(to, { recursive: true, force: true });
      if (had) renameSync(old, to);
    }
    rmSync(backup, { recursive: true, force: true });
    throw e;
  }
  rmSync(backup, { recursive: true, force: true });
}
