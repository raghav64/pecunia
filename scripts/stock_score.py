"""Score any US-listed stock on the "theme + quality + fair price" framework → data/stock/<TICKER>.json

Fundamentals come from SEC XBRL company facts (official filings); prices from Yahoo's chart API. This script
rates the six measurable categories 1–5 with a reason each; Theme and Moat are rated separately by the
server (Gemini) because they need judgment. Weights are applied in the app so you can change them.

Not investment advice: it's a consistent screen over public data, with every number shown next to its score.

Usage: uv run python scripts/stock_score.py OUST [--refresh]
"""
from __future__ import annotations

import gzip
import json
import math
import os
import re
import statistics
import sys
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import stock_signal  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("PECUNIA_DATA", ROOT / "data"))
OUT = DATA / "stock"
RAW = OUT / "raw"
# SEC asks automated clients to identify themselves; set SEC_USER_AGENT in .env to add your own contact.
SEC_UA = os.environ.get("SEC_USER_AGENT", "Pecunia stock screener (personal, non-commercial)")
BROWSER_UA = "Mozilla/5.0"  # what the rest of the app sends; a full browser UA string gets HTTP 429 from Yahoo
MAX_AGE = 24 * 3600
SCHEMA = 2  # bump when the output gains fields; older cached results are rebuilt (2: price & timing signal)

CONCEPTS = {
    "revenue": ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "RevenueFromContractWithCustomerIncludingAssessedTax",
                "SalesRevenueNet", "SalesRevenueGoodsNet"],
    "gross_profit": ["GrossProfit"],
    "cogs": ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"],
    "op_income": ["OperatingIncomeLoss"],
    "net_income": ["NetIncomeLoss", "ProfitLoss"],
    "ocf": ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
    "da": ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet", "Depreciation"],
}


# ---------------------------------------------------------------- fetching
def get(url: str, ua: str, timeout=30) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": ua, "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        body = r.read()
        return gzip.decompress(body) if r.headers.get("Content-Encoding") == "gzip" else body


def cached(path: Path, fetch, max_age=MAX_AGE):
    if path.exists() and time.time() - path.stat().st_mtime < max_age:
        return json.loads(path.read_text())
    val = fetch()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(val))
    return val


def find_cik(ticker: str) -> tuple[str, str]:
    """Ticker → (CIK, company name) via SEC's full-text search index (share classes like BRK.B match the base symbol)."""
    t = ticker.upper()
    variants = {t, t.replace(".", "-"), t.replace("-", ".")}
    for q in dict.fromkeys([t, re.split(r"[.\-]", t)[0]]):
        j = json.loads(get(f"https://efts.sec.gov/LATEST/search-index?keysTyped={urllib.parse.quote(q)}", SEC_UA))
        for h in j.get("hits", {}).get("hits", []):
            tickers = {x.strip().upper() for x in (h["_source"].get("tickers") or "").split(",")}
            if tickers & variants or (q != t and q in tickers):
                return h["_id"], re.sub(r"\s*\([^)]*\)\s*$", "", h["_source"].get("entity") or t)
    raise SystemExit(f"{ticker}: not found in SEC filings (only US-listed companies that file 10-K/10-Q are supported)")


