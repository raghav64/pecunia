/**
 * Snapshots the API into static JSON for the GitHub Pages demo (web built with VITE_STATIC=1).
 * Calls the real route handlers in-process, so the demo shows exactly what the server would.
 *
 * Usage: PECUNIA_DATA=build/demo-data tsx src/export-static.ts <outDir>
 * Point PECUNIA_DATA at scaled demo data only (scripts/build_pages.sh does this).
 */
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { app } from "./app.js";
import { DATA, getSettings } from "./config.js";

const out = resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("usage: export-static.ts <outDir>");
if (!/demo/.test(DATA)) throw new Error(`refusing to export non-demo data: ${DATA}`);

async function get(path: string) {
  const r = await app.request(path);
  if (!r.ok) throw new Error(`${path} → HTTP ${r.status}: ${await r.text()}`);
  return r.json();
}
let files = 0, bytes = 0;
function write(rel: string, body: unknown) {
  const f = join(out, rel), s = JSON.stringify(body);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, s);
  files++; bytes += s.length;
}

const shadows = readdirSync(join(DATA, "shadows")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5).replace(/^_/, "^"));
const settings = getSettings();
const quoteSyms = [...new Set(["SPY", "QQQ", ...settings.watchlist])];

write("settings.json", settings);
write("portfolio/summary.json", await get("/api/portfolio/summary"));
write("positions.json", await get("/api/positions"));
for (const r of ["1W", "1M", "3M", "YTD", "1Y", "ALL"]) write(`portfolio/history-${r}.json`, await get(`/api/portfolio/history?range=${r}`));
write("quotes.json", await get(`/api/quotes?symbols=${quoteSyms.join(",")}`));
write("benchmarks.json", await get("/api/benchmarks"));
for (const n of ["dips", "sectors"]) write(`analysis/${n}.json`, await get(`/api/analysis/${n}`));
// Spending: synthetic cards from make_spending_demo.py (no real transactions exist in demo data)
const spending = await get("/api/analysis/spending");
write("analysis/spending.json", spending);
write("plaid/status.json", { configured: true, env: "demo", items: spending.items.map((i: any) => ({ item_id: i.item_id, institution: i.institution, env: "demo", created: i.last_sync })) });
write("trades.json", await get("/api/trades"));
write("shadows.json", await get("/api/shadows"));
write("shadows/series.json", await get(`/api/shadows/series?symbols=${shadows.join(",")}`));
for (const t of shadows) write(`shadow/${t.replace("^", "_")}.json`, await get(`/api/shadow/${encodeURIComponent(t)}`));
write("meta.json", { builtAt: new Date().toISOString(), shadows });

console.log(`exported ${files} files (${(bytes / 1024).toFixed(0)} KB) → ${out}`);
