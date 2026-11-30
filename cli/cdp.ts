import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Problem } from "./result";

class Timeout extends Problem {}

const PORT = process.env.CDP_PORT ?? "9333";

// Loopback only: the debugging port drives the logged-in Figma session.
const BASE = `http://127.0.0.1:${PORT}`;
const PROFILE = join(homedir(), ".cache", "figwright-profile");

const SYSTEM_BROWSERS = [
  "helium-browser",
  "google-chrome-stable",
  "google-chrome",
  "chromium",
  "chromium-browser",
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

const PLAYWRIGHT_CANDIDATES = [
  "chrome-linux64/chrome",
  "chrome-linux/chrome",
  "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
  "chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
  "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
  "chrome-win64/chrome.exe",
  "chrome-win/chrome.exe",
];

const onPath = (name: string) =>
  (process.env.PATH ?? "").split(delimiter).some((dir) => dir && existsSync(join(dir, name)));

export function findPlaywrightChromium(cacheRoots?: string[]) {
  const roots =
    cacheRoots ??
    [
      process.env.PLAYWRIGHT_BROWSERS_PATH,
      process.platform === "darwin"
        ? join(homedir(), "Library", "Caches", "ms-playwright")
        : process.platform === "win32"
          ? process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "ms-playwright")
          : join(homedir(), ".cache", "ms-playwright"),
    ].filter((r): r is string => Boolean(r));

  for (const root of roots) {
    if (!existsSync(root)) continue;

    const dirs = readdirSync(root)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));

    for (const dir of dirs) {
      for (const rel of PLAYWRIGHT_CANDIDATES) {
        const bin = join(root, dir, rel);

        if (existsSync(bin)) return bin;
      }
    }
  }
}

function findBrowser(preferPlaywright = false) {
  const env = process.env.FIGWRIGHT_BROWSER;

  if (env === "playwright") {
    const pw = findPlaywrightChromium();

    if (!pw)
      throw new Problem(
        "FIGWRIGHT_BROWSER=playwright was set, but no Playwright Chromium was found. Run `npx playwright install chromium` or unset FIGWRIGHT_BROWSER.",
      );

    return pw;
  }

  if (env) return env;
  const system = () => SYSTEM_BROWSERS.find((b) => (isAbsolute(b) ? existsSync(b) : onPath(b)));
  const found = preferPlaywright ? (findPlaywrightChromium() ?? system()) : (system() ?? findPlaywrightChromium());

  if (!found)
    throw new Problem(
      "No Chromium-based browser found on PATH, in standard install folders, or in Playwright's cache. Set FIGWRIGHT_BROWSER to a Chromium binary, or run `npx playwright install chromium`.",
    );

  return found;
}

// Chromium's SingletonSocket fails on Linux when TMPDIR pushes the socket path past sun_path's 108-byte limit.
function spawnEnv() {
  return process.platform !== "win32" && (process.env.TMPDIR ?? "").length > 60
    ? { ...process.env, TMPDIR: "/tmp" }
    : process.env;
}

const FIGMA_HOSTS = new Set(["www.figma.com", "figma.com"]);
const FIGMA_FILE_PATH = /^\/(design|file|board|slides|make)\//;

// Only a parsed https URL on Figma's own host counts, so a page that merely mentions a Figma URL never receives code.
export function isFigmaFile(url: string) {
  const u = URL.parse(url);

  return u?.protocol === "https:" && FIGMA_HOSTS.has(u.host) && FIGMA_FILE_PATH.test(u.pathname);
}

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

const HEADLESS_ARGS = [
  "--headless=new",
  "--no-first-run",
  "--no-default-browser-check",
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-webgl",
];

