import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createCoachApp, missingBlueprintMessage } from "./app.js";

async function withCoach(
  options: Parameters<typeof createCoachApp>[0],
  run: (baseUrl: string, coach: ReturnType<typeof createCoachApp>) => Promise<void>,
): Promise<void> {
  const coach = createCoachApp(options);
  await new Promise<void>((resolve) => coach.server.listen(0, "127.0.0.1", resolve));
  const address = coach.server.address();
  assert.ok(address && typeof address === "object");
  try {
    await run(`http://127.0.0.1:${address.port}`, coach);
  } finally {
    coach.sockets.close();
    await new Promise<void>((resolve, reject) => coach.server.close((error) => (error ? reject(error) : resolve())));
  }
}

test("ensureBlueprint fails clearly when the blueprint file is missing", () => {
  const blueprintPath = join(tmpdir(), `missing-blueprint-${Date.now()}.json`);
  const coach = createCoachApp({ blueprintPath });
  assert.equal(coach.getBlueprint(), null);
  assert.throws(() => coach.ensureBlueprint(), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, missingBlueprintMessage(blueprintPath));
    assert.match(error.message, /does not train/);
    return true;
  });
});

test("the coach app loads a blueprint from disk and does not train", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gto-blueprint-"));
  const blueprintPath = join(dir, "blueprint.json");
  writeFileSync(
    blueprintPath,
    JSON.stringify({
      version: 1,
      game: "hunl-100bb",
      iterations: 12,
      trainedAt: "2026-12-27T00:00:00.000Z",
      infosets: 3,
      table: {},
    }),
  );

  await withCoach({ blueprintPath }, async (baseUrl, coach) => {
    coach.ensureBlueprint();
    assert.equal(coach.getBlueprint()?.iterations, 12);
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), {
      ok: true,
      blueprint: { iterations: 12, infosets: 3, trainedAt: "2026-12-27T00:00:00.000Z" },
    });
  });
});

test("the built web app is served from the same process", async () => {
  const webDist = mkdtempSync(join(tmpdir(), "gto-web-"));
  writeFileSync(join(webDist, "index.html"), "<!doctype html><title>GTO coach</title><p>built app</p>");
  writeFileSync(join(webDist, "app.js"), "console.log('ok')");

  await withCoach({ webDist, blueprintPath: join(webDist, "missing.json") }, async (baseUrl) => {
    const home = await fetch(`${baseUrl}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /built app/);

    const asset = await fetch(`${baseUrl}/app.js`);
    assert.equal(asset.status, 200);
    assert.match(await asset.text(), /console\.log\('ok'\)/);

    const spa = await fetch(`${baseUrl}/play`);
    assert.equal(spa.status, 200);
    assert.match(await spa.text(), /built app/);

    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const body = (await health.json()) as { ok: boolean };
    assert.equal(body.ok, true);
  });
});
