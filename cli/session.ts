import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { ExportOptions, InspectApi, ScreenShot, TabStatus } from "../src/core/protocol";
import { figmaTarget, targets } from "./browser";
import { bundle, SRC } from "./bundle";
import { figma, type Session } from "./cdp";
import { swapIn, write } from "./fs";
import type { AuditReport, BuiltDesign, FileRef, PageRef, Screen, TabInfo } from "./result";
import { Problem, screenFiles } from "./shared";
import { fileKeyOf } from "./target";

export type CommonFlags = {
  file?: string;
  wait?: boolean;
};

/** Seconds a command waits for the tab to load, and with --wait for another write to finish. */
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

export async function inspect<K extends keyof InspectApi>(s: Session, name: K, ...args: Parameters<InspectApi[K]>) {
  const call = `figwright.${name}(${args.map((a) => JSON.stringify(a)).join(", ")})`;

  if (!injected.has(s)) {
    await ensureInspect(s);

    return s.evaluate<Awaited<ReturnType<InspectApi[K]>>>(call, 300);
  }

  try {
    return await s.evaluate<Awaited<ReturnType<InspectApi[K]>>>(call, 300);
  } catch (e) {
    if (!(e instanceof Problem) || !/figwright is not defined/.test(e.message)) throw e;
    await ensureInspect(s);

    return s.evaluate<Awaited<ReturnType<InspectApi[K]>>>(call, 300);
  }
}

export const fileOf = (s: Session, name: string): FileRef => ({
  name,
  key: fileKeyOf(s.target.url) ?? "",
  url: s.target.url,
});

export const target = (flags: CommonFlags, command: string, writes: boolean) =>
  figmaTarget(flags.file ?? process.env.FIGWRIGHT_FILE, command, writes);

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

export type WriteOptions = {
  /** The page `status` reads, else the file's current one. */
  page?: string;
  /** Lets `page` name a page the write creates, which `status.missing` then names. */
  creates?: boolean;
  /** Runs `code` without the write lock or --file, for scripts that only read. */
  readOnly?: boolean;
  /** Streams the tab's console to stderr while `code` runs. */
  console?: boolean;
  /** Runs once `status` is read, inside the write lock and before `code`. */
  prepare?: (s: Session, status: TabStatus) => Promise<void> | void;
};

/** Runs `code` in the matched file under the write lock, then hands its result to `use` while the tab is still attached. */
export async function withWrite<T, R>(
  flags: CommonFlags,
  command: string,
  timeout: number,
  opts: WriteOptions,
  code: string,
  use: (s: Session, file: FileRef, page: PageRef, result: T) => Promise<R> | R,
) {
  const wait = flags.wait === true;
  const s = await figma(await target(flags, command, !opts.readOnly), wait, timeout, waitLog);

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

/** "Ann is" or "Ann, Bo are": who else the file says is in it. */
export const usersAre = (users: string[]) => `${users.join(", ")} ${users.length === 1 ? "is" : "are"}`;

export function folderOf(dir: string | undefined) {
  if (!dir) throw new Problem("Name the design's folder, such as ./landing");

  return dir;
}

export function builtDesign(dir: string): BuiltDesign {
  const manifest = `${dir}/out/design.json`;

  if (!existsSync(manifest))
    throw new Problem(
      `No ${manifest}, which names the design. Run it first: figwright import run ${dir} --file <Figma URL or key>`,
    );

  return JSON.parse(readFileSync(manifest, "utf8"));
}

export async function pageTabs(): Promise<TabInfo[]> {
  const list: TabInfo[] = [];

  for (const t of await targets()) {
    if (t.type !== "page") continue;
    list.push({ id: t.id, title: t.title, url: t.url, fileKey: fileKeyOf(t.url) ?? null });
  }

  return list;
}

/** `page` names the page a page audit read, which reports every layer on it rather than what figwright built. */
export function reportAudit(a: AuditReport, say: (line: string) => void, page?: PageRef) {
  const where = page && `page "${page.name}" (${page.id})`;

  if (!a.found) return say(where ? `audit: ${where} holds no layers` : "audit: found nothing built by figwright");
  say(
    `audit: ${a.frames} frames, ${a.texts} texts, ${a.instances} instances, ${where ? `on ${where}` : `built by ${a.owners.join(", ")}`}`,
  );

  for (const [name, paths] of Object.entries(a.problems).filter(([, paths]) => paths.length)) {
    say(`  ✗ ${name} (${paths.length})`);

    for (const p of paths.slice(0, 10)) say(`      ${p}`);

    if (paths.length > 10) say(`      and ${paths.length - 10} more`);
  }

  if (a.clean)
    say(
      where
        ? "  ✓ no problems found"
        : "  ✓ every frame has auto layout, every text a text style, every instance its main, and no token color is painted raw",
    );
  const { offToken, offTokenColors, translucentTokenColors } = a.rawPaints;

  if (offToken)
    say(
      `  · ${offToken} paints use ${offTokenColors.length} colors the theme never named: ${offTokenColors.slice(0, 12).join(" ")}`,
    );

  if (translucentTokenColors) say(`  · ${translucentTokenColors} translucent token colors stay raw, by design`);
}

export async function writeShotDir(
  shots: ScreenShot[],
  dir: string,
  replace: boolean,
  say: (line: string) => void,
): Promise<Screen[]> {
  const files = screenFiles(dir, shots, shots[0]?.format);
  mkdirSync(dirname(resolve(dir)), { recursive: true });
  const stage = mkdtempSync(join(dirname(resolve(dir)), ".screens-"));
  const out = join(stage, "out");
  mkdirSync(out, { recursive: true });

  try {
    shots.forEach(({ data }, i) => write(join(out, basename(files[i])), Buffer.from(data, "base64")));
    swapIn(replace ? [[out, dir]] : files.map((f) => [join(out, basename(f)), f]));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }

  for (const f of files) say(`  ${f}`);

  return shots.map(({ name, id }, i) => ({ name, id, file: files[i] }));
}

export async function exportScreens(
  s: Session,
  dir: string,
  design: string | null,
  options: ExportOptions,
  replace: boolean,
  say: (line: string) => void,
): Promise<Screen[]> {
  return writeShotDir(await inspect(s, "screens", design, options), dir, replace, say);
}

// Figma's own error for negative padding does not point back to negative margins in the source CSS.
export const explain = (message: string) =>
  /padding\w* .*expected number to be >= ?0/i.test(message)
    ? `${message}\nA negative margin in the source page became negative padding. Replace it with padding or absolute positioning, then capture again.`
    : message;
