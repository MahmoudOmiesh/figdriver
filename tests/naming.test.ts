import { describe, expect, test } from "bun:test";
import { nameOf, textName } from "../src/core/naming";
import type { El } from "../src/core/snapshot";
import { block, words } from "./fixture";

const slotted = <E extends El>(slot: string, el: E): E => ({ ...el, slot });

describe("nameOf", () => {
  test("takes the BEM element, then the slot, then the first class", () => {
    expect(nameOf(slotted("card-title", block("div.card__head.wide")))).toBe("Head");
    expect(nameOf(slotted("card-title", block("div.card")))).toBe("Card Title");
    expect(nameOf(block("div.plan-card.wide"))).toBe("Plan Card");
  });

  test.each([
    "flex",
    "inline-flex",
    "relative",
    "w-full",
    "-ml-2",
    "px-4",
    "py-0.5",
    "gap-1.5",
    "min-h-0",
    "size-4",
    "items-center",
    "justify-self-end",
    "col-span-2",
    "text-sm",
    "text-card-foreground",
    "text-gray-500",
    "font-medium",
    "bg-card",
    "rounded-lg",
    "border-b",
    "shrink-0",
    "whitespace-nowrap",
    "sr-only",
    "hover:underline",
    "group/item",
    "w-[3px]",
    "@container",
    "size-8!",
  ])("never takes the utility class %s for a name", (cls) => {
    expect(nameOf({ ...block("button"), cls: [cls] })).toBe("Button");
    expect(nameOf({ ...block("div"), cls: [cls, "toolbar"] })).toBe("Toolbar");
  });

  test.each(["text-block", "top-bar", "grid-item", "flex-container", "table-row", "select-menu", "container", "p"])(
    "takes %s for a name, though it starts like a utility",
    (cls) => {
      expect(nameOf(block(`div.${cls}`))).not.toBe("Frame");
    },
  );
});

describe("textName in a component", () => {
  test("keeps the BEM name of a class behind a variant, which existing specs use", () => {
    expect(textName({ ...words("span", "$9"), cls: ["sm:card__title"] }, undefined, true)).toBe("Title");
    expect(textName({ ...words("span", "$9"), cls: ["[&>a]:card__title", "card__other"] }, undefined, true)).toBe(
      "Title",
    );
  });

  test("takes the text element's own slot, and leaves bare text in a slotted badge a Label", () => {
    const title = slotted("card-title", words("div.font-semibold", "Total"));
    const bare = words("#text", "New");

    expect(textName(title, undefined, true)).toBe("Card Title");
    expect(textName(bare, slotted("badge", block("span.badge")), true)).toBe("Label");
    expect(textName(bare, block("span.card__badge"), true)).toBe("Badge");
    expect(textName(words("h3", "Plan"), undefined, true)).toBe("Heading");
  });
});
