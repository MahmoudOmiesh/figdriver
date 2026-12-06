import { setTimeout as sleep } from "node:timers/promises";
import { Problem } from "./shared";
import { fileKeyOf, type Target } from "./target";

export class Timeout extends Problem {}

export type Session = Awaited<ReturnType<typeof connect>>;

export type Write = { command: string; started: number };

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

type ConsoleArg = { type: string; value?: Json; description?: string };

type ConsoleEvent = { type?: string; args?: ConsoleArg[] };

type Evaluated<V = unknown> = {
  result: { value?: V; objectId?: string; subtype?: string };
  exceptionDetails?: { exception?: { description?: string }; text: string };
};

// Lease clears a crashed CLI's lock before its expression starts; once started, the promise's .finally() releases it.
const LEASE_SECONDS = 900;
const CONNECT_TIMEOUT_MS = 15_000;
const WAIT_POLL_MS = 500;
const WAIT_LOG_MS = 15_000;
const MAX_RESPONSIVE_MISSES = 40;

export const inProgress = (w: Write, now = Date.now()) =>
  `figdriver ${w.command}, started ${Math.max(0, Math.round((now - w.started) / 1000))}s ago`;

const stillRunning = (command: string, seconds: number) =>
  new Problem(
    `${command} did not finish within ${seconds}s and may still be writing to the file. Run figdriver doctor before you retry: it shows a write still in progress.`,
  );

function formatConsole(event: ConsoleEvent): string | null {
  const args = event.args ?? [];

  if (!args.length) return null;
  const text = args.map((a) => (a.value !== undefined ? String(a.value) : (a.description ?? a.type))).join(" ");
  const tag = event.type === "warning" || event.type === "error" ? `figma:${event.type}` : "figma";

  return `[${tag}] ${text}`;
}

type PollStep<T> = { done: true; value: T } | { done: false; notice: string };

async function pollUntil<T>(
  seconds: number,
  onWait: ((line: string) => void) | undefined,
  attempt: (sliceSeconds: number) => Promise<PollStep<T>>,
): Promise<T> {
  const deadline = Date.now() + seconds * 1000;
  let lastNotice = 0;

  const notify = (line: string) => {
    const now = Date.now();

    if (now - lastNotice >= WAIT_LOG_MS) {
      onWait?.(line);
      lastNotice = now;
    }
  };

  for (;;) {
    const remainingMs = Math.max(0, deadline - Date.now());
    const sliceSeconds = Math.max(0.1, Math.min(15, remainingMs / 1000 || 0.1));
    let step: PollStep<T>;

    try {
      step = await attempt(sliceSeconds);
    } catch (e) {
      if (!(e instanceof Timeout)) throw e;

      if (Date.now() >= deadline)
        throw new Timeout(
          `The tab did not respond within ${Math.round(seconds)}s. Keep the browser window visible or run figdriver doctor to check it.`,
        );
      notify("Waiting for the Figma tab to respond...");
      await sleep(Math.min(WAIT_POLL_MS, Math.max(0, deadline - Date.now())));
      continue;
    }

    if (step.done) return step.value;
    notify(step.notice);
    const left = deadline - Date.now();

    if (left <= 0) throw new Timeout(step.notice);
    await sleep(Math.min(WAIT_POLL_MS, left));
  }
}

