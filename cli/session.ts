import type { InspectApi, TabFailure, TabStatus } from "../src/core/protocol";
import { figmaTarget } from "./browser";
import { bundle, SRC } from "./bundle";
import { figma, type Session } from "./cdp";
import type { FileRef, PageRef } from "./result";
import { Problem } from "./shared";
import { fileKeyOf, type Target } from "./target";

export type CommonFlags = {
  file?: string;
  wait?: boolean;
};

export const DEFAULT_WAIT_SECONDS = 600;

let inspectBundle: Promise<string> | undefined;
const injected = new WeakSet<Session>();

async function ensureInspect(s: Session) {
  const code = await (inspectBundle ??= bundle(`${SRC}/figma/inspect.ts`).catch((e) => {
    inspectBundle = undefined;
    throw e;
  }));

  await s.evaluate(code);
  injected.add(s);
}

function inspectExpr<K extends keyof InspectApi>(name: K, ...args: Parameters<InspectApi[K]>) {
  return `figdriver.${name}(${args.map((a) => JSON.stringify(a)).join(", ")}).catch(figdriverFailure)`;
}

function unwrap<T extends object>(result: T | TabFailure): T {
  if (!("tabFailure" in result)) return result;
  const { error, code = "COMMAND_FAILED", ...details } = result.tabFailure;

  throw new Problem(error, { code, ...details });
}

export async function inspect<K extends keyof InspectApi>(s: Session, name: K, ...args: Parameters<InspectApi[K]>) {
  const call = inspectExpr(name, ...args);
  const run = async () => unwrap(await s.evaluate<Awaited<ReturnType<InspectApi[K]>> | TabFailure>(call, 300));

  if (!injected.has(s)) {
    await ensureInspect(s);

    return run();
  }

  try {
    return await run();
  } catch (e) {
    if (!(e instanceof Problem) || !/figdriver(Failure)? is not defined/.test(e.message)) throw e;
    await ensureInspect(s);

    return run();
  }
}

export const fileOf = (s: Session, name: string): FileRef => ({
  name,
  key: fileKeyOf(s.target.url) ?? "",
  url: s.target.url,
});

export const target = (flags: CommonFlags, command: string, writes: boolean) =>
  figmaTarget(flags.file ?? process.env.FIGDRIVER_FILE, command, writes);

export const waitLog = (line: string) => console.error(line);

export async function withFigma<T>(
  flags: CommonFlags,
  command: string,
  use: (s: Session, file: FileRef, page: PageRef) => Promise<T>,
) {
  const wait = flags.wait === true;
  const s = await figma(await target(flags, command, false), wait, DEFAULT_WAIT_SECONDS, waitLog);

  try {
    if (wait) await s.waitIdle(DEFAULT_WAIT_SECONDS, waitLog);
    const status = await inspect(s, "status", null, false, false);

    return await use(s, fileOf(s, status.file), status.page);
  } finally {
    s.close();
  }
}

type WriteOptions = {
  tab?: Target;
  page?: string;
  creates?: boolean;
  readOnly?: boolean;
  console?: boolean;
  prepare?: (s: Session, status: TabStatus) => Promise<void> | void;
};

export async function withWrite<T, R>(
  flags: CommonFlags,
  command: string,
  timeout: number,
  opts: WriteOptions,
  code: string,
  use: (s: Session, file: FileRef, page: PageRef, result: T) => Promise<R> | R,
) {
  const wait = flags.wait === true;
  const s = await figma(opts.tab ?? (await target(flags, command, !opts.readOnly)), wait, timeout, waitLog);

  try {
    let status!: TabStatus;

    const prepare = async () => {
      status = await inspect(s, "status", opts.page ?? null, opts.creates === true, false);
      await opts.prepare?.(s, status);
    };

    const run = async () => {
      if (!opts.readOnly) return s.write<T>(command, prepare, code, timeout, wait, waitLog);

      if (wait) await s.waitIdle(timeout, waitLog);
      await prepare();

      return s.evaluate<T>(code, timeout);
    };

    const stopConsole = opts.console ? await s.console((line) => console.error(line)) : undefined;
    const result = await run().finally(stopConsole);

    return await use(s, fileOf(s, status.file), status.page, result);
  } finally {
    s.close();
  }
}

export function withWriteInspect<K extends keyof InspectApi, R>(
  flags: CommonFlags,
  command: string,
  timeout: number,
  opts: WriteOptions,
  name: K,
  args: Parameters<InspectApi[K]>,
  use: (s: Session, file: FileRef, page: PageRef, result: Awaited<ReturnType<InspectApi[K]>>) => Promise<R> | R,
) {
  return withWrite<Awaited<ReturnType<InspectApi[K]>> | TabFailure, R>(
    flags,
    command,
    timeout,
    opts,
    inspectExpr(name, ...args),
    (s, file, page, result) => use(s, file, page, unwrap(result)),
  );
}

export const pageSourceOf = (page: string | undefined) => (page === undefined ? "current" : "flag");

export const pageSourceLabel = (page: string | undefined) =>
  page === undefined ? "the file's current page" : "--page";
