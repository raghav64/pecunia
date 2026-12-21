"""Pecunia MCP server: lets Claude answer questions about your card spending and investing flows.

Runs locally over stdio (no network port). Reads the files the app builds:
  data/spending.json   categorized card transactions (scripts/spending_analysis.py, after each Plaid sync)
  data/analysis.json   portfolio rebuild (monthly buys/sells for cash_flow)
Everything is read-only except add_category_rule, which appends to data/spending_rules.json and
re-runs the categorizer (your MCP client asks before calling it).

Note: whatever a tool returns becomes part of your conversation with the model.

Run:  uv run --with "mcp>=2.3,<3" python scripts/pecunia_mcp.py      (see .mcp.json.example)
"""
from __future__ import annotations

import json
import os
import re
import statistics
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
from typing import Literal

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("PECUNIA_DATA", ROOT / "data"))
MONTH = re.compile(r"^\d{4}-\d{2}$")
DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
RO = ToolAnnotations(readOnlyHint=True, openWorldHint=False)

server = MCPServer(
    name="pecunia",
    title="Pecunia: personal spending & investing",
    instructions=(
        "Read-only access to the user's own credit card spending (synced from Plaid) and investing: Webull trade history, "
        "holdings across linked brokers, and returns vs the S&P 500. Use invested/trades/monthly_invested/holdings/portfolio_stats "
        "for investing questions and query_trades (read-only SQL) only when they don't fit. "
        "Amounts are USD; positive = money spent, negative = refund. Card payments, transfers and income are excluded "
        "from spending totals. Months are 'YYYY-MM'. Call list_categories or list_cards for valid names and data_status "
        "to see how far back each card's history goes before comparing periods."
    ),
)

_cache: dict[str, tuple[float, dict]] = {}


def _load(name: str) -> dict:
    p = DATA / name
    if not p.exists():
        raise ToolError(f"{name} not found: connect a card on the Spending page (or run ./run.sh) first")
    mt = p.stat().st_mtime
    if name not in _cache or _cache[name][0] != mt:
        _cache[name] = (mt, json.loads(p.read_text()))
    return _cache[name][1]


def _sp() -> dict:
    return _load("spending.json")


def _spend_txns() -> list[dict]:
    return [t for t in _sp()["transactions"] if not t["excluded"] and not t["pending"]]


def _month(m: str | None) -> dict:
    months = _sp()["months"]
    if not months:
        raise ToolError("no spending months yet")
    if m is None:
        return months[-1]
    if not MONTH.match(m):
        raise ToolError("month must look like 2026-11")
    for x in months:
        if x["m"] == m:
            return x
    raise ToolError(f"no data for {m}; available {months[0]['m']} → {months[-1]['m']}")


def _category(name: str) -> str:
    cats = {c for m in _sp()["months"] for c in m["byCategory"]} | {t["category"] for t in _sp()["transactions"]}
    exact = next((c for c in cats if c.lower() == name.lower()), None)
    if exact:
        return exact
    near = [c for c in cats if name.lower() in c.lower()]
    if len(near) == 1:
        return near[0]
    raise ToolError(f"unknown category {name!r}; categories: {', '.join(sorted(cats))}")


r2 = lambda x: round(x, 2)


@server.tool(annotations=RO)
def data_status() -> dict:
    """Which cards are connected, when they last synced, and the date range of each card's history.
    Check this before comparing periods: some issuers share only ~90 days, so older months undercount."""
    sp = _sp()
    first, last, n = {}, {}, defaultdict(int)
    for t in sp["transactions"]:
        a = t["account"]
        first[a] = min(first.get(a, t["date"]), t["date"]); last[a] = max(last.get(a, t["date"]), t["date"]); n[a] += 1
    return {
        "built": sp["generated"],
        "logins": [{"institution": i["institution"], "last_sync": i["last_sync"], "status": i["status"]} for i in sp["items"]],
        "cards": [{"card": a, "transactions": n[a], "from": first[a], "to": last[a]} for a in sorted(n)],
        "months": [sp["months"][0]["m"], sp["months"][-1]["m"]] if sp["months"] else [],
    }


