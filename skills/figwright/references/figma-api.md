# Working in Figma through the Plugin API

Read this before writing a `npx figwright eval` script or changing the code that builds nodes. Each item cost an earlier session at least one failed attempt. `eval` writes, so it needs the file: the commands below assume `FIGWRIGHT_FILE=<the file's URL or key>` is set. They use npm's `npx figwright`. With another package manager, run it as `pnpm exec figwright`, `yarn figwright`, or `bunx figwright`.

## Before you edit a file a person owns

- **Save a restore point.** `npx figwright eval -e 'figma.saveVersionHistoryAsync("Before figwright")'`.
- **Record what you do not own.** List the top-level nodes with their ids, positions, and sizes before you start. It is the only way to put things back if someone asks.
  `npx figwright eval -e 'figma.currentPage.children.map((n) => [n.id, n.type, n.name, n.x, n.y, n.width, n.height, n.visible])'`
- **Check who else is in the file** with `npx figwright doctor` before you blame your own code for a change. Collaborators and other tools edit the same file. `doctor` also shows a figwright write still running in the tab, and a second `run` or `eval` refuses until it ends.

## Behaviours that surprise

**Access**

- `figma` is undefined until the file has loaded, and stays undefined when the account can only view the file. The commands wait 20 seconds for it. When it never appears, `npx figwright shot out/tab.png` shows which case it is: a view-only file says so in a banner.
- FigJam boards work the same way. `figma.editorType` is `"figjam"` there.

**Plugin data**

- `clone()`, and duplicating on the canvas, copy shared plugin data. A copy of figwright output still belongs to the run that built it.
- An instance reads the shared plugin data of its main component. A person's instance of a figwright component reads as figwright output, so skip `INSTANCE` nodes when you look for output by owner.

**Results**

- `node.exportAsync({ format: "JSON_REST_V1" })` returns the node's complete REST representation, without vector paths. Read `vectorNetwork` for those.
- `figma.variables.getVariableByIdAsync` still returns a variable after it, or its collection, was removed. Look in `getLocalVariablesAsync()` to tell whether it exists.
- `figma.mixed` is a Symbol. `npx figwright eval` returns it as `"MIXED"`.
- An eval result must be data. Return ids and fields, not nodes.
- Some nodes have no `name` or no `characters`. Guard before calling string methods on them.

**Text**

- Load a font before setting `characters` or `fontName`: `await figma.loadFontAsync(node.fontName)`. For mixed text, load every font from `node.getRangeAllFontNames(0, node.characters.length)`.
- Families spell their styles differently: "Semi Bold" in Inter, "SemiBold" in Readex Pro. List a family's styles with
  `npx figwright eval -e '(async () => (await figma.listAvailableFontsAsync()).filter((f) => f.fontName.family === "Readex Pro").map((f) => f.fontName.style))()'`
- To change text and keep its styling, use `insertCharacters(index, text, "BEFORE")` and `deleteCharacters`. Setting `characters` resets mixed styles.
- Setting `textTruncation` resets `maxLines` to 1, so set the truncation first.
- Figma draws glyphs slightly wider and lines about 1px taller than Chrome. Single-line text must hug its content, or it wraps.

**Layout**

- Setting `layoutMode` makes a frame hug. Set the sizing mode before `resize()`, or the size is lost.
- `layoutSizingHorizontal = "FILL"` works only once the node sits in an auto-layout parent. Append first.
- Grid tracks created while the grid hugs default to `HUG`. Switch the columns to `FLEX` once the grid has a width.
- Padding cannot be negative.
- Sections resize with `resizeWithoutConstraints`.
- A mirrored node shows as a rotation of -180 with a negative determinant. Set `relativeTransform` to fix it.

**Components**

- An instance whose text equals the component property's default carries no override and follows the main. Give text properties a placeholder default so real labels stay independent.
- A TEXT or INSTANCE_SWAP property shared across variants gives every variant the first variant's value. Compare an override against the instance, not against the source element.
- Setting a TEXT property rewrites the layer in one style. Leave mixed-style text unbound.
- `isExposedInstance` throws unless the instance already sits inside its component.

**Prototypes**

- A page holds one flow per start node. Setting `flowStartingPoints` with two flows at one node throws "Found duplicate input nodeIds".
- Giving a top-level frame its first reaction makes Figma start a flow there. Replace that flow, rather than add a second one at the frame.

**Paints and effects**

- Instances draw a variable-bound paint at full opacity, whatever the main sets. Keep translucent colors as raw paints.
- A `BACKGROUND_BLUR` effect needs `blurType`.

**Figma Make embeds**

- The embed is a `CODE_INSTANCE` node. It has no `resize`, and a screenshot of its iframe fails, but `exportAsync` works.
- To get the reference image that `npx figwright parity` needs, export the embed before the first run hides it:

  ```bash
  npx figwright eval -e 'figma.currentPage.findOne((n) => n.type === "CODE_INSTANCE").id'
  npx figwright shot <dir>/ref/page.png <id>
  ```

## Checking a change

- Export the node you changed and open the image: `npx figwright shot out/check.png <node-id> --scale 0.5`.
- After regenerating content, search the file for strings you had already fixed. A regeneration from an older script brings them back.
- Remove one import's nodes from the current page by name. Its variables and styles stay until the next run of that name replaces them:
  `npx figwright eval -e '(() => { for (const n of figma.currentPage.children) if (n.type !== "INSTANCE" && n.getSharedPluginData("figwright", "owner") === "Acme") n.remove(); })()'`
