import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { LoaderCircle, RefreshCw, RotateCcw, Sparkles, TriangleAlert } from "lucide-react";
import { STATIC, api } from "../lib/api";
import { Section, Skeleton, axisTick } from "../components/ui";
import PriceSignal, { signalNow, signalTone, type Signal } from "../components/PriceSignal";

type Cat = { key: string; name: string; score: number | null; reason: string; metrics?: Record<string, string | number | null> };
type Qual = { theme: { name: string; score: number; reason: string }; moat: { score: number; reason: string }; risks: string[]; model: string; grounded: boolean; built: string };
type Stock = {
  ticker: string; name: string; asOf: string; price: number; priceDate: string; built: string; sector?: string; industry?: string;
  estimates: string; categories: Cat[]; flags: string[]; risk: { volatility: number | null; fromHigh: number | null; marketCap: number | null };
  series?: { revenue: { end: string; val: number }[]; grossMargin: { end: string; val: number }[]; fcfMargin: { end: string; val: number }[] };
  qualitative: Qual | null;
  signal?: Signal | null;
};

// Framework from "theme + quality + fair price"; weights are editable and kept in this browser.
const CATS = [
  { key: "theme", name: "Theme", pillar: "Theme" },
  { key: "growth", name: "Revenue growth", pillar: "Quality" },
  { key: "margin", name: "Gross margin", pillar: "Quality" },
  { key: "profit", name: "Profitability & cash flow", pillar: "Quality" },
  { key: "balance", name: "Balance sheet", pillar: "Quality" },
  { key: "moat", name: "Moat", pillar: "Quality" },
  { key: "valuation", name: "Valuation", pillar: "Fair price" },
  { key: "dilution", name: "Dilution", pillar: "Fair price" },
] as const;
type Key = (typeof CATS)[number]["key"];
// Defaults lean on what the research supports best: profitability/cash flow, valuation and net share issuance
// (Novy-Marx 2013; Fama-French 2015; Pontiff-Woodgate 2008). Theme is the least testable, so it carries the least.
const DEFAULT_WEIGHTS: Record<Key, number> = { theme: 5, growth: 15, margin: 10, profit: 15, balance: 10, moat: 10, valuation: 20, dilution: 15 };
const WKEY = "pecunia-stock-weights-v2", OKEY = "pecunia-stock-overrides";
const load = <T,>(k: string, d: T): T => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) ?? "{}") }; } catch { return d; } };
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

/** Ratings per category: your override, else the automatic rating (Gemini for theme/moat). */
function ratings(s: Pick<Stock, "categories" | "qualitative" | "ticker">, overrides: Record<string, number>) {
  const auto: Record<string, { score: number | null; reason: string; metrics?: Cat["metrics"]; source: string }> = {};
  for (const c of s.categories) auto[c.key] = { score: c.score, reason: c.reason, metrics: c.metrics, source: "filings" };
  auto.theme = s.qualitative ? { score: s.qualitative.theme.score, reason: `${s.qualitative.theme.name}: ${s.qualitative.theme.reason}`, source: "gemini" } : { score: null, reason: "Not rated yet.", source: "gemini" };
  auto.moat = s.qualitative ? { score: s.qualitative.moat.score, reason: s.qualitative.moat.reason, source: "gemini" } : { score: null, reason: "Not rated yet.", source: "gemini" };
  return Object.fromEntries(CATS.map(({ key }) => {
    const o = overrides[`${s.ticker}:${key}`];
    return [key, { ...auto[key], auto: auto[key]?.score ?? null, score: o ?? auto[key]?.score ?? null, overridden: o != null }];
  })) as Record<Key, { score: number | null; auto: number | null; reason: string; metrics?: Cat["metrics"]; source: string; overridden: boolean }>;
}
/** Weighted 1–5 average → 0–100; unrated categories drop out and the rest are re-weighted. */
function aggregate(r: ReturnType<typeof ratings>, w: Record<Key, number>) {
  let sw = 0, sum = 0;
  for (const { key } of CATS) if (r[key].score != null && w[key] > 0) { sw += w[key]; sum += w[key] * r[key].score!; }
  const total = CATS.reduce((a, c) => a + Math.max(0, w[c.key]), 0);
  return { score: sw ? ((sum / sw - 1) / 4) * 100 : null, coverage: total ? sw / total : 0 };
}
/** Business quality for the signal: every category except valuation (the signal prices valuation itself). */
const quality = (r: ReturnType<typeof ratings>, w: Record<Key, number>) => aggregate({ ...r, valuation: { ...r.valuation, score: null } }, w).score;
const band = (x: number) => (x >= 75 ? ["Strong", "text-pos"] : x >= 60 ? ["Good", "text-pos"] : x >= 45 ? ["Mixed", "text-tx"] : ["Weak", "text-neg"]) as [string, string];
const usd = (x?: number | null) => (x == null ? "–" : Math.abs(x) >= 1e12 ? `$${(x / 1e12).toFixed(2)}T` : Math.abs(x) >= 1e9 ? `$${(x / 1e9).toFixed(1)}B` : `$${(x / 1e6).toFixed(0)}M`);

