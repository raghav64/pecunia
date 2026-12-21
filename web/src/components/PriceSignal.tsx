import { useEffect, useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Section } from "./ui";

/** What scripts/stock_signal.py returns (inside the Stock score payload). */
export type Signal = {
  price: number; date: string; score: number; weights: Record<TKey, number>;
  categories: { key: TKey; name: string; weight: number; score: number; reason: string }[];
  regime: { trend: number; momentum: number };
  levels: { sma50: number; sma200: number; sma200Rising: boolean; high52: number; low52: number; rsi: number;
    support: { price: number; touches: number; last: string }[]; resistance: { price: number; touches: number; last: string }[] };
  grid: { move: number; price: number; tech: number; val: number | null; parts: { dip: number; rsi: number; ceiling: number; floor: number } }[];
  options?: { expiry?: string; days?: number; iv?: number | null; expectedMove?: number | null; maxPain?: number | null; putWall?: number | null; putWallOI?: number | null;
    callWall?: number | null; callWallOI?: number | null; putCallOI?: number | null; error?: string };
};
type TKey = "dip" | "trend" | "momentum" | "rsi" | "ceiling" | "floor";
const TKEYS: TKey[] = ["dip", "trend", "momentum", "rsi", "ceiling", "floor"];
const TNAMES: Record<TKey, string> = { dip: "Dip depth", trend: "Trend (200-day)", momentum: "Momentum (6 months)", rsi: "RSI (14-day)", ceiling: "Overhead resistance", floor: "Support below" };
// Defaults from the backtest (see scripts/stock_signal.py). CUTS are the timing score's 10th/30th/70th/90th
// percentiles over 2018–2022 with these weights, so each band held about the same share of history.
const DEFAULTS = { dip: 45, trend: 20, momentum: 19, rsi: 5, ceiling: 5, floor: 5 };
const CUTS = [40, 46, 56, 64];
type SW = typeof DEFAULTS;
const SKEY = "pecunia-signal-weights-v2";

export const LABELS = ["Strong sell", "Sell", "Hold", "Buy", "Strong buy"] as const;
type Label = (typeof LABELS)[number];
const TONE: Record<Label, string> = { "Strong sell": "text-neg", Sell: "text-neg", Hold: "text-tx", Buy: "text-pos", "Strong buy": "text-pos" };
const FILL: Record<Label, string> = {
  "Strong sell": "color-mix(in oklab, var(--neg) 70%, transparent)", Sell: "color-mix(in oklab, var(--neg) 35%, transparent)",
  Hold: "var(--raised)", Buy: "color-mix(in oklab, var(--pos) 35%, transparent)", "Strong buy": "color-mix(in oklab, var(--pos) 70%, transparent)",
};
const $ = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Signal at a price: the backtested timing score picks the band. Two guardrails that weren't backtested keep it
 * honest: weak business quality (< 40) or an expensive valuation at that price (rated 1–2) never shows a buy.
 */
function signalAt(g: Signal["grid"][number], s: Signal, w: SW, quality: number | null, valOverride: number | null) {
  const parts: Record<TKey, number> = { ...g.parts, trend: s.regime.trend, momentum: s.regime.momentum };
  const tw = TKEYS.reduce((a, k) => a + w[k], 0);
  const tech = tw ? (100 * TKEYS.reduce((a, k) => a + w[k] * parts[k], 0)) / tw : 50;
  const val = valOverride ?? (g.val as number | null);
  let i = CUTS.filter((c) => tech >= c).length;
  const capped = i > 2 && ((quality != null && quality < 40) || (val != null && val <= 2));
  if (capped) i = 2;
  return { label: LABELS[i], tech, val, capped };
}

/** Every price on the ladder with its band; a higher price is never a better entry, so bands only step down. */
function ladder(s: Signal, w: SW, quality: number | null, valOverride: number | null) {
  let best = 4;
  return s.grid.map((g) => {
    const r = signalAt(g, s, w, quality, valOverride);
    best = Math.min(best, LABELS.indexOf(r.label));
    return { ...g, ...r, label: LABELS[best] };
  });
}
const loadW = (): SW => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SKEY) ?? "{}") }; } catch { return DEFAULTS; } };

/** Today's band for a ticker (for the leaderboard), with the signal weights saved in this browser. */
export function signalNow(s: Signal, quality: number | null, valOverride: number | null) {
  const rows = ladder(s, loadW(), quality, valOverride);
  return rows.find((r) => r.move === 0) ?? rows[Math.floor(rows.length / 2)];
}
export const signalTone = (l: string) => TONE[l as Label] ?? "text-tx";