@server.tool(annotations=RO)
def list_cards() -> list[dict]:
    """Connected card accounts with institution, last 4 digits, current balance and credit limit."""
    return [{"institution": a["institution"], "name": a["name"], "mask": a["mask"], "card": f"{a['institution']} ··{a['mask']}",
             "balance": a["balance"], "limit": a["limit"]} for a in _sp()["accounts"]]


@server.tool(annotations=RO)
def list_categories(months: int = 12) -> list[dict]:
    """Spending categories with their total and monthly average over the last N months (default 12), largest first."""
    ms = _sp()["months"][-max(1, min(months, 60)):]
    tot: dict[str, float] = defaultdict(float)
    for m in ms:
        for c, v in m["byCategory"].items():
            tot[c] += v
    return [{"category": c, "total": r2(v), "per_month": r2(v / len(ms))} for c, v in sorted(tot.items(), key=lambda kv: -kv[1])]


@server.tool(annotations=RO)
def spending_summary(month: str | None = None) -> dict:
    """One month's spending: total, change vs the previous month and vs the 6 months before, every category
    (with change vs its own 6-month average) and the top merchants. Defaults to the latest month."""
    sp = _sp()
    cur = _month(month)
    i = sp["months"].index(cur)
    prev = sp["months"][i - 1] if i else None
    trailing = sp["months"][max(0, i - 6):i]
    avg = statistics.mean(m["total"] for m in trailing) if trailing else None
    cat_avg = lambda c: statistics.mean(m["byCategory"].get(c, 0) for m in trailing) if trailing else None
    return {
        "month": cur["m"], "total": cur["total"], "transactions": cur["n"], "refunds": cur["refunds"],
        "previous_month": prev and {"month": prev["m"], "total": prev["total"], "change": r2(cur["total"] - prev["total"])},
        "six_month_average": avg and {"average": r2(avg), "change": r2(cur["total"] - avg), "months": len(trailing)},
        "categories": [{"category": c, "amount": v, "share": r2(v / cur["total"]) if cur["total"] else None,
                        "vs_usual": None if cat_avg(c) is None else r2(v - cat_avg(c))} for c, v in cur["byCategory"].items()],
        "top_merchants": [{"merchant": k, "amount": v} for k, v in list(cur["topMerchants"].items())[:10]],
    }


@server.tool(annotations=RO)
def category_trend(category: str, months: int = 12) -> dict:
    """Monthly spending in one category over the last N months (default 12) with its average, the last 3 months vs
    the 3 before, and the highest and lowest months. Category names are matched case-insensitively."""
    c = _category(category)
    ms = _sp()["months"][-max(2, min(months, 60)):]
    series = [{"month": m["m"], "amount": r2(m["byCategory"].get(c, 0))} for m in ms]
    vals = [s["amount"] for s in series]
    l3, p3 = sum(vals[-3:]), sum(vals[-6:-3])
    return {"category": c, "series": series, "average": r2(statistics.mean(vals)),
            "last3_vs_prev3": None if not p3 else r2(l3 / p3 - 1),
            "highest": max(series, key=lambda s: s["amount"]), "lowest": min(series, key=lambda s: s["amount"])}


@server.tool(annotations=RO)
def top_merchants(start_month: str | None = None, end_month: str | None = None, category: str | None = None, n: int = 10) -> list[dict]:
    """Merchants ranked by total spend between two months (inclusive; default: all history), optionally within one category."""
    for m in (start_month, end_month):
        if m and not MONTH.match(m):
            raise ToolError("months must look like 2026-11")
    c = _category(category) if category else None
    tot, cnt = defaultdict(float), defaultdict(int)
    for t in _spend_txns():
        mo = t["date"][:7]
        if (start_month and mo < start_month) or (end_month and mo > end_month) or (c and t["category"] != c):
            continue
        tot[t["merchant"]] += t["amount"]; cnt[t["merchant"]] += 1
    rows = sorted(tot.items(), key=lambda kv: -kv[1])[:max(1, min(n, 50))]
    return [{"merchant": k, "total": r2(v), "transactions": cnt[k], "average": r2(v / cnt[k])} for k, v in rows]


