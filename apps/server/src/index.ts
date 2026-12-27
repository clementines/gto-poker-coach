import { config as loadEnv } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCoachApp, missingCognitoConfig } from "./app.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: resolve(root, ".env") });

const port = Number(process.env.PORT ?? 8787);
const coach = createCoachApp();
coach.ensureBlueprint();
coach.server.listen(port, "127.0.0.1", () => {
  console.log(`GTO coach server on http://127.0.0.1:${port}`);
  const missing = missingCognitoConfig();
  if (missing.length) {
    console.log(`Cognito auth is not configured. Missing ${missing.join(", ")}. Play APIs will reject requests.`);
  }
  const blueprint = coach.getBlueprint();
  if (blueprint) {
    console.log(`Blueprint ${blueprint.infosets} infosets, ${blueprint.iterations} iterations`);
  }
});
