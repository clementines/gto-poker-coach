import cors from "cors";
import express from "express";
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { loadBlueprint, type BlueprintFile } from "@gto/engine";
import { extractSocketToken, missingCognitoConfig, requireAuth, verifyAccessToken } from "./auth.js";
import { registerPlayRoutes } from "./play.js";
import { SessionStore } from "./session.js";
import { TableHub } from "./table.js";
import { registerTableRoutes } from "./table-routes.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const defaultBlueprintPath = resolve(root, "data/blueprint.json");
export const defaultWebDist = resolve(root, "apps/web/dist");

export function missingBlueprintMessage(path: string): string {
  return `Blueprint not found at ${path}. Train locally with npm run train and copy data/blueprint.json to this machine. The server does not train.`;
}

export interface CoachAppOptions {
  store?: SessionStore;
  tables?: TableHub;
  reconnectWindowMs?: number;
  blueprintPath?: string;
  webDist?: string;
}

export interface CoachApp {
  app: express.Express;
  server: Server;
  sockets: WebSocketServer;
  store: SessionStore;
  tables: TableHub;
  ensureBlueprint: () => void;
  getBlueprint: () => BlueprintFile | null;
  blueprintPath: string;
  webDist: string;
}

export function createCoachApp(options: CoachAppOptions = {}): CoachApp {
  const blueprintPath = options.blueprintPath ?? defaultBlueprintPath;
  const webDist = options.webDist ?? defaultWebDist;
  const store = options.store ?? new SessionStore();
  const blueprint = loadBlueprint(blueprintPath);
  const tables =
    options.tables ??
    new TableHub({
      reconnectWindowMs: options.reconnectWindowMs,
      getStrategyTable: () => blueprint?.table ?? null,
      getBlueprintInfo: () =>
        blueprint
          ? { iterations: blueprint.iterations, infosets: blueprint.infosets, trainedAt: blueprint.trainedAt }
          : null,
    });

  function table() {
    return blueprint?.table ?? null;
  }

  function blueprintInfo() {
    return blueprint
      ? { iterations: blueprint.iterations, infosets: blueprint.infosets, trainedAt: blueprint.trainedAt }
      : null;
  }

  function ensureBlueprint(): void {
    if (blueprint) return;
    throw new Error(missingBlueprintMessage(blueprintPath));
  }

  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      blueprint: blueprintInfo(),
    });
  });

  app.use("/api", (req, res, next) => {
    void requireAuth(req, res, next);
  });

  registerPlayRoutes(app, {
    store,
    getTable: table,
    getBlueprintInfo: blueprintInfo,
    ensureBlueprint,
  });
  registerTableRoutes(app, tables, ensureBlueprint);

  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get("*", (_req, res) => {
      res.sendFile(resolve(webDist, "index.html"));
    });
  }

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
          tables.attachSocket(user.sub, ws);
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

  return {
    app,
    server,
    sockets,
    store,
    tables,
    ensureBlueprint,
    getBlueprint: () => blueprint,
    blueprintPath,
    webDist,
  };
}

export { missingCognitoConfig };
