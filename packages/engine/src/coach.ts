import {
  abstractLegalMoves,
  infosetKey,
  nearestAbstractAction,
  translateOffTreeBet,
  type AbstractAction,
} from "./abstraction.js";
import { categoryName, evaluate } from "./evaluator.js";
import { equityVsRandom } from "./equity.js";
import { BB, legalActions, type Action, type GameState } from "./game.js";
import type { StrategyTable } from "./cfr.js";
import { lookupStrategy } from "./blueprint.js";
import { bucketLabel } from "./agents.js";

export interface MixEntry {
  code: AbstractAction;
  label: string;
  frequency: number;
  ev: number | null;
}

export interface Advice {
  infoset: string;
  hand: string;
  mix: MixEntry[];
  recommended: AbstractAction;
  equity: number | null;
  potOdds: number | null;
  reason: string;
  source: "blueprint" | "heuristic";
}

export interface Grade {
  action: Action;
  mapped: AbstractAction;
  frequency: number;
  gtoMatch: boolean;
  evChosen: number | null;
  evBest: number | null;
  evLoss: number | null;
  note: string;
}

const LABELS: Record<AbstractAction, string> = {
  f: "Fold",
  x: "Check",
  c: "Call",
  b33: "Small bet",
  b50: "Half-pot",
  b75: "Large bet",
  b100: "Pot-size",
  ai: "All-in",
};

function heuristicMix(state: GameState, player: 0 | 1): MixEntry[] {
  const moves = abstractLegalMoves(state);
  const hole = state.players[player].hole!;
  const equity = state.street === "preflop" ? 0.5 : equityVsRandom(hole, state.board, 80).equity;
  const legal = legalActions(state);
  const potOdds = legal.call ? legal.callAmount / Math.max(state.pot + legal.callAmount, 1) : 0;
  const weights = moves.map((move) => {
    if (move.code === "f") return equity + 0.04 < potOdds ? 0.75 : 0.08;
    if (move.code === "c") return equity >= potOdds ? 0.55 : 0.18;
    if (move.code === "x") return equity < 0.55 ? 0.6 : 0.25;
    if (move.code === "b33") return equity > 0.5 ? 0.28 : 0.12;
    if (move.code === "b50") return equity > 0.58 ? 0.3 : 0.08;
    if (move.code === "b75") return equity > 0.66 ? 0.26 : 0.05;
    if (move.code === "b100") return equity > 0.72 ? 0.22 : 0.04;
    return equity > 0.84 || equity < 0.22 ? 0.12 : 0.03;
  });
  const total = weights.reduce((sum, value) => sum + value, 0);
  return moves.map((move, i) => ({
    code: move.code,
    label: LABELS[move.code],
    frequency: weights[i]! / total,
    ev: null,
  }));
}

function boardTexture(state: GameState): string {
  if (state.board.length < 3) return "preflop";
  const suits = state.board.map((card) => card & 3);
  const ranks = state.board.map((card) => card >> 2).sort((a, b) => a - b);
  const flushy = new Set(suits).size <= 2;
  const paired = new Set(ranks).size < ranks.length;
  const connected = ranks[ranks.length - 1]! - ranks[0]! <= 4;
  if (flushy && connected) return "wet board";
  if (paired) return "paired board";
  if (flushy || connected) return "semi-wet board";
  return "dry board";
}

export function advise(state: GameState, player: 0 | 1, history: string, table: StrategyTable | null): Advice {
  const moves = abstractLegalMoves(state);
  const key = infosetKey(state, player, history);
  const node = table ? lookupStrategy(table, key) : null;
  const hole = state.players[player].hole!;
  const equity = state.board.length >= 3 ? equityVsRandom(hole, state.board, 120).equity : null;
  const legal = legalActions(state);
  const potOdds = legal.call ? legal.callAmount / Math.max(state.pot + legal.callAmount, 1) : null;

  let mix: MixEntry[];
  let source: Advice["source"] = "heuristic";
  if (node) {
    source = "blueprint";
    const raw = moves.map((move) => {
      const idx = node.actions.indexOf(move.code);
      return idx >= 0 ? node.strategy[idx]! : 0;
    });
    const total = raw.reduce((sum, value) => sum + value, 0) || 1;
    mix = moves.map((move, i) => {
      const idx = node.actions.indexOf(move.code);
      return {
        code: move.code,
        label: LABELS[move.code],
        frequency: raw[i]! / total,
        ev: idx >= 0 ? node.values[idx]! : null,
      };
    });
  } else {
    mix = heuristicMix(state, player);
  }

  const recommended = [...mix].sort((a, b) => b.frequency - a.frequency)[0]!.code;
  const made = state.board.length >= 3 ? categoryName(evaluate([...hole, ...state.board]).category) : bucketLabel(state, player);
  const reason = [
    state.board.length < 3
      ? `${bucketLabel(state, player)} preflop`
      : `${bucketLabel(state, player)} on a ${boardTexture(state)}`,
    equity !== null ? `about ${(equity * 100).toFixed(0)}% equity versus a random hand` : "preflop class strength drives the mix",
    potOdds !== null ? `pot odds ${(potOdds * 100).toFixed(0)}%` : "no call price yet",
    `made hand: ${made}`,
    source === "blueprint" ? "frequencies come from the trained abstract solver" : "blueprint miss: showing a conservative fallback mix",
  ].join(". ");

  return {
    infoset: key,
    hand: bucketLabel(state, player),
    mix,
    recommended,
    equity,
    potOdds,
    reason,
    source,
  };
}

export function gradeAction(state: GameState, player: 0 | 1, action: Action, history: string, table: StrategyTable | null): Grade {
  const advice = advise(state, player, history, table);
  const mapped =
    action.type === "bet" || action.type === "raise"
      ? translateOffTreeBet(state, action.amount ?? 0)
      : nearestAbstractAction(state, action);
  const entry = advice.mix.find((item) => item.code === mapped);
  const frequency = entry?.frequency ?? 0;
  const preferred = [...advice.mix].sort((a, b) => b.frequency - a.frequency)[0]!;
  const bestEv = [...advice.mix].sort((a, b) => (b.ev ?? b.frequency) - (a.ev ?? a.frequency))[0]!;
  const evChosen = entry?.ev ?? null;
  const evBest = bestEv.ev;
  const evLoss = evChosen !== null && evBest !== null ? Math.max(0, evBest - evChosen) : null;
  const gtoMatch = frequency >= 0.12 || mapped === preferred.code;
  const note = gtoMatch
    ? `${LABELS[mapped]} is in the GTO mix at ${(frequency * 100).toFixed(0)}%.`
    : `${LABELS[mapped]} is rare in the GTO mix (${(frequency * 100).toFixed(0)}%). Preferred: ${preferred.label}.`;
  return { action, mapped, frequency, gtoMatch, evChosen, evBest, evLoss, note };
}

export function chipsLabel(chips: number): string {
  return `${(chips / BB).toFixed(1)} bb`;
}
