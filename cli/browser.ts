import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { connect } from "./cdp";
import { Problem } from "./shared";
import { fileKeyOf, parseFile, pickCloseTargets, pickFile, type Target } from "./target";

const PROFILE = join(homedir(), ".cache", "figdriver-profile");

// Loopback only: the debugging port drives the logged-in Figma session.
export const cdpPort = () => process.env.CDP_PORT ?? "9333";
const cdpBase = () => `http://127.0.0.1:${cdpPort()}`;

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

const HEADLESS_ARGS = [
  "--headless=new",
  "--no-first-run",
  "--no-default-browser-check",
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-webgl",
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
  const env = process.env.FIGDRIVER_BROWSER;

  if (env === "playwright") {
    const pw = findPlaywrightChromium();

    if (!pw)
      throw new Problem(
        "FIGDRIVER_BROWSER=playwright was set, but no Playwright Chromium was found. Run `npx playwright install chromium` or unset FIGDRIVER_BROWSER.",
      );

    return pw;
  }

  if (env) return env;
  const system = () => SYSTEM_BROWSERS.find((b) => (isAbsolute(b) ? existsSync(b) : onPath(b)));
  const found = preferPlaywright ? (findPlaywrightChromium() ?? system()) : (system() ?? findPlaywrightChromium());

  if (!found)
    throw new Problem(
      "No Chromium-based browser found on PATH, in standard install folders, or in Playwright's cache. Set FIGDRIVER_BROWSER to a Chromium binary, or run `npx playwright install chromium`.",
    );

  return found;
}

// Chromium's SingletonSocket fails on Linux when TMPDIR pushes the socket path past sun_path's 108-byte limit.
function spawnEnv() {
  return process.platform !== "win32" && (process.env.TMPDIR ?? "").length > 60
    ? { ...process.env, TMPDIR: "/tmp" }
    : process.env;
}

export function isFigdriverProfile(profilePath: string | undefined, profile = PROFILE) {
  if (!profilePath) return false;
  const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

  return same(resolve(profilePath, ".."), resolve(profile));
}

export async function running() {
  try {
    await fetch(`${cdpBase()}/json/version`);

    return true;
  } catch {
    return false;
  }
}

