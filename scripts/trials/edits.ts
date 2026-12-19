import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import type { Result, ErrorResult } from "../../cli/result";
import type board from "./board";

if (!process.env.FIGDRIVER_FILE) throw new Error("Set FIGDRIVER_FILE to an open, empty scratch file.");

const temp = mkdtempSync(join(tmpdir(), "figdriver-edits-"));
const baseline = join(temp, "before.json");
const cardOnly = join(temp, "card.json");

type Board = Awaited<ReturnType<typeof board>>;

let passed = 0;

function pass(name: string) {
  console.log("✓", name);
  passed++;
}

async function command(...args: string[]): Promise<Result | ErrorResult> {
  const run = await Bun.$`bun cli/main.ts ${args} --json`.quiet().nothrow();
  const result: Result | ErrorResult = run.json();
  assert.equal(run.exitCode, result.ok ? 0 : 1, run.stderr.toString());

  return result;
}

async function check(name: string, ...args: string[]) {
  const result = await command(...args);
  assert(result.ok, JSON.stringify(result));
  pass(name);
}

async function refuse(name: string, reason: RegExp, ...args: string[]) {
  const result = await command(...args);
  assert(!result.ok && "error" in result, JSON.stringify(result));
  assert.match(result.error, reason);

  if (args[0] === "edit") assert.equal(result.applied, false);
  pass(name);

  return result;
}

async function inspectArchive(b: Board) {
  const query = ["inspect", "--node", b.archive];
  const full = await command(...query, "--compact");
  assert(full.ok && full.command === "inspect" && "nodes" in full.result);
  const ids: string[] = [];
  let offset = 0;

  do {
    const page = await command(...query, "--budget-kib", "1", "--offset", String(offset));
    assert(page.ok && page.command === "inspect" && "sections" in page.result && page.result.sections?.length);
    assert(Buffer.byteLength(JSON.stringify(page.result)) <= 1024);
    ids.push(...page.result.sections.map((s) => s.id));

    if (page.result.nextOffset === undefined) break;
    assert(page.result.nextOffset > offset);
    offset = page.result.nextOffset;
  } while (offset < b.folders.length);

  assert(offset > 0);
  assert.deepEqual(ids, b.folders);
  pass("page through multilingual sections at 1 KiB without dropping or duplicating ids");
}

async function recoverBatch(b: Board) {
  const forms = await command("find", "--type", "FRAME", "--name", "Form", "--under", b.archive);
  assert(forms.ok && forms.command === "find");
  assert.deepEqual(
    forms.matches.map((m) => m.id),
    b.forms,
  );
  const team = forms.matches.find((m) => m.path.endsWith("Team / Form"));
  assert(team);

  const request = {
    under: team.id,
    edits: [
      { type: "text", expect: "Save", value: "Done" },
      { type: "text", expect: "Draft", value: "Published" },
    ],
  };

  const batch = JSON.stringify(request);

  const preview = await Bun.$`printf %s ${batch} | bun cli/main.ts edit batch - --dry-run --json`.quiet();
  const plan: Result = preview.json();
  assert(plan.ok && plan.command === "edit batch" && !plan.applied && plan.edits.length === 2);

  const interrupted = await command(
    "eval",
    "-e",
    `
    const label = await figma.getNodeByIdAsync("${plan.edits[1].node}");
    await figma.loadFontAsync(label.fontName);
    label.characters = "Edited by Sam";
    throw new Error("trial interruption");
  `,
  );

  assert(!interrupted.ok && "error" in interrupted && interrupted.error.includes("trial interruption"));
  assert.equal(interrupted.code, "WRITE_UNCERTAIN");
  assert.equal(interrupted.applied, null);
  assert.equal(interrupted.next, "figdriver doctor --json");
  const doctor = await command("doctor");
  assert(doctor.ok && doctor.command === "doctor" && !doctor.writing);
  const stale = await Bun.$`printf %s ${batch} | bun cli/main.ts edit batch - --verify --json`.quiet().nothrow();
  const failure: ErrorResult = stale.json();
  assert(stale.exitCode === 1 && failure.code === "TARGET_NOT_FOUND" && failure.applied === false);
  const labels = await command("find", "--under", b.archive, "--type", "TEXT");
  assert(labels.ok && labels.command === "find");
  assert.deepEqual(
    labels.matches.map((m) => m.text),
    ["Save", "Draft", "Save", "Edited by Sam"],
  );
  pass("reject a stale piped batch after an interrupted write, preserving both same-named forms");

  const remaining = JSON.stringify({ under: team.id, edits: request.edits.slice(0, 1) });
  const applied = await Bun.$`printf %s ${remaining} | bun cli/main.ts edit batch - --verify --json`.quiet();
  const result: Result = applied.json();
  assert(result.ok && result.command === "edit batch" && result.verified && result.applied);
  const after = await command("find", "--under", b.archive, "--type", "TEXT");
  assert(after.ok && after.command === "find");
  assert.deepEqual(
    after.matches.map((m) => m.text),
    ["Save", "Draft", "Done", "Edited by Sam"],
  );
  pass("apply just the remaining safe edit to the intended form via stdin");
}