@server.tool(annotations=RO)
def search_transactions(text: str | None = None, category: str | None = None, card: str | None = None,
                        start_date: str | None = None, end_date: str | None = None,
                        min_amount: float | None = None, max_amount: float | None = None,
                        include_payments_and_transfers: bool = False,
                        sort: Literal["newest", "oldest", "largest", "smallest"] = "newest", limit: int = 50) -> dict:
    """Find transactions. `text` matches merchant or description; `card` matches institution or last 4 digits
    (e.g. 'Amex' or '1009'); dates are YYYY-MM-DD (inclusive). Returns the matching count and sum plus up to
    `limit` rows (max 200)."""
    for d in (start_date, end_date):
        if d and not DAY.match(d):
            raise ToolError("dates must look like 2026-11-30")
    c = _category(category) if category else None
    q, k = (text or "").lower(), (card or "").lower().replace("american express", "amex")
    rows = []
    for t in _sp()["transactions"]:
        if t["excluded"] and not include_payments_and_transfers:
            continue
        if q and q not in f"{t['merchant']} {t['name']}".lower():
            continue
        if c and t["category"] != c:
            continue
        if k and k not in t["account"].lower().replace("american express", "amex"):
            continue
        if (start_date and t["date"] < start_date) or (end_date and t["date"] > end_date):
            continue
        if (min_amount is not None and t["amount"] < min_amount) or (max_amount is not None and t["amount"] > max_amount):
            continue
        rows.append(t)
    key = {"newest": lambda t: t["date"], "oldest": lambda t: t["date"], "largest": lambda t: t["amount"], "smallest": lambda t: t["amount"]}[sort]
    rows.sort(key=key, reverse=sort in ("newest", "largest"))
    lim = max(1, min(limit, 200))
    return {"count": len(rows), "total": r2(sum(t["amount"] for t in rows if not t["pending"])), "shown": min(lim, len(rows)),
            "transactions": [{"date": t["date"], "merchant": t["merchant"], "amount": t["amount"], "category": t["category"],
                              "card": t["account"], "pending": t["pending"]} for t in rows[:lim]]}


@server.tool(annotations=RO)
def subscriptions(include_ended: bool = False) -> dict:
    """Recurring charges found automatically (same merchant, steady interval and amount): price, yearly cost,
    and any price change in the last 6 months."""
    subs = [s for s in _sp()["subscriptions"] if include_ended or s["active"]]
    return {"active_per_year": r2(sum(s["perYear"] for s in subs if s["active"])),
            "subscriptions": [{k: s[k] for k in ("merchant", "account", "period", "amount", "perYear", "active", "first", "last", "category", "priceChange", "priceChangeDate")} for s in subs]}


@server.tool(annotations=RO)
def unusual_charges(month: str | None = None) -> list[dict]:
    """Charges far above the norm (3× what you usually pay that merchant or category, or a big first-time
    purchase), newest first; optionally only one month."""
    if month and not MONTH.match(month):
        raise ToolError("month must look like 2026-11")
    by_id = {t["id"]: t for t in _sp()["transactions"]}
    out = []
    for u in _sp()["unusual"]:
        t = by_id.get(u["id"])
        if t and (not month or t["date"].startswith(month)):
            out.append({"date": t["date"], "merchant": t["merchant"], "amount": t["amount"], "category": t["category"],
                        "card": t["account"], "times_typical": u["times"], "typical": u["typical"], "compared_with": u["basis"]})
    return sorted(out, key=lambda r: r["date"], reverse=True)


@server.tool(annotations=RO)
def cash_flow(months: int = 6) -> list[dict]:
    """Per month: card spending vs money invested (net buys in the brokerage account) for the last N months.
    Investing comes from the portfolio rebuild; months without card history show spending as null."""
    spend = {m["m"]: m["total"] for m in _sp()["months"]}
    try:
        inv = {m["m"]: m["buy"] - m["sell"] for m in _load("analysis.json")["monthly"]}
    except ToolError:  # no portfolio data: spending only
        inv = {}
    keys = sorted(set(spend) | set(inv))[-max(1, min(months, 60)):]
    return [{"month": k, "spent": spend.get(k), "invested_net": None if k not in inv else r2(inv[k]),
             "invested_share": None if not spend.get(k) or k not in inv else r2(inv[k] / (inv[k] + spend[k]))} for k in keys]


