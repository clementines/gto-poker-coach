import { describe, expect, it } from "vitest";
import { parseCard } from "./cards.js";
import { compareHands, evaluate, HAND_CATEGORY } from "./evaluator.js";

function cards(text: string) {
  return text.split(" ").map(parseCard);
}

describe("evaluator", () => {
  it("ranks a royal flush above quads", () => {
    const royal = evaluate(cards("As Ks Qs Js Ts"));
    const quads = evaluate(cards("Ah Ad Ac As Kd"));
    expect(royal.category).toBe(HAND_CATEGORY.straightFlush);
    expect(quads.category).toBe(HAND_CATEGORY.quads);
    expect(royal.score).toBeGreaterThan(quads.score);
  });

  it("recognizes the wheel as a five-high straight", () => {
    const wheel = evaluate(cards("As 2d 3c 4h 5s"));
    const sixHigh = evaluate(cards("2s 3d 4c 5h 6s"));
    expect(wheel.category).toBe(HAND_CATEGORY.straight);
    expect(sixHigh.score).toBeGreaterThan(wheel.score);
  });

  it("uses kickers for two pair", () => {
    const better = evaluate(cards("Ah Ad Kh Kd Qs"));
    const worse = evaluate(cards("Ah Ad Kh Kd Js"));
    expect(better.score).toBeGreaterThan(worse.score);
  });

  it("picks the best five cards from seven", () => {
    const value = evaluate(cards("Ah Kh Qh Jh Th 2c 3d"));
    expect(value.category).toBe(HAND_CATEGORY.straightFlush);
  });

  it("splits identical board-playing hands", () => {
    expect(compareHands(cards("Ah Kd 2c 3d 4h 8s 9c"), cards("As Kc 2c 3d 4h 8s 9c"))).toBe(0);
  });
});
