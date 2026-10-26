// Minimal CDP driver for the Figma tab.
// bun scripts/cdp.ts url                      -> print the Figma tab URL
// bun scripts/cdp.ts nav <url>                -> navigate the Figma tab
// bun scripts/cdp.ts run [design]             -> run dist/<design>.js in the page and print its summary
// bun scripts/cdp.ts eval <file.js|-e expr>   -> evaluate in the page, await the result, print JSON
// bun scripts/cdp.ts export <dir>            -> export every screen at 2x via scripts/export.js
// bun scripts/cdp.ts shot <out.png>           -> screenshot the tab
const PORT = process.env.CDP_PORT ?? "9333";
const [cmd, arg, arg2] = process.argv.slice(2);

type Target = { id: string; type: string; url: string; webSocketDebuggerUrl: string };
const targets: Target[] = await (await fetch(`http://localhost:${PORT}/json`)).json();
const tab = targets.find((t) => t.type === "page" && t.url.includes("figma.com"));
if (!tab) throw new Error("No figma.com tab open");

const ws = new WebSocket(tab.webSocketDebuggerUrl);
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

type EvalResult = { result: { value?: unknown; description?: string }; exceptionDetails?: { exception?: { description?: string }; text: string } };
async function evaluate(expression: string) {
  const r = await send<EvalResult>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

if (cmd === "url") console.log(tab.url);
else if (cmd === "nav") {
  await send("Page.navigate", { url: arg });
} else if (cmd === "run") {
  await evaluate(await Bun.file(`dist/${arg ?? "swim-shop"}.js`).text());
  console.log(JSON.stringify(await evaluate("designToFigma"), null, 2));
} else if (cmd === "eval") {
  const code = arg === "-e" ? arg2 : await Bun.file(arg).text();
  console.log(JSON.stringify(await evaluate(code), null, 2));
} else if (cmd === "export") {
  const shots = (await evaluate(await Bun.file("scripts/export.js").text())) as Record<string, string>;
  for (const [name, b64] of Object.entries(shots)) {
    const file = `${arg}/${name.replace(/[^\w]+/g, "-").toLowerCase()}.png`;
    await Bun.write(file, Buffer.from(b64, "base64"));
    console.log(file);
  }
} else if (cmd === "shot") {
  const { data } = await send<{ data: string }>("Page.captureScreenshot", { format: "png" });
  await Bun.write(arg, Buffer.from(data, "base64"));
  console.log(arg);
} else throw new Error(`Unknown command ${cmd}`);
ws.close();
