import { afterAll, describe, expect, test } from "bun:test";
import { types } from "node:util";
import { createContext, runInContext, type Context } from "node:vm";
import { connect } from "../cli/cdp";

const FILE = "https://www.figma.com/design/AbC123/Scratch";

/** A tab: its page's globals live in a vm context, which a navigation swaps for a fresh one. Its timers never fire. */
const tab = { page: page(FILE), lastLeaseMs: 0, discardCalls: 0, failDiscard: false, delayNextEvalMs: 0 };

function page(href: string): Context {
  return createContext({
    location: { href },
    setTimeout: (_fn: () => void, ms: number) => {
      tab.lastLeaseMs = ms;

      return 0;
    },
    clearTimeout: () => {},
    Date,
  });
}

/** What Chrome answers an evaluation with: a value, or a reference to an object, or the exception it threw. */
type Reply = {
  result: { type?: string; subtype?: string; objectId?: string; value?: unknown };
  exceptionDetails?: { text: string; exception: { description: string } };
};

/** Answers Runtime.evaluate, Runtime.callFunctionOn, Runtime.enable, and Runtime.discardConsoleEntries. */
const objects = new Map<string, unknown>();
let activeWs: { send(data: string): void } | undefined;

const server = Bun.serve({
  port: 0,
  fetch: (req, s) => (s.upgrade(req) ? undefined : new Response("no")),
  websocket: {
    open(ws) {
      activeWs = ws;
    },
    async message(ws, data) {
      const { id, method, params } = JSON.parse(String(data));
      const reply = (result: Reply) => void ws.send(JSON.stringify({ id, result }));

      if (method === "Runtime.enable") {
        // Chrome replays historical buffered logs before acknowledging Runtime.enable.
        ws.send(
          JSON.stringify({
            method: "Runtime.consoleAPICalled",
            params: { type: "log", args: [{ type: "string", value: "historical log" }] },
          }),
        );
        ws.send(JSON.stringify({ id, result: {} }));

        return;
      }

      if (method === "Runtime.discardConsoleEntries") {
        tab.discardCalls++;

        if (tab.failDiscard) {
          ws.send(JSON.stringify({ id, error: { message: "Runtime.discardConsoleEntries is not supported" } }));

          return;
        }

        ws.send(JSON.stringify({ id, result: {} }));

        return;
      }

      if (method !== "Runtime.evaluate" && method !== "Runtime.callFunctionOn") return;

      if (method === "Runtime.evaluate" && tab.delayNextEvalMs > 0) {
        const delay = tab.delayNextEvalMs;
        tab.delayNextEvalMs = 0;
        await Bun.sleep(delay);
      }

      let value: unknown;

      try {
        value =
          method === "Runtime.evaluate"
            ? runInContext(params.expression, tab.page)
            : runInContext(`(${params.functionDeclaration})`, tab.page).call(objects.get(params.objectId));

        if (params.awaitPromise) value = await value;
      } catch (e) {
        return reply({
          result: { type: "object", subtype: "error" },
          exceptionDetails: { text: "Uncaught", exception: { description: String(e) } },
        });
      }

      // The tab's values come from another realm, so `instanceof` cannot tell an object or a promise there.
      if (params.returnByValue || Object(value) !== value) return reply({ result: { value } });
      const objectId = String(objects.size);
      objects.set(objectId, value);
      reply({ result: { type: "object", subtype: types.isPromise(value) ? "promise" : undefined, objectId } });
    },
  },
});

afterAll(() => server.stop(true));

const session = () => connect({ url: FILE, webSocketDebuggerUrl: `ws://127.0.0.1:${server.port}` });
const held = () => runInContext("globalThis.figwrightWrite ?? null", tab.page);

