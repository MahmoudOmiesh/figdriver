import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromEsbuildPath, packagePath, resolveImport, toEsbuildPath } from "../cli/bundle";
import { serve, servedFile, STABLE_ORIGIN } from "../cli/capture";
import { swapIn } from "../cli/shared";

const root = realpathSync(mkdtempSync(join(tmpdir(), "figdriver-files-")));

afterAll(() => rmSync(root, { recursive: true, force: true }));

function tree(dir: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }

  return dir;
}

describe("the local page server", () => {
  const site = tree(join(root, "site"), { "index.html": "<p>hi</p>", "css/a.css": "p{}" });
  tree(root, { "secret.txt": "secret" });
  symlinkSync(join(root, "secret.txt"), join(site, "link.txt"));
  symlinkSync(join(site, "css"), join(site, "styles"));

  test("serves files inside the page's folder, and refuses symlinks, even to a folder inside, and paths that leave the folder", () => {
    expect(servedFile(site, "/css/a.css")).toBe(join(site, "css/a.css"));

    for (const path of [
      "/link.txt",
      "/styles/a.css",
      "/../secret.txt",
      "/css/../../secret.txt",
      "/css",
      "/missing.html",
    ]) {
      expect(servedFile(site, path)).toBeUndefined();
    }
  });

  test("runs while port 4873 is taken, and records the page under one stable origin whatever port it got", async () => {
    const holder = createServer();
    await new Promise<void>((done) => holder.once("error", () => done()).listen(4873, "127.0.0.1", done));
    const server = await serve(join(site, "index.html"));

    try {
      expect(new URL(server.url).port).not.toBe("4873");
      expect(await (await fetch(server.url)).text()).toBe("<p>hi</p>");
      expect((await fetch(new URL("/link.txt", server.url))).status).toBe(404);
      const css = new URL("/css/a.css", server.url).href;
      expect(server.stable(JSON.stringify({ url: server.url, bg: `url("${css}")` }))).toBe(
        JSON.stringify({ url: `${STABLE_ORIGIN}/`, bg: `url("${STABLE_ORIGIN}/css/a.css")` }),
      );
    } finally {
      server.stop();
      holder.close();
    }
  });
});

describe("swapping staged files in", () => {
  test("replaces every destination when all moves succeed, and creates those that did not exist, as on a first capture", () => {
    const dir = tree(join(root, "ok"), {
      "snapshot.json": "old",
      "assets/img/a.png": "old",
      "stage/snapshot.json": "new",
      "stage/assets/img/b.png": "new",
    });

    swapIn([
      [`${dir}/stage/snapshot.json`, `${dir}/snapshot.json`],
      [`${dir}/stage/assets/img`, `${dir}/assets/img`],
    ]);
    expect(readFileSync(`${dir}/snapshot.json`, "utf8")).toBe("new");
    expect([existsSync(`${dir}/assets/img/a.png`), existsSync(`${dir}/assets/img/b.png`)]).toEqual([false, true]);
    const first = tree(join(root, "first"), { "stage/assets/img/a.png": "new" });
    swapIn([[`${first}/stage/assets/img`, `${first}/assets/img`]]);
    expect(readFileSync(`${first}/assets/img/a.png`, "utf8")).toBe("new");
  });

  test("puts every destination back as it was when a later move fails", () => {
    const dir = tree(join(root, "fail"), {
      "snapshot.json": "old",
      "assets/img/a.png": "old",
      "stage/snapshot.json": "new",
    });

    expect(() =>
      swapIn([
        [`${dir}/stage/snapshot.json`, `${dir}/snapshot.json`],
        [`${dir}/stage/assets/img`, `${dir}/assets/img`],
        [`${dir}/stage/index.ts`, `${dir}/index.ts`],
      ]),
    ).toThrow();
    expect(readFileSync(`${dir}/snapshot.json`, "utf8")).toBe("old");
    expect(readFileSync(`${dir}/assets/img/a.png`, "utf8")).toBe("old");
    expect(existsSync(`${dir}/index.ts`)).toBe(false);
  });
});

