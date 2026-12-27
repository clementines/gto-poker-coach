import { config as loadEnv } from "dotenv";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCoachApp, missingCognitoConfig } from "./app.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: resolve(root, ".env") });

function readPort(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return 8787;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`Invalid PORT: ${value}`);
    process.exit(1);
  }
  return port;
}

const port = readPort(process.env.PORT);
const host = "0.0.0.0";
const coach = createCoachApp();

try {
  coach.ensureBlueprint();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

if (!existsSync(coach.webDist)) {
  console.log(`Built web app not found at ${coach.webDist}. Serving the API only until the web app is built.`);
}

coach.server.listen(port, host, () => {
  console.log(`GTO coach server on http://${host}:${port}`);
  const missing = missingCognitoConfig();
  if (missing.length) {
    console.log(`Cognito auth is not configured. Missing ${missing.join(", ")}. Play APIs will reject requests.`);
  }
  const blueprint = coach.getBlueprint();
  if (blueprint) {
    console.log(`Blueprint ${blueprint.infosets} infosets, ${blueprint.iterations} iterations`);
  }
});
