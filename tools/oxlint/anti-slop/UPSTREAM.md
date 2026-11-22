# Vendored anti-slop

- Source: [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop), copied from the `install-anti-slop` skill's `assets/anti-slop/` by its `scripts/install.mjs`.
- Revision: the upstream commit is unknown. The installed skill's lockfile records skill folder tree hash `97962dc9fad565ca7695bf57805d9d0138ce1def`, updated 2026-10-16. The copy here is byte-identical to that skill's `assets/anti-slop/`. Its sorted-file SHA-256 digest is `6a4ad11d51adf58e…`.
- Installed: 2026-11-22, at `tools/oxlint/anti-slop/`, registered in `.oxlintrc.json` as the `anti-slop` JS plugin with every generic rule at `error`. The Effect plugin is not enabled, since the repo doesn't depend on `effect`.
- Dependencies: `oxlint` and `@oxlint/plugins`, pinned together at 1.94.0.
- Deviations: none. `vendor/eslint-stylistic/` keeps its own `LICENSE` and `UPSTREAM.md`.

To update, follow the skill's `references/update.md`, and keep any local rule changes.
