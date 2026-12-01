// Prepares a versioned release: validates git state, checks CHANGELOG.md, runs checks and pack dry-run, bumps package.json, commits, and tags.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export type Semver = {
  major: number;
  minor: number;
  patch: number;
  prerelease?: string;
};

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function parseSemver(version: string): Semver | undefined {
  const match = SEMVER_RE.exec(version.trim());

  if (!match) return undefined;

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4],
  };
}

function compareIdentifiers(a: string, b: string): number {
  const aNum = /^\d+$/.test(a);
  const bNum = /^\d+$/.test(b);

  if (aNum && bNum) return Number(a) - Number(b);

  if (aNum) return -1;

  if (bNum) return 1;

  return a.localeCompare(b);
}

export function compareSemver(a: Semver, b: Semver): number {
  if (a.major !== b.major) return a.major - b.major;

  if (a.minor !== b.minor) return a.minor - b.minor;

  if (a.patch !== b.patch) return a.patch - b.patch;

  if (a.prerelease === b.prerelease) return 0;

  if (!a.prerelease) return 1;

  if (!b.prerelease) return -1;

  const left = a.prerelease.split(".");
  const right = b.prerelease.split(".");
  const len = Math.max(left.length, right.length);

  for (let i = 0; i < len; i += 1) {
    const l = left[i];
    const r = right[i];

    if (l === undefined) return -1;

    if (r === undefined) return 1;

    const diff = compareIdentifiers(l, r);

    if (diff !== 0) return diff;
  }

  return 0;
}

export function resolveNextVersion(current: string, target: string): string {
  const base = parseSemver(current);

  if (!base) throw new Error(`Invalid current package.json version: ${current}`);

  if (target === "patch") return `${base.major}.${base.minor}.${base.patch + 1}`;

  if (target === "minor") return `${base.major}.${base.minor + 1}.0`;

  if (target === "major") return `${base.major + 1}.0.0`;

  const cleaned = target.startsWith("v") ? target.slice(1) : target;
  const parsed = parseSemver(cleaned);

  if (!parsed) {
    throw new Error(`Invalid version "${target}". Use patch, minor, major, or semver like 0.2.0 or 0.2.0-beta.1.`);
  }

  if (compareSemver(parsed, base) <= 0) {
    throw new Error(`Next version ${cleaned} must be greater than current version ${current}.`);
  }

  return cleaned;
}

export function distTagOf(version: string): string {
  const parsed = parseSemver(version);

  if (!parsed) throw new Error(`Invalid semver version: ${version}`);

  if (!parsed.prerelease) return "latest";

  const first = parsed.prerelease.split(".")[0] ?? "";

  return /^[A-Za-z][0-9A-Za-z-]*$/.test(first) ? first.toLowerCase() : "next";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extractReleaseNotes(changelog: string, version: string): string | undefined {
  const lines = changelog.replaceAll("\r\n", "\n").split("\n");
  const escaped = escapeRegExp(version);
  const heading = new RegExp(`^##\\s+(?:\\[v?${escaped}\\]|v?${escaped})(?:\\s+[-–—(].*)?\\s*$`);

  let start = -1;

  for (let i = 0; i < lines.length; i += 1) {
    if (heading.test(lines[i] ?? "")) {
      start = i + 1;
      break;
    }
  }

  if (start === -1) return undefined;

  let end = lines.length;

  for (let i = start; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i] ?? "")) {
      end = i;
      break;
    }
  }

  const body = lines.slice(start, end).join("\n").trim();

  return body.length > 0 ? body : undefined;
}

const REPO = resolve(import.meta.dirname, "..");

