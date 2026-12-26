import { describe, expect, it } from "vitest";
import { parseCard } from "./cards.js";
import { applyAction, BB, legalActions, SB, startHand, STARTING_STACK } from "./game.js";

function hole(a: string, b: string): [ReturnType<typeof parseCard>, ReturnType<typeof parseCard>] {
  return [parseCard(a), parseCard(b)];
}

describe("heads-up engine", () => {
  it("posts blinds and gives the button first action preflop", () => {
    const state = startHand({
      handId: 1,
      button: 0,
      stacks: [STARTING_STACK, STARTING_STACK],
      holes: [hole("As", "Ah"), hole("Kd", "Kc")],
    });
    expect(state.players[0].bet).toBe(SB);
    expect(state.players[1].bet).toBe(BB);
    expect(state.pot).toBe(SB + BB);
    expect(state.toAct).toBe(0);
    expect(legalActions(state).call).toBe(true);
  });

  it("lets the big blind act first on the flop", () => {
    let state = startHand({
      handId: 2,
      button: 0,
      stacks: [STARTING_STACK, STARTING_STACK],
      holes: [hole("As", "Ah"), hole("Kd", "Kc")],
    });
    state = applyAction(state, { type: "call" });
    state = applyAction(state, { type: "check" });
    expect(state.street).toBe("flop");
    expect(state.board).toHaveLength(3);
    expect(state.toAct).toBe(1);
  });

  it("enforces the minimum raise", () => {
    const state = startHand({
      handId: 3,
      button: 0,
      stacks: [STARTING_STACK, STARTING_STACK],
      holes: [hole("As", "Ah"), hole("Kd", "Kc")],
    });
    expect(() => applyAction(state, { type: "raise", amount: 150 })).toThrow(/at least/);
    const raised = applyAction(state, { type: "raise", amount: 300 });
    expect(raised.currentBet).toBe(300);
    expect(raised.toAct).toBe(1);
  });

  it("returns an uncalled bet when the opponent folds", () => {
    let state = startHand({
      handId: 4,
      button: 0,
      stacks: [STARTING_STACK, STARTING_STACK],
      holes: [hole("As", "Ah"), hole("7d", "2c")],
    });
    state = applyAction(state, { type: "raise", amount: 300 });
    state = applyAction(state, { type: "fold" });
    expect(state.street).toBe("complete");
    expect(state.result?.winners).toEqual([0]);
    expect(state.players[0].stack).toBe(STARTING_STACK + BB);
    expect(state.players[1].stack).toBe(STARTING_STACK - BB);
  });

  it("runs out the board after both players are all-in", () => {
    let state = startHand({
      handId: 5,
      button: 0,
      stacks: [STARTING_STACK, STARTING_STACK],
      holes: [hole("As", "Ah"), hole("Kd", "Kc")],
    });
    state = applyAction(state, { type: "allin" });
    state = applyAction(state, { type: "call" });
    expect(state.street).toBe("complete");
    expect(state.board).toHaveLength(5);
    expect(state.result?.showdown).toBe(true);
    expect(state.players[0].stack + state.players[1].stack).toBe(STARTING_STACK * 2);
  });

  it("splits a tied pot", () => {
    let state = startHand({
      handId: 6,
      button: 0,
      stacks: [STARTING_STACK, STARTING_STACK],
      holes: [hole("Ah", "2c"), hole("Ad", "3c")],
      board: [
        parseCard("Kc"),
        parseCard("Kd"),
        parseCard("Kh"),
        parseCard("Ks"),
        parseCard("Qc"),
      ],
    });
    state = applyAction(state, { type: "call" });
    state = applyAction(state, { type: "check" });
    state = applyAction(state, { type: "check" });
    state = applyAction(state, { type: "check" });
    state = applyAction(state, { type: "check" });
    state = applyAction(state, { type: "check" });
    state = applyAction(state, { type: "check" });
    state = applyAction(state, { type: "check" });
    expect(state.result?.winners).toEqual([0, 1]);
    expect(state.players[0].stack).toBe(STARTING_STACK);
    expect(state.players[1].stack).toBe(STARTING_STACK);
  });
});
