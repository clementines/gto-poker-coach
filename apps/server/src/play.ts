import type { Express, Request, Response } from "express";
import type { Action, OpponentId, StrategyTable } from "@gto/engine";
import {
  applyHeroAction,
  dealNext,
  publicSession,
  startUserSession,
  type BlueprintInfo,
  type Mode,
  type SessionStore,
} from "./session.js";

export interface PlayRouteDeps {
  store: SessionStore;
  getTable: () => StrategyTable | null;
  getBlueprintInfo: () => BlueprintInfo | null;
  ensureBlueprint: () => void;
}

function userId(req: Request, res: Response): string | null {
  const sub = req.user?.sub?.trim();
  if (!sub) {
    res.status(401).json({ error: "Authentication required" });
    return null;
  }
  return sub;
}

export function registerPlayRoutes(app: Express, deps: PlayRouteDeps): void {
  app.post("/api/session/start", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    try {
      deps.ensureBlueprint();
    } catch (error) {
      res.status(503).json({ error: error instanceof Error ? error.message : "Blueprint is not loaded" });
      return;
    }
    const opponent = (req.body?.opponent ?? "tag") as OpponentId;
    const hiddenCoach = Boolean(req.body?.hiddenCoach);
    const mode = (req.body?.mode ?? "play") as Mode;
    const demoOpponent = (req.body?.demoOpponent ?? "recreational") as OpponentId;
    const session = startUserSession(
      deps.store,
      id,
      { opponent, hiddenCoach, mode, demoOpponent },
      deps.getTable(),
    );
    res.json(publicSession(session, deps.getTable(), deps.getBlueprintInfo()));
  });

  app.post("/api/hand/next", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    const session = deps.store.get(id);
    if (!session) {
      res.status(400).json({ error: "Start a session first" });
      return;
    }
    dealNext(session, deps.getTable());
    res.json(publicSession(session, deps.getTable(), deps.getBlueprintInfo()));
  });

  app.post("/api/action", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    const session = deps.store.get(id);
    if (!session?.state) {
      res.status(400).json({ error: "No active hand" });
      return;
    }
    const action = req.body as Action;
    try {
      applyHeroAction(session, action, deps.getTable());
      res.json(publicSession(session, deps.getTable(), deps.getBlueprintInfo()));
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "Illegal action" });
    }
  });

  app.get("/api/session", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    res.json(publicSession(deps.store.get(id), deps.getTable(), deps.getBlueprintInfo()));
  });

  app.post("/api/review/show", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    const session = deps.store.get(id);
    if (!session) {
      res.status(400).json({ error: "Start a session first" });
      return;
    }
    session.lastAdviceVisible = true;
    res.json(publicSession(session, deps.getTable(), deps.getBlueprintInfo()));
  });
}
