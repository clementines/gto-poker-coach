import { describe, expect, it } from "vitest";
import { parseCard } from "./cards.js";
import { nearestAbstractAction, pseudoHarmonic, translateOffTreeBet } from "./abstraction.js";
import { applyAction, startHand, STARTING_STACK } from "./game.js";
import { trainKuhn } from "./cfr.js";

describe("abstraction", () => {
  it("maps a nearby live raise onto the abstract tree", () => {
    let state = startHand({
      handId: 1,
      button: 0,
      stacks: [STARTING_STACK, STARTING_STACK],
      holes: [
        [parseCard("As"), parseCard("Ah")],
        [parseCard("Kd"), parseCard("Kc")],
      ],
    });
    state = applyAction(state, { type: "raise", amount: 250 });
    expect(nearestAbstractAction(state, { type: "raise", amount: 700 })).toMatch(/^b|ai$/);
  });

  it("uses pseudo-harmonic translation between two sizes", () => {
    expect(pseudoHarmonic(100, 100, 300)).toBe(0);
    expect(pseudoHarmonic(300, 100, 300)).toBe(1);
    const mid = pseudoHarmonic(180, 100, 300);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });

  it("translates an off-tree flop bet", () => {
    let state = startHand({
      handId: 2,
      button: 0,
      stacks: [STARTING_STACK, STARTING_STACK],
      holes: [
        [parseCard("As"), parseCard("Ah")],
        [parseCard("Kd"), parseCard("Kc")],
      ],
    });
    state = applyAction(state, { type: "call" });
    state = applyAction(state, { type: "check" });
    const mapped = translateOffTreeBet(state, 180);
    expect(["b33", "b50", "b75", "b100", "ai"]).toContain(mapped);
  });
});

describe("kuhn MCCFR", () => {
  it("converges toward the known betting frequencies", () => {
    const result = trainKuhn(25_000, 3);
    expect(result.kingBet).toBeGreaterThan(0.65);
    expect(result.queenBet).toBeLessThan(0.2);
    expect(result.jackBet).toBeGreaterThan(0.05);
    expect(result.jackBet).toBeLessThan(0.45);
  });
});
