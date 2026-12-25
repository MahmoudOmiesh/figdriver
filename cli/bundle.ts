import esbuild, { type Plugin } from "esbuild-wasm/lib/browser.js";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isFile, Problem, write } from "./shared";

export const SRC = resolve(import.meta.dirname, "../src");

type Target = string | null | Target[] | { [key: string]: Target };

type Manifest = {
  exports?: Target;
  browser?: string | false | { [file: string]: string | false };
  module?: string;
  main?: string;
};

const EXTENSIONS = [".tsx", ".ts", ".mts", ".cts", ".jsx", ".js", ".mjs", ".cjs", ".css", ".json"];
const BUNDLE_SECONDS = 60;
const require = createRequire(import.meta.url);

const LOADERS = new Map(
  Object.entries({
    ".ts": "ts",
    ".mts": "ts",
    ".cts": "ts",
    ".tsx": "tsx",
    ".jsx": "jsx",
    ".json": "json",
    ".css": "css",
    ".txt": "text",
  } as const),
);

function readManifest(root: string, cache?: Map<string, Manifest>): Manifest {
  const cached = cache?.get(root);

  if (cached) return cached;
  const parsed: Manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  cache?.set(root, parsed);

  return parsed;
}

const probe = (base: string) =>
  [
    base,
    base.replace(/\.([mc]?)js(x?)$/, ".$1ts$2"),
    ...EXTENSIONS.map((ext) => base + ext),
    ...EXTENSIONS.map((ext) => join(base, `index${ext}`)),
  ].find(isFile);

function packageOf(dir: string) {
  for (; ; dir = dirname(dir)) {
    if (isFile(join(dir, "package.json"))) return dir;

    if (dirname(dir) === dir) return undefined;
  }
}

function browserAlias(
  root: string | undefined,
  keys: string[],
  cache?: Map<string, Manifest>,
): string | false | undefined {
  const map = root && readManifest(root, cache).browser;

  if (!(map instanceof Object)) return undefined;
  const key = keys.find((k) => Object.hasOwn(map, k));

  return key === undefined ? undefined : map[key];
}

function conditional(target: Target, conditions: string[]): string | undefined {
  if (target === null) return undefined;

  if (Array.isArray(target)) return target.map((t) => conditional(t, conditions)).find((t) => t !== undefined);

  if (!(target instanceof Object)) return target;

  for (const [condition, value] of Object.entries(target)) {
    const found = conditions.includes(condition) ? conditional(value, conditions) : undefined;

    if (found !== undefined) return found;
  }
}

function exported(exports: Target, subpath: string, conditions: string[]) {
  const map = new Map(
    Object.entries(
      exports instanceof Object && !Array.isArray(exports) && Object.keys(exports).some((k) => k.startsWith("."))
        ? exports
        : { ".": exports },
    ),
  );

  const exact = map.get(subpath);

  if (exact !== undefined) return conditional(exact, conditions);

  const patterns = [...map].filter(([k]) => k.includes("*")).sort(([a], [b]) => b.indexOf("*") - a.indexOf("*"));

  for (const [key, target] of patterns) {
    const [pre, post] = key.split("*");

    if (subpath.startsWith(pre) && subpath.endsWith(post) && subpath.length >= pre.length + post.length) {
      return conditional(target, conditions)?.replaceAll("*", subpath.slice(pre.length, subpath.length - post.length));
    }
  }
}

export function packagePath(
  specifier: string,
  from: string,
  kind: "import" | "require",
  cache?: Map<string, Manifest>,
) {
  const [, name, sub = ""] = specifier.match(/^((?:@[^/]+\/)?[^/]+)(\/.*)?$/) ?? [];

  if (!name) return undefined;

  for (let dir = from; ; dir = dirname(dir)) {
    const root = join(dir, "node_modules", name);

    if (isFile(join(root, "package.json"))) {
      const pkg = readManifest(root, cache);

      if (pkg.exports !== undefined) {
        const target = exported(pkg.exports, `.${sub}`, ["browser", "module", kind, "default"]);

        return target && join(root, target);
      }

      const browser = pkg.browser instanceof Object || pkg.browser === false ? undefined : pkg.browser;

      return join(root, sub || (browser ?? pkg.module ?? pkg.main ?? "index"));
    }

    if (dirname(dir) === dir) return undefined;
  }
}

export function resolveImport(
  specifier: string,
  from: string,
  kind: "import" | "require",
  bare: boolean,
  cache?: Map<string, Manifest>,
): string | false | undefined {
  if (bare) {
    const root = packageOf(from);
    const alias = browserAlias(root, [specifier], cache);

    if (alias === false) return false;

    if (alias && alias !== specifier)
      return alias.startsWith(".") ? probe(join(root!, alias)) : resolveImport(alias, from, kind, true, cache);
  }

  const base = bare ? packagePath(specifier, from, kind, cache) : resolve(from, specifier);
  const found = base && probe(base);

  if (!found) return undefined;
  const file = realpathSync(found);
  const root = packageOf(dirname(file));

  if (!root) return file;
  const own = `./${relative(root, file).split(sep).join("/")}`;
  const plain = own.replace(/\.[^./]+$/, "");
  const alias = browserAlias(root, [own, own.slice(2), plain, plain.slice(2)], cache);

  return alias === undefined || alias === own ? file : alias && probe(join(root, alias));
}

