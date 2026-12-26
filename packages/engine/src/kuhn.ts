export type KuhnCard = 0 | 1 | 2;
export type KuhnAction = "p" | "b";

export interface KuhnState {
  cards: [KuhnCard, KuhnCard];
  history: string;
}

export function kuhnDeal(rng: { int: (n: number) => number }): [KuhnCard, KuhnCard] {
  const deck: KuhnCard[] = [0, 1, 2];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return [deck[0]!, deck[1]!];
}

export function kuhnTerminal(history: string): boolean {
  return history === "pp" || history === "bp" || history === "bb" || history === "pbp" || history === "pbb";
}

export function kuhnPlayer(history: string): 0 | 1 {
  return (history.length % 2) as 0 | 1;
}

export function kuhnUtility(state: KuhnState): number {
  const { cards, history } = state;
  const winner = cards[0] > cards[1] ? 1 : -1;
  if (history === "pp") return winner;
  if (history === "bp") return 1;
  if (history === "bb") return 2 * winner;
  if (history === "pbp") return -1;
  if (history === "pbb") return 2 * winner;
  throw new Error(`Non-terminal Kuhn history ${history}`);
}

export function kuhnActions(history: string): KuhnAction[] {
  if (kuhnTerminal(history)) return [];
  return ["p", "b"];
}

export function kuhnInfoset(card: KuhnCard, history: string): string {
  return `${card}:${history}`;
}
