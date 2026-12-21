# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary: the owner, daily.** One person tracking their own money on their own Mac: a self-directed investor with a Webull brokerage account and several credit cards (Amex, Capital One/Discover). They know their holdings and want answers, not tutorials: "am I actually beating the market?", "where did my money go this month?", "is anything unusual?". They open it often, usually for a quick read, sometimes to dig into one question.
- **Secondary: self-hosters.** People who clone the open-source repo and run it against their own accounts. They arrive through the GitHub README and the public demo, then set it up with the help of a Claude skill the project will provide. For them, first-run setup, connecting accounts, and empty states matter as much as the daily views.
- **Visitors to the public demo** (GitHub Pages) see a frozen, privacy-safe snapshot and decide whether the project is worth cloning.

## Product Purpose

Pecunia brings spending and investing into one honest view: every card purchase categorized and compared with your usual, and every invested dollar measured against what the same dollars would have done in the market on the same days. Success is the owner knowing, at a glance, where their money goes and whether their investing is working, and being able to verify any answer down to the transaction or trade.

Tagline: **"Where your money goes. How it grows."**

## Positioning

- **Dollar-for-dollar shadow benchmarking.** Every deposit is replayed into the S&P 500, the Nasdaq-100, or any ticker on the same day with the same amount, reported alongside time-weighted and money-weighted returns. This is the honest answer to "did my picks beat the market or did I just add money in a bull run?", which broker apps (simple return on cost basis) do not give.
- **Spending and investing in one place**, so questions that span both ("how much did I spend vs invest?") have one home.
- **Local-first and read-only.** Data lives on the owner's machine; brokers and banks are accessed read-only; nothing is sent to a hosted service except what a question needs when the owner opts into the chat.

## Operating Context

- Runs locally: a Node API (Hono) plus a React app on the owner's Mac (`npm run dev`), with a Python data pipeline (fetch, rebuild, analyze) behind a Refresh button. Share counts auto-pull from Webull at startup and every 15 minutes in market hours; prices update live every 30 seconds.
- Data sources: Webull OpenAPI (orders, positions, balances; read-only), Plaid (card transactions; read-only Trial plan), Yahoo Finance (prices).
- A local MCP server (`pecunia`) lets Claude answer questions about spending and investing; an in-app "Ask about your spending" box uses the same tools through Gemini (free tier) or Claude.
- Public demo on GitHub Pages: a static build reading JSON snapshots; portfolio figures scaled, card data synthetic, no live data.

## Capabilities and Constraints

- Pages today: Home (live value, markets/watchlist, positions, allocation, lead vs S&P), Webull vs the market (S&P 500, Nasdaq or any ticker; month cohorts; leaderboard), Timing & sectors (Buying the dips; Re-orient: sector picks, $X calculator, mix builder), Spending (monthly view, category drill-down, subscriptions, unusual charges, transactions, Ask), Spending trends (category heatmap, year over year, weekdays, cards, merchant movers).
- Planned: a generic landing home that summarizes both money halves (portfolio overview, this month's card spending, top-level charts) with drill-downs in the existing pages; a public landing page for the demo; first-run setup for self-hosters.
- Constraints: read-only access to every financial account (no trading, no money movement); secrets only in a git-ignored `.env`; anything published is scaled or synthetic; some card issuers share only ~90 days of history, which every comparison must disclose.
- Terminology in use: "shadow" (same dollars into another ticker), "lead" / "who's ahead", "time-weighted (TWR)", "money-weighted (IRR)", "net invested", "vs usual" (vs the 6 months before), "lookups" (chat tool calls).

## Brand Commitments

- Name: **Pecunia** (Latin for money). Logo: monogram and wordmarks in `assets/brand/` and `web/public/` (`favicon.png`, `pecunia-wordmark-dark.png`, `pecunia-wordmark-light.png`).
- Tagline: "Where your money goes. How it grows."
- Voice: plain, direct, numerate. Say who is ahead and by how much; state caveats instead of hiding them; no hype, no urgency.

## Evidence on Hand

- Real data exists only on the owner's machine (`data/`, git-ignored) and must never appear in public artifacts.
- Public evidence: the GitHub Pages demo (scaled portfolio figures, synthetic card data), screenshots in `docs/screens/`, Figma mocks in `assets/figma/`, system-design docs in `system-design/`.
- None exist and none may be invented: user counts, testimonials, press, performance claims about other people's returns, pricing, or company affiliations.

## Product Principles

1. **Honest numbers.** Measure like for like (same dollars, same days); never flatter a return or bury a caveat such as short card history or a partial month.
2. **Private by default.** Data stays local; accounts are read-only; anything public is scaled or synthetic; anything sent to a model is the minimum a question needs, and the owner is told what leaves the machine.
3. **Answers over charts.** Every view leads with the takeaway (who's ahead, what changed, what's unusual), then the detail that lets the owner verify it.
4. **Calm, not a casino.** No trading urgency, flashing tickers, streaks or gamification; a steady instrument the owner checks, not one that pulls them in.
5. **Self-hostable.** Every feature must work for someone who clones the repo with their own accounts, not just for the owner's setup.
