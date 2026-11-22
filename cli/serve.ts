// Serves the folder of a local page on a free loopback port, so its relative assets load.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, extname, isAbsolute, relative, resolve } from "node:path";
import { Problem } from "./cdp";

/** Browsers refuse stylesheets and module scripts served with the wrong type. */
const MIME = new Map(
  Object.entries({
    ".html": "text/html",
    ".css": "text/css",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
  }),
);

/** The origin snapshots record for a local page, whatever port served it, so two captures of the same page are equal. */
export const STABLE_ORIGIN = "http://localhost:4873";

/** The file a request path names under `root`, a real path. A symlink, or a path that leaves `root`, names nothing. */
export function servedFile(root: string, path: string) {
  const file = resolve(root, `.${path}`);
  const inside = relative(root, file);

  if (inside.startsWith("..") || isAbsolute(inside) || !existsSync(file)) return undefined;

  return realpathSync(file) === file && statSync(file).isFile() ? file : undefined;
}

export async function serve(source: string) {
  const [typed, hash] = source.split("#");
  const path = resolve(typed);

  if (!existsSync(path)) throw new Problem(`No file or folder at ${path}`);
  const isDir = statSync(path).isDirectory();
  const root = realpathSync(isDir ? path : dirname(path));
  const index = isDir ? "index.html" : basename(path);

  const server = createServer((req, res) => {
    let file: string | undefined;

    try {
      file = servedFile(
        root,
        decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname).replace(/\/$/, `/${index}`),
      );
    } catch {}

    if (!file) return res.writeHead(404).end("Not found");
    res
      .writeHead(200, { "content-type": MIME.get(extname(file).toLowerCase()) ?? "application/octet-stream" })
      .end(readFileSync(file));
  });

  await new Promise<void>((done, fail) => server.once("error", fail).listen(0, "127.0.0.1", done));
  // SAFETY: a server listening on a TCP port gives its address as an AddressInfo. Only a pipe or socket path gives a string.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url: `${origin}/${index === "index.html" ? "" : index}${hash ? `#${hash}` : ""}`,
    /** `text` with this server's origin replaced by the stable one. */
    stable: (text: string) => text.replaceAll(origin, STABLE_ORIGIN),
    stop() {
      server.closeAllConnections();
      server.close();
    },
  };
}
