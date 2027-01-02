export type TableSound =
  | "fold"
  | "check"
  | "call"
  | "bet"
  | "raise"
  | "allin"
  | "deal"
  | "handOver";

export interface HandSoundAction {
  street: string;
  type: string;
}

export interface HandSoundView {
  handId: number;
  holeKey: string;
  street: string;
  boardLength: number;
  complete: boolean;
  actions: HandSoundAction[];
}

const ACTION_SOUNDS = new Set<TableSound>(["fold", "check", "call", "bet", "raise", "allin"]);

export function handSoundView(hand: {
  handId: number;
  hero: 0 | 1;
  street: string;
  board: string[];
  players: Array<{ hole: [string, string] | null }>;
  log: Array<{ street: string; action: { type: string } }>;
  result: unknown;
} | null): HandSoundView | null {
  if (!hand) return null;
  return {
    handId: hand.handId,
    holeKey: hand.players[hand.hero]?.hole?.join("") ?? "",
    street: hand.street,
    boardLength: hand.board.length,
    complete: hand.street === "complete" || Boolean(hand.result),
    actions: hand.log.map((entry) => ({ street: entry.street, type: entry.action.type })),
  };
}

function cardsForStreet(street: string): number {
  if (street === "flop") return 3;
  if (street === "turn") return 4;
  if (street === "river" || street === "complete") return 5;
  return 0;
}

function nextBoardLength(current: number): number {
  if (current < 3) return 3;
  if (current < 4) return 4;
  return 5;
}

function actionSound(type: string): TableSound | null {
  return ACTION_SOUNDS.has(type as TableSound) ? (type as TableSound) : null;
}

function collectFrom(
  startBoard: number,
  startLog: number,
  next: HandSoundView,
  holeDeal: boolean,
  wasComplete: boolean,
): TableSound[] {
  const sounds: TableSound[] = [];
  let board = startBoard;
  if (holeDeal) sounds.push("deal");

  for (const entry of next.actions.slice(startLog)) {
    const needed = cardsForStreet(entry.street);
    while (board < needed) {
      sounds.push("deal");
      board = nextBoardLength(board);
    }
    const sound = actionSound(entry.type);
    if (sound) sounds.push(sound);
  }

  while (board < next.boardLength) {
    sounds.push("deal");
    board = nextBoardLength(board);
  }

  if (next.complete && !wasComplete) sounds.push("handOver");
  return sounds;
}

function isNewHand(prev: HandSoundView, next: HandSoundView): boolean {
  return (
    prev.handId !== next.handId ||
    prev.holeKey !== next.holeKey ||
    next.actions.length < prev.actions.length ||
    next.boardLength < prev.boardLength
  );
}

export function soundsForHandUpdate(prev: HandSoundView | null, next: HandSoundView | null): TableSound[] {
  if (!next) return [];
  if (!prev || isNewHand(prev, next)) {
    return collectFrom(0, 0, next, true, false);
  }
  return collectFrom(prev.boardLength, prev.actions.length, next, false, prev.complete);
}
