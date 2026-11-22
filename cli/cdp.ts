// The debugging browser: launching it, finding its tabs, and evaluating code in them over the Chrome DevTools Protocol.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Problem } from "./result";

export { Problem };

/** The tab did not answer in time. What it was asked to do may still be running there. */
class Timeout extends Problem {}

const PORT = process.env.CDP_PORT ?? "9333";

/** Loopback only: the debugging port drives the logged-in Figma session. */
const BASE = `http://127.0.0.1:${PORT}`;

/** Holds the Figma login, apart from the user's everyday browser profile. */
const PROFILE = join(homedir(), ".cache", "figwright-profile");

/** Names looked up on the PATH, then the default install locations on macOS and Windows. */
const BROWSERS = [
  "helium-browser",
  "chromium",
  "chromium-browser",
  "google-chrome-stable",
  "google-chrome",
  "brave-browser",
  "microsoft-edge",
  ...["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser"].map(
    (app) => `/Applications/${app}.app/Contents/MacOS/${app}`,
  ),
  ...[process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].flatMap((root) =>
    root
      ? [
          "Google/Chrome/Application/chrome.exe",
          "Chromium/Application/chrome.exe",
          "Microsoft/Edge/Application/msedge.exe",
          "BraveSoftware/Brave-Browser/Application/brave.exe",
        ].map((path) => join(root, path))
      : [],
  ),
];

const onPath = (name: string) =>
  (process.env.PATH ?? "").split(delimiter).some((dir) => dir && existsSync(join(dir, name)));

const FIGMA_HOSTS = new Set(["www.figma.com", "figma.com"]);
const FIGMA_FILE_PATH = /^\/(design|file|board|slides|make)\//;

/** Only a parsed https URL on Figma's own host counts, so a page that merely mentions a Figma URL never receives code. */
export function isFigmaFile(url: string) {
  const u = URL.parse(url);

  return u?.protocol === "https:" && FIGMA_HOSTS.has(u.host) && FIGMA_FILE_PATH.test(u.pathname);
}

/** A Figma Make preview, served from a subdomain of figma.site. */
export function isMakePreview(url: string) {
  const u = URL.parse(url);

  return u?.protocol === "https:" && u.host.endsWith(".figma.site");
}

export type Target = {
  id: string;
  parentId?: string;
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl: string;
};

export type Session = Awaited<ReturnType<typeof connect>>;

export async function running() {
  try {
    await fetch(`${BASE}/json/version`);

    return true;
  } catch {
    return false;
  }
}

