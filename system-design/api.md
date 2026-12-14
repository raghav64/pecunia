# API guide

- **v1 (implemented):** `scripts/serve.py`, Python standard library HTTP server, `http://127.0.0.1:8765` (port is the first argument).
- **v2 (implemented):** `server/src/index.ts`, Node/TypeScript on Hono, `http://127.0.0.1:8787` (`PORT` env). In development, Vite serves the UI on :5173 and proxies `/api`.

Conventions: JSON bodies, `Cache-Control: no-store`, errors as `{"error": "message"}`. The server binds to localhost only and has no authentication. Do not expose it publicly.

---

## v1 endpoints (implemented)

### `GET /` (also `/index.html`, `/portfolio-report.html`)
Serves the generated single-page app with all precomputed data embedded. Any other path returns `404` (the `data/` folder and config files are never served).

### `GET /api/ping`
Health check that the UI uses to detect live mode.
```json
200 {"ok": true}
```

### `GET /api/shadow?t={TICKER}[&refresh=1]`
Runs the shadow analysis: every dollar you invested goes into `TICKER` on the same days, in the same amounts. The result is saved to `data/shadows/{TICKER}.json` so later report builds include it.

| Param | Required | Notes |
|---|---|---|
| `t` | yes | Ticker, case-insensitive. Must match `^\^?[A-Z0-9][A-Z0-9.\-=]{0,14}$` (e.g. `COST`, `BRK.B`, `^GSPC`) |
| `refresh` | no | `1` ignores the price cache and refetches |

