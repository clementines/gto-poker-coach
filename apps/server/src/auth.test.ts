import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import express from "express";
import { extractBearerToken, extractSocketToken, requireAuth } from "./auth.js";

test("extractBearerToken reads a Bearer access token", () => {
  assert.equal(extractBearerToken("Bearer abc.def.ghi"), "abc.def.ghi");
  assert.equal(extractBearerToken("bearer token-value"), "token-value");
  assert.equal(extractBearerToken("Basic abc"), null);
  assert.equal(extractBearerToken(undefined), null);
});

test("extractSocketToken reads Authorization or access_token query", () => {
  assert.equal(
    extractSocketToken({
      headers: { authorization: "Bearer socket-token" },
      url: "/ws",
    } as never),
    "socket-token",
  );
  assert.equal(
    extractSocketToken({
      headers: {},
      url: "/ws?access_token=query-token",
    } as never),
    "query-token",
  );
  assert.equal(extractSocketToken({ headers: {}, url: "/ws" } as never), null);
});

test("requireAuth rejects requests without a token", async () => {
  const app = express();
  app.get("/api/session", requireAuth, (_req, res) => {
    res.json({ ok: true });
  });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/session`);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Authentication required" });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test("requireAuth fails closed when Cognito is not configured", async () => {
  const previousPool = process.env.COGNITO_USER_POOL_ID;
  const previousClient = process.env.COGNITO_CLIENT_ID;
  delete process.env.COGNITO_USER_POOL_ID;
  delete process.env.COGNITO_CLIENT_ID;
  const app = express();
  app.get("/api/session", requireAuth, (_req, res) => {
    res.json({ ok: true });
  });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/session`, {
      headers: { Authorization: "Bearer not-a-real-token" },
    });
    assert.equal(response.status, 503);
    const body = (await response.json()) as { error: string };
    assert.match(body.error, /COGNITO_USER_POOL_ID/);
    assert.match(body.error, /COGNITO_CLIENT_ID/);
  } finally {
    if (previousPool === undefined) delete process.env.COGNITO_USER_POOL_ID;
    else process.env.COGNITO_USER_POOL_ID = previousPool;
    if (previousClient === undefined) delete process.env.COGNITO_CLIENT_ID;
    else process.env.COGNITO_CLIENT_ID = previousClient;
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
