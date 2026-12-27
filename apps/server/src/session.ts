import {
  advise,
  applyAction,
  decideAction,
  emptyLeaks,
  gradeAction,
  nearestAbstractAction,
  observeHeroAction,
  Rng,
  STARTING_STACK,
  startHand,
  toPublicState,
  type Action,
  type GameState,
  type Grade,
  type LeakProfile,
  type OpponentId,
  type StrategyTable,
  BB,
} from "@gto/engine";

export type Mode = "play" | "demo";

export interface Session {
  opponent: OpponentId;
  demoOpponent: OpponentId;
  hiddenCoach: boolean;
  mode: Mode;
  hero: 0 | 1;
  button: 0 | 1;
  stacks: [number, number];
  handId: number;
  state: GameState | null;
  history: string;
  leaks: LeakProfile;
  grades: Grade[];
  handGrades: Grade[];
  handsPlayed: number;
  heroNet: number;
  gtoMatches: number;
  decisions: number;
  lastAdviceVisible: boolean;
  rng: Rng;
}

export interface StartSessionOptions {
  opponent?: OpponentId;
  hiddenCoach?: boolean;
  mode?: Mode;
  demoOpponent?: OpponentId;
}

export interface BlueprintInfo {
  iterations: number;
  infosets: number;
  trainedAt: string;
}

export class SessionStore {
  private readonly sessions = new Map<string, Session>();

  get(userId: string): Session | undefined {
    return this.sessions.get(userId);
  }

  set(userId: string, session: Session): void {
    this.sessions.set(userId, session);
  }

  get size(): number {
    return this.sessions.size;
  }
}

export function sessionSeed(userId: string, now = Date.now()): number {
  let hash = now >>> 0;
  for (let i = 0; i < userId.length; i++) {
    hash = Math.imul(hash ^ userId.charCodeAt(i), 0x01000193) >>> 0;
  }
  return hash || 1;
}

export function createSession(userId: string, options: StartSessionOptions = {}): Session {
  return {
    opponent: options.opponent ?? "tag",
    demoOpponent: options.demoOpponent ?? "recreational",
    hiddenCoach: Boolean(options.hiddenCoach),
    mode: options.mode ?? "play",
    hero: 0,
    button: 1,
    stacks: [STARTING_STACK, STARTING_STACK],
    handId: 0,
    state: null,
    history: "",
    leaks: emptyLeaks(),
    grades: [],
    handGrades: [],
    handsPlayed: 0,
    heroNet: 0,
    gtoMatches: 0,
    decisions: 0,
    lastAdviceVisible: false,
    rng: new Rng(sessionSeed(userId)),
  };
}

export function publicSession(
  session: Session | undefined,
  table: StrategyTable | null,
  blueprint: BlueprintInfo | null,
) {
  if (!session) return null;
  const state = session.state;
  const reveal = session.mode === "demo" || Boolean(state?.result?.showdown);
  return {
    opponent: session.opponent,
    demoOpponent: session.demoOpponent,
    hiddenCoach: session.hiddenCoach,
    mode: session.mode,
    stacks: session.stacks,
    handsPlayed: session.handsPlayed,
    heroNetBb: session.heroNet / BB,
    bbPer100: session.handsPlayed ? (session.heroNet / BB / session.handsPlayed) * 100 : 0,
    gtoMatchRate: session.decisions ? session.gtoMatches / session.decisions : 0,
    leaks: topLeaks(session.grades),
    blueprint,
    hand: state ? toPublicState(state, session.hero, reveal) : null,
    advice:
      state &&
      state.street !== "complete" &&
      (!session.hiddenCoach || session.lastAdviceVisible) &&
      (session.mode === "demo" || state.toAct === session.hero)
        ? advise(state, session.mode === "demo" ? state.toAct : session.hero, session.history, table)
        : null,
    grades: session.hiddenCoach && !session.lastAdviceVisible ? [] : session.handGrades,
    review: session.handGrades,
  };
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

export function appendHistory(session: Session, state: GameState, action: Action): void {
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
  session.history += mapped;
}

export function playAiUntilHero(session: Session, table: StrategyTable | null): void {
  if (!session.state) return;
  let guard = 0;
  while (session.state.street !== "complete" && guard < 20) {
    const actor = session.state.toAct;
    const isHeroTurn = session.mode === "play" && actor === session.hero;
    if (isHeroTurn) break;
    const style = session.mode === "demo" ? (actor === 0 ? "gto" : session.demoOpponent) : session.opponent;
    const before = session.state;
    const action = decideAction(before, actor, style, {
      table,
      history: session.history,
      leaks: session.leaks,
      rng: session.rng,
    });
    appendHistory(session, before, action);
    session.state = applyAction(before, action);
    guard += 1;
  }
  if (session.state.street === "complete") {
    finishHand(session);
  }
}

export function finishHand(session: Session): void {
  if (!session.state?.result) return;
  const delta = session.state.players[session.hero].stack - session.state.startingStacks[session.hero];
  session.heroNet += session.mode === "demo" ? session.state.players[0].stack - session.state.startingStacks[0] : delta;
  session.stacks = [session.state.players[0].stack, session.state.players[1].stack];
  session.handsPlayed += 1;
  session.lastAdviceVisible = true;
}

export function dealNext(session: Session, table: StrategyTable | null): void {
  if (session.stacks[0] < BB * 2 || session.stacks[1] < BB * 2) {
    session.stacks = [STARTING_STACK, STARTING_STACK];
  }
  session.button = session.button === 0 ? 1 : 0;
  session.handId += 1;
  session.history = "";
  session.handGrades = [];
  session.lastAdviceVisible = false;
  session.state = startHand({
    handId: session.handId,
    button: session.button,
    stacks: session.stacks,
    rng: session.rng,
  });
  playAiUntilHero(session, table);
}

export function startUserSession(
  store: SessionStore,
  userId: string,
  options: StartSessionOptions,
  table: StrategyTable | null,
): Session {
  const session = createSession(userId, options);
  store.set(userId, session);
  dealNext(session, table);
  return session;
}

export function applyHeroAction(
  session: Session,
  action: Action,
  table: StrategyTable | null,
): void {
  if (!session.state) {
    throw new Error("No active hand");
  }
  if (session.mode !== "play" || session.state.toAct !== session.hero) {
    throw new Error("It is not your turn");
  }
  const before = session.state;
  const grade = gradeAction(before, session.hero, action, session.history, table);
  session.handGrades.push(grade);
  session.grades.push(grade);
  session.decisions += 1;
  if (grade.gtoMatch) session.gtoMatches += 1;
  session.leaks = observeHeroAction(session.leaks, action, before.street);
  appendHistory(session, before, action);
  session.state = applyAction(before, action);
  playAiUntilHero(session, table);
}