export async function connect<T extends Pick<Target, "url" | "webSocketDebuggerUrl">>(t: T) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.close();
      reject(new Problem(`Timed out attaching to the tab at ${t.url}`));
    }, CONNECT_TIMEOUT_MS);

    ws.addEventListener(
      "open",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );

    ws.addEventListener(
      "error",
      () => {
        clearTimeout(timer);
        reject(new Problem(`Could not attach to the tab at ${t.url}`));
      },
      { once: true },
    );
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

  function send<R>(method: string, params: { [name: string]: Json | undefined } = {}, seconds = 30): Promise<R> {
    if (ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Problem(`The tab at ${t.url} is no longer connected.`));
    }

    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(
          new Timeout(
            `The tab did not answer ${method} within ${seconds}s. Another figdriver command may be busy on this tab (pass --wait to wait for it), or the browser window is hidden and throttled: keep it visible and rerun.`,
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

        // SAFETY: CDP answers each method with that method's result, and R is the result type its caller names for `method`.
        resolve(m.result as R);
      });
    });
  }

  const thrown = (r: Evaluated) =>
    r.exceptionDetails && new Problem(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);

  // Symbols such as figma.mixed cannot cross CDP by value, so objects serialize via JSON with symbols mapped to "MIXED".
  async function valueOf<R>(r: Evaluated, seconds: number): Promise<R> {
    const error = thrown(r);

    if (error) throw error;

    if (!r.result.objectId) {
      // SAFETY: CDP returned the value as JSON data, and R is the type of the JSON the caller's expression evaluates to.
      return r.result.value as R;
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

    // SAFETY: the function above returns JSON text or undefined; R is the type the caller's expression evaluates to.
    return (json.result.value === undefined ? undefined : JSON.parse(json.result.value)) as R;
  }

  async function evaluate<R>(expression: string, seconds = 120): Promise<R> {
    return valueOf(
      await send<Evaluated>("Runtime.evaluate", { expression, awaitPromise: true, userGesture: true }, seconds),
      seconds,
    );
  }

  async function waitIdle(seconds = 600, onWait?: (line: string) => void): Promise<void> {
    let lastHeld: Write | undefined;

    try {
      await pollUntil<void>(seconds, onWait, async (slice) => {
        const held = await evaluate<Write | null>("globalThis.figdriverWrite ?? null", slice);

        if (!held) return { done: true, value: undefined };
        lastHeld = held;

        return { done: false, notice: `Waiting for ${inProgress(held)} to finish...` };
      });
    } catch (e) {
      if (lastHeld && e instanceof Timeout)
        throw new Problem(
          `${inProgress(lastHeld)}, is still writing to this file after waiting ${seconds}s. Run figdriver doctor to check it, or reload the Figma tab if no figdriver command is running.`,
        );
      throw e;
    }
  }

  async function write<R>(
    command: string,
    before: () => Promise<void>,
    expression: string,
    seconds: number,
    wait = false,
    onWait?: (line: string) => void,
  ): Promise<R> {
    const id = JSON.stringify(crypto.randomUUID());
    const release = `if (globalThis.figdriverWrite?.id === ${id}) { clearTimeout(globalThis.figdriverWrite.lease); delete globalThis.figdriverWrite; }`;
    const leaseSeconds = Math.max(LEASE_SECONDS, seconds);

    const acquireExpr = `(() => {
      if (globalThis.figdriverWrite && globalThis.figdriverWrite.id !== ${id}) return { held: globalThis.figdriverWrite };
      if (globalThis.figdriverWrite?.id === ${id}) clearTimeout(globalThis.figdriverWrite.lease);
      globalThis.figdriverWrite = { id: ${id}, command: ${JSON.stringify(command)}, started: Date.now(), lease: setTimeout(() => { ${release} }, ${leaseSeconds * 1000}) };
      return { href: location.href };
    })()`;

    const releaseNow = () => evaluate(release, 10).catch(() => {});

    const lockBusy = (held: Write) =>
      new Problem(
        `${inProgress(held)}, is still writing to this file. Pass --wait to wait for it, or retry once figdriver doctor no longer lists it. Two writes at once can undo each other. If no figdriver command is running, reload the Figma tab to clear it.`,
      );

    let taken: { held?: Write; href?: string };

    if (!wait) {
      try {
        taken = await evaluate<{ held?: Write; href?: string }>(acquireExpr, 120);
      } catch (e) {
        if (e instanceof Timeout) await releaseNow();
        throw e;
      }

      if (taken.held) throw lockBusy(taken.held);
    } else {
      let lastHeld: Write | undefined;

      try {
        taken = await pollUntil(seconds, onWait, async (slice) => {
          const res = await evaluate<{ held?: Write; href?: string }>(acquireExpr, slice);

          if (!res.held) return { done: true, value: res };
          lastHeld = res.held;

          return { done: false, notice: `Waiting for ${inProgress(res.held)} to finish...` };
        });
      } catch (e) {
        await releaseNow();

        if (lastHeld && e instanceof Timeout) throw lockBusy(lastHeld);
        throw e;
      }
    }

    if (fileKeyOf(taken.href!) !== fileKeyOf(t.url)) {
      await releaseNow();
      throw new Problem(
        `The tab figdriver matched to ${t.url} now shows ${taken.href}, so nothing was written. Open the file there again, then retry.`,
      );
    }

    try {
      await before();
    } catch (e) {
      await releaseNow();
      throw e;
    }

    // In the same evaluate as the code, so the code never runs in a page the tab navigated to while `before` ran.
    const guard = `if (globalThis.figdriverWrite?.id !== ${id}) throw new Error("The Figma tab navigated or reloaded while figdriver prepared the ${command}, so nothing was written. Retry.");`;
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
      await releaseNow();

      return valueOf(r, seconds);
    }

    try {
      const settled = await send<Evaluated>(
        "Runtime.callFunctionOn",
        {
          objectId: r.result.objectId,
          awaitPromise: true,
          functionDeclaration: `function () { if (globalThis.figdriverWrite?.id === ${id}) clearTimeout(globalThis.figdriverWrite.lease); return this.finally(() => { ${release} }); }`,
        },
        seconds,
      );

      return await valueOf(settled, seconds);
    } catch (e) {
      throw e instanceof Timeout ? stillRunning(command, seconds) : e;
    }
  }

  // Page.bringToFront raises and focuses the window, so call it only when the tab is hidden and would be throttled.
  async function front(seconds = 10) {
    if ((await evaluate<string>("document.visibilityState", seconds)) !== "visible")
      await send("Page.bringToFront", {}, seconds);
  }

  async function streamConsole(onLine: (line: string) => void): Promise<() => void> {
    await send("Runtime.enable");
    await send("Runtime.discardConsoleEntries").catch(() => {});
    consoleListeners.add(onLine);

    return () => {
      consoleListeners.delete(onLine);
    };
  }

  return { target: t, send, evaluate, write, waitIdle, front, console: streamConsole, close: () => ws.close() };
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

