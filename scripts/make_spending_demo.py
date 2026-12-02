"""Generate a synthetic data/spending.db (fake cards, fake merchants) for tests and the public demo.

Usage: PECUNIA_DATA=build/demo-data uv run python scripts/make_spending_demo.py [--months 18] [--seed 7]
Nothing here comes from a real account.
"""
from __future__ import annotations

import json
import os
import random
import sqlite3
import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("PECUNIA_DATA", ROOT / "data"))
sys.path.insert(0, str(Path(__file__).parent))
from fetch_transactions import SCHEMA  # noqa: E402

if DATA.resolve() == (ROOT / "data").resolve() and "--force" not in sys.argv:
    raise SystemExit("refusing to overwrite your real data/: set PECUNIA_DATA (e.g. build/demo-data) or pass --force")

CARDS = [("demo-amex", "American Express", "1005"), ("demo-c1", "Capital One", "4417"), ("demo-citi", "Citi", "8820")]
# (merchant, plaid detailed category, typical amount, per-month frequency, card index)
SPEND = [
    ("Whole Foods", "FOOD_AND_DRINK_GROCERIES", 85, 3, 0), ("Trader Joe's", "FOOD_AND_DRINK_GROCERIES", 55, 2, 1),
    ("Costco", "GENERAL_MERCHANDISE_SUPERSTORES", 160, 1, 2), ("Chipotle", "FOOD_AND_DRINK_FAST_FOOD", 14, 3, 0),
    ("Blue Bottle Coffee", "FOOD_AND_DRINK_COFFEE", 6.5, 6, 0), ("DoorDash", "FOOD_AND_DRINK_RESTAURANT", 38, 2, 1),
    ("Nopa", "FOOD_AND_DRINK_RESTAURANT", 95, 0.7, 0), ("Shell", "TRANSPORTATION_GAS", 52, 2, 2),
    ("Uber", "TRANSPORTATION_TAXIS_AND_RIDE_SHARES", 24, 2, 1), ("Amazon", "GENERAL_MERCHANDISE_ONLINE_MARKETPLACES", 42, 4, 1),
    ("Target", "GENERAL_MERCHANDISE_SUPERSTORES", 65, 1, 2), ("Uniqlo", "GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES", 80, 0.4, 0),
    ("CVS", "MEDICAL_PHARMACIES_AND_SUPPLEMENTS", 22, 1, 2), ("AMC Theatres", "ENTERTAINMENT_TV_AND_MOVIES", 32, 0.5, 0),
    ("Home Depot", "HOME_IMPROVEMENT_HARDWARE", 70, 0.5, 2), ("Delta", "TRAVEL_FLIGHTS", 420, 0.15, 0),
    ("Marriott", "TRAVEL_LODGING", 380, 0.12, 0),
]
SUBS = [("Netflix", "ENTERTAINMENT_TV_AND_MOVIES", [15.49, 17.99], 0, 8), ("Spotify", "ENTERTAINMENT_MUSIC_AND_AUDIO", [11.99], 1, 3),
        ("Equinox", "PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS", [185.0], 2, 1), ("Verizon", "RENT_AND_UTILITIES_TELEPHONE", [70.0], 2, 20),
        ("iCloud", "GENERAL_SERVICES_OTHER_GENERAL_SERVICES", [2.99], 0, 14), ("NYTimes", "GENERAL_SERVICES_OTHER_GENERAL_SERVICES", [4.0], 1, 2)]

PRIMARIES = ["FOOD_AND_DRINK", "GENERAL_MERCHANDISE", "GENERAL_SERVICES", "TRANSPORTATION", "TRAVEL", "ENTERTAINMENT",
             "RENT_AND_UTILITIES", "PERSONAL_CARE", "MEDICAL", "HOME_IMPROVEMENT", "LOAN_PAYMENTS", "TRANSFER_IN", "TRANSFER_OUT"]


def main() -> int:
    months = int(sys.argv[sys.argv.index("--months") + 1]) if "--months" in sys.argv else 18
    rnd = random.Random(int(sys.argv[sys.argv.index("--seed") + 1]) if "--seed" in sys.argv else 7)
    DATA.mkdir(parents=True, exist_ok=True)
    db_path = DATA / "spending.db"
    db_path.unlink(missing_ok=True)
    db = sqlite3.connect(db_path)
    db.executescript(SCHEMA)
    today = date.today()
    start = date(today.year, today.month, 1) - timedelta(days=30 * (months - 1))
    rows, n = [], 0

    def add(d: date, merchant: str, detailed: str, amt: float, card: int, pending=False):
        nonlocal n
        n += 1
        primary = next(p for p in PRIMARIES if detailed.startswith(p))
        iid, _, _ = CARDS[card]
        rows.append((f"demo-{n}", iid, iid + "-acct", d.isoformat(), d.isoformat(), merchant.upper(), merchant, round(amt, 2), "USD",
                     int(pending), None, primary, detailed, "HIGH", "in store", None, None, "{}"))

    d = start
    while d <= today:
        seasonal = 1.25 if d.month in (11, 12) else 1.0
        for m, cat, amt, freq, card in SPEND:
            if rnd.random() < freq * seasonal / 30:
                add(d, m, cat, max(2, rnd.gauss(amt, amt * 0.25)), card, pending=(today - d).days < 2)
        for m, cat, prices, card, dom in SUBS:
            if d.day == dom:
                price = prices[-1] if len(prices) > 1 and d >= today - timedelta(days=75) else prices[0]
                if not (m == "Equinox" and d > today - timedelta(days=100)):  # cancelled gym: an "ended" subscription
                    add(d, m, cat, price, card)
        if d.day == 25:
            for i in range(3):
                add(d, "Payment Thank You", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT", -rnd.uniform(400, 1200), i)
        if rnd.random() < 0.01:
            add(d, "Amazon", "GENERAL_MERCHANDISE_ONLINE_MARKETPLACES", -rnd.uniform(15, 60), 1)  # refund
        d += timedelta(days=1)
    add(today - timedelta(days=9), "Best Buy", "GENERAL_MERCHANDISE_ELECTRONICS", 1299.99, 1)  # an unusual one-off

    with db:
        db.executemany("insert into transactions values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", rows)
        for iid, inst, mask in CARDS:
            db.execute("insert into items values (?,?,?,?,?)", (iid, inst, "demo", today.isoformat() + "T08:00:00+00:00", "COMPLETE"))
            db.execute("insert into accounts values (?,?,?,?,?,?,?,?,?,?)", (iid + "-acct", iid, inst, f"{inst} card", None, mask, "credit", "credit card", None, None))
    (DATA / "plaid").mkdir(exist_ok=True)
    print(f"{len(rows)} synthetic transactions over {months} months → {db_path}")
    print(json.dumps({"cards": [c[1] for c in CARDS]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
