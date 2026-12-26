import {
  abstractLegalMoves,
  cardBucket,
  infosetKey,
  type AbstractAction,
} from "./abstraction.js";
import { freshDeck, type Card } from "./cards.js";
import {
  applyAction,
  BB,
  cloneState,
  STARTING_STACK,
  startHand,
  type GameState,
} from "./game.js";
import {
  kuhnActions,
  kuhnDeal,
  kuhnInfoset,
  kuhnPlayer,
  kuhnTerminal,
  kuhnUtility,
  type KuhnCard,
} from "./kuhn.js";
import { Rng } from "./rng.js";

export interface InfoNode {
  actions: string[];
  regret: number[];
  stratSum: number[];
  visits: number;
  valueSum: number[];
  valueCount: number[];
}

export interface StrategyTable {
  [infoset: string]: {
    actions: string[];
    strategy: number[];
    values: number[];
    visits: number;
  };
}

function nodeFor(table: Map<string, InfoNode>, key: string, actions: string[]): InfoNode {
  const existing = table.get(key);
  if (existing && existing.actions.join() === actions.join()) {
    return existing;
  }
  const node: InfoNode = {
    actions,
    regret: actions.map(() => 0),
    stratSum: actions.map(() => 0),
    visits: 0,
    valueSum: actions.map(() => 0),
    valueCount: actions.map(() => 0),
  };
  table.set(key, node);
  return node;
}

function currentStrategy(node: InfoNode): number[] {
  const positive = node.regret.map((value) => Math.max(value, 0));
  const total = positive.reduce((sum, value) => sum + value, 0);
  if (total > 0) {
    return positive.map((value) => value / total);
  }
  return node.regret.map(() => 1 / node.regret.length);
}

function sampleIndex(strategy: number[], rng: Rng): number {
  let roll = rng.next();
  for (let i = 0; i < strategy.length; i++) {
    roll -= strategy[i]!;
    if (roll <= 0) return i;
  }
  return strategy.length - 1;
}

function exportTable(table: Map<string, InfoNode>, minVisits = 1): StrategyTable {
  const out: StrategyTable = {};
  for (const [key, node] of table) {
    if (node.visits < minVisits) continue;
    const total = node.stratSum.reduce((sum, value) => sum + value, 0);
    const strategy = total > 0 ? node.stratSum.map((value) => value / total) : node.stratSum.map(() => 1 / node.stratSum.length);
    const values = node.valueSum.map((sum, i) => (node.valueCount[i]! > 0 ? sum / node.valueCount[i]! : 0));
    out[key] = { actions: node.actions, strategy, values, visits: node.visits };
  }
  return out;
}

function kuhnMccfr(
  cards: [KuhnCard, KuhnCard],
  history: string,
  traverser: 0 | 1,
  table: Map<string, InfoNode>,
  rng: Rng,
  iteration: number,
): number {
  if (kuhnTerminal(history)) {
    const util = kuhnUtility({ cards, history });
    return traverser === 0 ? util : -util;
  }
  const player = kuhnPlayer(history);
  const actions = kuhnActions(history);
  const node = nodeFor(table, kuhnInfoset(cards[player], history), actions);
  const sigma = currentStrategy(node);

  if (player === traverser) {
    const utils = actions.map((action) => kuhnMccfr(cards, history + action, traverser, table, rng, iteration));
    const nodeUtil = utils.reduce((sum, util, i) => sum + sigma[i]! * util, 0);
    for (let i = 0; i < actions.length; i++) {
      node.regret[i] = Math.max(0, node.regret[i]! + utils[i]! - nodeUtil);
      node.valueSum[i]! += utils[i]!;
      node.valueCount[i]! += 1;
    }
    return nodeUtil;
  }

  node.visits += 1;
  for (let i = 0; i < actions.length; i++) {
    node.stratSum[i]! += iteration * sigma[i]!;
  }
  const chosen = sampleIndex(sigma, rng);
  return kuhnMccfr(cards, history + actions[chosen]!, traverser, table, rng, iteration);
}

export function trainKuhn(iterations = 20_000, seed = 7): { table: StrategyTable; jackBet: number; kingBet: number; queenBet: number } {
  const rng = new Rng(seed);
  const table = new Map<string, InfoNode>();
  for (let t = 1; t <= iterations; t++) {
    const cards = kuhnDeal(rng);
    kuhnMccfr(cards, "", 0, table, rng, t);
    kuhnMccfr(cards, "", 1, table, rng, t);
  }
  const exported = exportTable(table);
  const jackBet = exported["0:"]?.strategy[1] ?? 0;
  const queenBet = exported["1:"]?.strategy[1] ?? 0;
  const kingBet = exported["2:"]?.strategy[1] ?? 0;
  return { table: exported, jackBet, kingBet, queenBet };
}

