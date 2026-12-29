import { describe, expect, test } from "bun:test";

import { settle } from "../src/core/settle";

function fakeClock() {
  let time = 0;

  return {
    now: () => time,
    sleep: async (ms: number) => {
      time += ms;
    },
  };
}

describe("settle", () => {
  test("waits for slow items and checks only those still pending", async () => {
    const clock = fakeClock();
    const checked: string[][] = [];

    const items = [
      { name: "a", readyAt: 0 },
      { name: "b", readyAt: 2500 },
      { name: "c", readyAt: 5000 },
    ];

    const left = await settle(
      items,
      async (pending) => {
        checked.push(pending.map((x) => x.name));

        return pending.map((x) => clock.now() >= x.readyAt);
      },
      3000,
      clock,
    );

    expect(left).toEqual([]);
    expect(checked[0]).toEqual(["a", "b", "c"]);
    expect(checked[1]).toEqual(["b", "c"]);
    expect(checked.at(-1)).toEqual(["c"]);
  });

  test("gives up on items that never become ready", async () => {
    const clock = fakeClock();
    const left = await settle(["a", "clear"], async (pending) => pending.map((x) => x === "a"), 3000, clock);

    expect(left).toEqual(["clear"]);
    expect(clock.now()).toBe(3000);
  });

  test("checks nothing when there are no items", async () => {
    expect(await settle([], () => Promise.reject(new Error("checked")), 3000, fakeClock())).toEqual([]);
  });
});
