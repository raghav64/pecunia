<p align="center"><img src="assets/brand/pecunia-logo.png" alt="pecunia: Stock Solutions by RM" width="320"></p>

# Pecunia

**Where your money goes. How it grows.**

**Did my stock picks actually beat the market, or did I just add money in a bull run?**

Pecunia pulls your real trade history from Webull (read-only), rebuilds your portfolio day by day, and answers that question honestly. It "shadows" every deposit into the S&P 500, the Nasdaq-100 or any ticker **on the exact same dates, with the exact same amounts**, then compares time-weighted and money-weighted returns.

It also pulls every credit card (Amex, Capital One, Citi…) through Plaid and breaks your spending down by month, category and merchant, with subscriptions and unusual charges found automatically.

**[▶ Live demo](https://raghav64.github.io/pecunia/)**: the React app with every page (home, Webull vs the market, timing & sectors, spending) built from a real account. It's a static snapshot: live quotes, Refresh and analyzing tickers outside the 50 precomputed ones need the local server (`npm run dev`). The Spending tab in the demo uses made-up sample cards and transactions. The classic single-page report is at [/pecunia/v1/](https://raghav64.github.io/pecunia/v1/).

![Home](docs/screens/report-home.png)

## Why

Broker apps show "return" as unrealized P&L ÷ cost basis. If you've been adding money steadily, that number says little: dollars added last month haven't had time to grow. Comparing against "the S&P 500 is up 47% since I started" is just as misleading, because most of your money wasn't there at the start.

Pecunia uses three measures that do work:

| Measure | Question it answers |
|---|---|
| **Shadow portfolio** | If every dollar I put in had gone into SPY (or COST, or NVDA…) on the same day, what would I have now? |
| **Time-weighted return** | How good were my *picks*, ignoring when I added money? |
| **Money-weighted return (IRR)** | What yearly return did *my actual dollars* earn? |

## Features

| Page | What it does |
|---|---|
| **Home** | What Pecunia is, today's numbers in one sentence, you vs the same dollars in the S&P 500, then "Your portfolio at a glance" and "Your spending at a glance" with links into every page |
| **Portfolio** | Live value across every connected brokerage (Webull, plus Robinhood, Fidelity, Schwab and others through SnapTrade, read-only), markets and watchlist, positions marked to live prices with their account, sector allocation |
| **Webull vs the market** | Your trades replayed dollar-for-dollar in the S&P 500, Nasdaq-100 or any ticker (run live via the local server): who's ahead over time, TWR by period, calendar years, drawdowns, which month's money did best, and a leaderboard |
| **Stock score** | Rate any US-listed ticker on *theme + quality + a fair price*: revenue growth, gross margin, profitability & cash flow, balance sheet, valuation (P/E, PEG or P/S by stage, vs the stock's own range) and dilution, scored 1–5 from SEC filings; theme and moat rated 1–5 by Gemini. Your weights turn them into a 0–100 score, with per-category overrides, risk flags and a leaderboard. A **price & timing signal** (Strong buy → Strong sell) maps every price ±40% to a band from six backtested timing factors (dip from the 52-week high, 200-day trend, 6-month momentum, RSI, resistance, support), with options levels (implied move, open-interest walls, max pain) shown alongside |
| **Timing & sectors: Buying the dips** | Best months for new money, every ≥5% sell-off with the news behind it, and how much buying the dip added (timing edge vs the 3-month average price) |
| **Timing & sectors: Re-orient** | Sector ETFs and data-scored picks (risk-adjusted return, consistency, drawdown, correlation with *your* portfolio), a "what if I'd put $X in" calculator, and a mix builder that replays your history with a different allocation |
| **Spending** | Every credit card via Plaid (read-only): spending by month and category vs your usual, drill-down into any category, top merchants, subscriptions with price-change alerts, unusual charges, filterable transactions |
| **Spending trends** | Category × month heatmap, a small chart per category, year over year, day of the week, which card you use for what, and merchant movers |

<p>
<img src="docs/screens/report-compare.png" width="49%"> <img src="docs/screens/report-dips.png" width="49%">
<img src="docs/screens/report-sectors.png" width="49%"> <img src="docs/screens/report-benchmarks.png" width="49%">
</p>

## The app (v2): live dashboard

A React dashboard on a small Node API: live portfolio value, the S&P 500 and Nasdaq today, a watchlist, positions marked to live prices, sector allocation and your lead over the S&P 500. It has light and dark themes, an icon rail with an analysis menu, and a Refresh panel that streams progress. Every analysis page (S&P 500 / Nasdaq, Compare any ticker, Dip buying, Re-orient, Spending, Trades & data) runs natively in React; type any ticker on Compare and the server runs the analysis live.

**Staying current:** prices update live every 30 seconds. Share counts are pulled from Webull automatically (read-only, about 5 seconds): at startup if the snapshot is over an hour old, and every 15 minutes during market hours. Trades, returns and the money put in update in a Full refresh, which runs by itself after 4:30 PM ET on weekdays (or as soon as the server is back, if it was off). Turn that off with `PECUNIA_AUTO_FULL=0`. Card transactions sync from Plaid automatically at startup when the last sync is over 6 hours old, then every 6 hours. On demand: **Sync now** on the home page, or ⟳ Refresh → **Cards only** (a few seconds), **Full refresh** (new trades, every analysis and card sync) or **Prices only**.

<p>
<img src="docs/screens/app-home-light.png" width="49%"> <img src="docs/screens/app-home-dark.png" width="49%">
<img src="docs/screens/app-benchmarks.png" width="49%"> <img src="docs/screens/app-compare.png" width="49%">
<img src="docs/screens/app-dips.png" width="49%"> <img src="docs/screens/app-sectors.png" width="49%">
</p>

![Spending (sample data)](docs/screens/app-spending.png)

Design: Figma mocks and tokens in [`assets/figma`](assets/figma) · architecture in [`system-design/`](system-design/README.md).

## How it works

```mermaid
flowchart LR
  W[(Webull OpenAPI<br/>read-only)] --> FO[fetch_orders.py<br/>fetch_positions.py]
  Y[(Yahoo Finance<br/>daily prices)] --> BA
  FO --> BA[build_analysis.py<br/>daily holdings · splits · DRIP<br/>TWR · IRR · SPY/QQQ shadow]
  BA --> SH[shadow.py<br/>any ticker]
  BA --> DA[dip_analysis.py]
  SH --> SL[sector_lab.py]
  BA & SH & DA & SL --> BR[build_report.py] --> R[portfolio-report.html]
  R <--> SV[serve.py · 127.0.0.1<br/>/api/shadow · /api/refresh]
  P[(Plaid<br/>read-only)] --> FT[fetch_transactions.py<br/>/transactions/sync] --> DB[(spending.db<br/>SQLite, local)] --> SA[spending_analysis.py<br/>categories · subscriptions · unusual]
```

- **Rebuild**: filled orders → daily share counts, with splits applied to older trades and dividends reinvested on the ex-date. The rebuilt positions are checked against the broker's.
- **Shadow**: each day's net buys go into the benchmark at that day's adjusted close; sells come out.
- **TWR**: daily `V_t / (V_{t-1} + flow_t)`, multiplied together. **IRR**: solved by bisection on the actual cash flows.
- **Read-only**: only `list_order_history`, `get_account_position`, `get_account_balance` and `get_account_list` are called. Trading tools are disabled.
- **Cards**: Plaid Link connects each card (you sign in with Plaid, never with Pecunia). Access tokens stay in `data/plaid/` (mode 600) and never reach the browser. Each sync fetches only what changed since the last cursor. Categories come from Plaid's personal-finance categories, with your own overrides in `data/spending_rules.json`.

## Quick start

Requirements: [uv](https://docs.astral.sh/uv/) (Python), a Webull OpenAPI app key, macOS/Linux. Optional: Plaid keys for the Spending page (the free Trial plan covers 10 cards).

Keys live in a git-ignored `.env` (copy [`.env.example`](.env.example)). It is read by the scripts, the server and the Webull MCP launcher, and wins over anything exported in your shell:

```bash
cp .env.example .env && chmod 600 .env   # fill in WEBULL_APP_KEY/SECRET (+ PLAID_CLIENT_ID/SECRET)
uvx webull-openapi-mcp auth --env-file .env   # one-time Webull login token (approve in the Webull app)
./run.sh                    # fetch → analyze → build portfolio-report.html (and the data the app reads)

# v2 app (Node 20.19+ / 22.12+)
npm install
npm run dev                 # API on :8787 + React on http://127.0.0.1:5173
npm run build && npm start  # production: one server on http://127.0.0.1:8787

./serve.sh                  # v1 single-page report with "compare any ticker" and Refresh
uv run python scripts/shadow.py COST NVDA BRK.B    # shadow analysis from the terminal
./scripts/build_pages.sh                           # rebuild the public demo in docs/ (React app + JSON snapshots + v1)
```

**Other brokers:** add `SNAPTRADE_CLIENT_ID` and `SNAPTRADE_CONSUMER_KEY` from a free SnapTrade Personal account, then use **Connect an account** on the Portfolio page. You sign in on the broker's own page; Pecunia requests read-only access, syncs positions and cash at startup and every 15 minutes in market hours, and counts them in the total. Gains, yearly return and the S&P comparison still cover the Webull account, the one with full trade history.

Your data stays local: `.env`, `data/` (including card transactions), `build/` and the generated report are git-ignored.

## Ask Claude about your money (MCP)

Copy [`.mcp.json.example`](.mcp.json.example) to `.mcp.json` and Claude Code gets two local MCP servers:

- **`pecunia`** ([`scripts/pecunia_mcp.py`](scripts/pecunia_mcp.py)): your categorized card spending plus investing flows. It runs over stdio (no network port) and reads `data/spending.json` and `data/analysis.json`.
- **`webull`** ([`scripts/webull-mcp.sh`](scripts/webull-mcp.sh)): Webull's own server with keys from `.env`, limited to the account and market-data tools (no trading).

| Tool | Answers |
|---|---|
| `spending_summary(month)` | "How much did I spend in October, and on what?" |
| `category_trend(category, months)` | "Is my dining going up?" |
| `top_merchants(start, end, category)` | "Where does most of my grocery money go?" |
| `search_transactions(text, category, card, dates, amounts)` | "Every Uber charge on my Amex this year" |
| `subscriptions()` | "What am I subscribed to, and what does it cost per year?" |
| `unusual_charges(month)` | "Anything odd this month?" |
| `cash_flow(months)` | "How much did I spend vs invest each month?" |
| `list_categories` · `list_cards` · `data_status` | Valid names and how far back each card's history goes |
| `add_category_rule(match, category)` | The only write tool: recategorizes a merchant (saved to `data/spending_rules.json`); your client asks before running it |

Whatever a tool returns becomes part of your conversation with the model; the raw data stays on your machine.

**In the app:** the Spending page has an **Ask about your spending** box that uses the same tools. The Node server connects to `pecunia_mcp.py` as an MCP client, gives its read-only tools to a model, runs the lookups the model asks for, and streams the answer and each lookup back to the page. Choose the model in `.env`:

| Setting | Model | Cost | Tools offered |
|---|---|---|---|
| `GEMINI_API_KEY` (takes priority; `GEMINI_MODEL` is a fallback list, default `gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash`, tried in order when Google reports one busy) | Google Gemini | Free tier (daily request limits). Google may use free-tier prompts to improve its products, and human reviewers may read them. | Spending lookups only: no card balances or limits, no investing figures |
| `ANTHROPIC_API_KEY` | Claude Opus 5.5 | A few cents per question (shown under each answer) | Every read-only tool |

Set `ASK_PROVIDER=anthropic` or `ASK_PROVIDER=gemini` to force one. The write tool `add_category_rule` is never offered in the app.

## System design

High-level design, component write-ups, request flows and the API guide are in [`system-design/`](system-design/README.md).

## Project layout

```
scripts/        pipeline (fetch → analyze → report), Plaid sync + spending analysis, v1 server, demo builders
server/         v2 Node API (Hono): live quotes, positions auto-pull, SSE stream, refresh jobs, Plaid Link
web/            v2 React app (Vite, Tailwind, TanStack Query, Recharts)
config/         shared instrument → sector map
docs/           public demo (GitHub Pages): static React build, api/ JSON snapshots, v1/ report, screenshots
assets/figma/   dashboard redesign mocks
system-design/  HLD, components, request flows, API guide
run.sh          full refresh   ·   serve.sh   local app
```

## License

[MIT](LICENSE)

---
For informational and educational purposes only. Not investment advice.
