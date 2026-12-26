import { type Card, freshDeck } from "./cards.js";
import { evaluate } from "./evaluator.js";
import { Rng } from "./rng.js";

export interface EquityResult {
  win: number;
  tie: number;
  lose: number;
  equity: number;
  samples: number;
}

function remainingDeck(dead: readonly Card[]): Card[] {
  const used = new Set(dead);
  return freshDeck().filter((card) => !used.has(card));
}

export function equityVsRandom(
  hero: readonly [Card, Card],
  board: readonly Card[],
  samples = 400,
  rng = new Rng(1),
): EquityResult {
  const deck = remainingDeck([...hero, ...board]);
  const needBoard = 5 - board.length;
  let win = 0;
  let tie = 0;
  let lose = 0;

  for (let i = 0; i < samples; i++) {
    rng.shuffle(deck);
    const villain: [Card, Card] = [deck[0]!, deck[1]!];
    const runout = [...board, ...deck.slice(2, 2 + needBoard)];
    const heroScore = evaluate([...hero, ...runout]).score;
    const villainScore = evaluate([...villain, ...runout]).score;
    if (heroScore > villainScore) win += 1;
    else if (heroScore === villainScore) tie += 1;
    else lose += 1;
  }

  return {
    win: win / samples,
    tie: tie / samples,
    lose: lose / samples,
    equity: (win + tie / 2) / samples,
    samples,
  };
}

export function equityVsHand(
  hero: readonly [Card, Card],
  villain: readonly [Card, Card],
  board: readonly Card[],
  samples = 300,
  rng = new Rng(2),
): EquityResult {
  const deck = remainingDeck([...hero, ...villain, ...board]);
  const needBoard = 5 - board.length;
  if (needBoard === 0) {
    const heroScore = evaluate([...hero, ...board]).score;
    const villainScore = evaluate([...villain, ...board]).score;
    const win = heroScore > villainScore ? 1 : 0;
    const tie = heroScore === villainScore ? 1 : 0;
    const lose = heroScore < villainScore ? 1 : 0;
    return { win, tie, lose, equity: win + tie / 2, samples: 1 };
  }

  let win = 0;
  let tie = 0;
  let lose = 0;
  for (let i = 0; i < samples; i++) {
    rng.shuffle(deck);
    const runout = [...board, ...deck.slice(0, needBoard)];
    const heroScore = evaluate([...hero, ...runout]).score;
    const villainScore = evaluate([...villain, ...runout]).score;
    if (heroScore > villainScore) win += 1;
    else if (heroScore === villainScore) tie += 1;
    else lose += 1;
  }
  return {
    win: win / samples,
    tie: tie / samples,
    lose: lose / samples,
    equity: (win + tie / 2) / samples,
    samples,
  };
}

export function expectedHandStrengthSq(
  hero: readonly [Card, Card],
  board: readonly Card[],
  samples = 80,
  rng = new Rng(3),
): number {
  const deck = remainingDeck([...hero, ...board]);
  const needBoard = 5 - board.length;
  let total = 0;
  for (let i = 0; i < samples; i++) {
    rng.shuffle(deck);
    const villain: [Card, Card] = [deck[0]!, deck[1]!];
    const runout = [...board, ...deck.slice(2, 2 + needBoard)];
    const heroScore = evaluate([...hero, ...runout]).score;
    const villainScore = evaluate([...villain, ...runout]).score;
    const hs = heroScore > villainScore ? 1 : heroScore === villainScore ? 0.5 : 0;
    total += hs * hs;
  }
  return total / samples;
}

export function handStrength(
  hero: readonly [Card, Card],
  board: readonly Card[],
  samples = 80,
  rng = new Rng(4),
): number {
  return equityVsRandom(hero, board, samples, rng).equity;
}