def yahoo_bars(ticker: str) -> list[dict]:
    """5 years of daily bars {d, o, h, l, c, v} (split-adjusted), oldest first."""
    sym = ticker.replace(".", "-")
    j = json.loads(get(f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(sym)}?range=5y&interval=1d", BROWSER_UA))
    r = j["chart"]["result"][0]
    q = r["indicators"]["quote"][0]
    return [{"d": datetime.fromtimestamp(ts, timezone.utc).date().isoformat(), "o": o, "h": h, "l": l, "c": c, "v": v}
            for ts, o, h, l, c, v in zip(r["timestamp"], q["open"], q["high"], q["low"], q["close"], q["volume"]) if c and h and l]


def yahoo_session():
    """Cookie + crumb for Yahoo's unofficial quote/option endpoints."""
    import http.cookiejar
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    op.addheaders = [("User-Agent", BROWSER_UA)]
    try:
        op.open("https://fc.yahoo.com", timeout=10)
    except Exception:
        pass  # sets the cookie even on a 404
    return op, op.open("https://query1.finance.yahoo.com/v1/test/getcrumb", timeout=10).read().decode()


def yahoo_options(ticker: str, price: float) -> dict:
    try:
        op, crumb = yahoo_session()
        return stock_signal.options(op, crumb, ticker, price)
    except Exception as e:
        return {"error": f"{type(e).__name__}: {getattr(e, 'code', '') or e}"[:120]}


def yahoo_estimates(ticker: str) -> dict:
    """Forward P/E etc. from Yahoo's quoteSummary (unofficial; often rate-limited). Best effort: {} on failure."""
    try:
        op, crumb = yahoo_session()
        u = (f"https://query2.finance.yahoo.com/v10/finance/quoteSummary/{ticker.replace('.', '-')}"
             f"?modules=summaryDetail,defaultKeyStatistics,assetProfile&crumb={urllib.parse.quote(crumb)}")
        j = json.load(op.open(u, timeout=10))["quoteSummary"]["result"][0]
        raw = lambda m, k: (j.get(m, {}).get(k) or {}).get("raw") if isinstance(j.get(m, {}).get(k), dict) else None
        return {"forward_pe": raw("summaryDetail", "forwardPE"), "forward_eps": raw("defaultKeyStatistics", "forwardEps"),
                "market_cap": raw("summaryDetail", "marketCap"),
                "sector": j.get("assetProfile", {}).get("sector"), "industry": j.get("assetProfile", {}).get("industry"),
                "summary": (j.get("assetProfile", {}).get("longBusinessSummary") or "")[:1500]}
    except Exception as e:
        return {"error": f"{type(e).__name__}: {getattr(e, 'code', '') or e}"[:120]}


# ---------------------------------------------------------------- XBRL → quarterly series
def days(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def raw_facts(facts: dict, concept: str, unit="USD", ns="us-gaap") -> list[dict]:
    items = facts.get(ns, {}).get(concept, {}).get("units", {}).get(unit, [])
    return [f for f in items if f.get("form", "").startswith(("10-K", "10-Q"))]


QMIN, QMAX = 75, 120  # a quarter: 12–16 weeks (e.g. Costco reports 12/12/12/16-week quarters)


def quarterly(facts: dict, names: list[str]) -> list[dict]:
    """Quarterly values merged across concepts (earlier concepts win), deriving quarters from year-to-date figures."""
    merged: dict[str, dict] = {}
    for name in names:
        dur = {}
        for f in raw_facts(facts, name):
            if "start" not in f:
                continue
            k = (f["start"], f["end"])
            if k not in dur or f["filed"] > dur[k]["filed"]:
                dur[k] = f
        q = {}
        for (s, e), f in dur.items():  # direct ~3-month facts
            if QMIN <= days(s, e) <= QMAX:
                q[e] = {"start": s, "end": e, "val": f["val"]}
        by_start: dict[str, list] = {}
        for (s, e), f in dur.items():
            by_start.setdefault(s, []).append((e, f["val"]))
        for s, rows in by_start.items():  # YTD differences: 6M−3M, 9M−6M, FY−9M
            rows.sort()
            for (e1, v1), (e2, v2) in zip(rows, rows[1:]):
                if QMIN <= days(e1, e2) <= QMAX and e2 not in q:
                    q[e2] = {"start": (date.fromisoformat(e1) + timedelta(days=1)).isoformat(), "end": e2, "val": v2 - v1}
        for e, row in q.items():
            if not any(abs(days(e, x)) <= 10 for x in merged):
                merged[e] = row
    return [merged[k] for k in sorted(merged)]


def ttm_series(qs: list[dict]) -> list[tuple[str, float]]:
    out = []
    for i in range(3, len(qs)):
        w = qs[i - 3:i + 1]
        if all(days(a["end"], b["start"]) <= 10 for a, b in zip(w, w[1:])):
            out.append((qs[i]["end"], sum(x["val"] for x in w)))
    return out


def instants(facts: dict, names: list[str], unit="USD", ns="us-gaap") -> list[tuple[str, float]]:
    best: dict[str, dict] = {}
    for name in names:
        for f in raw_facts(facts, name, unit, ns):
            if "start" in f:
                continue
            if f["end"] not in best or f["filed"] > best[f["end"]]["filed"]:
                best[f["end"]] = f
        if best:
            break
    return sorted((e, f["val"]) for e, f in best.items())


def split_adjust(series: list[tuple[str, float]]) -> tuple[list[tuple[str, float]], list[str]]:
    """Restate share counts before stock splits (a jump close to 3:2, 2:1, 3:1, 4:1, 10:1…, or the reverse) so they
    compare with today's count and with Yahoo's split-adjusted prices. Returns the series and the splits found."""
    out = list(series)
    found = []
    for i in range(len(out) - 1, 0, -1):
        (d0, a), (d1, b) = out[i - 1], out[i]
        if a <= 0 or days(d0, d1) > 200:
            continue
        r = b / a
        for k in (1.5, 2, 3, 4, 5, 7, 8, 10, 15, 20, 1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 10, 1 / 20):
            if abs(r / k - 1) < 0.04:
                out[:i] = [(d, v * k) for d, v in out[:i]]
                found.append(f"{d1}: {k:g}:1" if k >= 1 else f"{d1}: 1:{1 / k:g} reverse")
                break
    return out, found


def at(series: list[tuple[str, float]], when: str, tol=45):
    """Value of a dated series nearest to `when` (within tol days)."""
    best = min(series, key=lambda p: abs(days(p[0], when)), default=None)
    return best[1] if best and abs(days(best[0], when)) <= tol else None


def ago(d: str, years: float) -> str:
    return (date.fromisoformat(d) - timedelta(days=round(365.25 * years))).isoformat()


# ---------------------------------------------------------------- scoring helpers
def band(x, cuts, scores=(5, 4, 3, 2, 1)):
    """First score whose cut x meets (cuts descending)."""
    for c, s in zip(cuts, scores):
        if x >= c:
            return s
    return scores[-1]


clamp = lambda s: max(1, min(5, s))
pct = lambda x: None if x is None else f"{x * 100:+.0f}%"
pctp = lambda x: None if x is None else f"{x * 100:.0f}%"
usd = lambda x: None if x is None else (f"${x / 1e9:.2f}B" if abs(x) >= 1e9 else f"${x / 1e6:.0f}M")


def score(ticker: str) -> dict:
    cik, name = find_cik(ticker)
    facts = cached(RAW / f"{cik}.json", lambda: json.loads(get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{int(cik):010d}.json", SEC_UA)))["facts"]
    bars = cached(RAW / f"{ticker}.bars.json", lambda: yahoo_bars(ticker), 6 * 3600)
    est = cached(RAW / f"{ticker}.est.json", lambda: yahoo_estimates(ticker), 24 * 3600)
    price_series = [(b["d"], b["c"]) for b in bars]
    last_day, price = price_series[-1]

    q = {k: quarterly(facts, v) for k, v in CONCEPTS.items()}
    if q["cogs"] and q["revenue"]:  # fill gross profit = revenue − cost of revenue wherever it isn't reported (e.g. Costco after 2019)
        cogs = [(x["end"], x["val"]) for x in q["cogs"]]
        have = [(x["end"], x["val"]) for x in q["gross_profit"]]
        derived = [{**r, "val": r["val"] - c} for r in q["revenue"] if at(have, r["end"], 10) is None and (c := at(cogs, r["end"], 5)) is not None]
        q["gross_profit"] = sorted(q["gross_profit"] + derived, key=lambda x: x["end"])
    ttm = {k: ttm_series(v) for k, v in q.items()}
    rev_q, rev_ttm = q["revenue"], ttm["revenue"]
    if len(rev_ttm) < 1:
        raise SystemExit(f"{ticker}: not enough quarterly revenue in SEC filings to score")
    end = rev_ttm[-1][0]
    R = rev_ttm[-1][1]
    T = lambda k, when=end: at(ttm[k], when, 20)

    shares = instants(facts, ["EntityCommonStockSharesOutstanding"], "shares", "dei")
    if not shares:
        shares = instants(facts, ["CommonStockSharesOutstanding"], "shares")
    shares, splits = split_adjust(shares)
    sh_now = shares[-1][1] if shares else None
    sec_mcap = price * sh_now if sh_now else None
    # Yahoo's market cap counts every share class (SEC's cover-page count can be one class only, e.g. Berkshire A vs B)
    mcap = est.get("market_cap") or sec_mcap
    mcap_src = "Yahoo (all share classes)" if est.get("market_cap") else "price × SEC shares outstanding"

    cash_s = instants(facts, ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"])
    sti_s = instants(facts, ["ShortTermInvestments", "AvailableForSaleSecuritiesDebtSecuritiesCurrent", "MarketableSecuritiesCurrent"])
    bs_date = cash_s[-1][0] if cash_s else end
    cash = (at(cash_s, bs_date, 5) or 0) + (at(sti_s, bs_date, 5) or 0)
    debt = None
    for combo in (["LongTermDebt"], ["LongTermDebtNoncurrent", "LongTermDebtCurrent"], ["LongTermDebtNoncurrent", "DebtCurrent"],
                  ["ConvertibleNotesPayable"], ["ConvertibleDebtNoncurrent"], ["LongTermDebtNoncurrent"]):
        vals = [at(instants(facts, [c]), bs_date, 5) for c in combo]
        if all(v is not None for v in vals):
            debt = sum(vals)
            break
    debt_note = "" if debt is not None else " (no debt reported)"
    debt = debt or 0.0
    net_cash = cash - debt

    cats = {}

    # ---- Revenue growth (20)
    yrs = min(3.0, days(rev_ttm[0][0], end) / 365.25)
    base = at(rev_ttm, ago(end, yrs), 20) if yrs >= 1 else None
    cagr = (R / base) ** (1 / yrs) - 1 if base and base > 0 and R > 0 else None
    yoy = rev_q[-1]["val"] / rev_q[-5]["val"] - 1 if len(rev_q) >= 5 and rev_q[-5]["val"] > 0 else None
    streak = 0
    for i in range(len(rev_q) - 1, 3, -1):
        if rev_q[i]["val"] > rev_q[i - 4]["val"]:
            streak += 1
        else:
            break
    g = statistics.mean([x for x in (cagr, yoy) if x is not None]) if (cagr is not None or yoy is not None) else None
    if g is None:
        cats["growth"] = {"score": None, "reason": "Not enough revenue history in filings."}
    else:
        s = band(g, (0.40, 0.25, 0.12, 0.05))
        notes = []
        recent_declines = sum(1 for i in range(max(4, len(rev_q) - 4), len(rev_q)) if rev_q[i]["val"] < rev_q[i - 4]["val"])
        if recent_declines >= 2:
            s -= 1; notes.append(f"{recent_declines} of the last 4 quarters shrank year over year")
        elif streak >= 8 and s < 5:
            s += 1; notes.append(f"{streak} straight quarters of year-over-year growth")
        cats["growth"] = {"score": clamp(s), "reason": f"{yrs:.0f}-yr revenue growth {pct(cagr)}/yr, latest quarter {pct(yoy)} vs a year ago"
                          + (f"; {'; '.join(notes)}" if notes else "") + ".",
                          "metrics": {"TTM revenue": usd(R), f"{yrs:.0f}-yr CAGR": pct(cagr), "Latest quarter YoY": pct(yoy), "Growth streak (quarters)": streak}}

    # ---- Gross margin (15)
    gp = T("gross_profit")
    gm = gp / R if gp is not None and R else None
    gp2, r2 = at(ttm["gross_profit"], ago(end, 2), 20), at(rev_ttm, ago(end, 2), 20)
    gm2 = gp2 / r2 if gp2 is not None and r2 else None
    if gm is None:
        cats["margin"] = {"score": None, "reason": "No cost of revenue / gross profit in filings (common for banks and insurers)."}
    else:
        s = band(gm, (0.60, 0.45, 0.30, 0.15))
        trend = gm - gm2 if gm2 is not None else None
        if trend is not None and trend >= 0.05:
            s += 1
        elif trend is not None and trend <= -0.05:
            s -= 1
        cats["margin"] = {"score": clamp(s), "reason": f"Gross margin {pctp(gm)}" + (f", {'up' if trend >= 0 else 'down'} {abs(trend) * 100:.0f} pts from {pctp(gm2)} two years ago" if trend is not None else "") + ".",
                          "metrics": {"Gross margin (TTM)": pctp(gm), "2 years ago": pctp(gm2)}}

    # ---- Profitability & cash flow (10)
    ocf, capex, ni, opi, da = T("ocf"), T("capex") or 0, T("net_income"), T("op_income"), T("da")
    fcf = ocf - capex if ocf is not None else None
    fcfm = fcf / R if fcf is not None and R else None
    ocf1, capex1, r1 = at(ttm["ocf"], ago(end, 1), 20), at(ttm["capex"], ago(end, 1), 20) or 0, at(rev_ttm, ago(end, 1), 20)
    fcfm1 = (ocf1 - capex1) / r1 if ocf1 is not None and r1 else None
    opm = opi / R if opi is not None and R else None
    opi1 = at(ttm["op_income"], ago(end, 1), 20)
    opm1 = opi1 / r1 if opi1 is not None and r1 else None
    ebitda = opi + da if opi is not None and da is not None else None
    if fcfm is None:
        cats["profit"] = {"score": None, "reason": "No operating cash flow in filings."}
    else:
        if fcfm >= 0:
            s = band(fcfm, (0.20, 0.10, 0.0), (5, 4, 3))
            why = f"Free cash flow margin {pctp(fcfm)}"
        else:
            improving = (fcfm1 is not None and fcfm - fcfm1 >= 0.10) or (opm is not None and opm1 is not None and opm - opm1 >= 0.10)
            s = 2 if improving else 1
            why = f"Burning cash: free cash flow margin {pctp(fcfm)}" + (", but improving fast" if improving else "")
        if fcfm1 is not None:
            why += f" (a year ago {pctp(fcfm1)})"
        cats["profit"] = {"score": s, "reason": why + (f"; operating margin {pctp(opm)}" if opm is not None else "") + ".",
                          "metrics": {"Free cash flow (TTM)": usd(fcf), "FCF margin": pctp(fcfm), "Operating margin": pctp(opm),
                                      "Net income (TTM)": usd(ni), "EBITDA (TTM)": usd(ebitda)}}

    # ---- Balance sheet (10)
    runway = cash / -fcf if fcf is not None and fcf < 0 else None
    if fcf is not None and fcf >= 0:
        if net_cash >= 0:
            s, why = 5, f"Net cash {usd(net_cash)} and self-funding"
        else:
            lev = -net_cash / ebitda if ebitda and ebitda > 0 else None
            s = band(-(lev if lev is not None else 99), (-1, -2.5, -4), (4, 3, 2)) if lev is not None else 1
            why = f"Net debt {usd(-net_cash)}" + (f", {lev:.1f}× EBITDA" if lev is not None else ", EBITDA not positive")
    elif runway is not None:
        s = band(runway, (6, 4, 2, 1), (5, 4, 3, 2)) if net_cash > 0 else band(runway, (4, 2, 1), (3, 2, 1))
        why = f"{usd(cash)} cash vs {usd(-fcf)}/yr burn: {runway:.1f} years of runway" + ("" if net_cash > 0 else f", with {usd(debt)} debt")
    else:
        s, why = None, "Cash flow unknown"
    cats["balance"] = {"score": s, "reason": why + f"{debt_note}.", "metrics": {"Cash + short-term investments": usd(cash), "Debt": usd(debt),
                       "Net cash": usd(net_cash), "Cash / market cap": pctp(cash / mcap) if mcap else None, "Runway (years)": round(runway, 1) if runway else None}}

    # ---- Valuation (15)
    ps = mcap / R if mcap and R else None
    hist = []
    for d, rv in rev_ttm:
        if days(d, end) <= 3 * 365 and rv > 0:
            p, s_ = at(price_series, d, 7), at(shares, d, 120)
            if p and s_:
                hist.append(p * s_ / rv)
    pct_rank = (sum(1 for h in hist if h <= ps) / len(hist)) if ps and len(hist) >= 4 else None
    pe = mcap / ni if mcap and ni and ni > 0 else None
    fpe = est.get("forward_pe")
    # earnings growth for PEG: operating income (net income swings with one-off gains, e.g. equity stakes), capped at 50%
    oi_now, oi1 = T("op_income"), at(ttm["op_income"], ago(end, 1), 20)
    ni1 = at(ttm["net_income"], ago(end, 1), 20)
    eg = (oi_now / oi1 - 1 if oi_now and oi1 and oi_now > 0 and oi1 > 0
          else ni / ni1 - 1 if ni and ni1 and ni > 0 and ni1 > 0 else None)
    eg = min(eg, 0.5) if eg is not None else None
    growth_for_peg = eg if eg and eg > 0 else (cagr if cagr and cagr > 0 else None)
    def valuation_at(k: float = 1.0):
        """Valuation rating and reason if the share price were k × today's (every multiple scales with price)."""
        if pe:
            used = (fpe or pe) * k
            peg = used / (growth_for_peg * 100) if growth_for_peg else None
            s = band(-peg, (-1, -1.5, -2, -3)) if peg is not None else band(-used, (-15, -22, -30, -45))
            why = f"{'Forward' if fpe else 'Trailing'} P/E {used:.1f}" + (f", PEG {peg:.2f} on {pctp(growth_for_peg)} growth" if peg is not None else "")
            if not fpe:
                why += " (forward P/E unavailable)"
        elif ps and g is not None and g > 0:
            s = band(-(ps * k) / (g * 100), (-0.10, -0.20, -0.35, -0.60))
            why = f"Unprofitable, so valued on sales: P/S {ps * k:.1f} vs {pctp(g)} growth"
        elif ps:
            s, why = band(-ps * k, (-1, -2, -4, -8)), f"P/S {ps * k:.1f} with no growth"
        else:
            return None, "No market cap or revenue"
        rank = (sum(1 for h in hist if h <= ps * k) / len(hist)) if ps and len(hist) >= 4 else None
        if rank is not None:
            if rank <= 0.25:
                s += 1; why += f"; P/S in the bottom quarter of its 3-yr range ({min(hist):.1f}–{max(hist):.1f})"
            elif rank >= 0.75:
                s -= 1; why += f"; P/S in the top quarter of its 3-yr range ({min(hist):.1f}–{max(hist):.1f})"
        return clamp(s), why

    s, why = valuation_at(1.0)
    cats["valuation"] = {"score": s, "reason": why + ".",
                         "metrics": {"Market cap": usd(mcap), "Market cap source": mcap_src, "P/S (TTM)": round(ps, 2) if ps else None, "P/E (TTM)": round(pe, 1) if pe else None,
                                     "Forward P/E": round(fpe, 1) if fpe else None, "P/S 3-yr range": f"{min(hist):.1f}–{max(hist):.1f}" if hist else None,
                                     "P/S percentile (3 yr)": pctp(pct_rank)}}

    # ---- Dilution (10)
    sh_then = at(shares, ago(shares[-1][0], 3), 120) if shares else None
    if sh_now and sh_then:
        yrs_s = 3.0
    elif shares and len(shares) > 1:
        yrs_s = days(shares[0][0], shares[-1][0]) / 365.25
        sh_then = shares[0][1] if yrs_s >= 1 else None
    if sh_now and sh_then and yrs_s >= 1:
        sh_cagr = (sh_now / sh_then) ** (1 / yrs_s) - 1
        rev_then = at(rev_ttm, ago(shares[-1][0], yrs_s), 60)
        rps = ((R / sh_now) / (rev_then / sh_then)) ** (1 / yrs_s) - 1 if rev_then else None
        s = band(-sh_cagr, (0.01, -0.02, -0.05, -0.10))
        if rps is not None and rps > 0.15 and s < 5:
            s += 1
        cats["dilution"] = {"score": clamp(s), "reason": f"Share count {'fell' if sh_cagr < 0 else 'grew'} {abs(sh_cagr) * 100:.1f}%/yr over {yrs_s:.0f} yrs"
                            + (f"; revenue per share {pct(rps)}/yr" if rps is not None else "") + ".",
                            "metrics": {"Splits adjusted": ", ".join(splits) or None, "Shares now": f"{sh_now / 1e6:.1f}M", f"{yrs_s:.0f} yrs ago": f"{sh_then / 1e6:.1f}M",
                                        "Share count CAGR": pct(sh_cagr), "Revenue/share CAGR": pct(rps)}}
    else:
        cats["dilution"] = {"score": None, "reason": "Not enough share-count history."}

    # ---- Risk flags (not scored)
    closes = [p for _, p in price_series]
    yr = closes[-252:]
    rets = [math.log(b / a) for a, b in zip(yr, yr[1:]) if a > 0 and b > 0]
    vol = statistics.pstdev(rets) * math.sqrt(252) if len(rets) > 20 else None
    dd = price / max(yr) - 1 if yr else None
    flags = []
    if fcf is not None and fcf < 0:
        flags.append(f"Burning cash ({usd(-fcf)}/yr)")
    if cats["dilution"].get("metrics") and sh_cagr > 0.10:
        flags.append(f"Heavy dilution ({sh_cagr * 100:.0f}%/yr)")
    if vol and vol > 0.6:
        flags.append(f"Very volatile ({vol * 100:.0f}% annualized)")
    if dd is not None and dd < -0.4:
        flags.append(f"{abs(dd) * 100:.0f}% below its 52-week high")
    if mcap and mcap < 2e9:
        flags.append(f"Small cap ({usd(mcap)})")
    if net_cash < 0 and ebitda is not None and ebitda <= 0:
        flags.append("Net debt with negative EBITDA")

    names = {"growth": "Revenue growth", "margin": "Gross margin", "profit": "Profitability & cash flow", "balance": "Balance sheet",
             "valuation": "Valuation", "dilution": "Dilution"}
    return {
        "schema": SCHEMA, "ticker": ticker, "name": name, "cik": cik, "asOf": end, "price": price, "priceDate": last_day,
        "built": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "sector": est.get("sector"), "industry": est.get("industry"), "summary": est.get("summary"),
        "estimates": "ok" if est.get("forward_pe") else est.get("error", "unavailable"),
        "categories": [{"key": k, "name": names[k], **v} for k, v in cats.items()],
        "flags": flags, "risk": {"volatility": vol, "fromHigh": dd, "marketCap": mcap},
        "signal": {**stock_signal.technical(bars, lambda k: valuation_at(k)[0]),
                   "options": cached(RAW / f"{ticker}.options.json", lambda: yahoo_options(ticker, price), 6 * 3600)} if len(bars) >= 260 else None,
        "series": {"revenue": [{"end": x["end"], "val": x["val"]} for x in rev_q[-16:]],
                   "grossMargin": [{"end": d, "val": gp_ / r_} for d, gp_ in ttm["gross_profit"][-12:] if (r_ := at(rev_ttm, d, 5))],
                   "fcfMargin": [{"end": d, "val": (o - (at(ttm["capex"], d, 5) or 0)) / r_} for d, o in ttm["ocf"][-12:] if (r_ := at(rev_ttm, d, 5))]},
    }


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if not args:
        print(__doc__)
        return 2
    t = args[0].upper()
    if not re.fullmatch(r"[A-Z][A-Z0-9.\-]{0,9}", t):
        raise SystemExit(f"{t}: not a valid ticker")
    out = OUT / f"{t}.json"
    if ("--refresh" not in sys.argv and out.exists() and time.time() - out.stat().st_mtime < MAX_AGE
            and json.loads(out.read_text()).get("schema") == SCHEMA):
        print(f"{t}: cached")
        return 0
    res = score(t)
    OUT.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(res, separators=(",", ":")))
    print(f"{t} ({res['name']}): " + ", ".join(f"{c['key']}={c['score']}" for c in res["categories"]) + (f" | flags: {'; '.join(res['flags'])}" if res["flags"] else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