export const toEsbuildPath = (path: string) => {
  const posix = path.replaceAll("\\", "/");

  return posix.startsWith("/") ? posix : `/${posix}`;
};

export const fromEsbuildPath = (path: string) => (/^\/[A-Za-z]:(?:\/|$)/.test(path) ? path.slice(1) : path);

function filesPlugin(engine: string): Plugin {
  const manifests = new Map<string, Manifest>();

  return {
    name: "files",
    setup(b) {
      b.onResolve({ filter: /^figdriver$/ }, () => ({ path: toEsbuildPath(join(SRC, engine)) }));
      b.onResolve({ filter: /.*/ }, ({ path, resolveDir, kind }) => {
        const bare = kind !== "entry-point" && !path.startsWith(".") && !isAbsolute(path);

        const found = resolveImport(
          path,
          fromEsbuildPath(resolveDir),
          kind === "require-call" ? "require" : "import",
          bare,
          manifests,
        );

        if (found === false) return { path, namespace: "empty" };

        return found ? { path: toEsbuildPath(found) } : { errors: [{ text: `Could not resolve "${path}"` }] };
      });
      b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "" }));
      b.onLoad({ filter: /.*/, namespace: "file" }, ({ path }) => {
        const file = fromEsbuildPath(path);

        return {
          contents: readFileSync(file),
          loader: LOADERS.get(extname(file)) ?? "js",
          resolveDir: toEsbuildPath(dirname(file)),
        };
      });
    },
  };
}

declare global {
  namespace WebAssembly {
    function compile(bytes: Uint8Array): Promise<Module>;
  }
}

let started: Promise<void> | undefined;

async function start() {
  if (!("self" in globalThis)) Object.assign(globalThis, { self: globalThis });
  const wasmModule = await WebAssembly.compile(readFileSync(require.resolve("esbuild-wasm/esbuild.wasm")));
  await esbuild.initialize({ wasmModule, worker: false });
}

type BundleOptions = {
  define?: Record<string, string>;
  globalName?: string;
  sourcemap?: boolean;
  engine?: string;
};

export async function bundle(
  entry: string,
  { define = {}, globalName, sourcemap = false, engine = "figma/import.ts" }: BundleOptions = {},
) {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stalled = new Promise<never>((_, fail) => {
    timer = setTimeout(
      () =>
        fail(
          new Problem(
            `Bundling ${entry} did not finish in ${BUNDLE_SECONDS}s: esbuild-wasm did not answer. ` +
              "Reinstall figdriver so node_modules/esbuild-wasm/esbuild.wasm is whole, or run figdriver with another Node release (22 or later).",
          ),
        ),
      BUNDLE_SECONDS * 1000,
    );
  });

  const run = async () => {
    await (started ??= start());

    return esbuild.build({
      entryPoints: [entry],
      absWorkingDir: toEsbuildPath(process.cwd()),
      bundle: true,
      write: false,
      format: "iife",
      globalName,
      platform: "browser",
      define,
      plugins: [filesPlugin(engine)],
      tsconfigRaw: {},
      sourcemap: sourcemap && "inline",
      sourcesContent: false,
      logLevel: "silent",
    });
  };

  const result = await Promise.race([run(), stalled]).finally(() => clearTimeout(timer));

  return result.outputFiles[0].text;
}

const EVAL_URL = "figdriver-eval.js";
const INLINE_MAP = "//# sourceMappingURL=data:application/json;base64,";
const SINGLE_LINE_WRAPPER_PREFIX = "(() => { ";
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

type SourceMap = { sources: string[]; mappings: string };

function vlq(segment: string) {
  const values: number[] = [];
  let value = 0;
  let shift = 0;

  for (const ch of segment) {
    const digit = BASE64.indexOf(ch);

    if (digit < 0) throw new Error(`Bad base64 VLQ digit "${ch}" in a source map.`);
    value += (digit & 31) << shift;

    if (digit & 32) shift += 5;
    else {
      values.push(value & 1 ? -(value >>> 1) : value >>> 1);
      value = shift = 0;
    }
  }

  return values;
}

function decodeMappings(mappings: string): [number, number, number, number][][] {
  let [source, line, column] = [0, 0, 0];

  return mappings.split(";").map((text) => {
    let generated = 0;

    return text.split(",").flatMap((segment) => {
      if (!segment) return [];
      const v = vlq(segment);
      generated += v[0];

      if (v.length < 4) return [];
      source += v[1];
      line += v[2];
      column += v[3];

      return [[generated, source, line, column] satisfies [number, number, number, number]];
    });
  });
}