@server.tool(annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=False, idempotentHint=True, openWorldHint=False))
def add_category_rule(match: str, category: str, exclude_from_spending: bool = False) -> dict:
    """Recategorize: every transaction whose merchant or description contains `match` (case-insensitive) gets
    `category` from now on (or is excluded from spending, e.g. transfers). Saves to data/spending_rules.json and
    rebuilds the analysis. Prefer an existing category name from list_categories."""
    match, category = match.strip(), category.strip()
    if len(match) < 3 or not category:
        raise ToolError("match needs at least 3 characters and category can't be empty")
    path = DATA / "spending_rules.json"
    rules = json.loads(path.read_text()) if path.exists() else []
    rules = [r for r in rules if r["match"].lower() != match.lower()] + [{"match": match, "category": category, **({"exclude": True} if exclude_from_spending else {})}]
    path.write_text(json.dumps(rules, indent=1))
    r = subprocess.run([sys.executable, str(ROOT / "scripts" / "spending_analysis.py")], capture_output=True, text=True,
                       env={**os.environ, "PECUNIA_DATA": str(DATA)})
    if r.returncode:
        raise ToolError("rule saved but the rebuild failed: " + r.stderr[-400:])
    hits = [t for t in _sp()["transactions"] if match.lower() in f"{t['merchant']} {t['name']}".lower()]
    return {"rule": rules[-1], "rules_total": len(rules), "transactions_matched": len(hits),
            "examples": [{"date": t["date"], "merchant": t["merchant"], "amount": t["amount"]} for t in hits[:5]]}


# ---------------------------------------------------------------- portfolio (investing) tools
# Trades and per-symbol totals come from the Webull rebuild (data/analysis.json); holdings combine Webull
# (positions_snapshot.json) with any other brokers linked through SnapTrade (brokers_snapshot.json).

ALIASES = {"google": ["GOOGL", "GOOG"], "alphabet": ["GOOGL", "GOOG"], "facebook": ["META"], "berkshire": ["BRK.B", "BRK-B"]}


def _names() -> dict[str, str]:
    """Company names: config/instruments.json, then fund names from 401(k) entries ("contribution - VANG EXPLORER ADM"),
    whose symbols are Fidelity's internal plan codes."""
    p = ROOT / "config" / "instruments.json"
    out = {k: v.get("name", k) for k, v in json.loads(p.read_text()).items()} if p.exists() else {}
    try:
        for t in _load("broker_trades.json")["trades"]:
            m = re.match(r"(?i)^(?:contribution|transferOut|exchangeIn|exchangeOut)\s*-\s*(.+)$", t["description"])
            if t["symbol"] and t["symbol"] not in out and m:
                out[t["symbol"]] = m.group(1).strip().title() + " (401(k) fund)"
    except ToolError:
        pass
    return out


def _trades(account: str | None = None) -> list[dict]:
    """Every buy and sell: Webull (from the portfolio rebuild) plus other brokers (SnapTrade, synced daily into
    broker_trades.json). Dividend reinvestments, RSU vests, cash sweeps and deposits are not trades here."""
    rows = [{**t, "account": "Webull", "retirement": False} for t in _load("analysis.json")["trades"]]
    try:
        for t in _load("broker_trades.json")["trades"]:
            if t["kind"] in ("buy", "sell") and t["symbol"]:
                buy = t["kind"] == "buy"
                rows.append({"date": t["date"], "symbol": t["symbol"], "side": "BUY" if buy else "SELL", "qty": t["units"], "price": t["price"],
                             "flow": t["amount"] if buy else -t["amount"], "account": t["account"], "retirement": t["retirement"]})
    except ToolError:  # no other brokers linked
        pass
    if account:
        a = account.strip().lower()
        if a in ("retirement", "401k", "401(k)", "hsa", "ira"):
            rows = [r for r in rows if r["retirement"] and (a == "retirement" or a.replace("(", "").replace(")", "") in r["account"].lower().replace("(", "").replace(")", "").replace("health savings account", "hsa"))]
        elif a in ("brokerage", "taxable", "non-retirement"):
            rows = [r for r in rows if not r["retirement"]]
        else:
            rows = [r for r in rows if a in r["account"].lower()]
        if not rows:
            raise ToolError(f"no trades for account '{account}'. Accounts: " + ", ".join(sorted({r['account'] for r in _trades()})) + "; or 'retirement' / 'brokerage'")
    return rows


