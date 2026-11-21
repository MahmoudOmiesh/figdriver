// Minimal CDP driver for the Figma tab and the Figma Make preview it embeds.
// bun scripts/cdp.ts url                      -> print the Figma tab URL
// bun scripts/cdp.ts nav <url>                -> navigate the Figma tab
// bun scripts/cdp.ts run [design]             -> run dist/<design>.js in the page and print its summary
// bun scripts/cdp.ts eval <file.js|-e expr>   -> evaluate in the page, await the result, print JSON
// bun scripts/cdp.ts export <dir>            -> export every screen at 2x via scripts/export.js
// bun scripts/cdp.ts shot <out.png>           -> screenshot the tab
// bun scripts/cdp.ts capture <design> [url]   -> serialize the Make preview, or the tab open at [url], into designs/<design>/snapshot.json and assets/img/
import { mkdirSync, rmSync } from "node:fs";
import type { Capture } from "../src/snapshot";

const PORT = process.env.CDP_PORT ?? "9333";
const [cmd, arg, arg2] = process.argv.slice(2);

type Target = { id: string; type: string; url: string; webSocketDebuggerUrl: string };
const targets: Target[] = await (await fetch(`http://localhost:${PORT}/json`)).json();
function target(type: string, host: string) {
  const t = targets.find((t) => t.type === type && t.url.includes(host));
  if (!t) throw new Error(`No ${type} target on ${host}`);
  return t;
}

type EvalResult = { result: { value?: unknown }; exceptionDetails?: { exception?: { description?: string }; text: string } };
async function connect(t: Target) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let seq = 0;
  const pending = new Map<number, (msg: { result?: unknown; error?: { message: string } }) => void>();
  ws.addEventListener("message", (e) => {
    const msg = JSON.parse(String(e.data));
    pending.get(msg.id)?.(msg);
  });
  function send<T>(method: string, params: object = {}): Promise<T> {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) =>
      pending.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result as T))),
    );
  }
  async function evaluate(expression: string) {
    const r = await send<EvalResult>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  return { send, evaluate, close: () => ws.close() };
}

async function bundle(entry: string) {
  const result = await Bun.build({ entrypoints: [entry], format: "iife", target: "browser" });
  if (!result.success) throw new AggregateError(result.logs, "build failed");
  return result.outputs[0].text();
}

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg" };

if (cmd === "capture") {
  if (!arg) throw new Error("Usage: capture <design> [url]");
  const frame = await connect(arg2 ? target("page", arg2) : target("iframe", "figma.site"));
  await frame.evaluate(await bundle("src/capture.ts"));
  const { snapshot, bytes } = (await frame.evaluate("designCapture")) as Capture;
  frame.close();
  const dir = `designs/${arg}/assets/img`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [name, asset] of Object.entries(snapshot.assets)) {
    const ext = EXT[asset.mime];
    if (!ext) throw new Error(`Unsupported image type ${asset.mime} for ${asset.url}`);
    await Bun.write(`${dir}/${name}.${ext}`, Buffer.from(bytes[name], "base64"));
  }
  await Bun.write(`designs/${arg}/snapshot.json`, JSON.stringify(snapshot));
  console.log(`designs/${arg}/snapshot.json: ${Object.keys(snapshot.assets).length} images, ${snapshot.viewport.join("x")}`);
} else {
  const tab = target("page", "figma.com");
  const page = await connect(tab);
  if (cmd === "url") console.log(tab.url);
  else if (cmd === "nav") {
    await page.send("Page.navigate", { url: arg });
  } else if (cmd === "run") {
    await page.evaluate(await Bun.file(`dist/${arg ?? "swim-shop"}.js`).text());
    console.log(JSON.stringify(await page.evaluate("designToFigma"), null, 2));
  } else if (cmd === "eval") {
    const code = arg === "-e" ? arg2 : await Bun.file(arg).text();
    console.log(JSON.stringify(await page.evaluate(code), null, 2));
  } else if (cmd === "export") {
    const shots = (await page.evaluate(await Bun.file("scripts/export.js").text())) as Record<string, string>;
    for (const [name, b64] of Object.entries(shots)) {
      const file = `${arg}/${name.replace(/[^\w]+/g, "-").toLowerCase()}.png`;
      await Bun.write(file, Buffer.from(b64, "base64"));
      console.log(file);
    }
  } else if (cmd === "shot") {
    const { data } = await page.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    await Bun.write(arg, Buffer.from(data, "base64"));
    console.log(arg);
  } else throw new Error(`Unknown command ${cmd}`);
  page.close();
}