function runCapture(cmd: string, args: string[]): string {
  return execFileSync(cmd, args, { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function runInherited(cmd: string, args: string[]): void {
  execFileSync(cmd, args, { cwd: REPO, stdio: "inherit" });
}

function readPackageVersion(): string {
  const pkgPath = resolve(REPO, "package.json");
  const pkg: { version?: string } = JSON.parse(readFileSync(pkgPath, "utf8"));

  if (!pkg.version) throw new Error("package.json is missing a version field.");

  return pkg.version;
}

function updatePackageVersion(nextVersion: string): void {
  const pkgPath = resolve(REPO, "package.json");
  const raw = readFileSync(pkgPath, "utf8");
  const replaced = raw.replace(/"version":\s*"[^"]+"/, `"version": "${nextVersion}"`);

  if (replaced === raw) throw new Error("Could not update version field in package.json.");

  writeFileSync(pkgPath, replaced, "utf8");
}

function assertCleanMain(tag: string): void {
  const status = runCapture("git", ["status", "--porcelain"]);

  if (status.length > 0) {
    throw new Error("Working tree is not clean. Commit or stash your changes before releasing.");
  }

  const branch = runCapture("git", ["branch", "--show-current"]);

  if (branch !== "main") {
    throw new Error(`Releases must be cut from main (currently on "${branch || "detached HEAD"}").`);
  }

  runCapture("git", ["fetch", "origin", "main", "--tags"]);

  const behind = Number(runCapture("git", ["rev-list", "--count", "HEAD..origin/main"]));

  if (behind > 0) {
    throw new Error(`Local main is ${behind} commit(s) behind origin/main. Pull before releasing.`);
  }

  const existingTag = runCapture("git", ["tag", "-l", tag]);

  if (existingTag === tag) {
    throw new Error(`Git tag ${tag} already exists.`);
  }
}

function usage(): never {
  console.error(
    [
      "Usage:",
      "  bun run release <patch|minor|major|X.Y.Z[-pre]> [--dry-run] [--push]",
      "  bun run release --notes <version>",
      "  bun run release --dist-tag <version>",
    ].join("\n"),
  );
  process.exit(1);
}

function main(): void {
  const args = process.argv.slice(2);

  if (args.length === 0 || args.includes("-h") || args.includes("--help")) usage();

  if (args[0] === "--notes") {
    const version = args[1];

    if (!version) usage();

    const changelog = readFileSync(resolve(REPO, "CHANGELOG.md"), "utf8");
    const notes = extractReleaseNotes(changelog, version.startsWith("v") ? version.slice(1) : version);

    if (!notes) {
      console.error(`CHANGELOG.md has no non-empty "## ${version}" section.`);
      process.exit(1);
    }

    process.stdout.write(`${notes}\n`);

    return;
  }

  if (args[0] === "--dist-tag") {
    const version = args[1];

    if (!version) usage();

    process.stdout.write(`${distTagOf(version.startsWith("v") ? version.slice(1) : version)}\n`);

    return;
  }

  const dryRun = args.includes("--dry-run");
  const push = args.includes("--push");
  const positional = args.filter((arg) => !arg.startsWith("-"));

  if (positional.length !== 1) usage();

  const target = positional[0] ?? "";
  const current = readPackageVersion();
  const nextVersion = resolveNextVersion(current, target);
  const tag = `v${nextVersion}`;
  const distTag = distTagOf(nextVersion);

  const changelog = readFileSync(resolve(REPO, "CHANGELOG.md"), "utf8");
  const notes = extractReleaseNotes(changelog, nextVersion);

  if (!notes) {
    throw new Error(`CHANGELOG.md is missing a non-empty "## ${nextVersion}" section. Add release notes first.`);
  }

  if (!dryRun) assertCleanMain(tag);

  console.log(`Preparing release ${tag} (from ${current}, npm dist-tag: ${distTag})...`);
  runInherited("bun", ["run", "check"]);
  runInherited("bun", ["run", "smoke"]);
  runInherited("npm", ["pack", "--dry-run"]);

  if (dryRun) {
    console.log(`\nDry run passed for ${tag} (dist-tag: ${distTag}).`);
    console.log("Release notes preview:\n");
    console.log(notes);

    return;
  }

  updatePackageVersion(nextVersion);
  runInherited("bun", ["x", "oxfmt", "--check", "package.json"]);
  runInherited("git", ["add", "package.json"]);
  runInherited("git", ["commit", "-m", `Release ${tag}`]);
  runInherited("git", ["tag", "-a", tag, "-m", `Release ${nextVersion}`]);

  if (push) {
    runInherited("git", ["push", "origin", "main", "--follow-tags"]);
    console.log(`\nPushed ${tag}. GitHub Actions will verify, publish to npm (${distTag}), and create the release.`);
  } else {
    console.log(`\nCreated commit and annotated tag ${tag}.`);
    console.log("Review with `git show HEAD`, then trigger the CI release with:");
    console.log("  git push origin main --follow-tags");
  }
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
