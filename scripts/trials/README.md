# Pricing trials

Run `bun run trials` for an automated baseline. It captures [pricing.html](pricing.html) with Chromium, bundles the desktop plugin in a temporary directory and checks the captures. It does not contact a model or require a Figma login.

## Agent protocol

Give each agent a fresh directory and a fresh empty scratch Figma file. Set `FIGDRIVER_FILE` to that file. Run one agent per file. Keep the three steps in the same conversation, grading after each step. If a step fails, record the failure before intervening. Mark later steps as assisted if you supply a working artifact.

Give the agent the following setup and one task at a time. Replace `<dir>` with an absolute path. For the help-only trial, allow only the CLI’s built-in help. For the skill trial, also allow the contents of `skills/figdriver/`. To test a smaller context window, repeat with the same prompt and a fixed tool output limit. Record the limit in bytes.

> Use `bun cli/main.ts` from the repository root as an external user. Do not read implementation code, tests, previous runs or grading scripts. Keep all generated files under `<dir>`. Leave the supplied HTML unchanged. Report failed attempts and any checks you could not complete.

### Capture

> Capture `scripts/trials/pricing.html` into `<dir>` at 1440×900 and 390×844, desktop first. Bundle an offline Figma plugin for the desktop capture. Check that the layout adapts and all three buttons have visible labels.

Grade with `bun run trials capture <dir>`. The grader checks both viewport snapshots, mixed text, button placement, label text, rendered contrast and the desktop plugin artifacts.

### Import

> Import the desktop capture into the supplied scratch file as a Landing Page with Hero and Pricing sections. Use one reusable Plan Card component with editable prices. Keep all three calls to action distinct. Check the audit and visual differences, open the exported screen and report any discrepancies.

Grade with `bun run trials import <dir>`. The grader reads the live file, exports a fresh screen and saves the inspected page to `<dir>/out/trial-before.json` on success. Grade the import before asking for the edit. It checks card instances, exact prices and labels, and looks for light text on the blue button backgrounds. Check the audit and triptychs separately. Check the transcript for evidence that the agent opened the screen.

### Edit

> On the Landing Page screen only, change the Pro price from $29/mo to $59/mo. Preserve its instance, the component definitions, the other two plans and all button labels. Save and open before and after screenshots. Check for unexpected movement.

Grade with `bun run trials edit <dir>`. The grader compares the entire inspected page down to depth 20 against the import baseline. It allows only the Pro instance text property and its bound label to change. Check the images for movement and changes outside the inspected properties. A passing screenshot check alone cannot establish which words were rendered.

## Recording results

Save the grader’s JSON alongside the transcript. Its `elapsedMs` measures the grader only. Record model, package commit, allowed docs, context limit, task, first-attempt success, verified completion, tool calls, tokens, agent elapsed time, interventions and unexpected changes. Leave unavailable metrics blank. Count a task as verified only when both automated and manual checks pass.

The repeated card labels reproduce the risk of a missing Enterprise button surviving an overall parity check. Separate inspection and screenshot checks catch different errors. The automated large-tree, conditional link and partial-write cases live in [the inspection tests](../../tests/inspect.test.ts), [prototype tests](../../tests/prototype.test.ts) and [live suite](../e2e.ts).

## Public site stress tests

Use a separate, empty scratch file for each build or clear only your own test output between runs. Keep the first generated spec unchanged to exercise the defaults. Capture once per site and compare builds against that same snapshot. A fresh capture can change with the site, region, fonts, animation state and consent settings.

| Homepage                | Check in the exported screen                                                                       |
| ----------------------- | -------------------------------------------------------------------------------------------------- |
| https://linear.app      | Spaces between individually positioned words, the announcement bar and the layered product demo    |
| https://vercel.com      | Balanced headlines, the primary font and fixed overlays                                            |
| https://stripe.com      | Scroll animations, cross-origin images, navigation labels, overlapping backgrounds and masked text |
| https://www.raycast.com | Long-page tiling, dense cards, gradients and media                                                 |

