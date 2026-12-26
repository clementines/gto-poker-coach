import { type Card, handClass, preflopIndex, rankOf, suitOf } from "./cards.js";
import { evaluate } from "./evaluator.js";
import { BB, type Action, type GameState, legalActions } from "./game.js";

export type AbstractAction = "f" | "x" | "c" | "b33" | "b50" | "b75" | "b100" | "ai";

export const RAISE_CAP = 3;
export const FLOP_BUCKETS = 8;
export const TURN_BUCKETS = 10;
export const RIVER_BUCKETS = 12;

export interface AbstractedMove {
  code: AbstractAction;
  action: Action;
}

export function streetBucketCount(street: GameState["street"]): number {
  if (street === "flop") return FLOP_BUCKETS;
  if (street === "turn") return TURN_BUCKETS;
  if (street === "river") return RIVER_BUCKETS;
  return 169;
}

function hasFlushDraw(hole: readonly [Card, Card], board: readonly Card[]): boolean {
  const suits = [0, 0, 0, 0];
  for (const card of [...hole, ...board]) {
    suits[suitOf(card)]! += 1;
  }
  return suits.some((count) => count === 4);
}

function hasStraightDraw(hole: readonly [Card, Card], board: readonly Card[]): boolean {
  const mask = [...hole, ...board].reduce((bits, card) => bits | (1 << rankOf(card)), 0);
  for (let high = 12; high >= 4; high--) {
    const window = 0b11111 << (high - 4);
    const hits = mask & window;
    let count = 0;
    for (let bit = 0; bit < 13; bit++) {
      if (hits & (1 << bit)) count += 1;
    }
    if (count >= 4) return true;
  }
  return false;
}

export function cardBucket(hole: readonly [Card, Card], board: readonly Card[], street: GameState["street"]): number {
  if (street === "preflop" || board.length === 0) {
    return preflopIndex(handClass(hole[0], hole[1]));
  }
  const value = evaluate([...hole, ...board]);
  const drawBonus = street !== "river" && (hasFlushDraw(hole, board) || hasStraightDraw(hole, board)) ? 0.08 : 0;
  const strength = Math.min(0.999, value.category / 8 * 0.72 + ((value.ranks[0] ?? 0) / 12) * 0.2 + drawBonus);
  const buckets = streetBucketCount(street);
  return Math.max(0, Math.min(buckets - 1, Math.floor(strength * buckets)));
}

function potSize(state: GameState): number {
  return Math.max(state.pot, BB);
}

function chipsTo(state: GameState, fraction: number): number {
  const player = state.players[state.toAct];
  const pot = potSize(state);
  if (state.street === "preflop") {
    const openTo = Math.round(BB * (fraction <= 0.4 ? 2.2 : fraction <= 0.6 ? 2.5 : fraction <= 0.8 ? 3.5 : 4.5));
    if (state.currentBet <= BB) {
      return Math.min(player.bet + player.stack, Math.max(state.currentBet + state.minRaise, openTo));
    }
    const threeBet = Math.round(state.currentBet * (fraction <= 0.5 ? 2.6 : 3.2));
    return Math.min(player.bet + player.stack, Math.max(state.currentBet + state.minRaise, threeBet));
  }
  if (state.currentBet === 0) {
    return Math.min(player.bet + player.stack, Math.max(BB, Math.round(pot * fraction)));
  }
  const raiseBy = Math.max(state.minRaise, Math.round((pot + (state.currentBet - player.bet)) * fraction));
  return Math.min(player.bet + player.stack, state.currentBet + raiseBy);
}

export function abstractLegalMoves(state: GameState): AbstractedMove[] {
  const legal = legalActions(state);
  const moves: AbstractedMove[] = [];
  if (legal.fold) moves.push({ code: "f", action: { type: "fold" } });
  if (legal.check) moves.push({ code: "x", action: { type: "check" } });
  if (legal.call) moves.push({ code: "c", action: { type: "call" } });

  const canAggress = (legal.bet || legal.raise) && state.raisesThisStreet < RAISE_CAP;
  if (canAggress) {
    const fractions: Array<[AbstractAction, number]> = [
      ["b33", 0.33],
      ["b50", 0.5],
      ["b75", 0.75],
      ["b100", 1],
    ];
    const seen = new Set<number>();
    for (const [code, fraction] of fractions) {
      const amount = chipsTo(state, fraction);
      if (amount >= legal.minTo && amount < legal.maxTo && !seen.has(amount)) {
        seen.add(amount);
        moves.push({
          code,
          action: { type: state.currentBet === 0 ? "bet" : "raise", amount },
        });
      }
    }
  }
  if (legal.allin) {
    moves.push({ code: "ai", action: { type: "allin" } });
  }
  return moves;
}

export function nearestAbstractAction(state: GameState, action: Action): AbstractAction {
  const moves = abstractLegalMoves(state);
  if (action.type === "fold") return "f";
  if (action.type === "check") return "x";
  if (action.type === "call") return "c";
  if (action.type === "allin") return "ai";
  const target = action.amount ?? 0;
  let best: AbstractAction = moves.find((move) => move.code !== "f" && move.code !== "x" && move.code !== "c")?.code ?? "c";
  let bestDist = Number.POSITIVE_INFINITY;
  for (const move of moves) {
    const amount = move.action.amount ?? (move.code === "ai" ? legalActions(state).allinTo : 0);
    if (move.code === "f" || move.code === "x" || move.code === "c") continue;
    const dist = Math.abs(amount - target);
    if (dist < bestDist) {
      bestDist = dist;
      best = move.code;
    }
  }
  return best;
}

export function pseudoHarmonic(actual: number, a: number, b: number): number {
  if (actual <= a) return 0;
  if (actual >= b) return 1;
  const num = (b - actual) * (1 + a);
  const den = (b - a) * (1 + actual);
  return 1 - num / den;
}

export function translateOffTreeBet(state: GameState, amount: number): AbstractAction {
  const moves = abstractLegalMoves(state).filter((move) => move.code.startsWith("b") || move.code === "ai");
  if (moves.length === 0) {
    return legalActions(state).call ? "c" : "x";
  }
  const sizes = moves.map((move) => ({
    code: move.code,
    amount: move.action.amount ?? legalActions(state).allinTo,
  }));
  sizes.sort((x, y) => x.amount - y.amount);
  if (amount <= sizes[0]!.amount) return sizes[0]!.code;
  if (amount >= sizes[sizes.length - 1]!.amount) return sizes[sizes.length - 1]!.code;
  for (let i = 0; i < sizes.length - 1; i++) {
    const left = sizes[i]!;
    const right = sizes[i + 1]!;
    if (amount >= left.amount && amount <= right.amount) {
      const pRight = pseudoHarmonic(amount, left.amount, right.amount);
      return pRight >= 0.5 ? right.code : left.code;
    }
  }
  return sizes[sizes.length - 1]!.code;
}

export function infosetKey(state: GameState, player: 0 | 1, history: string): string {
  const hole = state.players[player].hole!;
  const bucket = cardBucket(hole, state.board, state.street);
  const position = player === state.button ? "btn" : "bb";
  return `${state.street}|${position}|${bucket}|${history}`;
}
