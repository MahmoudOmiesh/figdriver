import { describe, expect, test } from "bun:test";
import { outputOf, ownedBy } from "../src/figma/owned";

/** A node as the Plugin API reads it: unset shared plugin data reads as "". */
const node = (owner?: string) => {
  const frame: Pick<FrameNode, "type" | "getSharedPluginData" | "setSharedPluginData"> = {
    type: "FRAME",
    getSharedPluginData: () => owner ?? "",
    setSharedPluginData: () => {},
  };

  // SAFETY: ownership reads only a node's type and its shared plugin data, which this frame answers as Figma would.
  return frame as SceneNode;
};

describe("ownership", () => {
  test("an owner owns only what carries its name, and a blank owner owns nothing", () => {
    expect(ownedBy("")(node())).toBe(false);
    expect(outputOf("")(node())).toBe(false);
    expect(ownedBy("Acme")(node("Acme"))).toBe(true);
    expect(ownedBy("Acme")(node())).toBe(false);
    expect(ownedBy("Acme")(node("Acme (figwright draft)"))).toBe(false);
  });
});
