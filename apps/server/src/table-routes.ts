import type { Express, Request, Response } from "express";
import type { Action } from "@gto/engine";
import type { TableHub } from "./table.js";

function userId(req: Request, res: Response): string | null {
  const sub = req.user?.sub?.trim();
  if (!sub) {
    res.status(401).json({ error: "Authentication required" });
    return null;
  }
  return sub;
}

function sendError(res: Response, error: unknown): void {
  const status =
    typeof error === "object" && error !== null && "status" in error ? Number((error as { status: number }).status) : 400;
  const message = error instanceof Error ? error.message : "Request failed";
  res.status(status || 400).json({ error: message });
}

export function registerTableRoutes(app: Express, hub: TableHub, ensureBlueprint: () => void = () => {}): void {
  app.post("/api/table/create", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    try {
      ensureBlueprint();
      hub.create(id, Boolean(req.body?.hiddenCoach));
      res.json(hub.publicView(id));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/table/join", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    try {
      ensureBlueprint();
      hub.join(id, String(req.body?.code ?? ""), Boolean(req.body?.hiddenCoach));
      res.json(hub.publicView(id));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/table", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    res.json(hub.publicView(id));
  });

  app.post("/api/table/action", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    try {
      hub.act(id, req.body as Action);
      res.json(hub.publicView(id));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/table/hand/next", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    try {
      hub.nextHand(id);
      res.json(hub.publicView(id));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/table/coach", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    try {
      hub.requestCoach(id);
      res.json(hub.publicView(id));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/table/review/show", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    try {
      hub.showReview(id);
      res.json(hub.publicView(id));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/table/leave", (req, res) => {
    const id = userId(req, res);
    if (!id) return;
    try {
      hub.leave(id);
      res.json(null);
    } catch (error) {
      sendError(res, error);
    }
  });
}
