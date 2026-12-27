import { randomBytes } from "node:crypto";
import type { WebSocket } from "ws";
import {
  advise,
  applyAction,
  gradeAction,
  legalActions,
  nearestAbstractAction,
  Rng,
  STARTING_STACK,
  startHand,
  toPublicState,
  type Action,
  type GameState,
  type Grade,
  type StrategyTable,
  BB,
} from "@gto/engine";
import type { BlueprintInfo } from "./session.js";

export const DEFAULT_RECONNECT_WINDOW_MS = 30_000;
const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const INVITE_CODE_LENGTH = 6;

export type TableStatus = "waiting" | "playing" | "paused";

export interface TableSeat {
  userId: string;
  connected: boolean;
  sockets: number;
  hiddenCoach: boolean;
  adviceRequested: boolean;
  lastAdviceVisible: boolean;
  handGrades: Grade[];
  grades: Grade[];
  handsPlayed: number;
  heroNet: number;
  gtoMatches: number;
  decisions: number;
}

export interface PvpTable {
  id: string;
  inviteCode: string;
  seats: [TableSeat | null, TableSeat | null];
  status: TableStatus;
  paused: boolean;
  pauseReason: string | null;
  button: 0 | 1;
  stacks: [number, number];
  handId: number;
  state: GameState | null;
  history: string;
  rng: Rng;
}

export interface TableHubOptions {
  reconnectWindowMs?: number;
  getStrategyTable: () => StrategyTable | null;
  getBlueprintInfo: () => BlueprintInfo | null;
}

function otherSeat(seat: 0 | 1): 0 | 1 {
  return seat === 0 ? 1 : 0;
}

function makeSeat(userId: string, hiddenCoach: boolean): TableSeat {
  return {
    userId,
    connected: false,
    sockets: 0,
    hiddenCoach,
    adviceRequested: false,
    lastAdviceVisible: false,
    handGrades: [],
    grades: [],
    handsPlayed: 0,
    heroNet: 0,
    gtoMatches: 0,
    decisions: 0,
  };
}

function tableSeed(): number {
  return (randomBytes(4).readUInt32BE(0) || 1) >>> 0;
}

function appendHistory(table: PvpTable, state: GameState, action: Action): void {
  const mapped =
    action.type === "bet" || action.type === "raise"
      ? nearestAbstractAction(state, action)
      : action.type === "fold"
        ? "f"
        : action.type === "check"
          ? "x"
          : action.type === "call"
            ? "c"
            : "ai";
  table.history += mapped;
}

