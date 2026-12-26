import { describe, expect, it } from "vitest";
import { parseCard } from "./cards.js";
import { advise, gradeAction } from "./coach.js";
import { applyAction, startHand, STARTING_STACK } from "./game.js";
import { decideAction, emptyLeaks } from "./agents.js";
import { Rng } from "./rng.js";

describe("coach and agents", () => {
  it("returns a mix for a preflop decision", () => {
    const state = startHand({
      handId: 1,
      button: 0,
      stacks: [STARTING_STACK, STARTING_STACK],
      holes: [
        [parseCard("As"), parseCard("Ah")],
        [parseCard("7d"), parseCard("2c")],
      ],
    });
    const advice = advise(state, 0, "", null);
    expect(advice.mix.length).toBeGreaterThan(1);
    expect(advice.mix.reduce((sum, item) => sum + item.frequency, 0)).toBeCloseTo(1, 5);
  });

  it("grades a fold against the current mix", () => {
    let state = startHand({
      handId: 2,
      button: 0,
      stacks: [STARTING_STACK, STARTING_STACK],
      holes: [
        [parseCard("As"), parseCard("Ah")],
        [parseCard("7d"), parseCard("2c")],
      ],
    });
    state = applyAction(state, { type: "raise", amount: 300 });
    const grade = gradeAction(state, 1, { type: "fold" }, "b50", null);
    expect(grade.mapped).toBe("f");
    expect(grade.note.length).toBeGreaterThan(0);
  });

  it("lets a recreational agent produce a legal action", () => {
    const state = startHand({
      handId: 3,
      button: 0,
      stacks: [STARTING_STACK, STARTING_STACK],
    });
    const action = decideAction(state, 0, "recreational", {
      table: null,
      history: "",
      leaks: emptyLeaks(),
      rng: new Rng(9),
    });
    expect(["fold", "check", "call", "bet", "raise", "allin"]).toContain(action.type);
  });
});