export async function launch(url: string) {
  const browser = findBrowser();

  const fix =
    "Set FIGWRIGHT_BROWSER to the path of a Chromium-based browser, such as Chrome, Edge, Brave, Chromium, or `playwright`.";

  const child = spawn(
    browser,
    [
      `--user-data-dir=${PROFILE}`,
      // Its own window class, so a window manager can keep it from taking focus without touching the person's browser.
      "--class=figwright",
      "--remote-debugging-address=127.0.0.1",
      `--remote-debugging-port=${PORT}`,
      url,
    ],
    { detached: true, stdio: "ignore", env: spawnEnv() },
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

export function isFigwrightProfile(profilePath: string | undefined, profile = PROFILE) {
  if (!profilePath) return false;
  const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

  return same(resolve(profilePath, ".."), resolve(profile));
}

type BrowserVersion = { Browser?: string; webSocketDebuggerUrl?: string };

// Refuses a debugging port another program answers on: the browser must run with figwright's profile, verified via chrome://version.
async function verify(): Promise<string> {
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

  return version.webSocketDebuggerUrl;
}

let verified: Promise<string> | undefined;

export async function targets(): Promise<Target[]> {
  if (!(await running())) throw new Problem(`No debugging browser on port ${PORT}. Start it with: figwright browser`);
  await (verified ??= verify());

  // SAFETY: verify() proved the port is the figwright Chromium, whose /json endpoint lists its targets in this form.
  return (await fetch(`${BASE}/json`)).json() as Promise<Target[]>;
}

// A blank tab in a fresh browser context, with its own cookies and storage, so the page it loads never sees the Figma login.
export async function isolatedTab() {
  if (!(await running())) throw new Problem(`No debugging browser on port ${PORT}. Start it with: figwright browser`);
  const webSocketDebuggerUrl = await (verified ??= verify());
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

// Ephemeral headless Chromium on a free port with an empty temp profile, so `capture` needs neither a running browser nor a Figma login.
export async function ephemeralTab() {
  const browser = findBrowser(true);
  const baseTmp = process.platform !== "win32" && tmpdir().length > 60 ? "/tmp" : tmpdir();
  const profile = mkdtempSync(join(baseTmp, "figwright-cap-"));

  const child = spawn(
    browser,
    [
      ...HEADLESS_ARGS,
      `--user-data-dir=${profile}`,
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"], env: spawnEnv() },
  );

  let failed: string | undefined;
  let stderr = "";
  let port: string | undefined;

  child.stderr.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    stderr = (stderr + text).slice(-1000);
    const listening = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);

    if (listening) port ??= listening[1];
  });
  child.once("error", (e) => (failed = e.message));
  child.once("exit", (code, signal) => (failed = `exited with ${signal ?? `code ${code}`}`));

  const cleanup = async () => {
    child.kill();
    await Promise.race([new Promise((done) => child.once("exit", done)), sleep(2000)]);

    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await Promise.race([new Promise((done) => child.once("exit", done)), sleep(500)]);
    }

    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {}
  };

  try {
    const portFile = join(profile, "DevToolsActivePort");

    for (let i = 0; i < 150 && !failed && !port; i++) {
      if (existsSync(portFile)) port = readFileSync(portFile, "utf8").split("\n")[0]?.trim();

      if (!port) await sleep(100);
    }

    const detail = [failed, stderr.trim().split("\n").slice(-3).join(" | ")].filter(Boolean).join(" — ");

    if (!port) throw new Problem(`Could not start headless ${browser}${detail ? `: ${detail}` : ""}`);

    let target: Target | undefined;

    for (let i = 0; i < 50 && !target; i++) {
      try {
        // SAFETY: the port was read from this Chromium's DevToolsActivePort file.
        const list = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as Target[];
        target = list.find((t) => t.type === "page");
      } catch {}

      if (!target) await sleep(100);
    }

    if (!target) throw new Problem(`Headless ${browser} opened no page target.`);
    const page = await connect(target);

    return {
      page,
      async close() {
        page.close();
        await cleanup();
      },
    };
  } catch (e) {
    await cleanup();
    throw e;
  }
}

export function fileKeyOf(url: string) {
  if (!isFigmaFile(url)) return undefined;
  const parts = new URL(url).pathname.split("/");

  return parts[3] === "branch" && parts[4] ? parts[4] : parts[2];
}

export function parseFile(typed: string) {
  const key = /^[A-Za-z0-9]+$/.test(typed) ? typed : fileKeyOf(typed);

  if (!key)
    throw new Problem(
      `"${typed}" is neither a Figma file URL nor a file key. Pass the file's link, such as https://www.figma.com/design/<key>/<name>.`,
    );

  return key;
}

const NODE_ID = /^I?\d+:\d+(?:;I?\d+:\d+)*$/;

export function parseNodeId(input: string): string {
  const trimmed = input.trim();
  let raw = trimmed;

  if (isFigmaFile(trimmed)) {
    const param = URL.parse(trimmed)?.searchParams.get("node-id")?.trim();

    if (!param)
      throw new Problem(
        `Figma URL "${trimmed}" has no node-id query parameter. Copy a layer link or pass a node id such as 1:23.`,
      );
    raw = param;
  } else if (/^https?:\/\//i.test(trimmed)) {
    throw new Problem(`"${trimmed}" is not a Figma file URL. Pass a Figma layer link or a node id such as 1:23.`);
  }

  const normalized = raw.replace(/(\d+)-(\d+)/g, "$1:$2");

  if (!NODE_ID.test(normalized))
    throw new Problem(
      `"${trimmed}" is not a valid Figma node id or layer URL. Pass an id like 1:23, 1-23, or a Figma URL with ?node-id=...`,
    );

  return normalized;
}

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

    // The write lock lives in one tab, so a second tab of the file would not see it.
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