export default function StockScore() {
  const [params, setParams] = useSearchParams();
  const t = (params.get("t") ?? "").toUpperCase();
  const [input, setInput] = useState("");
  const [weights, setWeights] = useState<Record<Key, number>>(() => load(WKEY, DEFAULT_WEIGHTS));
  const [overrides, setOverrides] = useState<Record<string, number>>(() => load(OKEY, {}));
  useEffect(() => localStorage.setItem(WKEY, JSON.stringify(weights)), [weights]);
  useEffect(() => localStorage.setItem(OKEY, JSON.stringify(overrides)), [overrides]);
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["stocks"], queryFn: () => api<Stock[]>("/api/stocks"), enabled: !STATIC });

  if (STATIC) return <Page><div className="card px-6 py-5 text-sm text-tx-2">Stock scoring runs on the local server (SEC filings + Gemini), so it isn't part of the static demo.</div></Page>;

  return (
    <Page>
      <section className="card flex flex-wrap items-center gap-3 px-6 py-4">
        <form onSubmit={(e) => { e.preventDefault(); const v = input.trim().toUpperCase(); if (TICKER.test(v)) { setParams({ t: v }); setInput(""); } }} className="flex gap-2">
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ticker: OUST, NVDA, COST…" className="num w-56 rounded-full border border-line-strong bg-transparent px-4 py-2 text-[13px] uppercase outline-none placeholder:normal-case placeholder:text-tx-3 focus:border-orange" />
          <button className="rounded-full bg-sel px-4 py-2 text-[13px] font-medium text-sel-tx">Score</button>
        </form>
        <div className="flex flex-wrap gap-1.5">
          {(list.data ?? []).slice(0, 12).map((s) => (
            <button key={s.ticker} onClick={() => setParams({ t: s.ticker })} className={`rounded-full border px-3 py-1 text-xs ${s.ticker === t ? "border-orange text-orange" : "border-line text-tx-2 hover:border-line-strong"}`}>{s.ticker}</button>
          ))}
        </div>
      </section>
      {t ? <Detail key={t} t={t} weights={weights} overrides={overrides} setOverrides={setOverrides} onChange={() => qc.invalidateQueries({ queryKey: ["stocks"] })} /> : null}
      <div className="grid grid-cols-[1fr_340px] items-start gap-5">
        <Leaderboard rows={list.data} weights={weights} overrides={overrides} current={t} onPick={(x) => { setParams({ t: x }); scrollTo({ top: 0, behavior: "smooth" }); }} />
        <Weights weights={weights} setWeights={setWeights} />
      </div>
      <p className="text-[11px] leading-relaxed text-tx-3">
        A consistent screen over public data, not investment advice. Fundamentals come from SEC 10-K/10-Q filings (US-listed companies only), prices and
        forward P/E from Yahoo (forward P/E is best-effort). Theme and Moat are rated by Gemini from its own knowledge (search grounding isn't in the free tier),
        using only public company information. Thresholds are absolute, so low-margin business models such as retail score lower on gross margin by design.
      </p>
    </Page>
  );
}

