import { type Card, cardToString, freshDeck } from "./cards.js";
import { evaluate } from "./evaluator.js";
import { Rng } from "./rng.js";

export const SB = 50;
export const BB = 100;
export const STARTING_STACK = 10_000;

export type Street = "preflop" | "flop" | "turn" | "river" | "complete";
export type ActionType = "fold" | "check" | "call" | "bet" | "raise" | "allin";

export interface Action {
  type: ActionType;
  amount?: number;
}

export interface LegalActions {
  fold: boolean;
  check: boolean;
  call: boolean;
  callAmount: number;
  bet: boolean;
  raise: boolean;
  minTo: number;
  maxTo: number;
  allin: boolean;
  allinTo: number;
}

export interface PlayerState {
  stack: number;
  bet: number;
  contributed: number;
  hole: [Card, Card] | null;
  folded: boolean;
  allIn: boolean;
}

export interface ActionLog {
  player: 0 | 1;
  street: Street;
  action: Action;
  potAfter: number;
}

export interface HandResult {
  winners: Array<0 | 1>;
  payouts: [number, number];
  showdown: boolean;
  reason: string;
}

export interface GameState {
  handId: number;
  button: 0 | 1;
  street: Street;
  board: Card[];
  deck: Card[];
  players: [PlayerState, PlayerState];
  pot: number;
  toAct: 0 | 1;
  currentBet: number;
  minRaise: number;
  lastAggressor: 0 | 1 | null;
  raisesThisStreet: number;
  acted: [boolean, boolean];
  log: ActionLog[];
  result: HandResult | null;
  startingStacks: [number, number];
}

export interface PublicPlayer {
  stack: number;
  bet: number;
  contributed: number;
  hole: [string, string] | null;
  folded: boolean;
  allIn: boolean;
}

export interface PublicState {
  handId: number;
  button: 0 | 1;
  street: Street;
  board: string[];
  players: [PublicPlayer, PublicPlayer];
  pot: number;
  toAct: 0 | 1;
  currentBet: number;
  legal: LegalActions | null;
  log: ActionLog[];
  result: HandResult | null;
  hero: 0 | 1;
}

function clonePlayer(player: PlayerState): PlayerState {
  return {
    ...player,
    hole: player.hole ? [player.hole[0], player.hole[1]] : null,
  };
}

export function cloneState(state: GameState): GameState {
  return {
    ...state,
    board: [...state.board],
    deck: [...state.deck],
    players: [clonePlayer(state.players[0]), clonePlayer(state.players[1])],
    acted: [state.acted[0], state.acted[1]],
    log: state.log.map((entry) => ({ ...entry, action: { ...entry.action } })),
    result: state.result
      ? { ...state.result, winners: [...state.result.winners], payouts: [...state.result.payouts] as [number, number] }
      : null,
    startingStacks: [state.startingStacks[0], state.startingStacks[1]],
  };
}

function other(player: 0 | 1): 0 | 1 {
  return player === 0 ? 1 : 0;
}

function putChips(state: GameState, player: 0 | 1, amount: number): number {
  const seat = state.players[player];
  const put = Math.min(amount, seat.stack);
  seat.stack -= put;
  seat.bet += put;
  seat.contributed += put;
  state.pot += put;
  if (seat.stack === 0) {
    seat.allIn = true;
  }
  return put;
}

function returnUncalled(state: GameState): void {
  const [a, b] = state.players;
  if (a.bet === b.bet) {
    return;
  }
  const leader = a.bet > b.bet ? 0 : 1;
  const extra = state.players[leader].bet - state.players[other(leader)].bet;
  if (extra <= 0) {
    return;
  }
  state.players[leader].bet -= extra;
  state.players[leader].contributed -= extra;
  state.players[leader].stack += extra;
  state.players[leader].allIn = false;
  state.pot -= extra;
}

function bothCommitted(state: GameState): boolean {
  return state.players.every((player) => player.folded || player.allIn || player.stack === 0);
}

function bettingClosed(state: GameState): boolean {
  const live = state.players
    .map((player, index) => ({ player, index: index as 0 | 1 }))
    .filter(({ player }) => !player.folded);
  if (live.length < 2) {
    return true;
  }
  if (bothCommitted(state) && state.players[0].bet === state.players[1].bet) {
    return true;
  }
  const betsMatched = state.players[0].bet === state.players[1].bet;
  return betsMatched && state.acted[0] && state.acted[1];
}

function dealBoard(state: GameState, count: number): void {
  for (let i = 0; i < count; i++) {
    state.board.push(state.deck.pop()!);
  }
}

function resetStreet(state: GameState): void {
  for (const player of state.players) {
    player.bet = 0;
  }
  state.currentBet = 0;
  state.minRaise = BB;
  state.raisesThisStreet = 0;
  state.lastAggressor = null;
  state.acted = [false, false];
  state.toAct = other(state.button);
}