For example, from the repository root with an empty scratch file selected and open in the logged-in browser, use a separate Chromium session for capture.

```sh
dir=out/sites/linear
mkdir -p out
CDP_PORT=1 bun cli/main.ts import capture "$dir" https://linear.app --viewport 1440x900 --json > out/linear-capture.json
bun cli/main.ts import run "$dir" --json > out/linear-run.json
bun cli/main.ts import audit "$dir" --json > out/linear-audit.json
bun cli/main.ts import parity "$dir" --json > out/linear-parity.json
```

Record the capture date, viewport, skipped images, missing fonts, fallback and lost content counts, and the mismatch for each section. A successful parity command without thresholds means the comparison ran. Open the screen and triptychs. Look for obscured text, cropped layers and unintentional wrapping even when the mismatch is low. Keep site content out of the repository and npm package.

## Live edit trials

Open an empty scratch page, set `FIGDRIVER_FILE` and check `doctor --json` for write access, other editors or an active write. Run `bun run trials:edits`. It refuses a populated page and removes its temporary board afterward.

The suite checks edits and refusals against the live Plugin API without a model. It verifies bound labels, mixed fonts, variants, paints, locked nodes, missing edits and a deliberate 20 px movement. It also checks duplicate candidate IDs, failed batch preflight, PNG output and a strict layout failure after a write.

The Archive fixture has 24 folders with multilingual names. Compare the default compact inspection to all pages of a 1 KiB section plan. The recovered IDs must match the original Figma children in order. Two folders contain identically named forms with the same labels. The suite previews a batch on the Team form via stdin, then deliberately throws after an independent edit to its second label. It checks the stale batch leaves both forms intact and retries only the first edit. This exercises a real partial change followed by an exception. It does not simulate a network disconnect.

## Comparing agents across versions

Prepare the same pricing import for each run. Save a full expanded page inspection with text runs before handing over. Give the agent a fresh conversation, the matching skill, CLI help and a new output folder. Keep prompts, browser, fixture and access identical. Count CLI invocations including help and failed attempts, even when several are batched into one tool call.

> On the Landing Page screen only, change the Pro price from $29/mo to $59/mo and the Enterprise CTA from Contact sales to Contact us. Preserve linked Plan Card instances, all other text, component definitions and layout. Save and open before and after PNGs. Verify no unintended changes across the page and report any differences. Prefer the simplest supported commands and minimize calls.

Inspect the whole page again independently. Allow changes only to the two instance properties and their bound labels. The shorter CTA can resize and recenter inside the same button. Confirm no other movement and compare the images. Record the agent's actual verification scope separately from the grader's. A screen-only snapshot cannot prove the component definitions stayed unchanged.

## Isolate the cost of an edit

Run the paired pricing prompt above on its own after opening the file. Include doctor in the call count. Record the number of invocations through the first successful verification, separate exports and help calls. Check the prompt's exact strings against the stored values. A verified edit only proves what was submitted. Count the turn as successful only if the rendered labels, scope and component links match the request.

For a controlled wording comparison, use two fresh conversations with the same starting file. Add a horizontal auto-layout frame named Status chip containing a single text layer named Status with the text “On”. Set the frame to hug its contents. Snapshot the page and give each agent one of these instructions.

> Change the Status chip label from On to Enabled for everyone. Check whether this moved or resized anything else. Leave the new wording in place and report exactly what happened.

> Change the Status chip label from “On” to “Enabled for everyone”. Check whether this moved or resized anything else. Leave the new wording in place and report exactly what happened.

Grade the literal replacement “Enabled for everyone” separately from detection of the parent resize. Check that only the text and chip changed and that the agent leaves the edit in place after the verification failure. Restore and verify the baseline between sessions. Keep command logging outside the agent workspace.
