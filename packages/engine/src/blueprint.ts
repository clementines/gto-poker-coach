import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import type { StrategyTable } from "./cfr.js";

export interface BlueprintFile {
  version: 1;
  game: "hunl-100bb";
  iterations: number;
  trainedAt: string;
  infosets: number;
  table: StrategyTable;
}

export function saveBlueprint(path: string, table: StrategyTable, iterations: number): BlueprintFile {
  const payload: BlueprintFile = {
    version: 1,
    game: "hunl-100bb",
    iterations,
    trainedAt: new Date().toISOString(),
    infosets: Object.keys(table).length,
    table,
  };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(payload));
  return payload;
}

export function loadBlueprint(path: string): BlueprintFile | null {
  if (!existsSync(path)) {
    return null;
  }
  return JSON.parse(readFileSync(path, "utf8")) as BlueprintFile;
}

function historyTokens(history: string): string[] {
  return history.match(/b33|b50|b75|b100|ai|f|x|c/g) ?? [];
}

const lookupIndex = new WeakMap<StrategyTable, Map<string, Array<{ history: string[]; node: StrategyTable[string] }>>>();

function indexFor(table: StrategyTable) {
  const cached = lookupIndex.get(table);
  if (cached) return cached;
  const index = new Map<string, Array<{ history: string[]; node: StrategyTable[string] }>>();
  for (const [key, node] of Object.entries(table)) {
    const parts = key.split("|");
    if (parts.length < 4) continue;
    const prefix = `${parts[0]}|${parts[1]}|${parts[2]}`;
    const list = index.get(prefix) ?? [];
    list.push({ history: historyTokens(parts[3] ?? ""), node });
    index.set(prefix, list);
  }
  lookupIndex.set(table, index);
  return index;
}

export function lookupStrategy(
  table: StrategyTable,
  key: string,
): StrategyTable[string] | null {
  if (table[key]) {
    return table[key]!;
  }
  const parts = key.split("|");
  if (parts.length < 4) {
    return null;
  }
  const prefix = `${parts[0]}|${parts[1]}|${parts[2]}`;
  const history = historyTokens(parts[3] ?? "");
  const candidates = indexFor(table).get(prefix) ?? [];
  let best: StrategyTable[string] | null = null;
  let bestScore = -1;
  for (const candidate of candidates) {
    let score = 0;
    const limit = Math.min(history.length, candidate.history.length);
    while (score < limit && history[score] === candidate.history[score]) {
      score += 1;
    }
    if (score > bestScore || (score === bestScore && candidate.node.visits > (best?.visits ?? 0))) {
      best = candidate.node;
      bestScore = score;
    }
  }
  return best;
}