export async function launch(url: string) {
  const port = cdpPort();
  const browser = findBrowser();

  const fix =
    "Set FIGDRIVER_BROWSER to the path of a Chromium-based browser, such as Chrome, Edge, Brave, Chromium, or `playwright`.";

  const child = spawn(
    browser,
    [
      `--user-data-dir=${PROFILE}`,
      // Its own window class, so a window manager can keep it from taking focus without touching the person's browser.
      "--class=figdriver",
      "--remote-debugging-address=127.0.0.1",
      `--remote-debugging-port=${port}`,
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

  throw new Problem(`${browser} started, but nothing answers on port ${port}. ${fix}`);
}

type BrowserVersion = { Browser?: string; webSocketDebuggerUrl?: string };

// Refuses a debugging port another program answers on: the browser must run with figdriver's profile, verified via chrome://version.
async function verify(port: string): Promise<string> {
  const fix = `Close that program, or set CDP_PORT to a free port and run figdriver browser open.`;
  const answer = await (await fetch(`http://127.0.0.1:${port}/json/version`)).text();
  let version: BrowserVersion = {};

  try {
    version = JSON.parse(answer);
  } catch {}

  if (!version.webSocketDebuggerUrl?.startsWith(`ws://127.0.0.1:${port}/devtools/browser/`)) {
    throw new Problem(
      `Port ${port} answers, but not as a Chromium debugging port, so it is not the figdriver browser. It answered: ${answer.slice(0, 120).trim() || "nothing"}. ${fix}`,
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
      webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${targetId}`,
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
      await browser.send("Target.closeTarget", { targetId }).catch(() => {});
    }
  } finally {
    browser.close();
  }

  if (!isFigdriverProfile(profile)) {
    throw new Problem(
      `The browser on port ${port}, ${version.Browser ?? "of unknown make"}, runs with ${profile ? `the profile ${profile}` : "a profile it does not name"}, so it is not the figdriver browser, whose profile is ${PROFILE}. ${fix}`,
    );
  }

  return version.webSocketDebuggerUrl;
}

let verified: { port: string; promise: Promise<string> } | undefined;

async function verifiedBrowserUrl(): Promise<string> {
  const port = cdpPort();

  if (!(await running())) {
    if (verified?.port === port) verified = undefined;
    throw new Problem(`No debugging browser on port ${port}. Start it with: figdriver browser open`);
  }

  if (verified?.port !== port) {
    const promise = verify(port).catch((e) => {
      if (verified?.port === port) verified = undefined;
      throw e;
    });

    verified = { port, promise };
  }

  return verified.promise;
}

export async function targets(): Promise<Target[]> {
  await verifiedBrowserUrl();

  // SAFETY: verify() proved the port is the figdriver Chromium, whose /json endpoint lists its targets in this form.
  return (await fetch(`${cdpBase()}/json`)).json() as Promise<Target[]>;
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

// A blank tab in a fresh browser context, with its own cookies and storage, so the page it loads never sees the Figma login.
export async function isolatedTab() {
  const webSocketDebuggerUrl = await verifiedBrowserUrl();
  const browser = await connect({ url: "the browser", webSocketDebuggerUrl });
  let browserContextId: string | undefined;

  try {
    ({ browserContextId } = await browser.send<{ browserContextId: string }>("Target.createBrowserContext", {
      disposeOnDetach: true,
    }));

    const { targetId } = await browser.send<{ targetId: string }>("Target.createTarget", {
      url: "about:blank",
      browserContextId,
    });

    const page = await connect({
      url: "the capture tab",
      webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort()}/devtools/page/${targetId}`,
    });

    return {
      page,
      async close() {
        page.close();
        await browser.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
        browser.close();
      },
    };
  } catch (e) {
    if (browserContextId) await browser.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
    browser.close();
    throw e;
  }
}

// Ephemeral headless Chromium on a free port with an empty temp profile, so `capture` needs neither a running browser nor a Figma login.
export async function ephemeralTab() {
  const browser = findBrowser(true);
  const baseTmp = process.platform !== "win32" && tmpdir().length > 60 ? "/tmp" : tmpdir();
  const profile = mkdtempSync(join(baseTmp, "figdriver-cap-"));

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

    // Cold Chromium startup on slow or freshly provisioned Linux hosts can take over 15s before writing DevToolsActivePort.
    for (let i = 0; i < 300 && !failed && !port; i++) {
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

export async function stopBrowser() {
  if (!(await running())) return false;
  const webSocketDebuggerUrl = await verifiedBrowserUrl();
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

/**
 * Focuses the tab that shows `url`, or opens one, in a window of its own with `newWindow`. A Figma file's tab is reused even then,
 * since write commands refuse a file open in two tabs.
 */
export async function openTab(url: string, newWindow = false) {
  const webSocketDebuggerUrl = await verifiedBrowserUrl();
  const pages = (await targets()).filter((t) => t.type === "page");
  const key = fileKeyOf(url);

  const existing = key
    ? pages.find((t) => fileKeyOf(t.url) === key)
    : newWindow
      ? undefined
      : pages.find((t) => t.url === url);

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
    const { targetId } = await browser.send<{ targetId: string }>("Target.createTarget", { url, newWindow });

    const created: Target = {
      id: targetId,
      type: "page",
      title: "",
      url,
      webSocketDebuggerUrl: `ws://127.0.0.1:${cdpPort()}/devtools/page/${targetId}`,
    };

    return { target: created, reused: false };
  } finally {
    browser.close();
  }
}

export async function closeTabs(wanted: string | undefined, duplicates: boolean) {
  const webSocketDebuggerUrl = await verifiedBrowserUrl();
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
