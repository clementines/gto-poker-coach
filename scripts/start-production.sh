#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

BLUEPRINT="$ROOT/data/blueprint.json"
if [[ ! -f "$BLUEPRINT" ]]; then
  echo "Blueprint not found at $BLUEPRINT." >&2
  echo "Train locally with npm run train and copy data/blueprint.json onto this machine." >&2
  echo "The server does not train." >&2
  exit 1
fi

npm run build

if [[ ! -f "$ROOT/apps/web/dist/index.html" ]]; then
  echo "Built web app not found at apps/web/dist. npm run build should produce it." >&2
  exit 1
fi

exec npm run start -w @gto/server
