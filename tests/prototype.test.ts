import { expect, test } from "bun:test";
import { destinationsOf, reactionOf, retarget } from "../src/figma/prototype";

const go = (id: string): Action => ({ type: "NODE", destinationId: id, navigation: "NAVIGATE", transition: null });
const condition: VariableData = { type: "BOOLEAN", resolvedType: "BOOLEAN", value: true };

const reaction: Reaction = {
  trigger: { type: "ON_CLICK" },
  actions: [
    {
      type: "CONDITIONAL",
      conditionalBlocks: [
        { condition, actions: [go("1:2")] },
        {
          actions: [
            {
              type: "CONDITIONAL",
              conditionalBlocks: [
                { condition, actions: [{ type: "URL", url: "https://example.org" }, go("1:3")] },
                { actions: [go("1:2")] },
              ],
            },
          ],
        },
      ],
    },
  ],
};

test("prototype inspection preserves the order and destinations of if and else branches", () => {
  const branches = reactionOf(reaction).actions[0].conditionalBlocks!;
  expect(branches[0].actions[0]).toMatchObject({ destination: "1:2", navigation: "NAVIGATE" });
  expect(branches[1].actions[0].conditionalBlocks![0].actions.map((a) => a.destination)).toEqual([
    "https://example.org",
    "1:3",
  ]);
});

test("reruns find and retarget every nested link without rewriting other destinations or conditions", () => {
  const original = structuredClone(reaction);
  expect([...destinationsOf([reaction])]).toEqual(["1:2", "1:3"]);
  const moved = retarget([reaction], "1:2", "4:5");
  expect(moved).toEqual([JSON.parse(JSON.stringify(original).replaceAll("1:2", "4:5"))]);
  expect(reaction).toEqual(original);
});
