import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { CheckCode, ErrorResult } from "./result";

export function checkStatus<Code extends CheckCode>(ok: boolean, code: Code) {
  return ok ? ({ ok: true } as const) : ({ ok: false, code } as const);
}

export class Problem extends Error {
  constructor(
    message: string,
    readonly details: Partial<Omit<ErrorResult, "ok" | "command" | "error">> = {},
  ) {
    super(message);
  }
}

export class InvalidArgument extends Problem {
  constructor(message: string) {
    super(message, { code: "INVALID_ARGUMENT" });
  }
}

export const chosen = (...on: boolean[]) => on.filter(Boolean).length;

export const slug = (name: string) =>
  name
    .replace(/[^\w]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

export const usersAre = (users: string[]) => `${users.join(", ")} ${users.length === 1 ? "is" : "are"}`;

export const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile();

export function write(file: string, data: string | Uint8Array) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}

export function swapIn(moves: [from: string, to: string][]) {
  if (!moves.length) return;
  const base = dirname(resolve(moves[0][1]));
  mkdirSync(base, { recursive: true });
  const backup = mkdtempSync(join(base, ".figdriver-old-"));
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