def _symbols(text: str) -> list[str]:
    """Tickers matching a ticker or company name ("google" -> GOOGL, GOOG). Raises with suggestions if none."""
    t = text.strip()
    if not t:
        raise ToolError("symbol can't be empty")
    traded = {x["symbol"] for x in _trades()}
    names = _names()
    up = t.upper().replace("-", ".")
    if up in traded:
        return [up]
    hits = [s for s in ALIASES.get(t.lower(), []) if s in traded]
    hits += sorted(s for s in traded if s not in hits and t.lower() in names.get(s, "").lower())
    if hits:
        return hits
    raise ToolError(f"no trades for '{text}'. Symbols traded: " + ", ".join(sorted(traded)))


def _window(start: str | None, end: str | None) -> tuple[str, str]:
    """start/end accept YYYY-MM or YYYY-MM-DD; a month end covers the whole month."""
    def norm(v: str | None, is_end: bool) -> str:
        if not v:
            return "9999-12-31" if is_end else "0000-01-01"
        v = v.strip()
        if MONTH.match(v) and 1 <= int(v[5:]) <= 12:
            import calendar
            return v + (f"-{calendar.monthrange(int(v[:4]), int(v[5:]))[1]:02d}" if is_end else "-01")
        if DAY.match(v):
            return v
        raise ToolError(f"dates must look like 2026-11 or 2026-11-14, got '{v}'")
    a, b = norm(start, False), norm(end if end else (start if start and MONTH.match(start.strip()) else None), True)
    if a > b:
        raise ToolError(f"start {a} is after end {b}")
    return a, b


def _summ(rows: list[dict]) -> dict:
    buys = [r for r in rows if r["side"] == "BUY"]
    sells = [r for r in rows if r["side"] == "SELL"]
    bought, sold = sum(r["flow"] for r in buys), -sum(r["flow"] for r in sells)
    qb = sum(r["qty"] for r in buys)
    return {"bought": r2(bought), "sold": r2(sold), "net_invested": r2(bought - sold), "buy_orders": len(buys), "sell_orders": len(sells),
            "shares_bought": round(qb, 5), "shares_sold": round(sum(r["qty"] for r in sells), 5),
            "avg_buy_price": r2(bought / qb) if qb else None,
            "first": min((r["date"] for r in rows), default=None), "last": max((r["date"] for r in rows), default=None)}


@server.tool(annotations=RO)
def invested(symbol: str | None = None, start: str | None = None, end: str | None = None, account: str | None = None) -> dict:
    """Money put into stocks over a period: dollars bought and sold, net invested, shares and average buy price.
    `symbol` is a ticker or company name ("GOOGL", "google", "apple"); omit it for every stock, broken down by symbol.
    `start`/`end` are YYYY-MM or YYYY-MM-DD (inclusive); start alone as a month means just that month; omit both for all time.
    `account` narrows to one account ("webull", "robinhood", "401k", "hsa") or "retirement" / "brokerage"; omit it for all accounts.
    Covers Webull and every broker linked through SnapTrade (Robinhood, Fidelity incl. 401(k)/HSA payroll purchases);
    reinvested dividends and RSU vests aren't counted as money invested. Results include a per-account breakdown."""
    a, b = _window(start, end)
    syms = _symbols(symbol) if symbol else None
    rows = [t for t in _trades(account) if a <= t["date"] <= b and (syms is None or t["symbol"] in syms)]
    out = {"period": {"from": a if a != "0000-01-01" else None, "to": b if b != "9999-12-31" else None}, "total": _summ(rows)}
    if syms:
        out["symbols"] = syms
    by: dict[str, list] = defaultdict(list)
    for t in rows:
        by[t["symbol"]].append(t)
    names = _names()
    acc: dict[str, list] = defaultdict(list)
    for t in rows:
        acc[t["account"]].append(t)
    out["by_account"] = sorted(({"account": k, "retirement": v[0]["retirement"], **{f: _summ(v)[f] for f in ("bought", "sold", "net_invested", "buy_orders", "last")}} for k, v in acc.items()), key=lambda r: -r["bought"])
    out["by_symbol"] = sorted(({"symbol": k, "name": names.get(k, k), **_summ(v)} for k, v in by.items()), key=lambda r: -r["bought"])[:40]
    return out