async function run(b: Board) {
  const text = ["edit", "text", "--node", b.label];
  const price = [...text, "--value", "$59"];
  const scoped = ["edit", "text", "--value", "$59", "--under"];
  const heading = ["edit", "text", "--node", b.title, "--replace"];
  const props = ["edit", "props", "--node", b.card, "--set"];
  const variant = ["edit", "props", "--node", b.variant, "--set"];
  const fill = ["edit", "fill", "--color", "#635BFF"];
  const verify = ["verify", baseline, "--only", b.card];
  const otherLink = "https://www.figma.com/design/OtherTrialFile/Trial?node-id=" + b.card.replace(":", "-");

  await check("save the page", "snapshot", baseline);
  await check("save the linked card", "snapshot", cardOnly, "--node", b.card);
  await refuse(
    "reject a foreign snapshot root",
    /OtherTrialFile/,
    "snapshot",
    join(temp, "other.json"),
    "--node",
    otherLink,
  );
  await refuse("reject a foreign scope", /OtherTrialFile/, "verify", baseline, "--only", otherLink);
  await refuse("protect a previous baseline", /already exists/, "snapshot", baseline);

  const forms = await refuse(
    "list both forms for an ambiguous path",
    /2 layers/,
    "inspect",
    "--node",
    "Edit trial / Form",
  );

  assert.equal(forms.code, "AMBIGUOUS_TARGET");
  assert.deepEqual(forms.candidates?.map((c) => c.id).sort(), [...b.forms].sort());

  const literal = await refuse(
    "refuse a literal name that also names another layer by path",
    /2 layers/,
    "inspect",
    "--node",
    "Personal / Form",
  );

  assert.equal(literal.code, "AMBIGUOUS_TARGET");
  const team = await command("inspect", "--node", "Edit trial / Team / Form", "--compact");
  assert(team.ok && team.command === "inspect" && "nodes" in team.result, JSON.stringify(team));
  assert.equal(team.result.nodes?.[0].id, b.forms[1]);

  const scopedPath = await command(
    "edit",
    "text",
    "--under",
    "Archive / Team",
    "--expect",
    "Save",
    "--value",
    "Saved",
    "--dry-run",
  );

  assert(scopedPath.ok && scopedPath.command === "edit text" && scopedPath.outcome === "preview");
  assert.equal((await command("inspect", "--node", scopedPath.node, "--compact")).ok, true);
  pass("resolve layer paths for inspect and edit scopes");

  await refuse(
    "reject a new match across the replacement boundary",
    /--expect/,
    "edit",
    "text",
    "--under",
    "Edit trial",
    "--replace",
    "bil",
    "--value",
    "bi",
    "--dry-run",
  );

  const twin = join(temp, "twin.json");
  const twinIds = await command("find", "--under", "Archive", "--type", "TEXT", "--text", "Save");
  assert(twinIds.ok && twinIds.command === "find" && twinIds.matches.length === 2);

  const byText = await command("find", "--under", "Archive", "--type", "FRAME", "--text", "Form");
  assert(byText.ok && byText.command === "find" && byText.total === 0);
  assert.match(
    byText.warnings.join(),
    /match by name\. Run: figdriver find --under 'Archive' --type 'FRAME' --name 'Form' --file/,
  );
  pass("point an empty text search at layers with that name");

  await Bun.write(
    twin,
    JSON.stringify({
      edits: twinIds.matches.map((m, i) => ({ type: "text", node: m.id, expect: "Save", value: `Save ${i}` })),
    }),
  );
  const both = await command("edit", "batch", twin, "--dry-run");
  assert(both.ok && both.command === "edit batch" && both.edits.length === 2, JSON.stringify(both));
  assert.deepEqual(both.edits.map((e) => e.node).sort(), twinIds.matches.map((m) => m.id).sort());

  const shown = await command("edit", "batch", twin, "--verify", "--out", join(temp, "twin"));
  assert(shown.ok && shown.command === "edit batch" && shown.imageNode, JSON.stringify(shown));
  assert(!twinIds.matches.some((m) => m.id === shown.imageNode));
  const inside = await command("find", "--under", shown.imageNode, "--type", "TEXT", "--text", "Save");
  assert(inside.ok && inside.command === "find" && inside.total === 2);
  await Bun.write(
    twin,
    JSON.stringify({
      edits: twinIds.matches.map((m, i) => ({ type: "text", node: m.id, expect: `Save ${i}`, value: "Save" })),
    }),
  );
  assert((await command("edit", "batch", twin)).ok);
  pass("export the layer that holds every edit of a batch without a scope");

  const part = await command(
    "edit",
    "text",
    "--under",
    "Archive / Team",
    "--replace",
    "Dra",
    "--value",
    "Pre",
    "--dry-run",
  );

  assert(part.ok && part.command === "edit text" && part.changes[0].after === "Preft", JSON.stringify(part));
  pass("edit repeated labels by node in one batch and replace a substring by scope");

  for (const node of ["Edit trial / Teem", "999:999999"]) {
    const missing = await refuse("report a missing layer without a stack trace", /No layer/, "inspect", "--node", node);
    assert.equal(missing.code, "TARGET_NOT_FOUND");
    assert.doesNotMatch(missing.error, /^Error:|\n\s+at /);
    assert(missing.next);
  }

  const compact = await refuse(
    "suggest layers for a misspelled compact path",
    /No layer/,
    "inspect",
    "--node",
    "Archive/Tea",
  );

  assert(compact.candidates?.some((c) => c.path.endsWith("Team")) && compact.next?.includes("--name 'tea'"));

  const preview = await command(...price, "--dry-run");
  assert(preview.ok && preview.command === "edit text" && preview.target === b.card && !preview.applied);
  pass("preview a nested label");

  const ambiguous = await refuse("reject duplicate labels", /exact matches/, ...scoped, b.root, "--expect", "$29");
  assert.equal(ambiguous.code, "AMBIGUOUS_TARGET");
  assert(ambiguous.candidates?.some((c) => c.id === b.label && c.path.includes("Card")));
  pass("return candidate paths and IDs for duplicate labels");
  const batch = join(temp, "edits.json");

  const writeBatch = async (expect: string) =>
    Bun.write(
      batch,
      JSON.stringify({
        under: b.root,
        edits: [
          { type: "text", expect: "Details", value: "Terms" },
          { type: "text", expect, value: "Updated" },
        ],
      }),
    );

  await writeBatch("Monthly billing. Cancel anytime.");

  const mixed = await refuse(
    "stop a batch before flattening mixed text",
    /crosses text styles/,
    "edit",
    "batch",
    batch,
    "--verify",
  );

  assert.equal(mixed.code, "MIXED_TEXT");
  await writeBatch("missing");
  await refuse(
    "refuse an invalid second edit before applying the first",
    /0 exact matches/,
    "edit",
    "batch",
    batch,
    "--verify",
  );
  await refuse("reject invalid variant previews", /No variant/, ...variant, "Size=Medium", "--dry-run");
  await refuse(
    "refuse an unverifiable variant switch before writing",
    /variant switch/,
    ...variant,
    "Size=Large",
    "--verify",
  );
  await refuse("reject missing labels", /0 exact matches/, ...scoped, b.card, "--expect", "$30");
  await refuse("refuse stale text", /changed/, ...price, "--expect", "$19");
  await refuse("validate all properties first", /Unknown property/, ...props, "Price=$100", "--set", "Missing=x");
  await refuse("refuse ambiguous replacements", /one match/, ...heading, "l", "--value", "L");
  await refuse("reject a locked layer", /locked/, ...fill, "--node", b.locked);
  await refuse("preserve layered paints", /solid fill/, ...fill, "--node", b.multi);
  await refuse("reject an unavailable variant", /No variant/, ...variant, "Size=Medium");
  await check("previews and refusals left the page unchanged", "verify", baseline);

  const updated = await command(...scoped, b.card, "--expect", "$29", "--verify", "--out", join(temp, "price"));
  assert(
    updated.ok && updated.command === "edit text" && updated.verified && updated.verification?.page === updated.page.id,
  );
  assert.equal(updated.imageNode, b.card);

  const [left, right] = await Promise.all(
    updated.files.map(async (path) => PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()))),
  );

  assert.notDeepEqual(left.data, right.data);
  pass("update the bound price and export two distinct PNGs");
  await writeBatch("$59");
  const previewBatch = await command("edit", "batch", batch, "--dry-run");
  assert(
    previewBatch.ok &&
      previewBatch.command === "edit batch" &&
      previewBatch.edits.length === 2 &&
      !previewBatch.applied,
  );
  pass("preview both labels without changing the page");
  const same = await command(...price, "--verify");
  assert(
    same.ok &&
      same.command === "edit text" &&
      same.target === b.card &&
      same.verified &&
      !same.applied &&
      !same.changes.length,
  );
  pass("retry without writing or changing the verification target");

  const report = await command(...verify);
  assert(report.ok && report.command === "verify");
  assert.deepEqual(
    report.changes.map((c) => c.id),
    [b.card, b.label],
  );
  pass("isolate instance and bound text changes");

  const partial = await command(...verify, "--only", b.sibling);
  assert(!("error" in partial) && partial.command === "verify" && !partial.ok && partial.unchanged.includes(b.sibling));
  assert.equal(partial.code, "VERIFICATION_FAILED");
  pass("catch a missing second edit");

  await check(
    "set a boolean and exact price key together",
    ...props,
    "Show badge=false",
    "--set",
    b.price + "=$49",
    "--verify",
  );
  await check("replace a mixed-weight range", ...heading, "Monthly", "--value", "Annual", "--verify");
  await check("recolor a translucent swatch by selection", ...fill, "--selection", "--verify");
  await check("change a variant", ...variant, "Size=Large");

  const ids = [b.title, b.card, b.sibling, b.swatch, b.variant];

  const facts = await command(
    "eval",
    "--read-only",
    "-e",
    `
    const nodes = ${JSON.stringify(ids)}.map(id => figma.getNodeByIdAsync(id));
    const [title, card, sibling, swatch, variant] = await Promise.all(nodes);
    return {
      title: title.characters,
      start: title.getRangeFontName(0, 6).style,
      end: title.getRangeFontName(16, 22).style,
      main: (await card.getMainComponentAsync()).id,
      price: card.children[0].characters,
      badge: card.children[1].visible,
      sibling: sibling.children[0].characters,
      red: Math.round(swatch.fills[0].color.r * 255),
      opacity: swatch.fills[0].opacity,
      variant: (await variant.getMainComponentAsync()).id
    };
  `,
  );

  assert(facts.ok && facts.command === "eval");
  assert.deepEqual(facts.result, {
    title: "Annual billing. Cancel anytime.",
    start: "Regular",
    end: "Bold",
    main: b.main,
    price: "$49",
    badge: false,
    sibling: "$29",
    red: 99,
    opacity: 0.5,
    variant: b.large,
  });
  pass("confirm styles, linkage, sibling price, badge, paint and variant in Figma");

  const limited = await command("verify", baseline, "--only", b.title, "--limit", "1");
  assert(
    !("error" in limited) &&
      limited.command === "verify" &&
      !limited.ok &&
      limited.truncated &&
      limited.changes.length === 1 &&
      limited.unexpectedCount > 1 &&
      limited.unexpected.length === 1,
  );
  pass("listing limits cannot hide unrelated changes");
  await check("limit comparison to the saved card subtree", "verify", cardOnly, "--only", b.card);
  const arabic = "التكلفة ٥٩ ج.م.";

  const localized = await command(...text, "--expect", "$49", "--value", arabic);
  assert(localized.ok && localized.command === "edit text" && localized.target === b.card);

  const localizedLabel = await command(
    "eval",
    "--read-only",
    "-e",
    `(await figma.getNodeByIdAsync("${b.label}")).characters`,
  );

  assert("result" in localizedLabel && localizedLabel.result === arabic);
  pass("localize a linked label with Arabic text");

  const longer = await command(
    ...text,
    "--value",
    "A much longer price label than before",
    "--verify",
    "--stable-layout",
  );

  assert(
    !("error" in longer) &&
      longer.command === "edit text" &&
      !longer.ok &&
      longer.applied &&
      longer.verified === false &&
      longer.code === "VERIFICATION_FAILED",
  );
  assert(longer.verification?.unexpected.some((c) => c.id === b.label && c.fields.includes("size")));
  pass("distinguish a failed layout check from a refused write");
  const moved = await command("eval", "-e", `(await figma.getNodeByIdAsync("${b.card}")).x += 20`);
  assert(moved.ok);
  const layout = await command("verify", cardOnly, "--only", b.card, "--stable-layout");
  assert(!("error" in layout) && layout.command === "verify" && !layout.ok && layout.layout.includes(b.card));
  pass("catch an unintended 20 px movement");

  const diff = await command("diff", baseline);
  assert(diff.ok && diff.command === "diff" && diff.changes.some((c) => c.id === b.card && c.fields.includes("at")));
  assert.equal(diff.unexpectedCount, 0);
  pass("report differences without enforcing a threshold");
  await Bun.write(
    batch,
    JSON.stringify({
      under: b.root,
      edits: [
        { type: "text", expect: "A much longer price label than before", value: "$90" },
        { type: "text", expect: "Details", value: "New heading" },
      ],
    }),
  );
  const pair = await command("edit", "batch", batch, "--verify");
  assert(pair.ok && pair.command === "edit batch" && pair.verified && pair.applied, JSON.stringify(pair));

  const values = await command(
    "eval",
    "--read-only",
    "-e",
    `Promise.all(${JSON.stringify([b.label, b.note])}.map(async id=>(await figma.getNodeByIdAsync(id)).characters))`,
  );

  assert(values.ok && values.command === "eval");
  assert.deepEqual(values.result, ["$90", "New heading"]);
  pass("apply a bound and an unbound edit together and read both back");

  const rescoped = await refuse(
    "refuse a scoped replay and name the label that already reads the result",
    /Edit 1: Found 0 exact matches.*reads "\$90"\. If you made this edit before, it is done/,
    "edit",
    "batch",
    batch,
    "--verify",
  );

  assert(rescoped.code === "TARGET_NOT_FOUND" && rescoped.candidates?.[0]?.id === b.label, JSON.stringify(rescoped));

  await Bun.write(
    batch,
    JSON.stringify({
      edits: [
        { type: "text", node: b.label, expect: "A much longer price label than before", value: "$90" },
        { type: "text", node: b.note, expect: "Details", value: "New heading" },
      ],
    }),
  );
  const replay = await command("edit", "batch", batch, "--verify");
  assert(
    replay.ok &&
      replay.command === "edit batch" &&
      replay.outcome === "unchanged" &&
      !replay.applied &&
      replay.verified,
    JSON.stringify(replay),
  );
  assert.deepEqual(
    replay.edits.map((e) => e.changes.length),
    [0, 0],
  );
  pass("replay a batch that names its layers as unchanged without writing");
  await check("clear an automatically named label", "edit", "text", "--node", b.note, "--value", "", "--verify");
  await check(
    "refill an empty label with a multiline value",
    "edit",
    "text",
    "--node",
    b.note,
    "--value",
    "Join\nnow",
    "--verify",
  );
}

try {
  const result = await command("eval", "scripts/trials/board.ts");

  if (!result.ok || !("result" in result)) throw new Error(JSON.stringify(result));
  // SAFETY: the bundled board script returns only its fixture ids and the generated property key.
  const b = result.result as Board;

  try {
    await inspectArchive(b);
    await run(b);
    await recoverBatch(b);
  } finally {
    const cleanup = await command(
      "eval",
      "-e",
      `const root=await figma.getNodeByIdAsync("${b.root}"); if(root?.name==="Edit trial") root.remove(); return root?.removed && !figma.currentPage.children.length;`,
    );

    assert(cleanup.ok && "result" in cleanup && cleanup.result === true, "Could not remove the trial frame.");
  }

  console.log(passed, "edit trials passed");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
