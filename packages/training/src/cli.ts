import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { saveBlueprint, trainHoldem, trainKuhn } from "@gto/engine";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const command = process.argv[2] ?? "holdem";

if (command === "kuhn") {
  const result = trainKuhn(20_000, 7);
  console.log(
    JSON.stringify(
      {
        jackBet: Number(result.jackBet.toFixed(3)),
        queenBet: Number(result.queenBet.toFixed(3)),
        kingBet: Number(result.kingBet.toFixed(3)),
      },
      null,
      2,
    ),
  );
} else {
  const iterations = Number(process.argv[3] ?? 20_000);
  console.log(`Training heads-up blueprint for ${iterations} iterations...`);
  const started = Date.now();
  const table = trainHoldem(iterations, 11, (done, infosets) => {
    console.log(`  ${done}/${iterations} iterations, ${infosets} infosets`);
  });
  const out = resolve(root, "data/blueprint.json");
  const saved = saveBlueprint(out, table, iterations);
  console.log(`Wrote ${saved.infosets} infosets to ${out} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
}