@server.tool(annotations=RO)
def trades(symbol: str | None = None, side: Literal["BUY", "SELL"] | None = None, start: str | None = None,
           end: str | None = None, limit: int = 50, account: str | None = None) -> dict:
    """Individual filled orders (newest first): date, account, symbol, side, shares, price and dollar amount.
    Same symbol/date/account rules as `invested`. Returns at most `limit` (max 200) plus the total count."""
    a, b = _window(start, end)
    syms = _symbols(symbol) if symbol else None
    rows = [t for t in _trades(account) if a <= t["date"] <= b and (syms is None or t["symbol"] in syms) and (side is None or t["side"] == side)]
    rows.sort(key=lambda t: t["date"], reverse=True)
    return {"count": len(rows), "shown": min(len(rows), max(1, min(limit, 200))),
            "trades": [{"date": t["date"], "account": t["account"], "symbol": t["symbol"], "side": t["side"], "shares": round(t["qty"], 5),
                        "price": r2(t["price"]), "amount": r2(abs(t["flow"]))} for t in rows[:max(1, min(limit, 200))]]}


@server.tool(annotations=RO)
def monthly_invested(months: int = 12, symbol: str | None = None, account: str | None = None) -> list[dict]:
    """Per month for the last N months (max 60): dollars bought, sold and net invested, and number of orders,
    across all accounts. With `symbol`, only that stock; `account` as in `invested`."""
    syms = _symbols(symbol) if symbol else None
    by: dict[str, list] = defaultdict(list)
    for t in _trades(account):
        if syms is None or t["symbol"] in syms:
            by[t["date"][:7]].append(t)
    keys = sorted(by)[-max(1, min(months, 60)):]
    return [{"month": k, **{f: _summ(by[k])[f] for f in ("bought", "sold", "net_invested", "buy_orders", "sell_orders")}} for k in keys]


@server.tool(annotations=RO)
def holdings(symbol: str | None = None) -> dict:
    """Current positions across all linked accounts: shares, average cost, last price, market value and unrealized
    gain, plus lifetime bought/sold/dividends for Webull holdings. `symbol` narrows to one stock (ticker or name)."""
    names = _names()
    rows = []
    snap = _load("positions_snapshot.json")
    f = snap["fields"]
    for sym, vals in snap["positions"].items():
        d = dict(zip(f, vals))
        rows.append({"account": "Webull", "symbol": sym, "name": names.get(sym, sym), "shares": round(d["qty"], 5),
                     "avg_cost": r2(d["avg_cost"]), "last": r2(d["last"]), "value": r2(d["market_value"]), "unrealized_gain": r2(d["unrealized_pnl"])})
    try:
        for acc in _load("brokers_snapshot.json")["accounts"]:
            for p in acc.get("positions", []):
                v = p["units"] * p["price"]
                label = acc["name"] if acc["name"].lower().startswith(acc["institution"].lower()) else f"{acc['institution']} {acc['name']}".strip()
                rows.append({"account": label, "symbol": p["symbol"], "name": names.get(p["symbol"], p.get("description") or p["symbol"]),
                             "shares": round(p["units"], 5), "avg_cost": r2(p["avgCost"]) if p.get("avgCost") else None, "last": r2(p["price"]), "value": r2(v),
                             "unrealized_gain": r2(v - p["units"] * p["avgCost"]) if p.get("avgCost") else None})
    except ToolError:
        pass
    if symbol:
        want = symbol.strip().upper().replace("-", ".")
        keys = set(ALIASES.get(symbol.strip().lower(), [])) | {want}
        rows = [r for r in rows if r["symbol"] in keys or symbol.strip().lower() in str(r["name"]).lower()]
        if not rows:
            raise ToolError(f"you don't hold '{symbol}' in any linked account")
    lifetime = {p["symbol"]: p for p in _load("analysis.json")["per_symbol"]}
    for r in rows:
        if r["account"] == "Webull" and r["symbol"] in lifetime:
            p = lifetime[r["symbol"]]
            r.update(lifetime_bought=r2(p["bought"]), lifetime_sold=r2(p["sold"]), dividends=r2(p["divs"]), first_bought=p["first"])
    rows.sort(key=lambda r: -(r["value"] or 0))
    total = sum(r["value"] or 0 for r in rows)
    for r in rows:
        r["pct_of_holdings"] = r2(100 * (r["value"] or 0) / total) if total else None
    return {"as_of": snap.get("as_of_time") or snap.get("as_of"), "holdings_value": r2(total), "count": len(rows), "positions": rows[:60]}


