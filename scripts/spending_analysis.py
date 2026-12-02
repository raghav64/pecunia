"""Categorize card transactions and summarize spending → data/spending.json (read by the Spending page).

Category = first match of: your rules (data/spending_rules.json) → Plaid detailed category → Plaid primary.
Plaid amounts are positive for money out (purchases) and negative for money in (refunds, card payments).
Card payments and transfers are excluded from spending; refunds net against their category.

Rules file example (case-insensitive substring of merchant or description):
  [{"match": "COSTCO GAS", "category": "Gas"}, {"match": "VENMO", "category": "Transfers", "exclude": true}]
"""
from __future__ import annotations

import json
import sqlite3
import statistics
import sys
from collections import defaultdict
from datetime import date, datetime, timezone

from plaid_api import DATA

DB = DATA / "spending.db"
OUT = DATA / "spending.json"
RULES = DATA / "spending_rules.json"

# Plaid personal_finance_category → friendlier buckets
DETAILED = {
    "FOOD_AND_DRINK_GROCERIES": "Groceries",
    "FOOD_AND_DRINK_COFFEE": "Coffee",
    "TRANSPORTATION_GAS": "Gas",
    "TRANSPORTATION_TAXIS_AND_RIDE_SHARES": "Rideshare",
    "TRANSPORTATION_PUBLIC_TRANSIT": "Transit",
    "TRANSPORTATION_PARKING": "Parking & tolls",
    "TRANSPORTATION_TOLLS": "Parking & tolls",
    "GENERAL_MERCHANDISE_ONLINE_MARKETPLACES": "Online shopping",
    "GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES": "Clothing",
    "GENERAL_MERCHANDISE_ELECTRONICS": "Electronics",
    "GENERAL_MERCHANDISE_SUPERSTORES": "Superstores",
    "ENTERTAINMENT_TV_AND_MOVIES": "Streaming & movies",
    "ENTERTAINMENT_MUSIC_AND_AUDIO": "Streaming & movies",
    "RENT_AND_UTILITIES_INTERNET_AND_CABLE": "Internet & phone",
    "RENT_AND_UTILITIES_TELEPHONE": "Internet & phone",
    "GENERAL_SERVICES_INSURANCE": "Insurance",
    "MEDICAL_PHARMACIES_AND_SUPPLEMENTS": "Health",
    "PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS": "Fitness",
}
PRIMARY = {
    "FOOD_AND_DRINK": "Dining", "GENERAL_MERCHANDISE": "Shopping", "TRANSPORTATION": "Transportation",
    "TRAVEL": "Travel", "ENTERTAINMENT": "Entertainment", "RENT_AND_UTILITIES": "Bills & utilities",
    "PERSONAL_CARE": "Personal care", "MEDICAL": "Health", "GENERAL_SERVICES": "Services",
    "HOME_IMPROVEMENT": "Home", "GOVERNMENT_AND_NON_PROFIT": "Taxes & donations", "BANK_FEES": "Fees & interest",
    "LOAN_PAYMENTS": "Card payments", "TRANSFER_IN": "Transfers", "TRANSFER_OUT": "Transfers", "INCOME": "Income",
}
EXCLUDED = {"Card payments", "Transfers", "Income"}  # not spending


def categorize(t: dict, rules: list[dict]) -> tuple[str, bool]:
    text = f"{t['merchant_name'] or ''} {t['name'] or ''}".lower()
    for r in rules:
        if r["match"].lower() in text:
            return r["category"], bool(r.get("exclude"))
    cat = DETAILED.get(t["pfc_detailed"] or "") or PRIMARY.get(t["pfc_primary"] or "", "Other")
    return cat, cat in EXCLUDED


def subscriptions(txns: list[dict], today: date) -> list[dict]:
    """Merchants charged at a steady interval (weekly/monthly/yearly) for roughly the same amount."""
    by = defaultdict(list)
    for t in txns:
        if t["amount"] > 0 and not t["excluded"]:
            by[(t["merchant"], t["account"])].append(t)
    out = []
    for (m, acct), ts in by.items():
        if len(ts) < 3:
            continue
        ts.sort(key=lambda t: t["date"])
        ds = [date.fromisoformat(t["date"]) for t in ts]
        gaps = [(b - a).days for a, b in zip(ds, ds[1:])]
        g = statistics.median(gaps)
        period = next((name for name, lo, hi in (("weekly", 6, 8), ("monthly", 26, 35), ("yearly", 350, 380)) if lo <= g <= hi), None)
        amts = [t["amount"] for t in ts[-6:]]
        med = statistics.median(amts)
        if not period or any(abs(a - med) > max(2, 0.2 * med) for a in amts):
            continue
        active = (today - ds[-1]).days <= g * 1.6
        # most recent price change in the last 6 months (e.g. Netflix 15.49 → 17.99)
        change = next(((b["amount"] - a["amount"], b["date"]) for a, b in reversed(list(zip(ts, ts[1:])))
                       if abs(b["amount"] - a["amount"]) >= 0.5), (0.0, None))
        if change[1] and (today - date.fromisoformat(change[1])).days > 183:
            change = (0.0, None)
        per_year = med * {"weekly": 52, "monthly": 12, "yearly": 1}[period]
        out.append({"merchant": m, "account": acct, "period": period, "amount": round(ts[-1]["amount"], 2),
                    "perYear": round(per_year, 2), "count": len(ts), "first": ts[0]["date"], "last": ts[-1]["date"],
                    "active": active, "category": ts[-1]["category"], "logo": ts[-1]["logo"],
                    "priceChange": round(change[0], 2), "priceChangeDate": change[1]})
    return sorted(out, key=lambda s: (not s["active"], -s["perYear"]))


