import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  pass(name);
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

  const preview = await command(...price, "--dry-run");
  assert(preview.ok && preview.command === "edit text" && preview.target === b.card && !preview.applied);
  pass("preview a nested label");

  await refuse("reject duplicate labels", /exact matches/, ...scoped, b.root, "--expect", "$29");
  await refuse("reject missing labels", /0 exact matches/, ...scoped, b.card, "--expect", "$30");
  await refuse("refuse stale text", /changed/, ...price, "--expect", "$19");
  await refuse("validate all properties first", /Unknown property/, ...props, "Price=$100", "--set", "Missing=x");
  await refuse("refuse ambiguous replacements", /one match/, ...heading, "l", "--value", "L");
  await refuse("reject a locked layer", /locked/, ...fill, "--node", b.locked);
  await refuse("preserve layered paints", /solid fill/, ...fill, "--node", b.multi);
  await refuse("reject an unavailable variant", /No variant/, ...variant, "Size=Medium");
  await check("previews and refusals left the page unchanged", "verify", baseline);

  await check("update the bound price", ...scoped, b.card, "--expect", "$29");
  const same = await command(...price);
  assert(same.ok && same.command === "edit text" && same.target === b.card && !same.applied && !same.changes.length);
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
  pass("catch a missing second edit");

  await check("set a boolean and exact price key together", ...props, "Show badge=false", "--set", b.price + "=$49");
  await check("replace a mixed-weight range", ...heading, "Monthly", "--value", "Annual");
  await check("recolor a translucent swatch by selection", ...fill, "--selection");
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

  const moved = await command("eval", "-e", `(await figma.getNodeByIdAsync("${b.card}")).x += 20`);
  assert(moved.ok);
  const layout = await command("verify", cardOnly, "--only", b.card, "--stable-layout");
  assert(!("error" in layout) && layout.command === "verify" && !layout.ok && layout.layout.includes(b.card));
  pass("catch an unintended 20 px movement");

  const diff = await command("diff", baseline);
  assert(diff.ok && diff.command === "diff" && diff.changes.some((c) => c.id === b.card && c.fields.includes("at")));
  assert.equal(diff.unexpectedCount, 0);
  pass("report differences without enforcing a threshold");
}

try {
  const result = await command("eval", "scripts/trials/board.ts");

  if (!result.ok || !("result" in result)) throw new Error(JSON.stringify(result));
  // SAFETY: the bundled board script returns only its fixture ids and the generated property key.
  const b = result.result as Board;

  try {
    await run(b);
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
