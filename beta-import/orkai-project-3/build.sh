#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

echo "=== Ninebot Max G3 Unlock – Build ==="

# TypeScript kompilieren
npx tsc || { echo "tsc fehlgeschlagen"; exit 1; }

echo "=== Build fertig. dist/main.js ist ready. ==="
echo "Öffne index.html im Browser oder starte einen Static Server:"
echo "  npx serve ."