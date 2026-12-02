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
        "Read-only access to the user's own credit card spending (synced from Plaid) and investing flows (Webull). "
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


if __name__ == "__main__":
    server.run("stdio")
