"""Price & timing signal for the Stock score page: is today's price a good entry, and at what prices it would be.

Six scored categories, each 0-100 (higher = better entry). The weights come from a backtest (Dec 2026) of 45 large
US stocks, weekly, 2018-2026: features vs each stock's next-60-trading-day return relative to SPY, fitted on
2018-2022 and checked on 2023-2026 (unseen). Out of sample the five bands ranked later returns in order (Strong buy
+6.6% vs SPY on average and beat it 56% of the time; Strong sell -0.7%, 41%). See docs in system-design/api.md.

  dip       45  how far below the 52-week high (0% → 0, 35%+ → 100)           strongest effect
  trend     20  regime vs the 200-day average: above & rising best, below & falling worst
  momentum  19  6-month return (-30% → 0, +40% → 100): strong trends tend to continue
  rsi        5  14-day RSI: oversold scores higher (70 → 0, 30 → 100); overbought was NOT a sell signal
  ceiling    5  0 when the price sits just under a falling 200-day average or a 3-touch resistance level
  floor      5  100 when it sits just above a 3-touch support level, 50 otherwise

What the backtest did NOT support: horizontal support/resistance and "touching the 200-day" add little on their own,
so they carry small weights; overbought / far above the 200-day kept outperforming (momentum), so they don't count as
sells. Caveat: the test universe is today's large caps (survivorship bias flatters dip-buying), so the page pairs this
with business quality and valuation.

Options (next monthly expiry: implied move, max pain, biggest put/call open interest) are shown as levels, not scored:
there's no free option-chain history to test them, and published evidence (strike pinning) is limited to expiry week.
"""
from __future__ import annotations

import datetime as dt
import json
import math
import urllib.parse

WEIGHTS = {"dip": 45, "trend": 20, "momentum": 19, "rsi": 5, "ceiling": 5, "floor": 5}
GRID = [round(-0.40 + 0.01 * k, 2) for k in range(81)]  # price moves scanned for the ladder: -40% … +40%
cl = lambda v, a=0.0, b=1.0: max(a, min(b, v))


def rsi(closes: list[float], n: int = 14) -> float:
    ag = al = None
    for k in range(max(1, len(closes) - 300), len(closes)):
        ch = closes[k] - closes[k - 1]
        up, dn = max(ch, 0.0), max(-ch, 0.0)
        if ag is None:
            ag, al = up, dn
        else:
            ag, al = (ag * (n - 1) + up) / n, (al * (n - 1) + dn) / n
    return 100.0 if not al else 100 - 100 / (1 + ag / al)


def levels(bars: list[dict], look: int = 250, w: int = 10, tol: float = 0.025) -> list[dict]:
    """Support/resistance: swing highs/lows (w bars each side) in the last `look` bars, clustered within tol."""
    i = len(bars) - 1
    pts = []
    for k in range(max(w, i - look), i - w + 1):
        if all(bars[k]["h"] >= bars[j]["h"] for j in range(k - w, k + w + 1)):
            pts.append((bars[k]["h"], bars[k]["d"]))
        if all(bars[k]["l"] <= bars[j]["l"] for j in range(k - w, k + w + 1)):
            pts.append((bars[k]["l"], bars[k]["d"]))
    pts.sort()
    out: list[dict] = []
    for p, d in pts:
        if out and p <= out[-1]["price"] * (1 + tol):
            L = out[-1]
            L["_ps"].append(p)
            L["price"] = sum(L["_ps"]) / len(L["_ps"])
            L["touches"] += 1
            L["last"] = max(L["last"], d)
        else:
            out.append({"price": p, "touches": 1, "last": d, "_ps": [p]})
    for L in out:
        L.pop("_ps")
        L["price"] = round(L["price"], 2)
    return out


