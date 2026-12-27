import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import express from "express";
import { createCoachApp } from "./app.js";
import { registerPlayRoutes } from "./play.js";
import { SessionStore, sessionSeed } from "./session.js";

interface SessionPayload {
  opponent: string;
  hiddenCoach: boolean;
  handsPlayed: number;
  decisions: number;
  gtoMatchRate: number;
  advice: { mix: unknown[] } | null;
  grades: unknown[];
  review: Array<{ note: string }>;
  hand: {
    street: string;
    toAct: 0 | 1;
    legal: { fold: boolean; check: boolean; call: boolean } | null;
    players: Array<{ hole: [string, string] | null }>;
  } | null;
}

async function withPlayServer(
  run: (baseUrl: string, store: SessionStore) => Promise<void>,
): Promise<void> {
  const store = new SessionStore();
  const app = express();
  app.use(express.json());
  app.use("/api", (req, res, next) => {
    const sub = req.header("x-user")?.trim();
    if (!sub) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    req.user = { sub };
    next();
  });
  registerPlayRoutes(app, {
    store,
    getTable: () => null,
    getBlueprintInfo: () => null,
    ensureBlueprint: () => {},
  });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  try {
    await run(`http://127.0.0.1:${address.port}`, store);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

async function api(
  baseUrl: string,
  user: string | null,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: unknown }> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  if (user) headers.set("x-user", user);
  const response = await fetch(`${baseUrl}${path}`, { ...init, headers });
  return { status: response.status, body: await response.json() };
}

function payload(body: unknown): SessionPayload {
  return body as SessionPayload;
}

test("sessionSeed mixes user id so two users do not share a deck seed", () => {
  assert.notEqual(sessionSeed("user-a", 1_700_000_000_000), sessionSeed("user-b", 1_700_000_000_000));
});

test("each signed-in user gets an independent AI session", async () => {
  await withPlayServer(async (baseUrl, store) => {
    const startedA = await api(baseUrl, "user-a", "/api/session/start", {
      method: "POST",
      body: JSON.stringify({ opponent: "tag", hiddenCoach: false, mode: "play" }),
    });
    const startedB = await api(baseUrl, "user-b", "/api/session/start", {
      method: "POST",
      body: JSON.stringify({ opponent: "recreational", hiddenCoach: true, mode: "play" }),
    });
    assert.equal(startedA.status, 200);
    assert.equal(startedB.status, 200);
    assert.equal(store.size, 2);

    const sessionA = payload(startedA.body);
    const sessionB = payload(startedB.body);
    assert.equal(sessionA.opponent, "tag");
    assert.equal(sessionB.opponent, "recreational");
    assert.equal(sessionA.hiddenCoach, false);
    assert.equal(sessionB.hiddenCoach, true);
    assert.ok(sessionA.hand);
    assert.ok(sessionB.hand);
    assert.notDeepEqual(sessionA.hand?.players[0]?.hole, sessionB.hand?.players[0]?.hole);
    assert.ok(sessionA.advice);
    assert.equal(sessionB.advice, null);

    const foldedA = await api(baseUrl, "user-a", "/api/action", {
      method: "POST",
      body: JSON.stringify({ type: sessionA.hand?.legal?.fold ? "fold" : sessionA.hand?.legal?.check ? "check" : "call" }),
    });
    assert.equal(foldedA.status, 200);
    const afterA = payload(foldedA.body);
    assert.equal(afterA.handsPlayed, afterA.hand?.street === "complete" ? 1 : 0);
    assert.ok(afterA.review.length >= 1);

    const stillB = payload((await api(baseUrl, "user-b", "/api/session")).body);
    assert.equal(stillB.opponent, "recreational");
    assert.equal(stillB.handsPlayed, 0);
    assert.equal(stillB.hiddenCoach, true);
    assert.deepEqual(stillB.hand?.players[0]?.hole, sessionB.hand?.players[0]?.hole);
    assert.equal(stillB.review.length, 0);

    const shownB = await api(baseUrl, "user-b", "/api/review/show", { method: "POST" });
    assert.equal(shownB.status, 200);
    const afterShowB = payload(shownB.body);
    assert.equal(afterShowB.hiddenCoach, true);

    const stillA = payload((await api(baseUrl, "user-a", "/api/session")).body);
    assert.equal(stillA.opponent, "tag");
    assert.equal(stillA.handsPlayed, afterA.handsPlayed);
    assert.deepEqual(stillA.hand?.players[0]?.hole, afterA.hand?.players[0]?.hole);
  });
});

test("one user starting a new session does not reset another user's table", async () => {
  await withPlayServer(async (baseUrl) => {
    await api(baseUrl, "user-a", "/api/session/start", {
      method: "POST",
      body: JSON.stringify({ opponent: "gto", mode: "play" }),
    });
    const firstB = payload(
      (
        await api(baseUrl, "user-b", "/api/session/start", {
          method: "POST",
          body: JSON.stringify({ opponent: "exploiter", mode: "play" }),
        })
      ).body,
    );
    await api(baseUrl, "user-a", "/api/session/start", {
      method: "POST",
      body: JSON.stringify({ opponent: "amateur", mode: "play" }),
    });
    const stillB = payload((await api(baseUrl, "user-b", "/api/session")).body);
    assert.equal(stillB.opponent, "exploiter");
    assert.deepEqual(stillB.hand?.players[0]?.hole, firstB.hand?.players[0]?.hole);
    const sessionA = payload((await api(baseUrl, "user-a", "/api/session")).body);
    assert.equal(sessionA.opponent, "amateur");
  });
});

test("play routes stay scoped to the signed-in user and keep coach, review, and stats", async () => {
  await withPlayServer(async (baseUrl) => {
    const missing = await api(baseUrl, "user-a", "/api/session");
    assert.equal(missing.status, 200);
    assert.equal(missing.body, null);

    const started = payload(
      (
        await api(baseUrl, "user-a", "/api/session/start", {
          method: "POST",
          body: JSON.stringify({ opponent: "tag", hiddenCoach: true, mode: "play" }),
        })
      ).body,
    );
    assert.equal(started.hiddenCoach, true);
    assert.equal(started.advice, null);
    assert.equal(started.grades.length, 0);
    assert.ok(started.hand?.legal);

    const actionType = started.hand?.legal?.fold ? "fold" : started.hand?.legal?.check ? "check" : "call";
    const acted = payload(
      (
        await api(baseUrl, "user-a", "/api/action", {
          method: "POST",
          body: JSON.stringify({ type: actionType }),
        })
      ).body,
    );
    assert.ok(acted.review.length >= 1);

    if (acted.hand?.street === "complete") {
      assert.equal(acted.handsPlayed, 1);
      const shown = payload((await api(baseUrl, "user-a", "/api/review/show", { method: "POST" })).body);
      assert.ok(shown.review.length >= 1);
      const next = payload((await api(baseUrl, "user-a", "/api/hand/next", { method: "POST" })).body);
      assert.equal(next.handsPlayed, 1);
      assert.ok(next.hand);
      assert.notEqual(next.hand?.street, undefined);
    }

    const otherUser = await api(baseUrl, "user-b", "/api/action", {
      method: "POST",
      body: JSON.stringify({ type: "fold" }),
    });
    assert.equal(otherUser.status, 400);
    assert.deepEqual(otherUser.body, { error: "No active hand" });
  });
});

test("unauthenticated play routes are rejected", async () => {
  await withPlayServer(async (baseUrl) => {
    const response = await api(baseUrl, null, "/api/session");
    assert.equal(response.status, 401);
  });
});

test("the live coach app keeps health public and still requires auth for sessions", async () => {
  const previousPool = process.env.COGNITO_USER_POOL_ID;
  const previousClient = process.env.COGNITO_CLIENT_ID;
  delete process.env.COGNITO_USER_POOL_ID;
  delete process.env.COGNITO_CLIENT_ID;
  const coach = createCoachApp({ trainIfMissing: false });
  await new Promise<void>((resolve) => coach.server.listen(0, "127.0.0.1", resolve));
  const address = coach.server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const session = await fetch(`${baseUrl}/api/session`);
    assert.equal(session.status, 401);
    const started = await fetch(`${baseUrl}/api/session/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ opponent: "tag" }),
    });
    assert.equal(started.status, 401);
    const table = await fetch(`${baseUrl}/api/table/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(table.status, 401);
    assert.equal(coach.store.size, 0);
    assert.equal(coach.tables.size, 0);
  } finally {
    if (previousPool === undefined) delete process.env.COGNITO_USER_POOL_ID;
    else process.env.COGNITO_USER_POOL_ID = previousPool;
    if (previousClient === undefined) delete process.env.COGNITO_CLIENT_ID;
    else process.env.COGNITO_CLIENT_ID = previousClient;
    await new Promise<void>((resolve, reject) => coach.server.close((error) => (error ? reject(error) : resolve())));
  }
});
