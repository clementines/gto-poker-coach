import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import express from "express";
import { TableHub } from "./table.js";
import { registerTableRoutes } from "./table-routes.js";

interface TablePayload {
  inviteCode: string;
  status: string;
  paused: boolean;
  pauseReason: string | null;
  seat: 0 | 1;
  hiddenCoach: boolean;
  opponent: { seated: boolean; connected: boolean };
  advice: { mix: unknown[]; hand: string; reason: string } | null;
  review: unknown[];
  hand: {
    street: string;
    toAct: 0 | 1;
    hero: 0 | 1;
    board: string[];
    legal: { fold: boolean; check: boolean; call: boolean } | null;
    players: Array<{ hole: [string, string] | null }>;
    result: { showdown: boolean; reason: string } | null;
  } | null;
}

async function withTableServer(
  run: (baseUrl: string, hub: TableHub) => Promise<void>,
  reconnectWindowMs = 30_000,
): Promise<void> {
  const hub = new TableHub({
    reconnectWindowMs,
    getStrategyTable: () => null,
    getBlueprintInfo: () => null,
  });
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
  registerTableRoutes(app, hub);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  try {
    await run(`http://127.0.0.1:${address.port}`, hub);
  } finally {
    hub.dispose();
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

function payload(body: unknown): TablePayload {
  return body as TablePayload;
}

function holeOf(view: TablePayload, seat: 0 | 1): [string, string] | null {
  return view.hand?.players[seat]?.hole ?? null;
}

async function seatedTable(baseUrl: string): Promise<{ code: string; host: TablePayload; guest: TablePayload }> {
  const created = payload((await api(baseUrl, "host", "/api/table/create", { method: "POST", body: "{}" })).body);
  const joined = await api(baseUrl, "guest", "/api/table/join", {
    method: "POST",
    body: JSON.stringify({ code: created.inviteCode }),
  });
  assert.equal(joined.status, 200);
  const host = payload((await api(baseUrl, "host", "/api/table")).body);
  return { code: created.inviteCode, host, guest: payload(joined.body) };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("creating a table returns a short invite code and waits for a friend", async () => {
  await withTableServer(async (baseUrl) => {
    const created = await api(baseUrl, "host", "/api/table/create", { method: "POST", body: "{}" });
    assert.equal(created.status, 200);
    const table = payload(created.body);
    assert.match(table.inviteCode, /^[A-HJ-NP-Z2-9]{6}$/);
    assert.equal(table.status, "waiting");
    assert.equal(table.hand, null);
    assert.equal(table.opponent.seated, false);
  });
});

test("a second signed-in player can join with the invite code", async () => {
  await withTableServer(async (baseUrl) => {
    const { host, guest } = await seatedTable(baseUrl);
    assert.equal(host.status, "playing");
    assert.equal(guest.status, "playing");
    assert.ok(host.hand);
    assert.ok(guest.hand);
    assert.equal(host.seat, 0);
    assert.equal(guest.seat, 1);
    assert.equal(host.hand?.hero, 0);
    assert.equal(guest.hand?.hero, 1);
  });
});

test("each player only receives their own hole cards until showdown", async () => {
  await withTableServer(async (baseUrl) => {
    const { host, guest } = await seatedTable(baseUrl);
    assert.ok(holeOf(host, 0));
    assert.equal(holeOf(host, 1), null);
    assert.ok(holeOf(guest, 1));
    assert.equal(holeOf(guest, 0), null);
    assert.notDeepEqual(holeOf(host, 0), holeOf(guest, 1));
    const hostJson = JSON.stringify(host);
    const guestJson = JSON.stringify(guest);
    assert.equal(hostJson.includes('"deck"'), false);
    assert.equal(guestJson.includes('"deck"'), false);
    for (const card of holeOf(guest, 1) ?? []) {
      assert.equal(hostJson.includes(`"${card}"`), false);
    }
    for (const card of holeOf(host, 0) ?? []) {
      assert.equal(guestJson.includes(`"${card}"`), false);
    }
  });
});

test("the server rejects actions from the player who is not to act", async () => {
  await withTableServer(async (baseUrl) => {
    const { host } = await seatedTable(baseUrl);
    const actor = host.hand?.toAct === 0 ? "host" : "guest";
    const waiter = actor === "host" ? "guest" : "host";
    const blocked = await api(baseUrl, waiter, "/api/table/action", {
      method: "POST",
      body: JSON.stringify({ type: "fold" }),
    });
    assert.equal(blocked.status, 400);
    assert.deepEqual(blocked.body, { error: "It is not your turn" });
    const view = payload((await api(baseUrl, actor, "/api/table")).body);
    const action = view.hand?.legal?.fold ? "fold" : view.hand?.legal?.check ? "check" : "call";
    const acted = await api(baseUrl, actor, "/api/table/action", {
      method: "POST",
      body: JSON.stringify({ type: action }),
    });
    assert.equal(acted.status, 200);
  });
});

test("coach advice is optional, private, and does not include the opponent cards", async () => {
  await withTableServer(async (baseUrl) => {
    const { host, guest } = await seatedTable(baseUrl);
    assert.equal(host.advice, null);
    assert.equal(guest.advice, null);
    const actor = host.hand?.toAct === 0 ? "host" : "guest";
    const other = actor === "host" ? "guest" : "host";
    const asked = payload((await api(baseUrl, actor, "/api/table/coach", { method: "POST" })).body);
    assert.ok(asked.advice);
    assert.ok(asked.advice?.mix.length);
    const opponentView = payload((await api(baseUrl, other, "/api/table")).body);
    assert.equal(opponentView.advice, null);
    const actorSeat = asked.seat;
    const opponentSeat = actorSeat === 0 ? 1 : 0;
    const opponentHoles = holeOf(opponentView, opponentSeat) ?? [];
    const adviceJson = JSON.stringify(asked.advice);
    for (const card of opponentHoles) {
      assert.equal(adviceJson.includes(card), false);
    }
    assert.equal(JSON.stringify(asked).includes('"deck"'), false);
  });
});

test("a third player cannot join a full table and unknown codes fail", async () => {
  await withTableServer(async (baseUrl) => {
    const { code } = await seatedTable(baseUrl);
    const third = await api(baseUrl, "other", "/api/table/join", {
      method: "POST",
      body: JSON.stringify({ code }),
    });
    assert.equal(third.status, 409);
    const missing = await api(baseUrl, "other", "/api/table/join", {
      method: "POST",
      body: JSON.stringify({ code: "ZZZZZZ" }),
    });
    assert.equal(missing.status, 404);
  });
});

test("hole cards are revealed to both players at showdown", async () => {
  await withTableServer(async (baseUrl) => {
    await seatedTable(baseUrl);
    for (let i = 0; i < 16; i++) {
      const host = payload((await api(baseUrl, "host", "/api/table")).body);
      if (host.hand?.street === "complete") break;
      const actor = host.hand?.toAct === 0 ? "host" : "guest";
      const view = payload((await api(baseUrl, actor, "/api/table")).body);
      const type = view.hand?.legal?.check ? "check" : view.hand?.legal?.call ? "call" : "fold";
      const acted = await api(baseUrl, actor, "/api/table/action", {
        method: "POST",
        body: JSON.stringify({ type }),
      });
      assert.equal(acted.status, 200);
    }
    const host = payload((await api(baseUrl, "host", "/api/table")).body);
    const guest = payload((await api(baseUrl, "guest", "/api/table")).body);
    assert.equal(host.hand?.street, "complete");
    if (host.hand?.result?.showdown) {
      assert.ok(holeOf(host, 0));
      assert.ok(holeOf(host, 1));
      assert.ok(holeOf(guest, 0));
      assert.ok(holeOf(guest, 1));
      assert.deepEqual(holeOf(host, 0), holeOf(guest, 0));
      assert.deepEqual(holeOf(host, 1), holeOf(guest, 1));
    } else {
      assert.equal(holeOf(host, 1), null);
      assert.equal(holeOf(guest, 0), null);
    }
  });
});

test("a disconnect keeps the seat for the reconnect window, then folds or pauses", async () => {
  await withTableServer(async (baseUrl, hub) => {
    const { host } = await seatedTable(baseUrl);
    hub.markConnected("host");
    hub.markConnected("guest");
    hub.markDisconnected("guest");
    const during = payload((await api(baseUrl, "host", "/api/table")).body);
    assert.equal(during.opponent.seated, true);
    assert.equal(during.opponent.connected, false);
    assert.equal(during.paused, false);
    hub.markConnected("guest");
    const restored = payload((await api(baseUrl, "host", "/api/table")).body);
    assert.equal(restored.opponent.connected, true);
    assert.equal(restored.paused, false);

    const actor = host.hand?.toAct === 0 ? "host" : "guest";
    hub.markDisconnected(actor);
    await sleep(80);
    const after = payload((await api(baseUrl, actor === "host" ? "guest" : "host", "/api/table")).body);
    assert.equal(after.paused, true);
    assert.equal(after.pauseReason, "Opponent disconnected");
    if (after.hand?.street === "complete") {
      assert.equal(after.hand.result?.showdown, false);
    }
    const blocked = await api(baseUrl, "host", "/api/table/hand/next", { method: "POST" });
    assert.equal(blocked.status, 400);
  }, 40);
});

test("unauthenticated table routes are rejected", async () => {
  await withTableServer(async (baseUrl) => {
    const created = await api(baseUrl, null, "/api/table/create", { method: "POST", body: "{}" });
    assert.equal(created.status, 401);
    const listed = await api(baseUrl, null, "/api/table");
    assert.equal(listed.status, 401);
  });
});
