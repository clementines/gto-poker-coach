import cors from "cors";
import { config as loadEnv } from "dotenv";
import express from "express";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { extractSocketToken, missingCognitoConfig, requireAuth, verifyAccessToken } from "./auth.js";
import {
  advise,
  applyAction,
  decideAction,
  emptyLeaks,
  gradeAction,
  loadBlueprint,
  nearestAbstractAction,
  observeHeroAction,
  Rng,
  STARTING_STACK,
  startHand,
  toPublicState,
  trainHoldem,
  saveBlueprint,
  type Action,
  type GameState,
  type Grade,
  type LeakProfile,
  type OpponentId,
  BB,
} from "@gto/engine";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: resolve(root, ".env") });
const blueprintPath = resolve(root, "data/blueprint.json");
const webDist = resolve(root, "apps/web/dist");

type Mode = "play" | "demo";

interface Session {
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

const app = express();
app.use(cors());
app.use(express.json());

let blueprint = loadBlueprint(blueprintPath);
let session: Session | null = null;

function table() {
  return blueprint?.table ?? null;
}

function ensureBlueprint(): void {
  if (blueprint) return;
  console.log("No blueprint found. Training a starter strategy...");
  const iterations = 12_000;
  const trained = trainHoldem(iterations, 11, (done, infosets) => {
    console.log(`  ${done}/${iterations} iterations, ${infosets} infosets`);
  });
  blueprint = saveBlueprint(blueprintPath, trained, iterations);
}

function publicSession() {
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
    blueprint: blueprint
      ? { iterations: blueprint.iterations, infosets: blueprint.infosets, trainedAt: blueprint.trainedAt }
      : null,
    hand: state ? toPublicState(state, session.hero, reveal) : null,
    advice:
      state &&
      state.street !== "complete" &&
      (!session.hiddenCoach || session.lastAdviceVisible) &&
      (session.mode === "demo" || state.toAct === session.hero)
        ? advise(state, session.mode === "demo" ? state.toAct : session.hero, session.history, table())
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

function appendHistory(state: GameState, action: Action): void {
  if (!session) return;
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

function playAiUntilHero(): void {
  if (!session?.state) return;
  let guard = 0;
  while (session.state.street !== "complete" && guard < 20) {
    const actor = session.state.toAct;
    const isHeroTurn = session.mode === "play" && actor === session.hero;
    if (isHeroTurn) break;
    const style = session.mode === "demo" ? (actor === 0 ? "gto" : session.demoOpponent) : session.opponent;
    const before = session.state;
    const action = decideAction(before, actor, style, {
      table: table(),
      history: session.history,
      leaks: session.leaks,
      rng: session.rng,
    });
    appendHistory(before, action);
    session.state = applyAction(before, action);
    guard += 1;
  }
  if (session.state.street === "complete") {
    finishHand();
  }
}

function finishHand(): void {
  if (!session?.state?.result) return;
  const delta = session.state.players[session.hero].stack - session.state.startingStacks[session.hero];
  session.heroNet += session.mode === "demo" ? session.state.players[0].stack - session.state.startingStacks[0] : delta;
  session.stacks = [session.state.players[0].stack, session.state.players[1].stack];
  session.handsPlayed += 1;
  session.lastAdviceVisible = true;
}

function dealNext(): void {
  if (!session) return;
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
  playAiUntilHero();
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    blueprint: blueprint
      ? { iterations: blueprint.iterations, infosets: blueprint.infosets, trainedAt: blueprint.trainedAt }
      : null,
  });
});

app.use("/api", (req, res, next) => {
  void requireAuth(req, res, next);
});

app.post("/api/session/start", (req, res) => {
  ensureBlueprint();
  const opponent = (req.body?.opponent ?? "tag") as OpponentId;
  const hiddenCoach = Boolean(req.body?.hiddenCoach);
  const mode = (req.body?.mode ?? "play") as Mode;
  const demoOpponent = (req.body?.demoOpponent ?? "recreational") as OpponentId;
  session = {
    opponent,
    demoOpponent,
    hiddenCoach,
    mode,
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
    rng: new Rng(Date.now() >>> 0),
  };
  dealNext();
  res.json(publicSession());
});

app.post("/api/hand/next", (_req, res) => {
  if (!session) {
    res.status(400).json({ error: "Start a session first" });
    return;
  }
  dealNext();
  res.json(publicSession());
});

app.post("/api/action", (req, res) => {
  if (!session?.state) {
    res.status(400).json({ error: "No active hand" });
    return;
  }
  if (session.mode !== "play" || session.state.toAct !== session.hero) {
    res.status(400).json({ error: "It is not your turn" });
    return;
  }
  const action = req.body as Action;
  try {
    const before = session.state;
    const grade = gradeAction(before, session.hero, action, session.history, table());
    session.handGrades.push(grade);
    session.grades.push(grade);
    session.decisions += 1;
    if (grade.gtoMatch) session.gtoMatches += 1;
    session.leaks = observeHeroAction(session.leaks, action, before.street);
    appendHistory(before, action);
    session.state = applyAction(before, action);
    playAiUntilHero();
    res.json(publicSession());
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Illegal action" });
  }
});

app.get("/api/session", (_req, res) => {
  res.json(publicSession());
});

app.post("/api/review/show", (_req, res) => {
  if (!session) {
    res.status(400).json({ error: "Start a session first" });
    return;
  }
  session.lastAdviceVisible = true;
  res.json(publicSession());
});

if (existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get("*", (_req, res) => {
    res.sendFile(resolve(webDist, "index.html"));
  });
}

const port = Number(process.env.PORT ?? 8787);
ensureBlueprint();
const server = createServer(app);
const sockets = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const pathname = new URL(req.url ?? "", "http://localhost").pathname;
  if (pathname !== "/ws") {
    socket.destroy();
    return;
  }
  const token = extractSocketToken(req);
  if (!token) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  void verifyAccessToken(token)
    .then((user) => {
      sockets.handleUpgrade(req, socket, head, (ws) => {
        ws.send(JSON.stringify({ type: "ready", sub: user.sub }));
      });
    })
    .catch((error: unknown) => {
      const status =
        typeof error === "object" && error !== null && "status" in error ? Number((error as { status: number }).status) : 401;
      const line = status === 503 ? "HTTP/1.1 503 Service Unavailable" : "HTTP/1.1 401 Unauthorized";
      socket.write(`${line}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`GTO coach server on http://127.0.0.1:${port}`);
  const missing = missingCognitoConfig();
  if (missing.length) {
    console.log(`Cognito auth is not configured. Missing ${missing.join(", ")}. Play APIs will reject requests.`);
  }
  if (blueprint) {
    console.log(`Blueprint ${blueprint.infosets} infosets, ${blueprint.iterations} iterations`);
  }
});