describe("a spec's bare imports", () => {
  const app = tree(join(root, "app"), {
    "node_modules/dual/package.json": JSON.stringify({
      exports: {
        ".": { node: "./node.js", browser: "./browser.js", default: "./node.js" },
        "./util/*": { node: "./n/*.js", default: "./b/*.js" },
      },
    }),
    "node_modules/legacy/package.json": JSON.stringify({ main: "./node.js", browser: "./browser.js" }),
    "node_modules/@scope/plain/package.json": JSON.stringify({ main: "lib/main.js" }),
    "node_modules/required/package.json": JSON.stringify({ exports: { import: "./esm.js", require: "./cjs.js" } }),
    "src/index.ts": "",
  });

  test("take a package's browser entry over its Node one", () => {
    expect(packagePath("dual", join(app, "src"), "import")).toBe(join(app, "node_modules/dual/browser.js"));
    expect(packagePath("dual/util/x", join(app, "src"), "import")).toBe(join(app, "node_modules/dual/b/x.js"));
    expect(packagePath("legacy", join(app, "src"), "import")).toBe(join(app, "node_modules/legacy/browser.js"));
  });

  test("follow main, subpaths and the kind of import otherwise", () => {
    expect(packagePath("@scope/plain", join(app, "src"), "import")).toBe(
      join(app, "node_modules/@scope/plain/lib/main.js"),
    );
    expect(packagePath("@scope/plain/extra", join(app, "src"), "import")).toBe(
      join(app, "node_modules/@scope/plain/extra"),
    );
    expect(packagePath("required", join(app, "src"), "require")).toBe(join(app, "node_modules/required/cjs.js"));
    expect(packagePath("missing", join(app, "src"), "import")).toBeUndefined();
  });
});

describe("a package linked into node_modules, as pnpm links it", () => {
  const app = tree(join(root, "pnpm"), {
    "node_modules/.pnpm/outer@1.0.0/node_modules/outer/package.json": JSON.stringify({ main: "index.js" }),
    "node_modules/.pnpm/outer@1.0.0/node_modules/outer/index.js": "",
    "node_modules/.pnpm/inner@1.0.0/node_modules/inner/package.json": JSON.stringify({ main: "index.js" }),
    "node_modules/.pnpm/inner@1.0.0/node_modules/inner/index.js": "",
    "src/index.ts": "",
  });

  symlinkSync(join(app, "node_modules/.pnpm/outer@1.0.0/node_modules/outer"), join(app, "node_modules/outer"));
  symlinkSync(
    join(app, "node_modules/.pnpm/inner@1.0.0/node_modules/inner"),
    join(app, "node_modules/.pnpm/outer@1.0.0/node_modules/inner"),
  );

  test("resolves to its real path, so its own dependencies resolve from beside it", () => {
    const outer = join(app, "node_modules/.pnpm/outer@1.0.0/node_modules/outer/index.js");
    expect(resolveImport("outer", join(app, "src"), "import", true)).toBe(outer);
    expect(resolveImport("inner", join(outer, ".."), "import", true)).toBe(
      join(app, "node_modules/.pnpm/inner@1.0.0/node_modules/inner/index.js"),
    );
  });
});

describe("a package's browser map", () => {
  const app = tree(join(root, "mapped"), {
    "node_modules/mapped/package.json": JSON.stringify({
      main: "./node.js",
      browser: { "./node.js": "./browser.js", "./lib/disk.js": false, fs: false, os: "./shim/os.js" },
    }),
    "node_modules/mapped/node.js": "",
    "node_modules/mapped/browser.js": "",
    "node_modules/mapped/lib/disk.js": "",
    "node_modules/mapped/shim/os.js": "",
    "src/index.ts": "",
  });

  const pkg = join(app, "node_modules/mapped");

  test("applies to the package's own files and the names it imports, and false leaves an empty module", () => {
    expect(resolveImport("./lib/disk", pkg, "import", false)).toBe(false);
    expect(resolveImport("fs", pkg, "import", true)).toBe(false);
    expect(resolveImport("os", pkg, "require", true)).toBe(join(pkg, "shim/os.js"));
  });

  test("does not reach imports from outside the package, or files in no package at all", () => {
    expect(resolveImport("fs", join(app, "src"), "import", true)).toBeUndefined();
    expect(resolveImport("./index.ts", join(app, "src"), "import", false)).toBe(join(app, "src/index.ts"));
  });
});

describe("esbuild-wasm path translation", () => {
  test("maps Windows drive paths to POSIX-rooted paths and back while leaving POSIX paths unchanged", () => {
    const win = "C:\\Users\\runner\\AppData\\Local\\Temp\\index.ts";
    expect(toEsbuildPath(win)).toBe("/C:/Users/runner/AppData/Local/Temp/index.ts");
    expect(fromEsbuildPath(toEsbuildPath(win))).toBe("C:/Users/runner/AppData/Local/Temp/index.ts");
    expect(toEsbuildPath("/home/user/index.ts")).toBe("/home/user/index.ts");
    expect(fromEsbuildPath("/home/user/index.ts")).toBe("/home/user/index.ts");
  });
});
