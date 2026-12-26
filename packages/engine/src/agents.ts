import {
  abstractLegalMoves,
  cardBucket,
  infosetKey,
  type AbstractAction,
} from "./abstraction.js";
import { handClass } from "./cards.js";
import type { StrategyTable } from "./cfr.js";
import { lookupStrategy } from "./blueprint.js";
import { equityVsRandom } from "./equity.js";
import { BB, legalActions, type Action, type GameState } from "./game.js";
import { Rng } from "./rng.js";

export type OpponentId = "recreational" | "amateur" | "tag" | "gto" | "exploiter";

export interface LeakProfile {
  hands: number;
  folds: number;
  calls: number;
  bets: number;
  vpip: number;
}

export interface AgentContext {
  table: StrategyTable | null;
  history: string;
  leaks: LeakProfile;
  rng: Rng;
}

function sample(strategy: number[], rng: Rng): number {
  let roll = rng.next();
  for (let i = 0; i < strategy.length; i++) {
    roll -= strategy[i]!;
    if (roll <= 0) return i;
  }
  return strategy.length - 1;
}

function strength(state: GameState, player: 0 | 1): number {
  const hole = state.players[player].hole!;
  if (state.street === "preflop") {
    const label = handClass(hole[0], hole[1]);
    const ranks = "23456789TJQKA";
    const hi = ranks.indexOf(label[0]!);
    const lo = ranks.indexOf(label[1]!);
    const pair = label.length === 2;
    const suited = label.endsWith("s");
    return Math.min(0.95, 0.28 + hi * 0.035 + lo * 0.015 + (pair ? 0.22 : 0) + (suited ? 0.05 : 0));
  }
  return equityVsRandom(hole, state.board, 50, new Rng(hole[0] * 99 + hole[1] * 17 + state.board.length)).equity;
}

function chooseHeuristic(state: GameState, player: 0 | 1, style: OpponentId, rng: Rng, leaks: LeakProfile): Action {
  const legal = legalActions(state);
  const eq = strength(state, player);
  const potOdds = legal.call ? legal.callAmount / Math.max(state.pot + legal.callAmount, 1) : 0;
  const moves = abstractLegalMoves(state);

  const pick = (code: AbstractAction): Action | null => moves.find((move) => move.code === code)?.action ?? null;

  if (style === "recreational") {
    if (legal.check && eq < 0.42 && rng.next() < 0.82) return { type: "check" };
    if (legal.call && (eq + 0.12 > potOdds || rng.next() < 0.55)) return { type: "call" };
    if (legal.fold && rng.next() < 0.35) return { type: "fold" };
    if (legal.call) return { type: "call" };
    if (legal.check) return { type: "check" };
    return { type: "fold" };
  }

  if (style === "amateur") {
    if (legal.check && (eq > 0.62 || rng.next() < 0.38)) {
      return pick("b100") ?? pick("b75") ?? { type: "allin" };
    }
    if (legal.call && eq + 0.05 > potOdds) return { type: "call" };
    if (legal.raise && (eq > 0.7 || rng.next() < 0.22)) return pick("b100") ?? { type: "allin" };
    if (legal.fold) return { type: "fold" };
    if (legal.check) return { type: "check" };
    return { type: "call" };
  }

  if (legal.check) {
    if (eq > 0.68) return pick("b50") ?? pick("b75") ?? { type: "check" };
    if (eq > 0.55 && rng.next() < 0.45) return pick("b33") ?? { type: "check" };
    return { type: "check" };
  }
  if (eq + 0.02 >= potOdds && eq > 0.4) {
    if (eq > 0.78 && legal.raise && state.pot < 2500) return pick("b50") ?? { type: "call" };
    return { type: "call" };
  }
  if (legal.fold) return { type: "fold" };
  return legal.check ? { type: "check" } : { type: "call" };
}

function gtoStrategy(state: GameState, player: 0 | 1, ctx: AgentContext): { actions: AbstractAction[]; strategy: number[]; visits: number } | null {
  if (!ctx.table) return null;
  const moves = abstractLegalMoves(state);
  const key = infosetKey(state, player, ctx.history);
  const node = lookupStrategy(ctx.table, key);
  if (!node) return null;
  const strategy = moves.map((move) => {
    const idx = node.actions.indexOf(move.code);
    return idx >= 0 ? node.strategy[idx]! : 0;
  });
  const total = strategy.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return null;
  return { actions: moves.map((move) => move.code), strategy: strategy.map((value) => value / total), visits: node.visits };
}

