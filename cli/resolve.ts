// Where a bare import in a spec resolves. The bundle runs in Figma's browser sandbox, so a package's browser entry wins over its Node one.
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

type Manifest = { exports?: unknown; browser?: unknown; module?: string; main?: string };

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile();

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
      const pkg: Manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
      if (pkg.exports !== undefined) {
        const target = exported(pkg.exports, `.${sub}`, ["browser", "module", kind, "default"]);
        return target && join(root, target);
      }
      return join(root, sub || (typeof pkg.browser === "string" ? pkg.browser : pkg.module ?? pkg.main ?? "index"));
    }
    if (dirname(dir) === dir) return undefined;
  }
}
