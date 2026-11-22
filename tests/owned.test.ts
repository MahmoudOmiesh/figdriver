import { describe, expect, test } from "bun:test";
import { outputOf, ownedBy } from "../src/owned";

/** A node as the Plugin API reads it: unset shared plugin data reads as "". */
const node = (owner?: string) => ({ type: "FRAME", getSharedPluginData: () => owner ?? "", setSharedPluginData: () => {} }) as unknown as SceneNode;

describe("ownership", () => {
  test("a blank owner owns nothing, not even what carries no owner", () => {
    expect(ownedBy("")(node())).toBe(false);
    expect(outputOf("")(node())).toBe(false);
  });

  test("an owner owns only what carries its name", () => {
    expect(ownedBy("Acme")(node("Acme"))).toBe(true);
    expect(ownedBy("Acme")(node())).toBe(false);
    expect(ownedBy("Acme")(node("Acme (d2f draft)"))).toBe(false);
  });
});