describe("a write", () => {
  test("runs its code and releases the tab once the code's promise settles", async () => {
    tab.page = page(FILE);
    const s = await session();

    const value = await s.write(
      "eval",
      async () => {},
      "Promise.resolve().then(() => globalThis.figwrightWrite.command)",
      5,
    );

    expect(value).toBe("eval");
    expect(held()).toBeNull();
    s.close();
  });

  test("refuses a tab that shows another file than the one it was matched by, and runs nothing", async () => {
    tab.page = page("https://www.figma.com/design/Other9/Elsewhere");
    const s = await session();
    await expect(s.write("eval", async () => {}, "globalThis.ran = true", 5)).rejects.toThrow(
      "now shows https://www.figma.com/design/Other9/Elsewhere",
    );
    await Bun.sleep(50);
    expect([held(), runInContext("globalThis.ran ?? null", tab.page)]).toEqual([null, null]);
    s.close();
  });

  test("releases the tab when its preparation times out, since nothing has written yet", async () => {
    tab.page = page(FILE);
    const s = await session();
    await expect(
      s.write("run", () => s.send("Page.neverAnswered", {}, 0.05), "globalThis.ran = true", 5),
    ).rejects.toThrow("did not answer");
    await Bun.sleep(150);
    expect([held(), runInContext("globalThis.ran ?? null", tab.page)]).toEqual([null, null]);
    s.close();
  });

  test("never runs its code in a page the tab navigated to while it prepared", async () => {
    tab.page = page(FILE);
    const s = await session();
    const navigate = async () => void (tab.page = page(FILE));
    await expect(s.write("eval", navigate, "globalThis.ran = true", 5)).rejects.toThrow("navigated or reloaded");
    await Bun.sleep(50);
    expect(runInContext("globalThis.ran ?? null", tab.page)).toBeNull();
    s.close();
  });

  test("extends the write lease when timeout exceeds the default lease", async () => {
    tab.page = page(FILE);
    tab.lastLeaseMs = 0;
    const s = await session();

    await s.write("eval", async () => {}, "1 + 1", 5);
    expect(tab.lastLeaseMs).toBe(900_000);

    await s.write("eval", async () => {}, "1 + 1", 1200);
    expect(tab.lastLeaseMs).toBe(1_200_000);
    s.close();
  });

  test("fails immediately with a --wait hint when locked, and queues cleanly when wait is enabled", async () => {
    tab.page = page(FILE);
    runInContext(
      `globalThis.figwrightWrite = { id: "other", command: "run", started: Date.now(), lease: 0 }`,
      tab.page,
    );
    const s = await session();

    await expect(s.write("eval", async () => {}, "1 + 1", 5, false)).rejects.toThrow(/--wait/);

    const notices: string[] = [];
    setTimeout(() => runInContext("delete globalThis.figwrightWrite", tab.page), 120);

    const value = await s.write(
      "eval",
      async () => {},
      "2 + 3",
      5,
      true,
      (line) => notices.push(line),
    );

    expect(value).toBe(5);
    expect(notices.some((n) => n.includes("Waiting for figwright run"))).toBe(true);
    expect(held()).toBeNull();

    runInContext(
      `globalThis.figwrightWrite = { id: "other2", command: "eval", started: Date.now(), lease: 0 }`,
      tab.page,
    );
    const idleNotices: string[] = [];
    setTimeout(() => runInContext("delete globalThis.figwrightWrite", tab.page), 120);
    await s.waitIdle(5, (line) => idleNotices.push(line));
    expect(idleNotices.some((n) => n.includes("Waiting for figwright eval"))).toBe(true);
    s.close();
  });

  test("recovers its own write lock after a delayed acquire reply without stranding it", async () => {
    tab.page = page(FILE);
    // Delay the first acquire reply past the 0.1s poll slice while still executing in the tab.
    tab.delayNextEvalMs = 160;
    const s = await session();

    // Give up cleanly if the total deadline expires before the delayed reply, and ensure no lock stays stranded.
    await expect(s.write("eval", async () => {}, "7 + 8", 0.1, true)).rejects.toThrow(/did not respond/);
    await Bun.sleep(100);
    // A late-arriving lock is recognized or cleaned up on subsequent writes / after give-up.
    tab.page = page(FILE);
    tab.delayNextEvalMs = 150;
    const result = await s.write("eval", async () => {}, "7 + 8", 0.3, true);
    expect(result).toBe(15);
    expect(held()).toBeNull();
    s.close();
  });
});

describe("console streaming", () => {
  test("discards historical entries, streams formatted live logs, and stops after dispose", async () => {
    tab.page = page(FILE);
    tab.discardCalls = 0;
    tab.failDiscard = false;
    const s = await session();
    const lines: string[] = [];
    const stop = await s.console((line) => lines.push(line));

    expect(tab.discardCalls).toBe(1);
    expect(lines).toEqual([]);

    activeWs?.send(
      JSON.stringify({
        method: "Runtime.consoleAPICalled",
        params: {
          type: "log",
          args: [
            { type: "string", value: "built" },
            { type: "number", value: 3 },
            { type: "boolean", value: false },
            { type: "object", subtype: "null", value: null },
          ],
        },
      }),
    );
    activeWs?.send(
      JSON.stringify({
        method: "Runtime.consoleAPICalled",
        params: {
          type: "info",
          args: [{ type: "object", description: "FrameNode" }, { type: "undefined" }],
        },
      }),
    );
    activeWs?.send(
      JSON.stringify({
        method: "Runtime.consoleAPICalled",
        params: { type: "warning", args: [{ type: "string", value: "fallback used" }] },
      }),
    );
    activeWs?.send(
      JSON.stringify({
        method: "Runtime.consoleAPICalled",
        params: { type: "error", args: [{ type: "string", value: "boom" }] },
      }),
    );
    activeWs?.send(
      JSON.stringify({
        method: "Runtime.consoleAPICalled",
        params: { type: "clear", args: [] },
      }),
    );

    await Bun.sleep(30);
    expect(lines).toEqual([
      "[figma] built 3 false null",
      "[figma] FrameNode undefined",
      "[figma:warning] fallback used",
      "[figma:error] boom",
    ]);

    stop();
    activeWs?.send(
      JSON.stringify({
        method: "Runtime.consoleAPICalled",
        params: { type: "log", args: [{ type: "string", value: "after stop" }] },
      }),
    );
    await Bun.sleep(30);
    expect(lines).toHaveLength(4);
    s.close();
  });

  test("ignores unsupported Runtime.discardConsoleEntries errors and still streams live logs", async () => {
    tab.page = page(FILE);
    tab.discardCalls = 0;
    tab.failDiscard = true;
    const s = await session();
    const lines: string[] = [];
    const stop = await s.console((line) => lines.push(line));

    expect(tab.discardCalls).toBe(1);
    expect(lines).toEqual([]);

    activeWs?.send(
      JSON.stringify({
        method: "Runtime.consoleAPICalled",
        params: { type: "log", args: [{ type: "string", value: "live message" }] },
      }),
    );
    await Bun.sleep(30);
    expect(lines).toEqual(["[figma] live message"]);
    stop();
    s.close();
  });
});