function mapStack(text: string, map: SourceMap, name: string) {
  const lines = decodeMappings(map.mappings);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  return text.replace(new RegExp(`${escaped}:(\\d+):(\\d+)`, "g"), (frame, line: string, column: string) => {
    const segments = lines[Number(line) - 1];

    if (!segments?.length) return frame;
    const at = Number(column) - 1;
    const hit = segments.findLast(([generated]) => generated <= at) ?? segments[0];
    const source = map.sources[hit[1]];

    return source === undefined ? frame : `${source}:${hit[2] + 1}:${hit[3] + 1}`;
  });
}

export async function bundleEval(entry: string) {
  const text = await bundle(entry, { globalName: "__figdriverEval", sourcemap: true });
  const at = text.lastIndexOf(INLINE_MAP);
  const map: SourceMap = JSON.parse(Buffer.from(text.slice(at + INLINE_MAP.length).trim(), "base64").toString("utf8"));

  return {
    code: `${SINGLE_LINE_WRAPPER_PREFIX}${text.slice(0, at)}\n const mod = __figdriverEval; const out = mod && "default" in mod ? mod.default : mod; return typeof out === "function" ? out() : out; })()\n//# sourceURL=${EVAL_URL}`,
    mapStack: (stack: string) => mapStack(stack, map, EVAL_URL),
  };
}

function stripComments(svg: string) {
  let out = svg;

  for (let prev = ""; out !== prev;) {
    prev = out;
    out = out.replace(/<!--[\s\S]*?-->/g, "");
  }

  return out;
}

export function writeAssets(root: string, out = `${root}/assets.gen.ts`, assets = `${root}/assets`) {
  const read = (dir: string, ext: RegExp, encode: (file: string) => string) =>
    existsSync(dir)
      ? Object.fromEntries(
          readdirSync(dir)
            .filter((f) => ext.test(f))
            .sort()
            .map((f) => [f.replace(ext, ""), encode(`${dir}/${f}`)]),
        )
      : {};

  const base64 = (f: string) => readFileSync(f).toString("base64");
  const encoded = read(`${assets}/img`, /\.(png|jpe?g)$/, base64);
  const videos = read(`${assets}/video`, /\.(mp4|webm|mov)$/, base64);

  const icons = read(`${root}/assets/icons`, /\.svg$/, (f) =>
    stripComments(readFileSync(f, "utf8")).replace(/\s+/g, " ").trim(),
  );

  const stage = mkdtempSync(join(dirname(out), ".figdriver-assets-"));
  const generated = join(stage, "assets.gen.ts");

  try {
    writeFileSync(
      generated,
      `// Generated by figdriver. Do not edit.\n` +
        `export const images = ${JSON.stringify(encoded)} as const;\n` +
        `export const videos = ${JSON.stringify(videos)} as const;\n` +
        `export const icons = ${JSON.stringify(icons, null, 1)} as const;\n` +
        `export type ImageName = keyof typeof images;\nexport type VideoName = keyof typeof videos;\nexport type IconSvgName = keyof typeof icons;\n`,
    );
    renameSync(generated, out);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

const detectSlidesInSource = (specSource: string) => /\bslides\s*:\s*true\b/.test(specSource);

const manifestOf = (specSource: string) => ({
  name: "figdriver",
  id: "figdriver-local",
  api: "1.0.0",
  main: "code.js",
  editorType: detectSlidesInSource(specSource) ? ["figma", "slides"] : ["figma"],
  documentAccess: "dynamic-page",
});

function entryOf(dir: string) {
  const entry = `${dir}/index.ts`;

  if (!existsSync(entry))
    throw new Problem(
      `No ${entry}. A design needs an index.ts entry (run \`figdriver --help\` or see https://github.com/MahmoudOmiesh/figdriver/blob/main/skills/figdriver/references/import.md).`,
    );
  writeAssets(dir);

  return entry;
}

export const bundlePreview = (dir: string) => bundle(entryOf(dir), { engine: "core/preview.ts" });

export async function buildDesign(dir: string) {
  const entry = entryOf(dir);
  const out = `${dir}/out/${basename(resolve(dir))}.js`;
  const list = [`${dir}/assets.gen.ts`, out, `${dir}/out/plugin/code.js`, `${dir}/out/plugin/manifest.json`];
  write(out, await bundle(entry, { define: { IS_PLUGIN: "false" } }));
  write(list[2], await bundle(entry, { define: { IS_PLUGIN: "true" } }));
  write(list[3], `${JSON.stringify(manifestOf(readFileSync(entry, "utf8")), null, 2)}\n`);

  return { dir, out, files: list };
}
