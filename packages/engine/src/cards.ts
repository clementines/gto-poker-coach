export type Card = number;
export type Suit = 0 | 1 | 2 | 3;
export type Rank = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;

export const RANKS = "23456789TJQKA";
export const SUITS = "cdhs";
export const SUIT_SYMBOLS = ["♣", "♦", "♥", "♠"] as const;

export function makeCard(rank: Rank, suit: Suit): Card {
  return rank * 4 + suit;
}

export function rankOf(card: Card): Rank {
  return (card >> 2) as Rank;
}

export function suitOf(card: Card): Suit {
  return (card & 3) as Suit;
}

export function cardToString(card: Card): string {
  return `${RANKS[rankOf(card)]}${SUITS[suitOf(card)]}`;
}

export function parseCard(text: string): Card {
  const rank = RANKS.indexOf(text[0]!.toUpperCase());
  const suit = SUITS.indexOf(text[1]!.toLowerCase());
  if (rank < 0 || suit < 0) {
    throw new Error(`Invalid card: ${text}`);
  }
  return makeCard(rank as Rank, suit as Suit);
}

export function freshDeck(): Card[] {
  return Array.from({ length: 52 }, (_, i) => i);
}

export function handClass(c1: Card, c2: Card): string {
  const r1 = rankOf(c1);
  const r2 = rankOf(c2);
  const hi = Math.max(r1, r2);
  const lo = Math.min(r1, r2);
  if (r1 === r2) {
    return `${RANKS[hi]}${RANKS[lo]}`;
  }
  const suited = suitOf(c1) === suitOf(c2) ? "s" : "o";
  return `${RANKS[hi]}${RANKS[lo]}${suited}`;
}

export const PREFLOP_CLASSES: string[] = (() => {
  const classes: string[] = [];
  for (let hi = 12; hi >= 0; hi--) {
    for (let lo = hi; lo >= 0; lo--) {
      if (hi === lo) {
        classes.push(`${RANKS[hi]}${RANKS[lo]}`);
      } else {
        classes.push(`${RANKS[hi]}${RANKS[lo]}s`);
        classes.push(`${RANKS[hi]}${RANKS[lo]}o`);
      }
    }
  }
  return classes;
})();

export function preflopIndex(label: string): number {
  const idx = PREFLOP_CLASSES.indexOf(label);
  if (idx < 0) {
    throw new Error(`Unknown preflop class: ${label}`);
  }
  return idx;
}