function topLeaks(grades: Grade[]): Array<{ label: string; count: number }> {
  const counts = new Map<string, number>();
  for (const grade of grades) {
    if (!grade.gtoMatch) {
      counts.set(grade.mapped, (counts.get(grade.mapped) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([label, count]) => ({ label, count }));
}

function localizeResult(
  result: NonNullable<GameState["result"]>,
  hero: 0 | 1,
): NonNullable<GameState["result"]> {
  if (result.winners.length === 2) {
    return { ...result, reason: "Split pot" };
  }
  const winner = result.winners[0]!;
  const who = winner === hero ? "You win" : "Opponent wins";
  return {
    ...result,
    reason: result.showdown ? `${who} at showdown` : `${who} after a fold`,
  };
}

export class TableHub {
  readonly reconnectWindowMs: number;
  private readonly tables = new Map<string, PvpTable>();
  private readonly codes = new Map<string, string>();
  private readonly users = new Map<string, string>();
  private readonly sockets = new Map<string, Set<WebSocket>>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly getStrategyTable: () => StrategyTable | null;
  private readonly getBlueprintInfo: () => BlueprintInfo | null;

  constructor(options: TableHubOptions) {
    this.reconnectWindowMs = options.reconnectWindowMs ?? DEFAULT_RECONNECT_WINDOW_MS;
    this.getStrategyTable = options.getStrategyTable;
    this.getBlueprintInfo = options.getBlueprintInfo;
  }

  get size(): number {
    return this.tables.size;
  }

  tableFor(userId: string): PvpTable | undefined {
    const id = this.users.get(userId);
    return id ? this.tables.get(id) : undefined;
  }

  create(userId: string, hiddenCoach = false): PvpTable {
    const existing = this.tableFor(userId);
    if (existing) {
      throw Object.assign(new Error("Leave your current table first"), { status: 400 });
    }
    const table: PvpTable = {
      id: randomBytes(8).toString("hex"),
      inviteCode: this.allocateCode(),
      seats: [makeSeat(userId, hiddenCoach), null],
      status: "waiting",
      paused: false,
      pauseReason: null,
      button: 1,
      stacks: [STARTING_STACK, STARTING_STACK],
      handId: 0,
      state: null,
      history: "",
      rng: new Rng(tableSeed()),
    };
    this.tables.set(table.id, table);
    this.codes.set(table.inviteCode, table.id);
    this.users.set(userId, table.id);
    this.syncPresence(table.seats[0]!);
    return table;
  }

  join(userId: string, rawCode: string, hiddenCoach = false): PvpTable {
    const code = rawCode.trim().toUpperCase();
    if (!code) {
      throw Object.assign(new Error("Invite code is required"), { status: 400 });
    }
    const existing = this.tableFor(userId);
    const tableId = this.codes.get(code);
    const table = tableId ? this.tables.get(tableId) : undefined;
    if (existing && table && existing.id === table.id) {
      return existing;
    }
    if (existing) {
      throw Object.assign(new Error("Leave your current table first"), { status: 400 });
    }
    if (!table) {
      throw Object.assign(new Error("No table found for that invite code"), { status: 404 });
    }
    if (table.seats[1]) {
      throw Object.assign(new Error("That table is full"), { status: 409 });
    }
    table.seats[1] = makeSeat(userId, hiddenCoach);
    this.users.set(userId, table.id);
    this.syncPresence(table.seats[1]);
    this.dealNext(table);
    this.broadcast(table);
    return table;
  }

  leave(userId: string): void {
    const table = this.requireTable(userId);
    const seat = this.seatIndex(table, userId);
    this.clearTimer(table.id, seat);
    if (table.status === "waiting" || !table.seats[1]) {
      this.closeTable(table);
      return;
    }
    if (table.state && table.state.street !== "complete" && table.state.toAct === seat) {
      const legal = legalActions(table.state);
      if (legal.fold) {
        this.applySeatAction(table, seat, { type: "fold" });
      }
    }
    table.paused = true;
    table.status = "paused";
    table.pauseReason = "Opponent left the table";
    this.users.delete(userId);
    table.seats[seat] = null;
    const remaining = table.seats[otherSeat(seat)];
    if (!remaining) {
      this.closeTable(table);
      return;
    }
    this.broadcast(table);
  }

  act(userId: string, action: Action): PvpTable {
    const table = this.requireTable(userId);
    this.assertPlayable(table);
    const seat = this.seatIndex(table, userId);
    if (!table.state || table.state.street === "complete") {
      throw Object.assign(new Error("No active hand"), { status: 400 });
    }
    if (table.state.toAct !== seat) {
      throw Object.assign(new Error("It is not your turn"), { status: 400 });
    }
    this.applySeatAction(table, seat, action);
    this.broadcast(table);
    return table;
  }

  nextHand(userId: string): PvpTable {
    const table = this.requireTable(userId);
    if (!table.seats[0] || !table.seats[1]) {
      throw Object.assign(new Error("Waiting for an opponent"), { status: 400 });
    }
    if (table.paused) {
      throw Object.assign(new Error(table.pauseReason ?? "Table is paused"), { status: 400 });
    }
    if (table.state && table.state.street !== "complete") {
      throw Object.assign(new Error("Finish the current hand first"), { status: 400 });
    }
    this.dealNext(table);
    this.broadcast(table);
    return table;
  }

  requestCoach(userId: string): PvpTable {
    const table = this.requireTable(userId);
    const seat = table.seats[this.seatIndex(table, userId)]!;
    seat.adviceRequested = true;
    this.broadcast(table);
    return table;
  }

  showReview(userId: string): PvpTable {
    const table = this.requireTable(userId);
    const seat = table.seats[this.seatIndex(table, userId)]!;
    seat.lastAdviceVisible = true;
    this.broadcast(table);
    return table;
  }

  publicView(userId: string) {
    const table = this.tableFor(userId);
    if (!table) return null;
    const hero = this.seatIndex(table, userId);
    const seat = table.seats[hero]!;
    const opponent = table.seats[otherSeat(hero)];
    const state = table.state;
    const reveal = Boolean(state?.result?.showdown);
    const publicHand = state ? toPublicState(state, hero, reveal) : null;
    if (publicHand?.result) {
      publicHand.result = localizeResult(publicHand.result, hero);
    }
    const coachVisible =
      Boolean(state) &&
      state!.street !== "complete" &&
      state!.toAct === hero &&
      seat.adviceRequested &&
      (!seat.hiddenCoach || seat.lastAdviceVisible);
    return {
      kind: "pvp" as const,
      inviteCode: table.inviteCode,
      status: table.status,
      paused: table.paused,
      pauseReason: table.pauseReason,
      reconnectWindowMs: this.reconnectWindowMs,
      seat: hero,
      hiddenCoach: seat.hiddenCoach,
      you: { connected: seat.connected },
      opponent: opponent
        ? { seated: true, connected: opponent.connected }
        : { seated: false, connected: false },
      stacks: table.stacks,
      handsPlayed: seat.handsPlayed,
      heroNetBb: seat.heroNet / BB,
      bbPer100: seat.handsPlayed ? (seat.heroNet / BB / seat.handsPlayed) * 100 : 0,
      gtoMatchRate: seat.decisions ? seat.gtoMatches / seat.decisions : 0,
      leaks: topLeaks(seat.grades),
      blueprint: this.getBlueprintInfo(),
      hand: publicHand,
      advice: coachVisible ? advise(state!, hero, table.history, this.getStrategyTable()) : null,
      grades: seat.hiddenCoach && !seat.lastAdviceVisible ? [] : seat.handGrades,
      review: seat.hiddenCoach && !seat.lastAdviceVisible ? [] : seat.handGrades,
    };
  }

  attachSocket(userId: string, ws: WebSocket): void {
    let set = this.sockets.get(userId);
    if (!set) {
      set = new Set();
      this.sockets.set(userId, set);
    }
    set.add(ws);
    const table = this.tableFor(userId);
    if (table) {
      const seat = table.seats[this.seatIndex(table, userId)];
      if (seat) {
        seat.sockets = set.size;
        seat.connected = true;
        this.clearTimer(table.id, this.seatIndex(table, userId));
        this.maybeResume(table);
        this.broadcast(table);
      }
    }
    this.send(userId, { type: "table", table: this.publicView(userId) });
    ws.on("close", () => this.detachSocket(userId, ws));
    ws.on("error", () => this.detachSocket(userId, ws));
  }

  detachSocket(userId: string, ws: WebSocket): void {
    const set = this.sockets.get(userId);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) {
      this.sockets.delete(userId);
    }
    const table = this.tableFor(userId);
    if (!table) return;
    const index = this.seatIndex(table, userId);
    const seat = table.seats[index];
    if (!seat) return;
    seat.sockets = set.size;
    if (seat.sockets > 0) return;
    seat.connected = false;
    this.broadcast(table);
    this.armTimer(table, index);
  }

  /** Test helper: treat the user as connected without a real socket. */
  markConnected(userId: string): void {
    const table = this.tableFor(userId);
    if (!table) return;
    const index = this.seatIndex(table, userId);
    const seat = table.seats[index];
    if (!seat) return;
    seat.connected = true;
    seat.sockets = Math.max(seat.sockets, 1);
    this.clearTimer(table.id, index);
    this.maybeResume(table);
  }

  /** Test helper: start the reconnect window as if the last socket closed. */
  markDisconnected(userId: string): void {
    const table = this.tableFor(userId);
    if (!table) return;
    const index = this.seatIndex(table, userId);
    const seat = table.seats[index];
    if (!seat) return;
    seat.connected = false;
    seat.sockets = 0;
    this.broadcast(table);
    this.armTimer(table, index);
  }

  dispose(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  private requireTable(userId: string): PvpTable {
    const table = this.tableFor(userId);
    if (!table) {
      throw Object.assign(new Error("Join or create a table first"), { status: 400 });
    }
    return table;
  }

  private seatIndex(table: PvpTable, userId: string): 0 | 1 {
    if (table.seats[0]?.userId === userId) return 0;
    if (table.seats[1]?.userId === userId) return 1;
    throw Object.assign(new Error("You are not seated at this table"), { status: 400 });
  }

  private assertPlayable(table: PvpTable): void {
    if (table.status === "waiting" || !table.seats[1]) {
      throw Object.assign(new Error("Waiting for an opponent"), { status: 400 });
    }
    if (table.paused) {
      throw Object.assign(new Error(table.pauseReason ?? "Table is paused"), { status: 400 });
    }
  }

  private applySeatAction(table: PvpTable, seat: 0 | 1, action: Action): void {
    if (!table.state) {
      throw Object.assign(new Error("No active hand"), { status: 400 });
    }
    const occupant = table.seats[seat]!;
    const before = table.state;
    const grade = gradeAction(before, seat, action, table.history, this.getStrategyTable());
    occupant.handGrades.push(grade);
    occupant.grades.push(grade);
    occupant.decisions += 1;
    if (grade.gtoMatch) occupant.gtoMatches += 1;
    appendHistory(table, before, action);
    table.state = applyAction(before, action);
    if (table.state.street === "complete") {
      this.finishHand(table);
    }
  }

  private finishHand(table: PvpTable): void {
    if (!table.state?.result) return;
    table.stacks = [table.state.players[0].stack, table.state.players[1].stack];
    for (const seat of table.seats) {
      if (!seat) continue;
      const index = seat === table.seats[0] ? 0 : 1;
      seat.heroNet += table.state.players[index].stack - table.state.startingStacks[index];
      seat.handsPlayed += 1;
      seat.lastAdviceVisible = true;
    }
  }

  private dealNext(table: PvpTable): void {
    if (table.stacks[0] < BB * 2 || table.stacks[1] < BB * 2) {
      table.stacks = [STARTING_STACK, STARTING_STACK];
    }
    table.button = table.button === 0 ? 1 : 0;
    table.handId += 1;
    table.history = "";
    table.status = "playing";
    table.paused = false;
    table.pauseReason = null;
    for (const seat of table.seats) {
      if (!seat) continue;
      seat.handGrades = [];
      seat.lastAdviceVisible = false;
      seat.adviceRequested = false;
    }
    table.state = startHand({
      handId: table.handId,
      button: table.button,
      stacks: table.stacks,
      rng: table.rng,
    });
  }

  private allocateCode(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      const bytes = randomBytes(INVITE_CODE_LENGTH);
      let code = "";
      for (let i = 0; i < INVITE_CODE_LENGTH; i++) {
        code += INVITE_ALPHABET[bytes[i]! % INVITE_ALPHABET.length];
      }
      if (!this.codes.has(code)) return code;
    }
    throw new Error("Could not allocate an invite code");
  }

  private syncPresence(seat: TableSeat): void {
    const set = this.sockets.get(seat.userId);
    seat.sockets = set?.size ?? 0;
    seat.connected = seat.sockets > 0;
  }

  private maybeResume(table: PvpTable): void {
    if (!table.paused) return;
    if (table.pauseReason === "Opponent left the table") return;
    const bothPresent = Boolean(table.seats[0]?.connected && table.seats[1]?.connected);
    if (!bothPresent) return;
    table.paused = false;
    table.pauseReason = null;
    table.status = table.seats[1] ? "playing" : "waiting";
  }

  private armTimer(table: PvpTable, seat: 0 | 1): void {
    this.clearTimer(table.id, seat);
    const key = `${table.id}:${seat}`;
    const timer = setTimeout(() => {
      this.timers.delete(key);
      this.onReconnectExpired(table.id, seat);
    }, this.reconnectWindowMs);
    this.timers.set(key, timer);
  }

  private clearTimer(tableId: string, seat: 0 | 1): void {
    const key = `${tableId}:${seat}`;
    const timer = this.timers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(key);
    }
  }

  private onReconnectExpired(tableId: string, seat: 0 | 1): void {
    const table = this.tables.get(tableId);
    if (!table) return;
    const occupant = table.seats[seat];
    if (!occupant || occupant.connected) return;

    if (table.status === "waiting" || !table.seats[1]) {
      this.closeTable(table);
      return;
    }

    if (table.state && table.state.street !== "complete") {
      if (table.state.toAct === seat) {
        const legal = legalActions(table.state);
        if (legal.fold) {
          this.applySeatAction(table, seat, { type: "fold" });
        }
      }
      table.paused = true;
      table.status = "paused";
      table.pauseReason = "Opponent disconnected";
    } else {
      table.paused = true;
      table.status = "paused";
      table.pauseReason = "Opponent disconnected";
    }
    this.broadcast(table);
  }

  private closeTable(table: PvpTable): void {
    this.clearTimer(table.id, 0);
    this.clearTimer(table.id, 1);
    this.codes.delete(table.inviteCode);
    this.tables.delete(table.id);
    for (const seat of table.seats) {
      if (!seat) continue;
      this.users.delete(seat.userId);
      this.send(seat.userId, { type: "table", table: null });
    }
  }

  private broadcast(table: PvpTable): void {
    for (const seat of table.seats) {
      if (!seat) continue;
      this.send(seat.userId, { type: "table", table: this.publicView(seat.userId) });
    }
  }

  private send(userId: string, payload: unknown): void {
    const set = this.sockets.get(userId);
    if (!set) return;
    const data = JSON.stringify(payload);
    for (const ws of set) {
      if (ws.readyState === ws.OPEN) {
        ws.send(data);
      }
    }
  }
}
