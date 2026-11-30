#!/usr/bin/env bash
# Builds the GitHub Pages demo into docs/ from scaled data (never your real figures):
#   docs/          React app, static mode (VITE_STATIC=1, base /pecunia/)
#   docs/api/      JSON snapshots of every API response, exported from build/demo-data
#   docs/v1/       the classic single-file report
# Needs data/ from a local ./run.sh. Commit docs/ afterwards; Pages serves it from main.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/opt/node/bin:$PATH"
UV="${UV:-$HOME/.local/bin/uv}"

echo "→ scaled demo data + classic report"
"$UV" run python scripts/make_demo.py --scale 0.1

echo "→ React app (static mode)"
rm -rf docs/assets docs/api docs/index.html docs/404.html
VITE_STATIC=1 npm run build -w web -- --outDir ../docs --emptyOutDir false

echo "→ API snapshots"
(cd server && NODE_ENV=production PECUNIA_DATA=../build/demo-data PECUNIA_SCALE=0.1 PRICE_MAX_AGE=1000000000 \
  npx tsx src/export-static.ts ../docs/api)

cp docs/index.html docs/404.html   # Pages serves 404.html for deep links; the app routes client-side
echo "✓ docs/ ready: preview with  npx vite preview --outDir docs --base /pecunia/  (from web/)"
