import { afterAll, describe, expect, test } from "bun:test";
import { types } from "node:util";
import { createContext, runInContext, type Context } from "node:vm";
import { connect } from "../cli/cdp";

const FILE = "https://www.figma.com/design/AbC123/Scratch";

/** A tab: its page's globals live in a vm context, which a navigation swaps for a fresh one. Its timers never fire. */
const tab = { page: page(FILE) };

function page(href: string): Context {
  return createContext({ location: { href }, setTimeout: () => 0, clearTimeout: () => {}, Date });
}

/** What Chrome answers an evaluation with: a value, or a reference to an object, or the exception it threw. */
type Reply = {
  result: { type?: string; subtype?: string; objectId?: string; value?: unknown };
  exceptionDetails?: { text: string; exception: { description: string } };
};

/** Answers Runtime.evaluate and Runtime.callFunctionOn the way Chrome does, and leaves every other method unanswered. */
const objects = new Map<string, unknown>();

const server = Bun.serve({
  port: 0,
  fetch: (req, s) => (s.upgrade(req) ? undefined : new Response("no")),
  websocket: {
    async message(ws, data) {
      const { id, method, params } = JSON.parse(String(data));
      const reply = (result: Reply) => void ws.send(JSON.stringify({ id, result }));

      if (method !== "Runtime.evaluate" && method !== "Runtime.callFunctionOn") return;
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
});