export async function figmaTarget(wanted: string | undefined, command: string, writes: boolean) {
  const key = wanted ? parseFile(wanted) : undefined;

  return pickFile(
    (await targets()).filter((t) => t.type === "page"),
    key,
    command,
    writes,
  );
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

type ConsoleArg = {
  type: string;
  value?: Json;
  description?: string;
};

type ConsoleEvent = {
  type?: string;
  args?: ConsoleArg[];
};

function formatConsole(event: ConsoleEvent): string | null {
  const args = event.args ?? [];

  if (!args.length) return null;
  const text = args.map((a) => (a.value !== undefined ? String(a.value) : (a.description ?? a.type))).join(" ");
  const tag = event.type === "warning" || event.type === "error" ? `figma:${event.type}` : "figma";

  return `[${tag}] ${text}`;
}

type Evaluated<V = unknown> = {
  result: { value?: V; objectId?: string; subtype?: string };
  exceptionDetails?: { exception?: { description?: string }; text: string };
};

export type Write = { command: string; started: number };

// Lease clears a crashed CLI's lock before its expression starts; once started, the promise's .finally() releases it.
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
  const consoleListeners = new Set<(line: string) => void>();
  ws.addEventListener("message", (e) => {
    const msg = JSON.parse(String(e.data));

    if (msg.id !== undefined) {
      pending.get(msg.id)?.(msg);

      return;
    }

    if (msg.method === "Runtime.consoleAPICalled" && consoleListeners.size && msg.params) {
      const line = formatConsole(msg.params);

      if (line !== null) {
        for (const onLine of consoleListeners) onLine(line);
      }
    }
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

  // Symbols such as figma.mixed cannot cross CDP by value, so objects serialize via JSON with symbols mapped to "MIXED".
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

    // SAFETY: the function above returns JSON text or undefined; T is the type the caller's expression evaluates to.
    return (json.result.value === undefined ? undefined : JSON.parse(json.result.value)) as T;
  }

  async function evaluate<T>(expression: string, seconds = 120): Promise<T> {
    return valueOf(
      await send<Evaluated>("Runtime.evaluate", { expression, awaitPromise: true, userGesture: true }, seconds),
      seconds,
    );
  }

  async function write<T>(
    command: string,
    before: () => Promise<void>,
    expression: string,
    seconds: number,
  ): Promise<T> {
    const id = JSON.stringify(crypto.randomUUID());
    const release = `if (globalThis.figwrightWrite?.id === ${id}) { clearTimeout(globalThis.figwrightWrite.lease); delete globalThis.figwrightWrite; }`;
    const leaseSeconds = Math.max(LEASE_SECONDS, seconds);

    const taken = await evaluate<{ held?: Write; href?: string }>(`(() => {
      if (globalThis.figwrightWrite) return { held: globalThis.figwrightWrite };
      globalThis.figwrightWrite = { id: ${id}, command: ${JSON.stringify(command)}, started: Date.now(), lease: setTimeout(() => { ${release} }, ${leaseSeconds * 1000}) };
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

  // Page.bringToFront raises and focuses the window, so call it only when the tab is hidden and would be throttled.
  async function front() {
    if ((await evaluate<string>("document.visibilityState", 10)) !== "visible") await send("Page.bringToFront");
  }

  async function streamConsole(onLine: (line: string) => void): Promise<() => void> {
    await send("Runtime.enable");
    await send("Runtime.discardConsoleEntries").catch(() => {});
    consoleListeners.add(onLine);

    return () => {
      consoleListeners.delete(onLine);
    };
  }

  return { target: t, send, evaluate, write, front, console: streamConsole, close: () => ws.close() };
}

const stillRunning = (command: string, seconds: number) =>
  new Problem(
    `${command} did not finish within ${seconds}s and may still be writing to the file. Run figwright doctor before you retry: it shows a write still in progress.`,
  );

export async function stopBrowser() {
  if (!(await running())) return false;
  const webSocketDebuggerUrl = await (verified ??= verify());
  const browser = await connect({ url: "the browser", webSocketDebuggerUrl });

  try {
    await browser.send("Browser.close");
  } catch {
  } finally {
    browser.close();
  }

  verified = undefined;

  return true;
}

export async function openTab(url: string) {
  if (!(await running())) throw new Problem(`No debugging browser on port ${PORT}. Start it with: figwright browser`);
  const webSocketDebuggerUrl = await (verified ??= verify());
  const pages = (await targets()).filter((t) => t.type === "page");
  const key = fileKeyOf(url);
  const existing = key ? pages.find((t) => fileKeyOf(t.url) === key) : pages.find((t) => t.url === url);

  if (existing) {
    const s = await connect(existing);

    try {
      await s.front();
    } finally {
      s.close();
    }

    return { target: existing, reused: true };
  }

  const browser = await connect({ url: "the browser", webSocketDebuggerUrl });

  try {
    const { targetId } = await browser.send<{ targetId: string }>("Target.createTarget", { url });

    const created: Target = {
      id: targetId,
      type: "page",
      title: "",
      url,
      webSocketDebuggerUrl: `ws://127.0.0.1:${PORT}/devtools/page/${targetId}`,
    };

    return { target: created, reused: false };
  } finally {
    browser.close();
  }
}

export function pickCloseTargets<T extends Pick<Target, "id" | "title" | "url">>(
  tabs: T[],
  wanted: string | undefined,
  duplicates: boolean,
): T[] {
  if (duplicates) {
    const filterKey = wanted ? parseFile(wanted) : undefined;
    const seen = new Set<string>();
    const extras: T[] = [];

    for (const tab of tabs) {
      const key = fileKeyOf(tab.url);

      if (!key || (filterKey && key !== filterKey)) continue;

      if (seen.has(key)) extras.push(tab);
      else seen.add(key);
    }

    return extras;
  }

  if (!wanted) throw new Problem("Name a tab id, Figma URL, or file key to close, or pass --duplicates.");

  const byId = tabs.filter((t) => t.id === wanted);

  if (byId.length) return byId;

  const byUrl = tabs.filter((t) => t.url === wanted);

  if (byUrl.length) return byUrl;

  const key = /^[A-Za-z0-9]+$/.test(wanted) ? wanted : fileKeyOf(wanted);
  const byKey = key ? tabs.filter((t) => fileKeyOf(t.url) === key) : [];

  if (byKey.length) return byKey;

  const open = tabs.length
    ? `Open tabs:\n${tabs.map((t) => `  ${t.id}  ${fileKeyOf(t.url) ?? "-"}  ${t.title}`).join("\n")}`
    : "No tabs are open in the debugging browser.";

  throw new Problem(`No open tab matches "${wanted}". ${open}`);
}

export async function closeTabs(wanted: string | undefined, duplicates: boolean) {
  if (!(await running())) throw new Problem(`No debugging browser on port ${PORT}. Start it with: figwright browser`);
  const webSocketDebuggerUrl = await (verified ??= verify());
  const pages = (await targets()).filter((t) => t.type === "page");
  const matched = pickCloseTargets(pages, wanted, duplicates);

  if (!matched.length) return [];

  const browser = await connect({ url: "the browser", webSocketDebuggerUrl });

  try {
    for (const tab of matched) await browser.send("Target.closeTarget", { targetId: tab.id });
  } finally {
    browser.close();
  }

  return matched.map((t) => ({ id: t.id, title: t.title, url: t.url, fileKey: fileKeyOf(t.url) ?? null }));
}

const FIGMA_PROBE = `(() => {
  if (typeof figma === "object") return "ready";
  if (document.readyState !== "complete" || !document.querySelector("canvas")) return "loading";
  const badge = document.querySelector('[data-testid="view-only-badge"]');
  if (badge) return "view-only";
  for (const el of document.querySelectorAll('button, [role="button"], [role="status"]')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (/^(view only|ask to edit|request edit access)$/i.test((el.textContent || "").trim())) return "view-only";
  }
  return "waiting";
})()`;

export async function figma(target: Target) {
  const session = await connect(target);
  await session.front();
  let viewOnlyHits = 0;

  for (let i = 0; i < 40; i++) {
    const state = await session.evaluate<string>(FIGMA_PROBE);

    if (state === "ready") return session;

    if (state === "view-only") {
      viewOnlyHits++;

      if (viewOnlyHits >= 2) {
        session.close();
        throw new Problem(
          "This Figma file is view-only, so the plugin API (`figma`) is unavailable. " +
            "Duplicate the file to your drafts (or request edit access) and pass the copy's URL. `figwright shot out/tab.png` can still screenshot the tab.",
        );
      }
    } else viewOnlyHits = 0;

    await sleep(500);
  }

  session.close();
  throw new Problem(
    "The Figma tab has no plugin API: `figma` is undefined. Either the file is still loading, or this account only has view access. " +
      "If it is view-only, duplicate the file to your drafts (or request edit access) and pass the copy's URL. `figwright shot out/tab.png` shows the tab state.",
  );
}