**200 response**
```json
{
  "ticker": "COST", "name": "Costco Wholesale Corporation", "type": "EQUITY",
  "generated": "2026-11-23T20:17:02",
  "start": "2024-01-24", "end": "2026-11-23",
  "first_price": "2024-01-24", "last_price": "2026-11-23",
  "late_start": false, "stale": false,
  "invested": 10739.81, "value": 12732.50, "gain": 1992.69,
  "irr": 0.1312, "twr": 0.62, "twr_ann": 0.186, "dd": -0.207,
  "you_minus": 1083.71,
  "vals": [3.0, 3.01, "…one per portfolio day"],
  "idx":  [1.0, 1.003, "…ticker total-return index, null before first price"]
}
```
| Field | Meaning |
|---|---|
| `invested` | Net dollars invested (same for you and the shadow) |
| `value` / `gain` | Shadow's value / gain on the last day |
| `irr` | Money-weighted yearly return of the shadow |
| `twr`, `twr_ann` | Ticker's total return over the period, total and per year |
| `dd` | Worst peak-to-trough drop of the ticker |
| `you_minus` | Your value − shadow value (positive = you're ahead) |
| `late_start` | Ticker listed after your first deposit (cash waited) |
| `stale` | No prices up to the portfolio's last date (last price carried forward) |

**Errors:** `400` invalid ticker or no prices in range · `502` upstream failure (e.g. `"COSTX: ticker not found"`, Yahoo HTTP errors).

### `POST /api/refresh?mode=full|prices`
Starts the pipeline (`scripts/refresh.py`) in the background.

| | |
|---|---|
| Header | `X-Portfolio-Lab: 1` **required** (CSRF guard) |
| `mode=full` | Webull orders and positions (read-only), then fresh prices, then rebuild everything (7 steps) |
| `mode=prices` | Skip Webull; refetch prices and rebuild from saved orders (5 steps) |

| Status | Body |
|---|---|
| `202` | Job started: status object (below) |
| `409` | A job is already running: its status |
| `403` | Header missing |

### `GET /api/refresh`
Progress of the current or last refresh job. The UI polls it every ~1.2 s.
```json
{
  "status": "running",              // idle | running | done | error
  "mode": "full",
  "step": 4, "steps": 7,
  "label": "Re-running shadow analysis for 50 tickers",
  "log": ["STEP 1/7 Fetching order history from Webull", "  saved 29 pages …"],  // last 40 lines
  "started": 1795493852.09, "finished": null, "elapsed": 63
}
```
When `status` becomes `done`, reload the page to get the new embedded data. On `error`, the previous report is left unchanged.

---

## v2 endpoints (implemented)

| Method & path | Purpose | Cache |
|---|---|---|
| `GET /api/portfolio/summary` | `{value, cash, marketValue, dayChange, dayChangePct, unrealizedPnl, positionsAsOf, positionsUpdated, pricesAsOf, marketState, count, benchmark{lead, irr, irrSpy, twr, dd, …}}`: positions snapshot marked to live quotes | quotes 30 s |
| `GET /api/positions` | `{positions:[{symbol, name, sector, qty, avgCost, price, prevClose, value, dayChange, dayPct, weight, gain, gainPct, live}], cash, asOf, allocation:[{sector, value, weight}]}` | quotes 30 s |
| `GET /api/portfolio/history?range=1W\|1M\|3M\|YTD\|1Y\|ALL` | `[{d, value, invested, spy, qqq}]` for the main chart | until refresh |
| `GET /api/quotes?symbols=SPY,QQQ,AAPL` | `[{symbol, name, price, prevClose, changePct, spark:[…]}]` (5-minute intraday) | 30–60 s |
| `GET /api/stream` | SSE: `event: portfolio` (summary) and `event: quotes` (SPY, QQQ, watchlist) every `refreshSeconds` | push |
| `GET /api/benchmarks` | Payload for the S&P 500 / Nasdaq page: `{end, stats, spy, qqq, series:[{d, v, inv, twr, spy, qqq, spyVal, qqqVal}], monthly, why:{brokerSimpleReturn, avgAgeMonths, lastYear, last6m, firstYear, quarters[]}}` | file mtime |
| `GET /api/shadows` | Every saved shadow without its daily arrays (Compare chips + leaderboard), sorted by value | disk |
| `GET /api/shadows/series?symbols=XLV,XLP,…` | `{T: {vals[], idx[]}}` aligned to the portfolio's days (Re-orient calculator + mix builder); max 80 symbols | disk |
| `GET /api/trades` | Trade log, per-symbol P&L, reconciliation vs Webull, legacy sells, data-quality facts (Trades & data page) | file mtime |
| `GET /api/analysis/benchmarks` · `/dips` · `/sectors` · `/spending` | Contents of `analysis.json` · `dips.json` · `sectors.json` · `spending.json` (404 until built) | file mtime |
| `GET /api/shadow/:ticker[?refresh=1]` | Same payload as v1 `/api/shadow`; recomputed via `shadow.py` when missing or stale | disk |
| `POST /api/refresh` `{mode:"full"\|"prices"\|"cards"}` (`cards`: Plaid sync + spending analysis only) | Start job → `202 {jobId, job}` · `409` if busy · `403` without `X-Pecunia: 1` | — |
| `GET /api/refresh` | Current or last job state, or `{status:"idle"}` | — |
| `GET /api/refresh/:jobId/events` | SSE: `progress`, `log`, `done`, `error` | push |
| `GET/PUT /api/settings` | `{theme, watchlist[] (max 8), refreshSeconds (15–300)}`, stored in `data/settings.json`; PUT needs `X-Pecunia: 1` | — |
| `GET /api/health` | Liveness (`data` = analysis built?) | — |
| `GET /api/plaid/status` | `{configured, env, items:[{item_id, institution, env, created}]}`; access tokens are never returned | — |
| `POST /api/plaid/link-token` `{itemId?}` | Short-lived Plaid Link token; with `itemId`, opens Link in update mode to re-authenticate that card | — |
| `POST /api/plaid/exchange` `{publicToken, institution}` | Swaps Link's one-time token for an access token (stored in `data/plaid/items.json`, mode 600), then syncs | — |
| `POST /api/plaid/sync` | Runs `fetch_transactions.py` (cursor-based `/transactions/sync`) then `spending_analysis.py` → `{ok, log}` | — |
| `DELETE /api/plaid/items/:id` | Revokes the card at Plaid, forgets its token and deletes its stored transactions | — |

All Plaid POST/DELETE routes require `X-Pecunia: 1`.

| Method & path | Purpose |
|---|---|
| `GET /api/stocks` | Every scored ticker (leaderboard): quantitative categories, flags, risk, and cached Theme/Moat ratings |
| `GET /api/stock/:t[?refresh=1]` | Runs `scripts/stock_score.py` when the result is missing or over a day old: SEC XBRL company facts (quarterly figures rebuilt from year-to-date filings, splits adjusted) + Yahoo prices → six categories rated 1–5 with reasons and metrics, risk flags and series. `422` for tickers not in SEC filings |
| `POST /api/stock/:t/qualitative` `{refresh?}` | Theme and Moat rated 1–5 by Gemini (JSON schema output; Google Search grounding when the key allows it, which the free tier doesn't). Sends only public company information. Cached for a week; needs `X-Pecunia: 1` |

Weights (default theme 10, growth 20, margin 15, profit 10, balance 10, moat 10, valuation 15, dilution 10) and per-category overrides live in the browser; the 0–100 score is `(weighted mean of ratings − 1) / 4`, re-weighted over the categories that have a rating.

| Method & path | Purpose |
|---|---|
| `GET /api/brokers/status` | `{configured, brokers[], syncedAt, connections:[{id, broker, disabled, accounts:[{id, name, mask, positions, error?}]}]}` (SnapTrade Personal) |
| `POST /api/brokers/connect` `{broker, dark?}` | One-time SnapTrade connection-portal link for that broker (`connectionType: "read"`), returning to `<origin>/portfolio?connected=1` (local origins only) |
| `POST /api/brokers/sync` | Pull positions + cash for every connected account into `data/brokers_snapshot.json` (mode 600) → `{ok, accounts, errors}` |
| `DELETE /api/brokers/connections/:id` | Remove a broker connection at SnapTrade and drop its accounts locally |

`/api/positions` rows carry `account`; `/api/positions` and `/api/portfolio/summary` add `accounts` (per-account totals) and the summary adds `webullValue`, `byBroker` and `total` (gain basis: Webull deposits; other brokers' cost of current holdings). Totals include every account; gains and benchmark figures cover the Webull account. Brokers also sync at startup when over 1 h old and every 15 min in market hours.

| Method & path | Purpose |
|---|---|
| `GET /api/ask/status` | `{configured, provider, model, tools[]}`: the active provider (`gemini` when `GEMINI_API_KEY` is set, else `anthropic`; override with `ASK_PROVIDER`), and the MCP tools it gets. Gemini gets no `list_cards` or `cash_flow`; neither gets `add_category_rule` |
| `POST /api/ask` `{question, history?:[{role, text}]}` | Streams NDJSON events: `tool {id, name, input}`, `tool_done {id, ok}`, `text {text}`, `done {usage}`, `error {message}`. Gemini (`GEMINI_MODEL`, a comma-separated fallback list, default `gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash`; busy/over-quota/missing models fall through to the next) or Claude Opus 5.5 (medium effort, server-side refusal fallback); up to 8 tool rounds. Needs `X-Pecunia: 1`; `503` without a key; quota and key errors come back as friendly `error` events |

**Background card sync** (`server/src/autopull.ts`): `fetch_transactions.py` + `spending_analysis.py` at startup when `data/spending.json` is over 6 hours old, then every 6 hours; skipped while a refresh job runs; off with `PECUNIA_AUTO_CARDS=0`.

**Background positions pull** (`server/src/autopull.ts`, no endpoint): runs `fetch_positions.py` at startup when the snapshot is over an hour old, and every 15 minutes during US market hours. It skips while a refresh job is running, is off for demo data, and can be disabled with `PECUNIA_AUTO_POSITIONS=0`.

**Conventions**
- Localhost-only binding. State-changing calls (`POST /api/refresh`, `PUT /api/settings`) need the `X-Pecunia: 1` header, which browsers can't add cross-site without a CORS preflight the server never approves.
- Errors: `{"error": {"code": "BAD_SYMBOL", "message": "…"}}` with 4xx/5xx status codes.
- Upstream quote calls time out after 8 s; on failure the last cached quote is served.
- Webull calls stay read-only and go through the Python worker; secrets come from environment variables only.

## MCP server: `pecunia` (stdio)

`scripts/pecunia_mcp.py` (MCP Python SDK 2.x). It has no HTTP endpoint: Claude Code starts it from `.mcp.json` and talks over stdin/stdout. It reads `data/spending.json` and `data/analysis.json`, re-reading a file whenever its mtime changes.

| Tool | Arguments | Returns | Annotations |
|---|---|---|---|
| `data_status` | none | Logins with last sync and status; per card: transaction count and date range | read-only |
| `list_cards` | none | Institution, name, last 4, balance, limit | read-only |
| `list_categories` | `months=12` | Category totals and monthly averages | read-only |
| `spending_summary` | `month?` (`YYYY-MM`, default latest) | Total, vs previous month, vs 6-month average, categories with `vs_usual`, top merchants | read-only |
| `category_trend` | `category`, `months=12` | Monthly series, average, last 3 vs previous 3, highest/lowest | read-only |
| `top_merchants` | `start_month?`, `end_month?`, `category?`, `n=10` | Merchant totals, counts, averages | read-only |
| `search_transactions` | `text?`, `category?`, `card?`, `start_date?`, `end_date?`, `min_amount?`, `max_amount?`, `include_payments_and_transfers=false`, `sort`, `limit≤200` | Count, sum, rows | read-only |
| `subscriptions` | `include_ended=false` | Recurring charges, yearly cost, recent price changes | read-only |
| `unusual_charges` | `month?` | Outsized charges with the typical amount they're compared to | read-only |
| `cash_flow` | `months=6` | Per month: card spend, net invested, invested share | read-only |
| `add_category_rule` | `match`, `category`, `exclude_from_spending=false` | Saved rule, matching transactions; re-runs `spending_analysis.py` | write, idempotent, not destructive |

Bad input (a malformed month, an unknown category) returns a `ToolError` whose message says what's valid, so the model can correct itself.