def unusual(txns: list[dict]) -> list[dict]:
    """Charges far above the norm: vs that merchant if you shop there often, else vs the category, else vs all purchases."""
    buys = [t for t in txns if t["amount"] > 0 and not t["excluded"]]
    by_m, by_c = defaultdict(list), defaultdict(list)
    for t in buys:
        by_m[t["merchant"]].append(t["amount"]); by_c[t["category"]].append(t["amount"])
    overall = statistics.median([t["amount"] for t in buys]) if buys else 0
    out = []
    for t in buys:
        if t["amount"] < 50:
            continue
        hist, cat = by_m[t["merchant"]], by_c[t["category"]]
        if len(hist) >= 3:
            base, basis, k = statistics.median(hist), "usual", 3
        elif len(cat) >= 5:
            base, basis, k = statistics.median(cat), "category", 3
        elif len(hist) == 1:  # a first-time merchant in a rarely used category
            base, basis, k = overall, "overall", 8
        else:
            continue
        if base and t["amount"] > k * base and (basis != "overall" or t["amount"] >= 250):
            out.append({"id": t["id"], "times": round(t["amount"] / base, 1), "basis": basis, "typical": round(base, 2)})
    return out


def main() -> int:
    if not DB.exists():
        print("No transactions yet (data/spending.db missing): connect a card first.")
        return 0
    db = sqlite3.connect(DB)
    db.row_factory = sqlite3.Row
    rules = json.loads(RULES.read_text()) if RULES.exists() else []
    accts = {r["account_id"]: dict(r) for r in db.execute("select * from accounts")}
    items = [dict(r) for r in db.execute("select item_id, institution, last_sync, status from items")]

    txns = []
    for r in db.execute("select * from transactions order by date desc, transaction_id"):
        r = dict(r)
        cat, excl = categorize(r, rules)
        a = accts.get(r["account_id"], {})
        txns.append({"id": r["transaction_id"], "date": r["date"], "name": r["name"],
                     "merchant": r["merchant_name"] or r["name"], "amount": round(r["amount"], 2),
                     "category": cat, "excluded": excl, "pending": bool(r["pending"]),
                     "account": f"{a.get('institution') or '?'} ··{a.get('mask') or ''}".strip(),
                     "plaid": r["pfc_detailed"], "logo": r["logo_url"], "channel": r["channel"]})

    posted = [t for t in txns if not t["pending"]]
    monthly: dict[str, dict] = defaultdict(lambda: {"total": 0.0, "refunds": 0.0, "n": 0, "byCategory": defaultdict(float), "byMerchant": defaultdict(float)})
    for t in posted:
        if t["excluded"]:
            continue
        m = monthly[t["date"][:7]]
        m["total"] += t["amount"]; m["n"] += 1
        m["byCategory"][t["category"]] += t["amount"]
        m["byMerchant"][t["merchant"]] += t["amount"]
        if t["amount"] < 0:
            m["refunds"] += -t["amount"]
    months = sorted(monthly)
    rnd = lambda d: {k: round(v, 2) for k, v in sorted(d.items(), key=lambda kv: -kv[1])}
    out = {
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "items": items,
        "accounts": [{"id": k, "institution": a["institution"], "name": a["name"], "mask": a["mask"], "type": a["type"],
                      "subtype": a["subtype"], "balance": a["balance_current"], "limit": a["balance_limit"]} for k, a in accts.items()],
        "months": [{"m": k, "total": round(monthly[k]["total"], 2), "refunds": round(monthly[k]["refunds"], 2), "n": monthly[k]["n"],
                    "byCategory": rnd(monthly[k]["byCategory"]),
                    "topMerchants": dict(list(rnd(monthly[k]["byMerchant"]).items())[:15])} for k in months],
        "subscriptions": subscriptions(posted, date.today()),
        "unusual": unusual(posted),
        "transactions": txns,
        "rules": len(rules),
    }
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    print(f"{len(txns)} transactions, {len(months)} months, {len(out['subscriptions'])} subscriptions → {OUT.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
