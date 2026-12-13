# Contributing

## Prerequisites

- [Bun](https://bun.sh) for development, linting, formatting, and unit tests
- Node.js 22.1+ for the published CLI and `smoke` tests
- A Chromium-based browser and scratch Figma file for `pin` and `e2e`

## Setup

```bash
git clone https://github.com/MahmoudOmiesh/figdriver.git
cd figdriver
bun install
bun run check
```

Run the CLI locally with `bun cli/main.ts --help` (or `bun run --silent figdriver --help`).

## Verification

1. Run `bun run check` (`typecheck`, `oxlint`, `oxfmt --check`, `bun test`). Fix lint issues in code rather than disabling rules.
2. Run `bun run smoke` after packaging, bundling, `package.json` export, or CLI entrypoint changes.
3. Update [README.md](README.md), [skills/figdriver/](skills/figdriver/), and `## Unreleased` in [CHANGELOG.md](CHANGELOG.md) when changing commands, flags, or behavior.
4. See [AGENTS.md](AGENTS.md) for runtime boundaries and when to run `pin` or `e2e`.

## Agent trials

Run `bun run trials` to exercise the desktop and mobile pricing fixture in Chromium and bundle its plugin without a Figma login. See [the trial protocol](scripts/trials/README.md) to grade an agent’s capture, Figma import and targeted edit separately.

Run `FIGDRIVER_FILE=<scratch> bun run trials:edits` on an open, empty scratch page to exercise edits and structural verification against Figma. The harness removes its own fixture.

## Releasing (maintainers)

[.github/workflows/release.yml](.github/workflows/release.yml) publishes to npm with Trusted Publishing (OIDC) and SLSA provenance when a `v*` tag is pushed.

1. Move entries in [CHANGELOG.md](CHANGELOG.md) from `## Unreleased` under `## X.Y.Z` and commit on `main`.
2. Preview: `bun run release patch --dry-run` (also accepts `minor`, `major`, or explicit semver like `0.2.0-beta.1`).
3. Cut commit and tag: `bun run release patch` (pass `--push` to push immediately, or review `git show HEAD` and run `git push origin main --follow-tags`). Prereleases publish under their matching npm dist-tag (e.g., `beta`) and as GitHub prereleases.
