// Where an import in a spec resolves. The bundle runs in Figma's browser sandbox, so a package's browser entry wins over its Node one.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

type Manifest = { exports?: unknown; browser?: unknown; module?: string; main?: string };

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile();
const manifest = (root: string): Manifest => JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const EXTENSIONS = [".tsx", ".ts", ".jsx", ".js", ".css", ".json"];

/** The file `base` names, probed as esbuild does: as written, as TypeScript, with each extension, then as a folder's index. */
const probe = (base: string) =>
  [base, base.replace(/\.([mc]?)js(x?)$/, ".$1ts$2"), ...EXTENSIONS.map((ext) => base + ext), ...EXTENSIONS.map((ext) => join(base, `index${ext}`))].find(isFile);

/** The folder of the package that holds `dir`: the nearest one at or above it with a package.json. */
function packageOf(dir: string) {
  for (; ; dir = dirname(dir)) {
    if (isFile(join(dir, "package.json"))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

/** What the object-valued "browser" field of the package at `root` maps the first of `keys` it names to: a path or name, or false for nothing. */
function browserAlias(root: string | undefined, keys: string[]): string | false | undefined {
  const map = root && manifest(root).browser;
  if (!map || typeof map !== "object") return undefined;
  const key = keys.find((k) => Object.hasOwn(map, k));
  const to = key === undefined ? undefined : (map as Record<string, unknown>)[key];
  return to === false || typeof to === "string" ? to : undefined;
}

/**
 * The real path of the file an import resolves to for the browser, or false when a package's "browser" field replaces it with an empty module. A
 * "browser" object applies to the bare names the package imports and to its own files, as esbuild applies it.
 */
export function resolveImport(specifier: string, from: string, kind: "import" | "require", bare: boolean): string | false | undefined {
  if (bare) {
    const root = packageOf(from);
    const alias = browserAlias(root, [specifier]);
    if (alias === false) return false;
    if (alias && alias !== specifier) return alias.startsWith(".") ? probe(join(root!, alias)) : resolveImport(alias, from, kind, true);
  }
  const base = bare ? packagePath(specifier, from, kind) : resolve(from, specifier);
  const found = base && probe(base);
  if (!found) return undefined;
  // pnpm links each package into node_modules from its own store folder, beside its dependencies, so its imports resolve from there.
  const file = realpathSync(found);
  const root = packageOf(dirname(file));
  if (!root) return file;
  const own = `./${relative(root, file).split(sep).join("/")}`;
  const plain = own.replace(/\.[^./]+$/, "");
  const alias = browserAlias(root, [own, own.slice(2), plain, plain.slice(2)]);
  return alias === undefined || alias === own ? file : alias && probe(join(root, alias));
}

function conditional(target: unknown, conditions: string[]): string | undefined {
  if (typeof target === "string") return target;
  if (Array.isArray(target)) return target.map((t) => conditional(t, conditions)).find((t) => t !== undefined);
  if (target && typeof target === "object") {
    for (const [condition, value] of Object.entries(target)) {
      const found = conditions.includes(condition) ? conditional(value, conditions) : undefined;
      if (found !== undefined) return found;
    }
  }
}

/** A subpath such as "." or "./utils" through a package's "exports", exact keys first, then the longest "*" pattern. */
function exported(exports: unknown, subpath: string, conditions: string[]) {
  const map = (exports && typeof exports === "object" && !Array.isArray(exports) && Object.keys(exports).some((k) => k.startsWith("."))
    ? exports
    : { ".": exports }) as Record<string, unknown>;
  if (subpath in map) return conditional(map[subpath], conditions);
  const patterns = Object.keys(map).filter((k) => k.includes("*")).sort((a, b) => b.indexOf("*") - a.indexOf("*"));
  for (const key of patterns) {
    const [pre, post] = key.split("*");
    if (subpath.startsWith(pre) && subpath.endsWith(post) && subpath.length >= pre.length + post.length) {
      return conditional(map[key], conditions)?.replaceAll("*", subpath.slice(pre.length, subpath.length - post.length));
    }
  }
}

/**
 * The path a bare import such as "pkg" or "@scope/pkg/sub" names, found in the nearest node_modules above `from`: the package's
 * "exports" under the browser conditions, else its "browser" field when that is a path, its "module", its "main", or index.
 * Extensions and folder indexes are left for the caller to probe.
 */
export function packagePath(specifier: string, from: string, kind: "import" | "require") {
  const [, name, sub = ""] = specifier.match(/^((?:@[^/]+\/)?[^/]+)(\/.*)?$/) ?? [];
  if (!name) return undefined;
  for (let dir = from; ; dir = dirname(dir)) {
    const root = join(dir, "node_modules", name);
    if (isFile(join(root, "package.json"))) {
      const pkg = manifest(root);
      if (pkg.exports !== undefined) {
        const target = exported(pkg.exports, `.${sub}`, ["browser", "module", kind, "default"]);
        return target && join(root, target);
      }
      return join(root, sub || (typeof pkg.browser === "string" ? pkg.browser : pkg.module ?? pkg.main ?? "index"));
    }
    if (dirname(dir) === dir) return undefined;
  }
}