function cleanGtoStrategy(state: GameState, player: 0 | 1, actions: AbstractAction[], strategy: number[]): number[] {
  const eq = strength(state, player);
  const legal = legalActions(state);
  const potOdds = legal.call ? legal.callAmount / Math.max(state.pot + legal.callAmount, 1) : 0;
  const spr = state.players[player].stack / Math.max(state.pot, BB);
  const next = strategy.map((value, i) => {
    const code = actions[i]!;
    if (code === "ai" && state.street === "preflop" && spr > 8) return 0;
    if (code === "ai" && state.street !== "preflop" && spr > 2 && eq < 0.72) return 0;
    if (code === "ai" && spr > 1.2 && eq < 0.62) return 0;
    if (code === "c" && legal.call && eq + 0.02 < potOdds) return value * 0.12;
    if (code === "f" && legal.call && eq > potOdds + 0.1) return value * 0.15;
    if (code.startsWith("b") && eq < 0.34 && state.street !== "preflop") return value * 0.2;
    if (code.startsWith("b") && legal.call && eq < 0.55) return value * 0.25;
    return value;
  });
  const total = next.reduce((sum, value) => sum + value, 0);
  return total > 0 ? next.map((value) => value / total) : strategy;
}

function applyExploit(strategy: number[], actions: AbstractAction[], leaks: LeakProfile): number[] {
  if (leaks.hands < 8) return strategy;
  const foldRate = leaks.folds / Math.max(leaks.hands, 1);
  const callRate = leaks.calls / Math.max(leaks.hands, 1);
  const next = [...strategy];
  for (let i = 0; i < actions.length; i++) {
    const code = actions[i]!;
    if ((code.startsWith("b") || code === "ai") && foldRate > 0.45) next[i]! *= 1.35;
    if (code === "c" && callRate > 0.5) next[i]! *= 0.75;
    if ((code.startsWith("b") || code === "ai") && callRate > 0.5) next[i]! *= 1.2;
    if (code === "f" && foldRate < 0.2) next[i]! *= 1.15;
  }
  const total = next.reduce((sum, value) => sum + value, 0);
  return next.map((value) => value / total);
}

export function decideAction(state: GameState, player: 0 | 1, style: OpponentId, ctx: AgentContext): Action {
  const moves = abstractLegalMoves(state);
  if (style === "gto" || style === "exploiter") {
    const gto = gtoStrategy(state, player, ctx);
    if (gto && gto.visits >= 200) {
      let strategy = style === "exploiter" ? applyExploit(gto.strategy, gto.actions, ctx.leaks) : gto.strategy;
      strategy = cleanGtoStrategy(state, player, gto.actions, strategy);
      const chosen = moves[sample(strategy, ctx.rng)]!;
      const eq = strength(state, player);
      const sane =
        chosen.code === "f" ||
        chosen.code === "x" ||
        chosen.code === "c" ||
        (chosen.code.startsWith("b") && eq > 0.42) ||
        (chosen.code === "ai" && (eq > 0.72 || state.players[player].stack <= state.pot * 1.5));
      if (sane) {
        return chosen.action;
      }
    }
  }
  if (style === "gto" || style === "exploiter") {
    return chooseHeuristic(state, player, "tag", ctx.rng, ctx.leaks);
  }
  return chooseHeuristic(state, player, style, ctx.rng, ctx.leaks);
}

export function emptyLeaks(): LeakProfile {
  return { hands: 0, folds: 0, calls: 0, bets: 0, vpip: 0 };
}

export function observeHeroAction(leaks: LeakProfile, action: Action, street: GameState["street"]): LeakProfile {
  const next = { ...leaks, hands: leaks.hands + 1 };
  if (action.type === "fold") next.folds += 1;
  if (action.type === "call" || action.type === "check") next.calls += 1;
  if (action.type === "bet" || action.type === "raise" || action.type === "allin") next.bets += 1;
  if (street === "preflop" && (action.type === "call" || action.type === "raise" || action.type === "bet" || action.type === "allin")) {
    next.vpip += 1;
  }
  return next;
}

export function bucketLabel(state: GameState, player: 0 | 1): string {
  const hole = state.players[player].hole!;
  if (state.street === "preflop") return handClass(hole[0], hole[1]);
  return `bucket ${cardBucket(hole, state.board, state.street) + 1}`;
}

export function bbAmount(chips: number): number {
  return chips / BB;
}
