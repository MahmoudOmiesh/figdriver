// Empties a scratch file for `bun run pin`. Refuses a file that holds anything figwright did not build.
import { ownerOf } from "./owned";

async function wipe() {
  const foreign: string[] = [];

  for (const page of figma.root.children) {
    await page.loadAsync();
    foreign.push(...page.children.filter((n) => !ownerOf(n)).map((n) => `"${n.name}" on ${page.name}`));
  }

  const collections = await figma.variables.getLocalVariableCollectionsAsync();

  const styles = [
    ...(await figma.getLocalTextStylesAsync()),
    ...(await figma.getLocalPaintStylesAsync()),
    ...(await figma.getLocalEffectStylesAsync()),
  ];

  foreign.push(...[...collections, ...styles].flatMap((x) => (ownerOf(x) ? [] : [`"${x.name}"`])));

  if (foreign.length)
    throw new Error(`Not a scratch file. It holds work figwright did not build: ${foreign.slice(0, 6).join(", ")}`);

  const fresh = figma.createPage();
  fresh.name = "Page 1";
  await figma.setCurrentPageAsync(fresh);

  for (const page of figma.root.children) if (page !== fresh) page.remove();

  for (const x of [...collections, ...styles]) x.remove();

  return "emptied";
}

Object.assign(globalThis, { figwrightWipe: wipe() });