@server.tool(annotations=RO)
def portfolio_stats() -> dict:
    """Headline Webull figures: first/last trade, total bought and sold, net invested, dividends, current value,
    gain, and time-weighted / money-weighted returns vs the S&P 500 (SPY) and Nasdaq-100 (QQQ)."""
    s = _load("analysis.json")["stats"]
    keep = ("first_trade", "last_trade", "end", "n_trades", "n_buys", "n_sells", "total_bought", "total_sold", "net_invested",
            "dividends", "holdings_value", "actual_value", "gain_you", "gain_spy", "gain_qqq", "twr_you", "twr_spy", "twr_qqq",
            "twr_you_ann", "twr_spy_ann", "twr_qqq_ann", "irr_you", "irr_spy", "irr_qqq", "dd_you", "dd_spy", "dd_qqq")
    out = {k: (r2(s[k]) if isinstance(s.get(k), float) else s.get(k)) for k in keep if k in s}
    out["note"] = "twr/irr are fractions (0.25 = 25%); gain_spy/gain_qqq = what the same deposits on the same dates would have made in SPY/QQQ; dd = max drawdown"
    return out


@server.tool(annotations=RO)
def query_trades(sql: str) -> dict:
    """Escape hatch for questions the other tools can't answer: one read-only SQLite SELECT over
    trades(date TEXT 'YYYY-MM-DD', month TEXT 'YYYY-MM', account TEXT, retirement INT 0/1, symbol, name, side 'BUY'|'SELL', shares REAL, price REAL, amount REAL dollars)
    and holdings(account, symbol, name, shares, avg_cost, last, value, unrealized_gain).
    Example: SELECT symbol, SUM(amount) FROM trades WHERE side='BUY' AND month>='2026-01' GROUP BY symbol ORDER BY 2 DESC.
    Returns at most 200 rows. Prefer invested / trades / monthly_invested / holdings when they fit."""
    import sqlite3
    q = sql.strip().rstrip(";")
    if not re.match(r"(?is)^\s*(select|with)\b", q) or ";" in q:
        raise ToolError("only a single SELECT (or WITH … SELECT) statement is allowed")
    db = sqlite3.connect(":memory:")
    names = _names()
    db.execute("create table trades(date text, month text, account text, retirement int, symbol text, name text, side text, shares real, price real, amount real)")
    db.executemany("insert into trades values(?,?,?,?,?,?,?,?,?,?)",
                   [(t["date"], t["date"][:7], t["account"], int(t["retirement"]), t["symbol"], names.get(t["symbol"], t["symbol"]), t["side"], t["qty"], t["price"], abs(t["flow"])) for t in _trades()])
    db.execute("create table holdings(account text, symbol text, name text, shares real, avg_cost real, last real, value real, unrealized_gain real)")
    db.executemany("insert into holdings values(?,?,?,?,?,?,?,?)",
                   [(h["account"], h["symbol"], h["name"], h["shares"], h["avg_cost"], h["last"], h["value"], h["unrealized_gain"]) for h in holdings()["positions"]])
    db.commit()
    db.execute("pragma query_only = on")
    allowed = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION, sqlite3.SQLITE_RECURSIVE}
    db.set_authorizer(lambda op, *_: sqlite3.SQLITE_OK if op in allowed else sqlite3.SQLITE_DENY)
    steps = [0]
    def guard() -> int:  # abort runaway queries (~ a few seconds of work)
        steps[0] += 1
        return 1 if steps[0] > 2000 else 0
    db.set_progress_handler(guard, 10000)
    try:
        cur = db.execute(q)
        cols = [c[0] for c in cur.description or []]
        rows = cur.fetchmany(201)
    except sqlite3.Error as e:
        raise ToolError(f"SQL error: {e}. Tables: trades(date, month, account, retirement, symbol, name, side, shares, price, amount), holdings(account, symbol, name, shares, avg_cost, last, value, unrealized_gain)")
    finally:
        db.close()
    return {"columns": cols, "rows": [[round(v, 4) if isinstance(v, float) else v for v in r] for r in rows[:200]], "truncated": len(rows) > 200}


if __name__ == "__main__":
    server.run("stdio")