export async function launch(url: string) {
  const browser = process.env.FIGWRIGHT_BROWSER ?? BROWSERS.find((b) => (isAbsolute(b) ? existsSync(b) : onPath(b)));

  const fix =
    "Set FIGWRIGHT_BROWSER to the path of a Chromium-based browser, such as Chrome, Edge, Brave, or Chromium.";

  if (!browser)
    throw new Problem(`No Chromium-based browser found on the PATH or in the usual install folders. ${fix}`);

  const child = spawn(
    browser,
    [`--user-data-dir=${PROFILE}`, "--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${PORT}`, url],
    { detached: true, stdio: "ignore" },
  );

  let failed: string | undefined;
  child.once("error", (e) => (failed = e.message));
  child.once(
    "exit",
    (code, signal) => (failed = `it exited with ${signal ?? `code ${code}`} before opening the debugging port`),
  );
  child.unref();

  for (let i = 0; i < 60 && !failed; i++) {
    if (await running()) return browser;
    await sleep(500);
  }

  if (failed) {
    throw new Problem(
      `Could not start ${browser}: ${failed}. If that browser is already open with the profile at ${PROFILE}, close it and retry. Otherwise: ${fix}`,
    );
  }

  throw new Problem(`${browser} started, but nothing answers on port ${PORT}. ${fix}`);
}

/** Whether `profilePath`, a profile folder as chrome://version names it, is one inside figwright's own browser profile. */
export function isFigwrightProfile(profilePath: string | undefined, profile = PROFILE) {
  if (!profilePath) return false;
  const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

  return same(resolve(profilePath, ".."), resolve(profile));
}

/**
 * Refuses a debugging port another program answers on, before any code goes to it: the browser must run with figwright's profile, as
 * chrome://version shows in a background tab opened for the check.
 */
type BrowserVersion = { Browser?: string; webSocketDebuggerUrl?: string };

async function verify() {
  const fix = `Close that program, or set CDP_PORT to a free port and run figwright browser.`;
  const answer = await (await fetch(`${BASE}/json/version`)).text();
  let version: BrowserVersion = {};

  try {
    version = JSON.parse(answer);
  } catch {}

  if (!version.webSocketDebuggerUrl?.startsWith(`ws://127.0.0.1:${PORT}/devtools/browser/`)) {
    throw new Problem(
      `Port ${PORT} answers, but not as a Chromium debugging port, so it is not the figwright browser. It answered: ${answer.slice(0, 120).trim() || "nothing"}. ${fix}`,
    );
  }

  const browser = await connect({ url: "the browser", webSocketDebuggerUrl: version.webSocketDebuggerUrl });
  let profile: string | undefined;

  try {
    const { targetId } = await browser.send<{ targetId: string }>("Target.createTarget", {
      url: "chrome://version",
      background: true,
    });

    const page = await connect({
      url: "chrome://version",
      webSocketDebuggerUrl: `ws://127.0.0.1:${PORT}/devtools/page/${targetId}`,
    });

    try {
      for (let i = 0; i < 50 && !profile; i++) {
        profile = await page.evaluate<string | undefined>(
          `document.getElementById("profile_path")?.textContent?.trim()`,
        );

        if (!profile) await sleep(100);
      }
    } finally {
      page.close();
      await browser.send("Target.closeTarget", { targetId });
    }
  } finally {
    browser.close();
  }

  if (!isFigwrightProfile(profile)) {
    throw new Problem(
      `The browser on port ${PORT}, ${version.Browser ?? "of unknown make"}, runs with ${profile ? `the profile ${profile}` : "a profile it does not name"}, so it is not the figwright browser, whose profile is ${PROFILE}. ${fix}`,
    );
  }
}

let verified: Promise<void> | undefined;

export async function targets(): Promise<Target[]> {
  if (!(await running())) throw new Problem(`No debugging browser on port ${PORT}. Start it with: figwright browser`);
  await (verified ??= verify());

  // SAFETY: verify() proved the port is the figwright Chromium, whose /json endpoint lists its targets in this form.
  return (await fetch(`${BASE}/json`)).json() as Promise<Target[]>;
}

/**
 * A blank tab in a fresh browser context, with its own cookies and storage, so the page it loads never sees the Figma login. Closing
 * it disposes the context.
 */
export async function isolatedTab() {
  await targets();

  // SAFETY: targets() verified the port is the figwright Chromium, whose /json/version always names its browser socket.
  const { webSocketDebuggerUrl } = (await (await fetch(`${BASE}/json/version`)).json()) as {
    webSocketDebuggerUrl: string;
  };

  const browser = await connect({ url: "the browser", webSocketDebuggerUrl });

  const { browserContextId } = await browser.send<{ browserContextId: string }>("Target.createBrowserContext", {
    disposeOnDetach: true,
  });

  const { targetId } = await browser.send<{ targetId: string }>("Target.createTarget", {
    url: "about:blank",
    browserContextId,
  });

  const page = await connect({
    url: "the capture tab",
    webSocketDebuggerUrl: `ws://127.0.0.1:${PORT}/devtools/page/${targetId}`,
  });

  return {
    page,
    async close() {
      page.close();
      await browser.send("Target.disposeBrowserContext", { browserContextId });
      browser.close();
    },
  };
}

/** The key of the file a Figma URL opens: a branch's own key when the URL opens a branch. */
export function fileKeyOf(url: string) {
  if (!isFigmaFile(url)) return undefined;
  const parts = new URL(url).pathname.split("/");

  return parts[3] === "branch" && parts[4] ? parts[4] : parts[2];
}

/** A file named on the command line, by its Figma URL or its bare key. */
export function parseFile(typed: string) {
  const key = /^[A-Za-z0-9]+$/.test(typed) ? typed : fileKeyOf(typed);

  if (!key)
    throw new Problem(
      `"${typed}" is neither a Figma file URL nor a file key. Pass the file's link, such as https://www.figma.com/design/<key>/<name>.`,
    );

  return key;
}

/** The tab of the file with this key. Without one, a read takes the only open file and a write refuses, so it never lands by chance. */
export function pickFile<T extends Pick<Target, "title" | "url">>(
  tabs: T[],
  key: string | undefined,
  command: string,
  writes: boolean,
): T {
  const files = tabs.filter((t) => isFigmaFile(t.url));
  const listing = files.map((t) => `  --file ${fileKeyOf(t.url)}  ${t.title.replace(/ – Figma$/, "")}`).join("\n");

  const open = files.length
    ? `Open files:\n${listing}`
    : "No Figma file is open in the debugging browser. Open the file to work on there.";

  if (key) {
    const matches = files.filter((t) => fileKeyOf(t.url) === key);

    // The lock that keeps two writes apart lives in one tab, so a second tab of the file would not see it.
    if (writes && matches.length > 1) {
      throw new Problem(
        `The file ${key} is open in ${matches.length} tabs, and ${command} writes through one tab only, so a write through another would not see it. ` +
          `Close all but one of these tabs, then retry:\n${matches.map((t) => `  ${t.title}  ${t.url}`).join("\n")}`,
      );
    }

    if (matches.length) return matches[0];
    throw new Problem(`No open Figma file has the key ${key}. ${open}`);
  }

  if (writes)
    throw new Problem(
      `${command} writes to a Figma file, so name it with --file <URL or key>, or set FIGWRIGHT_FILE. ${open}`,
    );

  if (files.length === 1) return files[0];
  throw new Problem(
    files.length
      ? `Several Figma files are open. Name one with --file <URL or key>, or set FIGWRIGHT_FILE. ${open}`
      : open,
  );
}

/** `wanted` is the file's URL or key, as typed. */
export async function figmaTarget(wanted: string | undefined, command: string, writes: boolean) {
  const key = wanted ? parseFile(wanted) : undefined;

  return pickFile(
    (await targets()).filter((t) => t.type === "page"),
    key,
    command,
    writes,
  );
}

/** JSON data, as CDP params carry it. `send` leaves out a param that is undefined, as JSON.stringify does. */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

type Evaluated<V = unknown> = {
  result: { value?: V; objectId?: string; subtype?: string };
  exceptionDetails?: { exception?: { description?: string }; text: string };
};

/** The write a figwright command holds the Figma tab for, as `write` records it there in `globalThis.figwrightWrite`. */
export type Write = { command: string; started: number };

/**
 * How long a write's lock outlives the CLI that took it, when that CLI stops before the write's code starts in the tab, as on a crash.
 * Once the code starts, the lock goes when it settles.
 */
const LEASE_SECONDS = 900;

export const inProgress = (w: Write, now = Date.now()) =>
  `figwright ${w.command}, started ${Math.max(0, Math.round((now - w.started) / 1000))}s ago`;

export async function connect<T extends Pick<Target, "url" | "webSocketDebuggerUrl">>(t: T) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Problem(`Could not attach to the tab at ${t.url}`)), { once: true });
  });
  let seq = 0;
  const pending = new Map<number, (msg: { result?: unknown; error?: { message: string } }) => void>();
  ws.addEventListener("message", (e) => {
    const msg = JSON.parse(String(e.data));
    pending.get(msg.id)?.(msg);
  });
  ws.addEventListener("close", () => {
    for (const settle of pending.values())
      settle({ error: { message: `The tab at ${t.url} closed or navigated away before it answered.` } });
  });

  function send<T>(method: string, params: { [name: string]: Json | undefined } = {}, seconds = 30): Promise<T> {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(
          new Timeout(
            `The tab did not answer ${method} within ${seconds}s. A tab in the background is throttled: keep the browser window visible and rerun.`,
          ),
        );
      }, seconds * 1000);

      pending.set(id, (m) => {
        clearTimeout(timer);
        pending.delete(id);

        if (m.error) {
          reject(new Problem(m.error.message));

          return;
        }

        // SAFETY: CDP answers each method with that method's result, and T is the result type its caller names for `method`.
        resolve(m.result as T);
      });
    });
  }

  const thrown = (r: Evaluated) =>
    r.exceptionDetails && new Problem(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);

  /**
   * Evaluates code in the tab, awaits its result, and returns it as JSON data. Symbols, such as figma.mixed, come back as "MIXED",
   * since CDP cannot return them by value.
   */
  async function valueOf<T>(r: Evaluated, seconds: number): Promise<T> {
    const error = thrown(r);

    if (error) throw error;

    if (!r.result.objectId) {
      // SAFETY: CDP returned the value as JSON data, and T is the type of the JSON the caller's expression evaluates to.
      return r.result.value as T;
    }

    const json = await send<Evaluated<string>>(
      "Runtime.callFunctionOn",
      {
        objectId: r.result.objectId,
        returnByValue: true,
        functionDeclaration: `function () { "use strict"; return JSON.stringify(this, (key, value) => (typeof value === "symbol" ? "MIXED" : value)); }`,
      },
      seconds,
    );

    const failed = thrown(json);

    if (failed) throw failed;

    // SAFETY: the function above returns the value's JSON, or undefined for a value JSON has no form for, such as a function. T is
    // the type the caller's expression evaluates to.
    return (json.result.value === undefined ? undefined : JSON.parse(json.result.value)) as T;
  }

  /** `T` is the type of the JSON that `expression` evaluates to. */
  async function evaluate<T>(expression: string, seconds = 120): Promise<T> {
    return valueOf(
      await send<Evaluated>("Runtime.evaluate", { expression, awaitPromise: true, userGesture: true }, seconds),
      seconds,
    );
  }

  /**
   * Runs `before`, then `expression`, and returns its value as `evaluate` does. The tab holds a lock until that value settles, even if
   * this process stops waiting, and a second write refuses meanwhile. The lock goes when `before` fails, and expires when this process
   * stops before `expression` starts. A tab that left its file, or navigated while `before` ran, gets no code.
   */
  async function write<T>(
    command: string,
    before: () => Promise<void>,
    expression: string,
    seconds: number,
  ): Promise<T> {
    const id = JSON.stringify(crypto.randomUUID());
    const release = `if (globalThis.figwrightWrite?.id === ${id}) { clearTimeout(globalThis.figwrightWrite.lease); delete globalThis.figwrightWrite; }`;

    const taken = await evaluate<{ held?: Write; href?: string }>(`(() => {
      if (globalThis.figwrightWrite) return { held: globalThis.figwrightWrite };
      globalThis.figwrightWrite = { id: ${id}, command: ${JSON.stringify(command)}, started: Date.now(), lease: setTimeout(() => { ${release} }, ${LEASE_SECONDS * 1000}) };
      return { href: location.href };
    })()`);

    if (taken.held)
      throw new Problem(
        `${inProgress(taken.held)}, is still writing to this file. Wait until figwright doctor no longer lists it, then retry. Two writes at once can undo each other. If no figwright command is running, reload the Figma tab to clear it.`,
      );
    const releaseNow = () => evaluate(release, 10).catch(() => {});

    if (fileKeyOf(taken.href!) !== fileKeyOf(t.url)) {
      await releaseNow();
      throw new Problem(
        `The tab figwright matched to ${t.url} now shows ${taken.href}, so nothing was written. Open the file there again, then retry.`,
      );
    }

    try {
      await before();
    } catch (e) {
      await releaseNow();
      throw e;
    }

    // In the same evaluate as the code, so the code never runs in a page the tab navigated to while `before` ran.
    const guard = `if (globalThis.figwrightWrite?.id !== ${id}) throw new Error("The Figma tab navigated or reloaded while figwright prepared the ${command}, so nothing was written. Retry.");`;
    let r: Evaluated;

    try {
      r = await send<Evaluated>(
        "Runtime.evaluate",
        { expression: `${guard} ${expression}`, userGesture: true },
        seconds,
      );
    } catch (e) {
      if (!(e instanceof Timeout)) await releaseNow();
      throw e instanceof Timeout ? stillRunning(command, seconds) : e;
    }

    if (r.result.subtype !== "promise") {
      await evaluate(release);

      return valueOf(r, seconds);
    }

    try {
      const settled = await send<Evaluated>(
        "Runtime.callFunctionOn",
        {
          objectId: r.result.objectId,
          awaitPromise: true,
          functionDeclaration: `function () { if (globalThis.figwrightWrite?.id === ${id}) clearTimeout(globalThis.figwrightWrite.lease); return this.finally(() => { ${release} }); }`,
        },
        seconds,
      );

      return await valueOf(settled, seconds);
    } catch (e) {
      throw e instanceof Timeout ? stillRunning(command, seconds) : e;
    }
  }

  return { target: t, send, evaluate, write, front: () => send("Page.bringToFront"), close: () => ws.close() };
}

const stillRunning = (command: string, seconds: number) =>
  new Problem(
    `${command} did not finish within ${seconds}s and may still be writing to the file. Run figwright doctor before you retry: it shows a write still in progress.`,
  );

/** Attaches to a Figma file's tab, in front, once its plugin API is up. */
export async function figma(target: Target) {
  const session = await connect(target);
  await session.front();

  for (let i = 0; i < 40; i++) {
    if ((await session.evaluate("typeof figma")) === "object") return session;
    await sleep(500);
  }

  session.close();
  throw new Problem(
    "The Figma tab has no plugin API: `figma` is undefined. Either the file is still loading, or this account can only view it. " +
      "Building needs edit access. `figwright shot out/tab.png` shows which: a view-only file says so in a banner.",
  );
}
