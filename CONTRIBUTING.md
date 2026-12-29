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
3. Update [docs/commands.md](docs/commands.md), [skills/figdriver/](skills/figdriver/), and `## Unreleased` in [CHANGELOG.md](CHANGELOG.md) when changing commands, flags, or behavior.
4. See [AGENTS.md](AGENTS.md) for runtime boundaries and when to run `pin` or `e2e`.

## Agent trials

Run `bun run trials` to exercise the desktop and mobile pricing fixture in Chromium and bundle its plugin without a Figma login. See [the trial protocol](scripts/trials/README.md) to grade an agent’s capture, Figma import and targeted edit separately.

Run `FIGDRIVER_FILE=<scratch> bun run trials:edits` on an open, empty scratch page to exercise edits and structural verification against Figma. The harness removes its own fixture.

## Releasing (maintainers)

[.github/workflows/release.yml](.github/workflows/release.yml) publishes to npm with Trusted Publishing (OIDC) and SLSA provenance when a `v*` tag is pushed.

1. On a release branch, move the notes in [CHANGELOG.md](CHANGELOG.md) from `## Unreleased` to `## X.Y.Z`. Leave the empty `## Unreleased` heading in place.
2. Before changing the package version, run `bun run release X.Y.Z --dry-run` to check the notes, tests and package contents.
3. Set `version` in `package.json` to `X.Y.Z`, run `bun run check` and `bun run smoke`, then open a pull request to `main`.
4. After the required checks pass and the pull request merges, fetch `origin/main`. Confirm the merged commit contains the expected version and release notes. Tag that commit with `git tag -a vX.Y.Z <merge-sha> -m "Release X.Y.Z"` and push only the tag with `git push origin refs/tags/vX.Y.Z`.
5. Check the release workflow, npm version and GitHub release. Prereleases use the matching npm dist-tag (such as `beta`) and publish as GitHub prereleases.
