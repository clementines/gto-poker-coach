import cors from "cors";
import express from "express";
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import {
  loadBlueprint,
  saveBlueprint,
  trainHoldem,
  type BlueprintFile,
} from "@gto/engine";
import { extractSocketToken, missingCognitoConfig, requireAuth, verifyAccessToken } from "./auth.js";
import { registerPlayRoutes } from "./play.js";
import { SessionStore } from "./session.js";
import { TableHub } from "./table.js";
import { registerTableRoutes } from "./table-routes.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const defaultBlueprintPath = resolve(root, "data/blueprint.json");
const webDist = resolve(root, "apps/web/dist");

export interface CoachAppOptions {
  store?: SessionStore;
  tables?: TableHub;
  reconnectWindowMs?: number;
  blueprintPath?: string;
  trainIfMissing?: boolean;
}

export interface CoachApp {
  app: express.Express;
  server: Server;
  sockets: WebSocketServer;
  store: SessionStore;
  tables: TableHub;
  ensureBlueprint: () => void;
  getBlueprint: () => BlueprintFile | null;
}

export function createCoachApp(options: CoachAppOptions = {}): CoachApp {
  const blueprintPath = options.blueprintPath ?? defaultBlueprintPath;
  const trainIfMissing = options.trainIfMissing ?? true;
  const store = options.store ?? new SessionStore();
  let blueprint = loadBlueprint(blueprintPath);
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
    if (blueprint || !trainIfMissing) return;
    console.log("No blueprint found. Training a starter strategy...");
    const iterations = 12_000;
    const trained = trainHoldem(iterations, 11, (done, infosets) => {
      console.log(`  ${done}/${iterations} iterations, ${infosets} infosets`);
    });
    blueprint = saveBlueprint(blueprintPath, trained, iterations);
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

  return { app, server, sockets, store, tables, ensureBlueprint, getBlueprint: () => blueprint };
}

export { missingCognitoConfig };
