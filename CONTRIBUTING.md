# Contributing to figwright

Thanks for contributing to `figwright`.

## Prerequisites

- [Bun](https://bun.sh) (used for development, linting, formatting, and tests)
- Node.js 22.1 or later (runtime target for the published CLI and `smoke` tests)
- A Chromium-based browser and a scratch Figma file (only needed for `pin` and `e2e` runs)

## Setup

```bash
git clone https://github.com/MahmoudOmiesh/figwright.git
cd figwright
bun install
bun run check
```

Run the CLI locally during development with:

```bash
bun run --silent figwright --help
```

## Verification

Before opening a pull request:

1. Run `bun run check` (`typecheck` across all 5 `tsconfig.*.json` boundaries, `oxlint`, `oxfmt --check`, and `bun test`). Fix lint issues in code rather than disabling rules.
2. Run `bun run smoke` if you changed packaging, `prepack` bundling, `package.json` exports, or CLI entrypoints.
3. Update [README.md](README.md) and [skills/figwright/](skills/figwright/) in the same PR when changing any command, flag, or user-facing behavior, and add a bullet under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md).
4. See [AGENTS.md](AGENTS.md) for runtime boundary rules and when to run `pin` or `e2e` against a scratch Figma file.

## Releasing (maintainers)

Releases are published automatically from GitHub Actions ([.github/workflows/release.yml](.github/workflows/release.yml)) using npm Trusted Publishing (OIDC) with SLSA provenance whenever a `v*` tag is pushed.

1. Move entries in [CHANGELOG.md](CHANGELOG.md) from `## Unreleased` into a new `## X.Y.Z` heading and commit on `main`.
2. Preview the release:

   ```bash
   bun run release patch --dry-run
   # or: minor, major, or explicit semver like 0.2.0-beta.1
   ```

3. Cut the release commit and annotated tag:

   ```bash
   bun run release patch
   git show HEAD
   git push origin main --follow-tags
   ```

   Pass `--push` to push immediately after the local checks pass. Prerelease versions (for example `0.2.0-beta.1`) automatically publish under the matching npm dist-tag (`beta`) and are marked as prereleases on GitHub.