interface TrainContext {
  buckets: Map<string, number>;
}

function bucketCached(ctx: TrainContext, state: GameState, player: 0 | 1): number {
  const hole = state.players[player].hole!;
  const key = `${player}|${state.street}|${hole[0]}|${hole[1]}|${state.board.join(",")}`;
  const cached = ctx.buckets.get(key);
  if (cached !== undefined) return cached;
  const bucket = cardBucket(hole, state.board, state.street);
  ctx.buckets.set(key, bucket);
  return bucket;
}

function trainInfoset(ctx: TrainContext, state: GameState, player: 0 | 1, history: string): string {
  const hole = state.players[player].hole!;
  const bucket = bucketCached(ctx, state, player);
  const position = player === state.button ? "btn" : "bb";
  void hole;
  void infosetKey;
  return `${state.street}|${position}|${bucket}|${history}`;
}

function terminalUtility(state: GameState, player: 0 | 1): number {
  const start = state.startingStacks[player];
  return (state.players[player].stack - start) / BB;
}

function holdemMccfr(
  state: GameState,
  history: string,
  traverser: 0 | 1,
  table: Map<string, InfoNode>,
  rng: Rng,
  iteration: number,
  ctx: TrainContext,
): number {
  if (state.street === "complete") {
    return terminalUtility(state, traverser);
  }
  const player = state.toAct;
  const moves = abstractLegalMoves(state);
  if (moves.length === 0) {
    return terminalUtility(state, traverser);
  }
  const actions = moves.map((move) => move.code);
  const node = nodeFor(table, trainInfoset(ctx, state, player, history), actions);
  const sigma = currentStrategy(node);

  if (player === traverser) {
    const utils = moves.map((move) =>
      holdemMccfr(applyAction(cloneState(state), move.action), history + move.code, traverser, table, rng, iteration, ctx),
    );
    const nodeUtil = utils.reduce((sum, util, i) => sum + sigma[i]! * util, 0);
    for (let i = 0; i < actions.length; i++) {
      node.regret[i] = Math.max(0, node.regret[i]! + utils[i]! - nodeUtil);
      node.valueSum[i]! += utils[i]!;
      node.valueCount[i]! += 1;
    }
    return nodeUtil;
  }

  node.visits += 1;
  for (let i = 0; i < actions.length; i++) {
    node.stratSum[i]! += iteration * sigma[i]!;
  }
  const chosen = sampleIndex(sigma, rng);
  return holdemMccfr(
    applyAction(cloneState(state), moves[chosen]!.action),
    history + moves[chosen]!.code,
    traverser,
    table,
    rng,
    iteration,
    ctx,
  );
}

function dealTrainingHand(handId: number, button: 0 | 1, rng: Rng): GameState {
  const deck = rng.shuffle(freshDeck());
  const holes: [[Card, Card], [Card, Card]] = [
    [deck.pop()!, deck.pop()!],
    [deck.pop()!, deck.pop()!],
  ];
  const board = [deck.pop()!, deck.pop()!, deck.pop()!, deck.pop()!, deck.pop()!];
  return startHand({
    handId,
    button,
    stacks: [STARTING_STACK, STARTING_STACK],
    holes,
    board,
    deck,
  });
}

export function trainHoldem(
  iterations = 25_000,
  seed = 11,
  onProgress?: (done: number, infosets: number) => void,
): StrategyTable {
  const rng = new Rng(seed);
  const table = new Map<string, InfoNode>();
  const checkpoint = Math.max(1, Math.floor(iterations / 10));
  for (let t = 1; t <= iterations; t++) {
    const ctx: TrainContext = { buckets: new Map() };
    const button = (t % 2) as 0 | 1;
    const state = dealTrainingHand(t, button, rng);
    holdemMccfr(state, "", 0, table, rng, t, ctx);
    holdemMccfr(cloneState(state), "", 1, table, rng, t, ctx);
    if (onProgress && (t % checkpoint === 0 || t === iterations)) {
      onProgress(t, table.size);
    }
  }
  return exportTable(table, 6);
}

export function strategyFor(table: StrategyTable, key: string, actions: AbstractAction[]): number[] | null {
  const node = table[key];
  if (!node) return null;
  return actions.map((action) => {
    const idx = node.actions.indexOf(action);
    return idx >= 0 ? node.strategy[idx]! : 0;
  });
}