export default function PriceSignal({ s, quality, valOverride }: { s: Signal; quality: number | null; valOverride: number | null }) {
  const [w, setW] = useState<SW>(loadW);
  useEffect(() => localStorage.setItem(SKEY, JSON.stringify(w)), [w]);
  const rows = useMemo(() => ladder(s, w, quality, valOverride), [s, w, quality, valOverride]);
  const now = rows.find((r) => r.move === 0) ?? rows[Math.floor(rows.length / 2)];
  // contiguous price bands with the same label
  const bands = useMemo(() => {
    const out: { label: Label; lo: number; hi: number }[] = [];
    for (const r of rows) {
      const last = out[out.length - 1];
      if (last && last.label === r.label) last.hi = r.price; else out.push({ label: r.label, lo: r.price, hi: r.price });
    }
    return out;
  }, [rows]);
  const lo = rows[0].price, hi = rows[rows.length - 1].price;
  const x = (p: number) => `${((p - lo) / (hi - lo)) * 100}%`;
  const inRange = (p?: number | null) => p != null && p >= lo && p <= hi;
  const L = s.levels, O = s.options && !s.options.error ? s.options : null;
  const marks: { p: number; label: string; tone: string }[] = [
    { p: L.sma200, label: "200-day", tone: "var(--tx-2)" }, { p: L.sma50, label: "50-day", tone: "var(--tx-3)" },
    ...L.support.filter((v) => v.touches >= 2).map((v) => ({ p: v.price, label: `support ×${v.touches}`, tone: "var(--pos)" })),
    ...L.resistance.filter((v) => v.touches >= 2).map((v) => ({ p: v.price, label: `resistance ×${v.touches}`, tone: "var(--neg)" })),
    { p: L.high52, label: "52-wk high", tone: "var(--tx-3)" },
    ...(O?.putWall ? [{ p: O.putWall, label: "put OI", tone: "var(--pos)" }] : []), ...(O?.callWall ? [{ p: O.callWall, label: "call OI", tone: "var(--neg)" }] : []),
    ...(O?.maxPain ? [{ p: O.maxPain, label: "max pain", tone: "var(--orange)" }] : []),
  ].filter((m) => inRange(m.p));
  const summary = bands.map((b, i) => (i === 0 ? `${b.label} below ${$(bands[1]?.lo ?? b.hi)}` : i === bands.length - 1 ? `${b.label} above ${$(b.lo)}` : `${b.label} ${$(b.lo)}–${$(b.hi)}`));

  return (
    <Section title="Price & timing signal"
      sub={<>Is today's price a good entry, and at what prices it would be. Six backtested timing categories set the band; a weak business (quality under 40) or an expensive valuation at that price (1–2 of 5) never shows a buy. Screening only, not investment advice.</>}>
      <div className="grid grid-cols-[220px_1fr] gap-6">
        <div>
          <div className="text-xs text-tx-2">Signal at {$(s.price)} ({s.date})</div>
          <div className={`mt-1 text-3xl font-semibold ${TONE[now.label]}`}>{now.label}</div>
          <div className="num mt-1 text-xs text-tx-3">timing {Math.round(now.tech)} (bands at {CUTS.join(" / ")}) · valuation {now.val ?? "–"}/5{quality != null ? ` · quality ${Math.round(quality)}` : ""}</div>
          {now.capped && <div className="mt-1 text-[11px] text-tx-2">Capped at Hold: {quality != null && quality < 40 ? "business quality is weak" : "valuation is expensive at this price"}.</div>}
        </div>
        <div>
          <div className="relative h-9 overflow-hidden rounded-lg">
            {bands.map((b) => (
              <div key={b.lo} className="absolute inset-y-0 flex items-center justify-center text-[10.5px] font-medium text-tx" title={`${b.label}: ${$(b.lo)}–${$(b.hi)}`}
                style={{ left: x(b.lo), width: `calc(${x(b.hi)} - ${x(b.lo)} + ${100 / (rows.length - 1)}%)`, background: FILL[b.label] }}>
                <span className="truncate px-1">{b.label}</span>
              </div>
            ))}
            {O?.expectedMove && <div className="absolute inset-y-0 border-x border-dashed border-tx-3" style={{ left: x(Math.max(lo, s.price - O.expectedMove)), width: `calc(${x(Math.min(hi, s.price + O.expectedMove))} - ${x(Math.max(lo, s.price - O.expectedMove))})` }} title={`Options-implied range by ${O.expiry}: ±${$(O.expectedMove)}`} />}
            <div className="absolute inset-y-0 w-0.5 bg-tx" style={{ left: x(s.price) }} title={`Now ${$(s.price)}`} />
          </div>
          <div className="relative h-2">
            {marks.map((m) => <div key={`${m.label}${m.p}`} className="absolute top-0 h-2 w-px" style={{ left: x(m.p), background: m.tone }} title={`${m.label}: ${$(m.p)}`} />)}
          </div>
          <div className="num flex justify-between text-[10px] text-tx-3"><span>{$(lo)} (−40%)</span><span>{$(hi)} (+40%)</span></div>
          <p className="mt-2 text-[12.5px] text-tx">{summary.join(" · ")}</p>
          <p className="num mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-tx-3">
            {[...marks, { p: s.price, label: "now", tone: "var(--tx)" }].sort((a, b) => a.p - b.p).map((m) => (
              <span key={`${m.label}${m.p}`}><span style={{ color: m.tone }}>{m.label}</span> {$(m.p)}</span>
            ))}
          </p>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-[1fr_300px] gap-6">
        <table className="w-full text-[13px]">
          <thead><tr className="border-b border-line text-[11px] tracking-wide text-tx-3">
            <th className="pb-2 text-left font-medium">TIMING CATEGORY</th><th className="pb-2 pl-3 text-right font-medium">SCORE</th><th className="pb-2 pl-3 text-right font-medium">WEIGHT</th><th className="pb-2 pl-5 text-left font-medium">WHY</th>
          </tr></thead>
          <tbody>
            {s.categories.map((c) => (
              <tr key={c.key} className="border-b border-line align-top last:border-0">
                <td className="py-2 pr-3 font-medium">{c.name}</td>
                <td className="num py-2 text-right">{c.score}</td>
                <td className="num py-2 text-right text-tx-2">{w[c.key]}</td>
                <td className="py-2 pl-5 text-tx-2">{c.reason}</td>
              </tr>
            ))}
            <tr className="align-top">
              <td className="py-2 pr-3 font-medium">Options <span className="text-[11px] font-normal text-tx-3">(not scored)</span></td>
              <td colSpan={2} />
              <td className="py-2 pl-5 text-tx-2">
                {O ? <>Next monthly expiry {O.expiry} ({O.days} days): options price a move of <b className="num text-tx">±{$(O.expectedMove ?? 0)}</b> (≈{Math.round((O.iv ?? 0) * 100)}% implied volatility).
                  Most put open interest below at {O.putWall ? $(O.putWall) : "–"}, most call open interest above at {O.callWall ? $(O.callWall) : "–"}; max pain {O.maxPain ? $(O.maxPain) : "–"}; put/call open interest {O.putCallOI ?? "–"}.
                  Heavy strikes can pull the price toward them in expiry week, a small and short-lived effect.</> : <>Options data unavailable{s.options?.error ? ` (${s.options.error})` : ""}.</>}
              </td>
            </tr>
          </tbody>
        </table>

        <div className="rounded-xl border border-line p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[13px] font-semibold">Signal weights</span>
            <button onClick={() => setW(DEFAULTS)} className="flex items-center gap-1 text-xs text-tx-2 hover:text-tx"><RotateCcw size={11} /> Data defaults</button>
          </div>
          {TKEYS.map((k) => (
            <label key={k} className="flex items-center gap-2 text-[12px]">
              <span className="w-32 text-tx-2">{TNAMES[k]}</span>
              <input type="range" min={0} max={50} step={1} value={w[k]} onChange={(e) => setW({ ...w, [k]: +e.target.value })} className="flex-1 accent-[var(--orange)]" />
              <span className="num w-6 text-right">{w[k]}</span>
            </label>
          ))}
          <p className="mt-2 text-[11px] text-tx-3">The band cut-offs were set with the default weights; other weights shift what each band means.</p>
        </div>
      </div>

      <details className="mt-4 text-[12.5px] text-tx-2">
        <summary className="cursor-pointer font-medium text-tx">How the timing weights were set</summary>
        <div className="mt-2 space-y-2">
          <p>Backtest: 45 large US stocks, weekly from 2018 to Sept 2026 (19,321 samples). Each week's six timing values were compared with the stock's next 60 trading days vs the S&amp;P 500. Weights were fitted on 2018–2022 and checked on 2023–2026, which the fit never saw. Out of sample the bands ranked returns in order: Strong buy +6.6% vs SPY on average (beat it 56% of the time), Buy +5.1% (59%), Hold +2.0% (51%), Sell +0.2% (48%), Strong sell −0.7% (41%).</p>
          <p>What held up: deeper dips below the 52-week high, long-term uptrends and strong 6-month momentum. What didn't: buying at horizontal support, a touch of the 200-day average on its own, and selling because a stock is "overbought" or far above its 200-day (those kept outperforming). The one weak sell setup: a rally back up to a falling 200-day average. Weighting support/resistance heavily (your levels) ranked returns about half as well (rank correlation 0.05 vs 0.11).</p>
          <p>Caveats: the stocks are today's large caps, so dip-buying looks better than it would on stocks that never recovered; valuation and the quality nudge weren't part of the backtest; past patterns can stop working.</p>
        </div>
      </details>
    </Section>
  );
}