function awardFold(state: GameState, winner: 0 | 1): void {
  returnUncalled(state);
  const pot = state.pot;
  state.players[winner].stack += pot;
  state.pot = 0;
  state.street = "complete";
  state.result = {
    winners: [winner],
    payouts: winner === 0 ? [pot, 0] : [0, pot],
    showdown: false,
    reason: `${winner === 0 ? "Hero" : "Villain"} wins after a fold`,
  };
}

function showdown(state: GameState): void {
  returnUncalled(state);
  while (state.board.length < 5) {
    dealBoard(state, 1);
  }
  const scores = state.players.map((player) => evaluate([...player.hole!, ...state.board]).score);
  const pot = state.pot;
  let payouts: [number, number] = [0, 0];
  let winners: Array<0 | 1> = [];
  if (scores[0]! > scores[1]!) {
    winners = [0];
    payouts = [pot, 0];
  } else if (scores[1]! > scores[0]!) {
    winners = [1];
    payouts = [0, pot];
  } else {
    winners = [0, 1];
    const half = Math.floor(pot / 2);
    payouts = [half, pot - half];
  }
  state.players[0].stack += payouts[0];
  state.players[1].stack += payouts[1];
  state.pot = 0;
  state.street = "complete";
  state.result = {
    winners,
    payouts,
    showdown: true,
    reason: winners.length === 2 ? "Split pot" : `${winners[0] === 0 ? "Hero" : "Villain"} wins at showdown`,
  };
}

function advanceStreet(state: GameState): void {
  if (state.players[0].folded || state.players[1].folded) {
    awardFold(state, state.players[0].folded ? 1 : 0);
    return;
  }
  if (state.street === "river" || (bothCommitted(state) && state.players[0].bet === state.players[1].bet)) {
    showdown(state);
    return;
  }
  if (state.street === "preflop") {
    state.street = "flop";
    dealBoard(state, 3);
  } else if (state.street === "flop") {
    state.street = "turn";
    dealBoard(state, 1);
  } else if (state.street === "turn") {
    state.street = "river";
    dealBoard(state, 1);
  }
  resetStreet(state);
  if (bothCommitted(state)) {
    advanceStreet(state);
  }
}

export function legalActions(state: GameState): LegalActions {
  if (state.street === "complete" || state.result) {
    return {
      fold: false,
      check: false,
      call: false,
      callAmount: 0,
      bet: false,
      raise: false,
      minTo: 0,
      maxTo: 0,
      allin: false,
      allinTo: 0,
    };
  }
  const player = state.players[state.toAct];
  const facing = state.currentBet - player.bet;
  const maxTo = player.bet + player.stack;
  const canAct = player.stack > 0 && !player.folded && !player.allIn;
  const minRaiseTo = state.currentBet === 0 ? BB : state.currentBet + state.minRaise;
  const canRaise = canAct && maxTo > state.currentBet && (state.currentBet === 0 || maxTo >= minRaiseTo || maxTo > state.currentBet);
  return {
    fold: canAct && facing > 0,
    check: canAct && facing === 0,
    call: canAct && facing > 0,
    callAmount: Math.min(Math.max(facing, 0), player.stack),
    bet: canAct && state.currentBet === 0 && maxTo >= Math.min(BB, maxTo),
    raise: canAct && state.currentBet > 0 && maxTo > state.currentBet,
    minTo: state.currentBet === 0 ? Math.min(BB, maxTo) : Math.min(minRaiseTo, maxTo),
    maxTo,
    allin: canAct && player.stack > 0,
    allinTo: maxTo,
  };
}

export function startHand(options: {
  handId: number;
  button: 0 | 1;
  stacks: [number, number];
  rng?: Rng;
  deck?: Card[];
  holes?: [[Card, Card], [Card, Card]];
  board?: Card[];
}): GameState {
  const rng = options.rng ?? new Rng(options.handId * 9973 + 17);
  const deck = options.deck ? [...options.deck] : rng.shuffle(freshDeck());
  const holes: [[Card, Card], [Card, Card]] = options.holes ?? [
    [deck.pop()!, deck.pop()!],
    [deck.pop()!, deck.pop()!],
  ];
  const reserved = new Set<Card>([...holes[0], ...holes[1], ...(options.board ?? [])]);
  for (let i = deck.length - 1; i >= 0; i--) {
    if (reserved.has(deck[i]!)) {
      deck.splice(i, 1);
    }
  }
  if (options.board) {
    for (let i = options.board.length - 1; i >= 0; i--) {
      deck.push(options.board[i]!);
    }
  }

  const state: GameState = {
    handId: options.handId,
    button: options.button,
    street: "preflop",
    board: [],
    deck,
    players: [
      {
        stack: options.stacks[0],
        bet: 0,
        contributed: 0,
        hole: holes[0],
        folded: false,
        allIn: false,
      },
      {
        stack: options.stacks[1],
        bet: 0,
        contributed: 0,
        hole: holes[1],
        folded: false,
        allIn: false,
      },
    ],
    pot: 0,
    toAct: options.button,
    currentBet: 0,
    minRaise: BB,
    lastAggressor: null,
    raisesThisStreet: 0,
    acted: [false, false],
    log: [],
    result: null,
    startingStacks: [options.stacks[0], options.stacks[1]],
  };

  const bbPlayer = other(options.button);
  putChips(state, options.button, SB);
  putChips(state, bbPlayer, BB);
  state.currentBet = BB;
  state.minRaise = BB;
  state.toAct = options.button;
  return state;
}

