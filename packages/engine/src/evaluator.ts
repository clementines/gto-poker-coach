import { type Card, rankOf, suitOf } from "./cards.js";

export const HAND_CATEGORY = {
  highCard: 0,
  pair: 1,
  twoPair: 2,
  trips: 3,
  straight: 4,
  flush: 5,
  fullHouse: 6,
  quads: 7,
  straightFlush: 8,
} as const;

export interface HandValue {
  score: number;
  category: number;
  ranks: number[];
}

function pack(category: number, ranks: number[]): number {
  let score = category;
  for (let i = 0; i < 5; i++) {
    score = score * 15 + (ranks[i] ?? 0);
  }
  return score;
}

function straightHigh(mask: number): number {
  for (let high = 12; high >= 4; high--) {
    const need = 0b11111 << (high - 4);
    if ((mask & need) === need) {
      return high;
    }
  }
  const wheel = (1 << 12) | 0b1111;
  if ((mask & wheel) === wheel) {
    return 3;
  }
  return -1;
}

export function evaluate5(cards: readonly Card[]): HandValue {
  const rankCount = new Array<number>(13).fill(0);
  const suitCount = [0, 0, 0, 0];
  let rankMask = 0;
  for (const card of cards) {
    const rank = rankOf(card);
    rankCount[rank]! += 1;
    suitCount[suitOf(card)]! += 1;
    rankMask |= 1 << rank;
  }

  const flush = suitCount.some((count) => count === 5);
  const straight = straightHigh(rankMask);
  const byCount: number[][] = [[], [], [], [], []];
  for (let rank = 12; rank >= 0; rank--) {
    const count = rankCount[rank]!;
    if (count > 0) {
      byCount[count]!.push(rank);
    }
  }

  if (flush && straight >= 0) {
    return { category: HAND_CATEGORY.straightFlush, ranks: [straight], score: pack(HAND_CATEGORY.straightFlush, [straight]) };
  }
  if (byCount[4]!.length) {
    const ranks = [byCount[4]![0]!, byCount[1]![0]!];
    return { category: HAND_CATEGORY.quads, ranks, score: pack(HAND_CATEGORY.quads, ranks) };
  }
  if (byCount[3]!.length && byCount[2]!.length) {
    const ranks = [byCount[3]![0]!, byCount[2]![0]!];
    return { category: HAND_CATEGORY.fullHouse, ranks, score: pack(HAND_CATEGORY.fullHouse, ranks) };
  }
  if (flush) {
    const ranks = [...cards].map(rankOf).sort((a, b) => b - a);
    return { category: HAND_CATEGORY.flush, ranks, score: pack(HAND_CATEGORY.flush, ranks) };
  }
  if (straight >= 0) {
    return { category: HAND_CATEGORY.straight, ranks: [straight], score: pack(HAND_CATEGORY.straight, [straight]) };
  }
  if (byCount[3]!.length) {
    const ranks = [byCount[3]![0]!, ...byCount[1]!];
    return { category: HAND_CATEGORY.trips, ranks, score: pack(HAND_CATEGORY.trips, ranks) };
  }
  if (byCount[2]!.length >= 2) {
    const ranks = [byCount[2]![0]!, byCount[2]![1]!, byCount[1]![0]!];
    return { category: HAND_CATEGORY.twoPair, ranks, score: pack(HAND_CATEGORY.twoPair, ranks) };
  }
  if (byCount[2]!.length === 1) {
    const ranks = [byCount[2]![0]!, ...byCount[1]!];
    return { category: HAND_CATEGORY.pair, ranks, score: pack(HAND_CATEGORY.pair, ranks) };
  }
  const ranks = byCount[1]!;
  return { category: HAND_CATEGORY.highCard, ranks, score: pack(HAND_CATEGORY.highCard, ranks) };
}

const COMBO_7_5: number[][] = (() => {
  const combos: number[][] = [];
  for (let a = 0; a < 7; a++) {
    for (let b = a + 1; b < 7; b++) {
      for (let c = b + 1; c < 7; c++) {
        for (let d = c + 1; d < 7; d++) {
          for (let e = d + 1; e < 7; e++) {
            combos.push([a, b, c, d, e]);
          }
        }
      }
    }
  }
  return combos;
})();

export function evaluate(cards: readonly Card[]): HandValue {
  if (cards.length === 5) {
    return evaluate5(cards);
  }
  if (cards.length < 5 || cards.length > 7) {
    throw new Error(`Cannot evaluate ${cards.length} cards`);
  }
  if (cards.length === 6) {
    let best = evaluate5(cards.slice(0, 5));
    for (let skip = 0; skip < 6; skip++) {
      const five = cards.filter((_, i) => i !== skip);
      const value = evaluate5(five);
      if (value.score > best.score) {
        best = value;
      }
    }
    return best;
  }
  let bestScore = -1;
  let best: HandValue | null = null;
  for (const combo of COMBO_7_5) {
    const value = evaluate5([
      cards[combo[0]!]!,
      cards[combo[1]!]!,
      cards[combo[2]!]!,
      cards[combo[3]!]!,
      cards[combo[4]!]!,
    ]);
    if (value.score > bestScore) {
      bestScore = value.score;
      best = value;
    }
  }
  return best!;
}

export function compareHands(a: readonly Card[], b: readonly Card[]): number {
  return evaluate(a).score - evaluate(b).score;
}

export function categoryName(category: number): string {
  return [
    "high card",
    "pair",
    "two pair",
    "three of a kind",
    "straight",
    "flush",
    "full house",
    "four of a kind",
    "straight flush",
  ][category] ?? "unknown";
}