const NO_FIGMA_API =
  "The Figma tab has no plugin API: `figma` is undefined. Either the file is still loading, or this account only has view access. " +
  "If it is view-only, duplicate the file to your drafts (or request edit access) and pass the copy's URL. `figdriver browser screenshot out/tab.png` shows the tab state.";

const VIEW_ONLY_ERROR =
  "This Figma file is view-only, so the plugin API (`figma`) is unavailable. " +
  "Duplicate the file to your drafts (or request edit access) and pass the copy's URL. `figdriver browser screenshot out/tab.png` can still screenshot the tab.";

export async function figma(target: Target, wait = false, waitSeconds = 600, onWait?: (line: string) => void) {
  const session = await connect(target);
  const deadline = Date.now() + waitSeconds * 1000;

  try {
    if (wait) {
      await pollUntil<void>(waitSeconds, onWait, async (slice) => {
        await session.front(slice);

        return { done: true, value: undefined };
      });
    } else {
      await session.front();
    }

    let viewOnlyHits = 0;
    let responsiveMisses = 0;

    if (!wait) {
      for (let i = 0; i < MAX_RESPONSIVE_MISSES; i++) {
        const state = await session.evaluate<string>(FIGMA_PROBE, 120);

        if (state === "ready") return session;

        if (state === "view-only") {
          if (++viewOnlyHits >= 2) throw new Problem(VIEW_ONLY_ERROR);
        } else viewOnlyHits = 0;

        await sleep(WAIT_POLL_MS);
      }

      throw new Problem(NO_FIGMA_API);
    }

    const remaining = Math.max(0.1, (deadline - Date.now()) / 1000);

    return await pollUntil(remaining, onWait, async (slice) => {
      const state = await session.evaluate<string>(FIGMA_PROBE, slice);

      if (state === "ready") return { done: true, value: session };

      if (state === "view-only") {
        if (++viewOnlyHits >= 2) throw new Problem(VIEW_ONLY_ERROR);
      } else viewOnlyHits = 0;

      if (++responsiveMisses >= MAX_RESPONSIVE_MISSES) throw new Problem(NO_FIGMA_API);

      return { done: false, notice: "Waiting for Figma to load..." };
    });
  } catch (e) {
    session.close();
    throw e;
  }
}
