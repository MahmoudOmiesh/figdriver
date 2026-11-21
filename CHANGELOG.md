# Changelog

## 0.1.0

First release.

- `d2f capture` renders a web page or HTML file and records its layout, styles, and images.
- `d2f run` rebuilds the page in the Figma file named with `--file` with components, variables, text and effect styles, and auto layout, then audits it and exports each screen. It replaces an earlier run's output only when the new build is clean and nobody edited that output; otherwise it keeps the build on a draft page.
- `d2f parity` compares each section of the rebuild with the source page.
- `d2f build` writes the design as a console script and as a development plugin, for use without the debugging browser.
- `d2f eval` runs Plugin API code in the Figma or FigJam file named with `--file`.
- `d2f example` copies a captured example page and its spec into a folder, for a first build.