const Page = ({ children }: { children: React.ReactNode }) => (
  <div className="mx-auto max-w-[1320px] space-y-5 px-12 pb-12 pt-9">
    <header>
      <h1 className="text-2xl font-semibold tracking-tight">Stock score</h1>
      <p className="mt-1 text-[13px] text-tx-2">Theme + quality + a fair price: eight categories rated 1–5, combined with your weights into a 0–100 score.</p>
    </header>
    {children}
  </div>
);

function Detail({ t, weights, overrides, setOverrides, onChange }: {
  t: string; weights: Record<Key, number>; overrides: Record<string, number>; setOverrides: (f: (o: Record<string, number>) => Record<string, number>) => void; onChange: () => void;
}) {
  const qc = useQueryClient();
  const [refresh, setRefresh] = useState(false);
  const q = useQuery({ queryKey: ["stock", t, refresh], queryFn: () => api<Stock>(`/api/stock/${encodeURIComponent(t)}${refresh ? "?refresh=1" : ""}`), retry: false, staleTime: 10 * 60_000 });
  const rate = useMutation({
    mutationFn: (force: boolean) => api<Qual>(`/api/stock/${encodeURIComponent(t)}/qualitative`, { method: "POST", body: JSON.stringify({ refresh: force }) }),
    onSuccess: (qual) => { qc.setQueryData(["stock", t, refresh], (s: Stock | undefined) => (s ? { ...s, qualitative: qual } : s)); onChange(); },
  });
  useEffect(() => { if (q.data) onChange(); }, [q.data?.built]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (q.data && !q.data.qualitative && !rate.isPending && !rate.isError) rate.mutate(false); }, [q.data?.ticker]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <div className="card flex items-center gap-3 px-6 py-5 text-sm text-tx-2"><LoaderCircle size={16} className="animate-spin text-orange" /> Scoring <b className="text-tx">{t}</b> from its SEC filings and price history…</div>;
  if (q.error) return <div className="card px-6 py-5 text-sm text-neg">{(q.error as Error).message}</div>;
  const s = q.data!;
  const r = ratings(s, overrides);
  const agg = aggregate(r, weights);
  const [label, tone] = agg.score != null ? band(agg.score) : ["–", "text-tx-3"];
  const pillars = ["Theme", "Quality", "Fair price"].map((p) => {
    const keys = CATS.filter((c) => c.pillar === p).map((c) => c.key);
    const sub = aggregate(Object.fromEntries(CATS.map(({ key }) => [key, keys.includes(key) ? r[key] : { ...r[key], score: null }])) as typeof r, weights);
    return { p, score: sub.score };
  });
  const setOverride = (key: Key, v: string) => setOverrides((o) => { const n = { ...o }; if (v === "auto") delete n[`${t}:${key}`]; else n[`${t}:${key}`] = Number(v); return n; });

  return (
    <>
      <section className="card grid grid-cols-[1fr_auto] gap-6 px-6 py-5">
        <div>
          <div className="flex items-baseline gap-3">
            <h2 className="text-xl font-semibold">{s.name}</h2>
            <span className="num text-sm text-tx-2">{s.ticker} · ${s.price.toFixed(2)} · {usd(s.risk.marketCap)}</span>
          </div>
          <p className="mt-0.5 text-xs text-tx-3">{[s.sector, s.industry].filter(Boolean).join(" · ")}{s.sector ? " · " : ""}filings through {s.asOf} · scored {s.built.slice(0, 10)}</p>
          <div className="mt-4 flex gap-6">
            {pillars.map(({ p, score }) => (
              <div key={p}><div className="text-xs text-tx-2">{p}</div><div className="num text-lg font-medium">{score == null ? "–" : Math.round(score)}</div></div>
            ))}
          </div>
          {s.flags.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {s.flags.map((f) => <span key={f} className="flex items-center gap-1 rounded-full border border-neg/40 px-2.5 py-0.5 text-[11px] text-neg"><TriangleAlert size={11} />{f}</span>)}
            </div>
          )}
        </div>
        <div className="text-right">
          <div className="text-xs text-tx-2">Score</div>
          <div className={`num text-5xl font-semibold leading-none ${tone}`}>{agg.score == null ? "–" : Math.round(agg.score)}</div>
          <div className={`mt-1 text-sm font-medium ${tone}`}>{label}</div>
          {agg.coverage < 0.999 && <div className="mt-1 text-[11px] text-tx-3">{Math.round(agg.coverage * 100)}% of the weight rated</div>}
          <div className="mt-3 flex justify-end gap-2">
            <button onClick={() => setRefresh(true)} disabled={q.isFetching} title="Re-pull filings and prices" className="flex items-center gap-1 rounded-full border border-line px-2.5 py-1 text-[11px] text-tx-2 hover:text-tx disabled:opacity-50"><RefreshCw size={11} className={q.isFetching ? "animate-spin" : ""} /> Data</button>
            <button onClick={() => rate.mutate(true)} disabled={rate.isPending} title="Ask Gemini to re-rate Theme and Moat" className="flex items-center gap-1 rounded-full border border-line px-2.5 py-1 text-[11px] text-tx-2 hover:text-tx disabled:opacity-50"><Sparkles size={11} className={rate.isPending ? "animate-pulse" : ""} /> Re-rate</button>
          </div>
        </div>
      </section>

      <Section title="Categories" sub="Each category is rated 1–5: automatically from filings (or by Gemini for Theme and Moat). Override any rating with the dropdown; overrides are saved in this browser.">
        <table className="w-full text-[13px]">
          <thead><tr className="border-b border-line text-[11px] tracking-wide text-tx-3">
            <th className="pb-2 text-left font-medium">CATEGORY</th><th className="pb-2 text-left font-medium">RATING</th>
            <th className="pb-2 text-right font-medium">WEIGHT</th><th className="pb-2 pl-5 text-left font-medium">WHY</th>
          </tr></thead>
          <tbody>
            {CATS.map(({ key, name, pillar }) => {
              const c = r[key];
              const pending = c.source === "gemini" && c.auto == null && rate.isPending;
              return (
                <tr key={key} className="border-b border-line align-top last:border-0">
                  <td className="py-2.5 pr-3"><div className="font-medium">{name}</div><div className="text-[11px] text-tx-3">{pillar}</div></td>
                  <td className="py-2.5 pr-3">
                    <div className="flex items-center gap-2">
                      <Dots n={c.score} />
                      <select value={c.overridden ? String(c.score) : "auto"} onChange={(e) => setOverride(key, e.target.value)} aria-label={`${name} rating`}
                        className={`rounded border bg-card px-1 py-0.5 text-[11px] ${c.overridden ? "border-orange text-orange" : "border-line text-tx-3"}`}>
                        <option value="auto">auto{c.auto != null ? ` (${c.auto})` : ""}</option>
                        {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </div>
                  </td>
                  <td className="num py-2.5 text-right text-tx-2">{weights[key]}</td>
                  <td className="py-2.5 pl-5 text-tx-2">
                    {pending ? <span className="flex items-center gap-1.5 text-tx-3"><LoaderCircle size={12} className="animate-spin" /> Gemini is rating this…</span> : c.reason}
                    {c.source === "gemini" && rate.isError && c.auto == null && <span className="block text-xs text-neg">{(rate.error as Error).message}</span>}
                    {c.metrics && (
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-tx-3">
                        {Object.entries(c.metrics).filter(([, v]) => v != null && v !== "").map(([k, v]) => <span key={k}>{k}: <span className="num text-tx-2">{String(v)}</span></span>)}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {s.qualitative && <p className="mt-3 text-[11px] text-tx-3">Theme and Moat by {s.qualitative.model} on {s.qualitative.built.slice(0, 10)}{s.qualitative.grounded ? ", with web search" : ", from the model's own knowledge"}.</p>}
      </Section>

      {s.signal && (() => {
        // quality = every category except valuation (valuation is priced separately at each price in the signal)
        return <PriceSignal s={s.signal} quality={quality(r, weights)} valOverride={r.valuation.overridden ? r.valuation.score : null} />;
      })()}

      <div className="grid grid-cols-3 gap-5">
        <MiniChart title="Quarterly revenue" data={s.series?.revenue ?? []} kind="bar" fmt={(v) => usd(v)} />
        <MiniChart title="Gross margin (trailing 12 months)" data={s.series?.grossMargin ?? []} kind="line" fmt={(v) => `${Math.round(v * 100)}%`} />
        <MiniChart title="Free cash flow margin (trailing 12 months)" data={s.series?.fcfMargin ?? []} kind="line" fmt={(v) => `${Math.round(v * 100)}%`} />
      </div>

      {s.qualitative?.risks?.length ? (
        <Section title="Key risks" sub={`Listed by ${s.qualitative.model}.`}>
          <ul className="ml-4 list-disc space-y-1 text-[13px] text-tx-2">{s.qualitative.risks.map((x) => <li key={x}>{x}</li>)}</ul>
        </Section>
      ) : null}
    </>
  );
}

const Dots = ({ n }: { n: number | null }) => (
  <span className="flex gap-0.5" aria-label={n == null ? "not rated" : `${n} of 5`}>
    {[1, 2, 3, 4, 5].map((i) => <span key={i} className={`size-2.5 rounded-full ${n != null && i <= n ? (n >= 4 ? "bg-pos" : n >= 3 ? "bg-chart" : "bg-neg") : "bg-raised"}`} />)}
  </span>
);

function MiniChart({ title, data, kind, fmt }: { title: string; data: { end: string; val: number }[]; kind: "bar" | "line"; fmt: (v: number) => string }) {
  const rows = data.map((d) => ({ ...d, q: d.end.slice(2, 7) }));
  const tip = <Tooltip cursor={{ fill: "var(--raised)", opacity: 0.5 }} content={({ active, payload }) => {
    const p = active && (payload?.[0]?.payload as (typeof rows)[number]);
    return p ? <div className="card px-2.5 py-1.5 text-xs shadow-lg">{p.end}: <span className="num">{fmt(p.val)}</span></div> : null;
  }} />;
  return (
    <section className="card px-5 py-4">
      <h3 className="mb-2 text-[13px] font-semibold">{title}</h3>
      {rows.length < 2 ? <p className="text-xs text-tx-3">Not enough data.</p> : (
        <div className="h-[140px]">
          <ResponsiveContainer>
            {kind === "bar" ? (
              <BarChart data={rows} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
                <XAxis dataKey="q" tick={axisTick} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                <YAxis tickFormatter={fmt} tick={axisTick} axisLine={false} tickLine={false} width={52} />
                {tip}
                <Bar dataKey="val" fill="var(--chart)" fillOpacity={0.85} radius={[3, 3, 0, 0]} isAnimationActive={false} />
              </BarChart>
            ) : (
              <LineChart data={rows} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <XAxis dataKey="q" tick={axisTick} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                <YAxis tickFormatter={fmt} tick={axisTick} axisLine={false} tickLine={false} width={44} />
                {tip}
                <Line dataKey="val" stroke="var(--chart)" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

function Leaderboard({ rows, weights, overrides, current, onPick }: { rows?: Stock[]; weights: Record<Key, number>; overrides: Record<string, number>; current: string; onPick: (t: string) => void }) {
  const scored = useMemo(() => (rows ?? []).map((s) => {
    const r = ratings(s, overrides);
    const sig = s.signal ? signalNow(s.signal, quality(r, weights), r.valuation.overridden ? r.valuation.score : null) : null;
    return { s, r, sig, ...aggregate(r, weights) };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1)), [rows, weights, overrides]);
  if (!rows) return <Skeleton className="h-48" />;
  return (
    <Section title="Leaderboard" sub="Every ticker you've scored, ranked with your current weights and overrides.">
      {scored.length === 0 ? <p className="text-[13px] text-tx-2">Nothing scored yet: enter a ticker above.</p> : (
        <table className="w-full text-[13px]">
          <thead><tr className="border-b border-line text-[11px] tracking-wide text-tx-3">
            <th className="pb-2 text-left font-medium">TICKER</th><th className="pb-2 text-right font-medium">SCORE</th><th className="pb-2 pl-4 text-left font-medium">SIGNAL</th>
            {CATS.map((c) => <th key={c.key} className="pb-2 text-center font-medium" title={c.name}>{c.name.split(" ")[0].slice(0, 6).toUpperCase()}</th>)}
          </tr></thead>
          <tbody>
            {scored.map(({ s, r, sig, score, coverage }) => (
              <tr key={s.ticker} onClick={() => onPick(s.ticker)} className={`cursor-pointer border-b border-line last:border-0 hover:bg-raised/50 ${s.ticker === current ? "bg-raised/60" : ""}`}>
                <td className="py-2"><div className="font-semibold">{s.ticker}</div><div className="max-w-[180px] truncate text-[11px] text-tx-3">{s.name}</div></td>
                <td className={`num py-2 text-right font-medium ${score != null ? band(score)[1] : "text-tx-3"}`}>{score == null ? "–" : Math.round(score)}{coverage < 0.999 && <span className="text-[10px] text-tx-3">*</span>}</td>
                <td className={`whitespace-nowrap py-2 pl-4 font-medium ${sig ? signalTone(sig.label) : "text-tx-3"}`} title={sig ? `at $${s.signal!.price.toFixed(2)}` : "Re-pull to add a signal"}>{sig?.label ?? "–"}</td>
                {CATS.map((c) => <td key={c.key} className={`num py-2 text-center ${r[c.key].overridden ? "text-orange" : "text-tx-2"}`}>{r[c.key].score ?? "–"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mt-2 text-[11px] text-tx-3">* some categories unrated; the score uses the rest. Orange = your override. Signal = today's price & timing band (open a ticker for its price ladder).</p>
    </Section>
  );
}

function Weights({ weights, setWeights }: { weights: Record<Key, number>; setWeights: (w: Record<Key, number>) => void }) {
  const total = CATS.reduce((a, c) => a + weights[c.key], 0);
  return (
    <Section title="Weights" sub={`Relative importance; they're normalized, so the total (${total}) doesn't need to be 100.`}
      right={<button onClick={() => setWeights(DEFAULT_WEIGHTS)} className="flex items-center gap-1 text-xs text-tx-2 hover:text-tx"><RotateCcw size={11} /> Reset</button>}>
      <div className="space-y-2">
        {CATS.map(({ key, name }) => (
          <label key={key} className="flex items-center gap-3 text-[13px]">
            <span className="w-40 text-tx-2">{name}</span>
            <input type="range" min={0} max={40} step={5} value={weights[key]} onChange={(e) => setWeights({ ...weights, [key]: Number(e.target.value) })} className="flex-1 accent-[var(--orange)]" />
            <span className="num w-10 text-right">{total ? Math.round((weights[key] / total) * 100) : 0}%</span>
          </label>
        ))}
      </div>
    </Section>
  );
}