function applyBetTo(state: GameState, player: 0 | 1, toAmount: number, kind: ActionType): void {
  const seat = state.players[player];
  const target = Math.min(toAmount, seat.bet + seat.stack);
  const add = target - seat.bet;
  if (add <= 0) {
    throw new Error("Bet must add chips");
  }
  const previousBet = state.currentBet;
  putChips(state, player, add);
  const raiseSize = seat.bet - previousBet;
  if (seat.bet > previousBet) {
    const fullRaise = previousBet === 0 ? seat.bet >= BB : raiseSize >= state.minRaise;
    state.currentBet = seat.bet;
    if (fullRaise) {
      state.minRaise = previousBet === 0 ? seat.bet : raiseSize;
      state.acted = [false, false];
    }
    state.lastAggressor = player;
    state.raisesThisStreet += 1;
  }
  state.acted[player] = true;
  state.log.push({
    player,
    street: state.street,
    action: { type: kind, amount: seat.bet },
    potAfter: state.pot,
  });
}

export function applyAction(state: GameState, action: Action): GameState {
  if (state.street === "complete") {
    throw new Error("Hand is already complete");
  }
  const next = cloneState(state);
  const player = next.toAct;
  const legal = legalActions(next);
  const seat = next.players[player];

  if (action.type === "fold") {
    if (!legal.fold) throw new Error("Fold is not legal");
    seat.folded = true;
    next.acted[player] = true;
    next.log.push({ player, street: next.street, action: { type: "fold" }, potAfter: next.pot });
    awardFold(next, other(player));
    return next;
  }

  if (action.type === "check") {
    if (!legal.check) throw new Error("Check is not legal");
    next.acted[player] = true;
    next.log.push({ player, street: next.street, action: { type: "check" }, potAfter: next.pot });
  } else if (action.type === "call") {
    if (!legal.call) throw new Error("Call is not legal");
    putChips(next, player, legal.callAmount);
    next.acted[player] = true;
    next.log.push({
      player,
      street: next.street,
      action: { type: "call", amount: seat.bet },
      potAfter: next.pot,
    });
  } else if (action.type === "allin") {
    if (!legal.allin) throw new Error("All-in is not legal");
    applyBetTo(next, player, legal.allinTo, seat.bet + seat.stack > next.currentBet ? (next.currentBet === 0 ? "bet" : "raise") : "call");
    next.log[next.log.length - 1]!.action.type = "allin";
  } else if (action.type === "bet" || action.type === "raise") {
    const toAmount = action.amount ?? 0;
    if (next.currentBet === 0 && !legal.bet) throw new Error("Bet is not legal");
    if (next.currentBet > 0 && !legal.raise) throw new Error("Raise is not legal");
    if (toAmount < legal.minTo && toAmount !== legal.maxTo) {
      throw new Error(`Bet must be at least ${legal.minTo}`);
    }
    if (toAmount > legal.maxTo) {
      throw new Error(`Bet cannot exceed ${legal.maxTo}`);
    }
    applyBetTo(next, player, toAmount, next.currentBet === 0 ? "bet" : "raise");
  } else {
    throw new Error(`Unknown action ${action.type}`);
  }

  if (next.players[0].folded || next.players[1].folded) {
    return next;
  }

  if (bettingClosed(next)) {
    advanceStreet(next);
  } else {
    next.toAct = other(player);
  }
  return next;
}

export function toPublicState(state: GameState, hero: 0 | 1, revealVillain = false): PublicState {
  const showVillain = revealVillain || state.street === "complete" && Boolean(state.result?.showdown);
  return {
    handId: state.handId,
    button: state.button,
    street: state.street,
    board: state.board.map(cardToString),
    players: [
      {
        stack: state.players[0].stack,
        bet: state.players[0].bet,
        contributed: state.players[0].contributed,
        hole:
          state.players[0].hole && (hero === 0 || showVillain)
            ? [cardToString(state.players[0].hole[0]), cardToString(state.players[0].hole[1])]
            : null,
        folded: state.players[0].folded,
        allIn: state.players[0].allIn,
      },
      {
        stack: state.players[1].stack,
        bet: state.players[1].bet,
        contributed: state.players[1].contributed,
        hole:
          state.players[1].hole && (hero === 1 || showVillain)
            ? [cardToString(state.players[1].hole[0]), cardToString(state.players[1].hole[1])]
            : null,
        folded: state.players[1].folded,
        allIn: state.players[1].allIn,
      },
    ],
    pot: state.pot,
    toAct: state.toAct,
    currentBet: state.currentBet,
    legal: state.street === "complete" ? null : legalActions(state),
    log: state.log,
    result: state.result,
    hero,
  };
}

export function chipsToBb(chips: number): number {
  return chips / BB;
}

export function bbToChips(bb: number): number {
  return Math.round(bb * BB);
}