def _parts(bars: list[dict], lv: list[dict], p: float, regime: dict) -> dict:
    """Category scores (0-1) at price p. Trend and momentum describe today's regime and stay fixed as p moves."""
    closes = [b["c"] for b in bars[:-1]] + [p]
    hi = max(max(b["h"] for b in bars[-252:-1]), p)
    sup = [L for L in lv if L["price"] < p and L["touches"] >= 3]
    res = [L for L in lv if L["price"] > p and L["touches"] >= 3]
    s1 = max(sup, key=lambda L: L["price"], default=None)
    r1 = min(res, key=lambda L: L["price"], default=None)
    d200 = p / regime["sma200"] - 1
    under_falling = -0.03 <= d200 < 0 and not regime["rising"]
    near_res = r1 is not None and r1["price"] / p - 1 < 0.03
    return {
        "dip": cl((1 - p / hi) / 0.35),
        "trend": regime["trend"],
        "momentum": regime["momentum"],
        "rsi": cl((70 - rsi(closes)) / 40),
        "ceiling": 0.0 if (under_falling or near_res) else 1.0,
        "floor": 1.0 if (s1 is not None and p / s1["price"] - 1 < 0.03) else 0.5,
    }


def _score(parts: dict) -> float:
    return 100 * sum(WEIGHTS[k] * parts[k] for k in WEIGHTS) / sum(WEIGHTS.values())


def technical(bars: list[dict], valuation_at=None) -> dict:
    """bars: daily {d,o,h,l,c,v}, oldest first (≥ 260). valuation_at(scale) → 1-5 rating at price×scale (or None)."""
    c = [b["c"] for b in bars]
    p = c[-1]
    sma200, sma50 = sum(c[-200:]) / 200, sum(c[-50:]) / 50
    sma200_then = sum(c[-220:-20]) / 200
    rising = sma200 > sma200_then
    above = p >= sma200
    trend = {(True, True): 1.0, (True, False): 0.6, (False, True): 0.5, (False, False): 0.2}[(above, rising)]
    ret6m = p / c[-127] - 1
    regime = {"sma200": sma200, "rising": rising, "trend": trend, "momentum": cl((ret6m + 0.30) / 0.70)}
    lv = levels(bars)
    hi52, lo52 = max(b["h"] for b in bars[-252:]), min(b["l"] for b in bars[-252:])
    parts = _parts(bars, lv, p, regime)
    r = rsi(c)
    sup = sorted([L for L in lv if L["price"] < p], key=lambda L: -L["price"])[:4]
    res = sorted([L for L in lv if L["price"] > p], key=lambda L: L["price"])[:4]
    reg = ("above" if above else "below") + " a " + ("rising" if rising else "falling") + " 200-day average"
    cats = [
        {"key": "dip", "name": "Dip depth", "weight": WEIGHTS["dip"], "score": round(100 * parts["dip"]),
         "reason": f"{(1 - p / hi52) * 100:.0f}% below the 52-week high (${hi52:,.2f}). Deeper dips have led to better 3-month returns."},
        {"key": "trend", "name": "Trend (200-day)", "weight": WEIGHTS["trend"], "score": round(100 * trend),
         "reason": f"{(p / sma200 - 1) * 100:+.1f}% vs the 200-day average (${sma200:,.2f}), {reg}."},
        {"key": "momentum", "name": "Momentum (6 months)", "weight": WEIGHTS["momentum"], "score": round(100 * regime["momentum"]),
         "reason": f"{ret6m * 100:+.0f}% over 6 months. Strong trends tended to keep going."},
        {"key": "rsi", "name": "RSI (14-day)", "weight": WEIGHTS["rsi"], "score": round(100 * parts["rsi"]),
         "reason": f"RSI {r:.0f}" + (": oversold." if r < 30 else ": overbought, which historically was not a sell signal on its own." if r > 70 else ".")},
        {"key": "ceiling", "name": "Overhead resistance", "weight": WEIGHTS["ceiling"], "score": round(100 * parts["ceiling"]),
         "reason": ("Just under a falling 200-day average: rallies there have tended to stall." if (-0.03 <= p / sma200 - 1 < 0 and not rising)
                    else f"Within 3% of resistance at ${res[0]['price']:,.2f} ({res[0]['touches']} touches)." if parts["ceiling"] == 0 and res
                    else "No strong resistance just overhead.")},
        {"key": "floor", "name": "Support below", "weight": WEIGHTS["floor"], "score": round(100 * parts["floor"]),
         "reason": (f"Sitting just above support at ${sup[0]['price']:,.2f} ({sup[0]['touches']} touches)." if parts["floor"] == 1 and sup
                    else f"Nearest support ${sup[0]['price']:,.2f} ({(p / sup[0]['price'] - 1) * 100:.0f}% below)." if sup else "No support level in the last year.")},
    ]
    grid = []
    for m in GRID:
        q = p * (1 + m)
        pq = _parts(bars, lv, q, regime)
        grid.append({"move": m, "price": round(q, 2), "tech": round(_score(pq), 1), "val": valuation_at(1 + m) if valuation_at else None,
                     "parts": {k: round(pq[k], 3) for k in ("dip", "rsi", "ceiling", "floor")}})
    return {
        "price": round(p, 2), "date": bars[-1]["d"], "score": round(_score(parts), 1), "weights": WEIGHTS, "categories": cats,
        "regime": {"trend": trend, "momentum": round(regime["momentum"], 3)},  # fixed as the price moves; the grid carries the rest
        "levels": {"sma50": round(sma50, 2), "sma200": round(sma200, 2), "sma200Rising": rising, "high52": round(hi52, 2), "low52": round(lo52, 2),
                   "rsi": round(r, 1), "support": sup, "resistance": res},
        "grid": grid,
    }


