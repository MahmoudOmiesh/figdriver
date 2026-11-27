import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

export const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile();

export function write(file: string, data: string | Uint8Array) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}

// Copies file by file because cpSync cannot read the zip archives Yarn Plug'n'Play installs packages into.
export function copy(from: string, to: string, skip: RegExp) {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (skip.test(entry.name)) continue;

    if (entry.isDirectory()) copy(join(from, entry.name), join(to, entry.name), skip);
    else write(join(to, entry.name), readFileSync(join(from, entry.name)));
  }
}

export function swapIn(moves: [from: string, to: string][]) {
  if (!moves.length) return;
  const base = dirname(resolve(moves[0][1]));
  mkdirSync(base, { recursive: true });
  const backup = mkdtempSync(join(base, ".figwright-old-"));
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