def options(opener, crumb: str, ticker: str, price: float) -> dict:
    """Next monthly expiry (3rd Friday): implied move, max pain, biggest put/call open-interest strikes. Best effort."""
    base = f"https://query2.finance.yahoo.com/v7/finance/options/{urllib.parse.quote(ticker.replace('.', '-'))}?crumb={urllib.parse.quote(crumb)}"
    j = json.load(opener.open(base, timeout=15))["optionChain"]["result"][0]
    today = dt.date.today()
    monthly = None
    for e in j.get("expirationDates", []):
        d = dt.datetime.fromtimestamp(e, dt.timezone.utc).date()
        if d.weekday() == 4 and 15 <= d.day <= 21 and (d - today).days >= 2:
            monthly = (e, d)
            break
    if not monthly:
        return {"error": "no monthly expiry found"}
    o = json.load(opener.open(base + f"&date={monthly[0]}", timeout=15))["optionChain"]["result"][0]["options"][0]
    calls, puts = o.get("calls", []), o.get("puts", [])
    strikes = sorted({x["strike"] for x in calls + puts})
    oi_c = {x["strike"]: x.get("openInterest") or 0 for x in calls}
    oi_p = {x["strike"]: x.get("openInterest") or 0 for x in puts}
    pain = min(strikes, key=lambda k: sum(max(0, k - s) * n for s, n in oi_c.items()) + sum(max(0, s - k) * n for s, n in oi_p.items())) if strikes else None
    # expected move ≈ the at-the-money straddle's price (last trades; Yahoo's own IV field is unreliable off-hours)
    days = (monthly[1] - today).days
    k = min(set(oi_c) & set(oi_p), key=lambda s: abs(s - price), default=None)
    last = lambda xs: next((x.get("lastPrice") for x in xs if x["strike"] == k), None)
    straddle = (last(calls) or 0) + (last(puts) or 0) if k is not None else 0
    move = straddle if straddle > 0 else None
    iv = move / price / math.sqrt(days / 365) / 0.8 if move and days > 0 else None  # straddle ≈ 0.8·σ·√t·price
    put_wall = max((s for s in oi_p if s < price), key=lambda s: oi_p[s], default=None)
    call_wall = max((s for s in oi_c if s > price), key=lambda s: oi_c[s], default=None)
    return {"expiry": monthly[1].isoformat(), "days": days, "iv": round(iv, 4) if iv else None,
            "expectedMove": round(move, 2) if move else None, "maxPain": pain,
            "putWall": put_wall, "putWallOI": oi_p.get(put_wall), "callWall": call_wall, "callWallOI": oi_c.get(call_wall),
            "putCallOI": round(sum(oi_p.values()) / sum(oi_c.values()), 2) if sum(oi_c.values()) else None}
