import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Area, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowRight, RefreshCw } from "lucide-react";
import { STATIC, api, useBase, usePositions, useSummary } from "../lib/api";
import { money, plainPct, shortDate, signedMoney } from "../lib/format";
import { Skeleton, axisTick, useChangeTint, useReveal } from "../components/ui";
import { mlab, type SpendingT } from "./Spending";

const asset = (f: string) => `${import.meta.env.BASE_URL}${f}`;
const dayLabel = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
/** a dot on the last point only, so the lead has something to point at */
const endDot = (n: number, color: string) => (props: { cx?: number; cy?: number; index?: number }) =>
  props.index === n - 1 && props.cx != null && props.cy != null
    ? <circle key="end" cx={props.cx} cy={props.cy} r={4} fill={color} stroke="var(--card)" strokeWidth={2} />
    : <g key={props.index} />;
const monthName = (m: string) => new Date(m + "-15T12:00:00").toLocaleDateString("en-US", { month: "long" });

export default function Landing() {
  return (
    <div className="mx-auto max-w-[1320px] px-12 pb-10">
      <Intro />
      <PortfolioGlance />
      <SpendingGlance />
      <footer className="mt-4 flex justify-between border-t border-line pb-2 pt-5 text-xs text-tx-3">
        <span>Pecunia · read-only · {STATIC ? "a frozen demo snapshot" : "your data stays on this Mac"}</span>
        <a href="https://github.com/raghav64/pecunia" className="hover:text-tx">github.com/raghav64/pecunia</a>
      </footer>
    </div>
  );
}

const useSpending = () =>
  useQuery({ queryKey: ["spending"], queryFn: () => api<SpendingT>("/api/analysis/spending").catch(() => null), staleTime: 5 * 60_000 });

function Intro() {
  const { data: s } = useSummary();
  const { data: base } = useBase();
  const { data: sp } = useSpending();
  const value = s?.value ?? base?.stats.actualValue;
  const lead = base ? base.stats.actualValue - base.spy.value : undefined; // computed at the last full refresh
  const cur = sp?.months.at(-1);
  const reveal = useReveal(value != null);
  const tint = useChangeTint(value);
  return (
    <section className="grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] items-center gap-14 pb-16 pt-[72px] max-[1100px]:grid-cols-1">
      <div>
        <img src={asset("pecunia-wordmark-dark.png")} alt="Pecunia" className="mb-7 h-[30px] dark:hidden" />
        <img src={asset("pecunia-wordmark-light.png")} alt="Pecunia" className="mb-7 hidden h-[30px] dark:block" />
        <h1 className="text-[52px] font-[650] leading-[1.06] tracking-[-0.035em] [text-wrap:balance]">
          Where your money goes.<br /><span className="text-tx-2">How it grows.</span>
        </h1>
        <p className="mt-5 max-w-[56ch] text-[17px] leading-relaxed text-tx-2">
          Pecunia puts your credit cards and your brokerage account in one honest view. Every purchase is sorted and compared with your usual
          month. Every dollar you invest is measured against what the same dollars would have done in the S&amp;P 500, on the same days.
        </p>
        {value == null ? <Skeleton className="mt-6 h-12 w-[420px]" /> : (
        <p className={`mt-6 max-w-[58ch] text-[15px] leading-[1.7] ${reveal}`}>
            <>
              Right now your portfolio is worth <b key={tint.n} className={`num -mx-0.5 rounded px-0.5 font-semibold ${tint.cls}`}>{money(value)}</b>
              {cur && <> and you've spent <b className="num font-semibold">{money(cur.total)}</b> on cards in {monthName(cur.m)} so far</>}.
              {lead != null && base && <> At the last full refresh ({dayLabel(base.end)}) {(s?.accounts?.length ?? 1) > 1 ? "your Webull account" : "it"} was <b className={`font-semibold ${lead >= 0 ? "text-pos" : "text-neg"}`}>{money(Math.abs(lead))} {lead >= 0 ? "ahead of" : "behind"}</b> the same dollars in the S&amp;P 500.</>}
            </>
        </p>
        )}
        <div className="mt-7 flex gap-2.5">
          <a href="#portfolio" className="press inline-flex items-center gap-2 rounded-full bg-sel px-[18px] py-2.5 text-[13px] font-medium text-sel-tx">
            Your portfolio <ArrowRight size={15} />
          </a>
          <a href="#spending" className="press inline-flex items-center gap-2 rounded-full border border-line-strong px-[18px] py-2.5 text-[13px] font-medium hover:border-orange">
            Your spending <ArrowRight size={15} />
          </a>
        </div>
        <div className="mt-10 grid grid-cols-3 border-t border-line pt-[18px] text-xs text-tx-2">
          {[["Honest numbers", "Same dollars, same days, every caveat shown."], ["Private by default", STATIC ? "Real data stays on the owner's machine." : "Your data stays on this Mac."], ["Read-only", "It can't trade or move money."]].map(([t, d], i) => (
            <div key={t} className={i ? "border-l border-line pl-[18px]" : "pr-[18px]"}><b className="mb-0.5 block text-[13px] font-semibold text-tx">{t}</b>{d}</div>
          ))}
        </div>
      </div>
      <ShadowChart />
    </section>
  );
}

function ShadowChart() {
  const { data: base } = useBase();
  const rows = useMemo(() => base?.series.filter((_, i, a) => i % 2 === 0 || i === a.length - 1), [base]);
  const reveal = useReveal(!!rows);
  if (!base || !rows) return <Skeleton className="h-[340px] rounded-[20px]" />;
  const last = rows[rows.length - 1];
  // one tick rule in both themes: the start, then the first day of each new year
  const yearTicks = [rows[0].d, ...rows.filter((r, i) => i > 0 && r.d.slice(0, 4) !== rows[i - 1].d.slice(0, 4)).map((r) => r.d)];
  // the tag sits in the reserved right margin, level with the midpoint of the two line ends
  const peak = Math.max(...rows.map((r) => Math.max(r.v, r.spyVal)));
  const tagTop = Math.min(92, Math.max(8, (1 - (last.v + last.spyVal) / 2 / peak) * 100));
  const lead = last.v - last.spyVal;
  return (
    <figure className={`card px-6 pb-4 pt-5 ${reveal}`} aria-label="Your portfolio compared with the same dollars in the S&P 500">
      <div className="mb-3 flex items-baseline justify-between">
        <figcaption className="text-[13px] font-semibold">You vs the same dollars in the S&amp;P 500 <span className="font-normal text-tx-2">through {dayLabel(base.end)}</span></figcaption>
        <div className="flex gap-4 text-xs text-tx-2">
          <span className="flex items-center gap-1.5"><i className="w-3.5 border-t-[2.5px] border-chart" />You</span>
          <span className="flex items-center gap-1.5"><i className="w-3.5 border-t-2 border-dashed border-bench" />S&amp;P 500</span>
          <span className="flex items-center gap-1.5"><i className="w-3.5 border-t-2 border-dotted border-tx-3" />Put in</span>
        </div>
      </div>
      <div className="relative h-[280px]">
        <ResponsiveContainer>
          <ComposedChart data={rows} margin={{ top: 8, right: 104, left: 18, bottom: 0 }}>
            <defs>
              <linearGradient id="landing-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--chart-fill)" stopOpacity={0.35} /><stop offset="1" stopColor="var(--chart-fill)" stopOpacity={0.04} />
              </linearGradient>
            </defs>
            <XAxis dataKey="d" ticks={yearTicks} interval={0} tickFormatter={(d) => d.slice(0, 4)} tick={axisTick} axisLine={false} tickLine={false} />
            <YAxis hide domain={[0, "dataMax"]} />
            <Tooltip cursor={{ stroke: "var(--border-strong)" }} content={({ active, payload }) => {
              const r = active && (payload?.[0]?.payload as (typeof rows)[number]);
              if (!r) return null;
              return (
                <div className="card px-3 py-2 text-xs shadow-lg">
                  <div className="font-medium">{shortDate(r.d)}</div>
                  <div className="num">You {money(r.v)}</div>
                  <div className="num text-tx-2">S&amp;P 500 {money(r.spyVal)}</div>
                  <div className="num text-tx-3">Put in {money(r.inv)}</div>
                </div>
              );
            }} />
            <Area dataKey="v" stroke="none" fill="url(#landing-fill)" isAnimationActive={false} />
            <Line dataKey="inv" stroke="var(--tx-3)" strokeWidth={1.5} strokeDasharray="2 4" dot={false} isAnimationActive={false} />
            <Line dataKey="spyVal" stroke="var(--bench)" strokeWidth={2} strokeDasharray="5 4" dot={endDot(rows.length, "var(--bench)")} isAnimationActive={false} />
            <Line dataKey="v" stroke="var(--chart)" strokeWidth={2.5} dot={endDot(rows.length, "var(--chart)")} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
        <span className="card absolute right-0 rounded-[10px] px-2.5 py-1.5 text-xs leading-tight shadow-[0_6px_18px_-8px_rgba(0,0,0,.35)]" style={{ top: `calc(${tagTop}% - 22px)` }}>
          {lead >= 0 ? "Ahead by" : "Behind by"}<br /><b className={`num ${lead >= 0 ? "text-pos" : "text-neg"}`}>{money(Math.abs(lead))}</b>
        </span>
      </div>
    </figure>
  );
}

function GoDeeper({ items }: { items: [string, string, string][] }) {
  return (
    <nav className="divide-y divide-line">
      {items.map(([to, t, d]) => (
        <Link key={to} to={to} className="group -mx-3 flex items-center justify-between gap-3 rounded-xl px-3 py-[11px] transition-colors hover:bg-raised/55">
          <span><b className="block text-[13px] font-semibold">{t}</b><span className="block text-xs text-tx-2">{d}</span></span>
          <ArrowRight size={16} className="flex-none text-tx-3 transition-colors group-hover:text-orange" />
        </Link>
      ))}
    </nav>
  );
}

function Glance({ id, title, sub, children, stretch = false, aside }: { id: string; title: string; sub: string; children: React.ReactNode; stretch?: boolean; aside?: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-6 pb-14 pt-5">
      <div className="flex items-baseline justify-between gap-6">
        <h2 id={`${id}-h`} className="text-2xl font-semibold tracking-[-0.025em]">{title}</h2>
        {aside}
      </div>
      <p className="mb-[18px] mt-1 max-w-[70ch] text-tx-2">{sub}</p>
      <div className={`grid grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)_minmax(0,.95fr)] ${stretch ? "items-stretch" : "items-start"} gap-4 max-[1100px]:grid-cols-1`}>{children}</div>
    </section>
  );
}

const Panel = ({ title, note, children, className = "" }: { title?: string; note?: string; children: React.ReactNode; className?: string }) => (
  <div className={`card px-6 py-5 ${className}`}>
    {title && <h3 className="mb-3 text-[13px] font-semibold">{title}{note && <span className="ml-1.5 font-normal text-tx-2">{note}</span>}</h3>}
    {children}
  </div>
);

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)} days ago`;
};

/** When the cards last synced, and a one-click sync (cursor-based: only what changed since last time). */
function CardSync({ items }: { items: SpendingT["items"] }) {
  const qc = useQueryClient();
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const last = items.map((i) => i.last_sync).filter(Boolean).sort().at(-1);
  if (!items.length) return null;
  async function sync() {
    setState("busy");
    try {
      const r = await api<{ ok: boolean }>("/api/plaid/sync", { method: "POST" });
      setState(r.ok ? "idle" : "error");
      qc.invalidateQueries({ queryKey: ["spending"] });
      qc.invalidateQueries({ queryKey: ["plaid-status"] });
    } catch { setState("error"); }
  }
  return (
    <span className="flex items-center gap-2 text-xs text-tx-2">
      {state === "error" ? <span className="text-neg">Sync failed: open Spending for details</span> : <span>Cards synced {last ? ago(last) : "never"}</span>}
      <button onClick={sync} disabled={state === "busy"} className="press inline-flex items-center gap-1.5 rounded-full border border-line-strong px-3 py-1 font-medium text-tx hover:border-orange disabled:opacity-60">
        <RefreshCw size={12} className={state === "busy" ? "animate-spin" : ""} /> {state === "busy" ? "Syncing…" : "Sync now"}
      </button>
    </span>
  );
}

function Bars({ rows, max, fmt }: { rows: [string, number][]; max: number; fmt: (v: number) => string }) {
  return (
    <ul className="flex flex-col gap-[9px]">
      {rows.map(([k, v]) => (
        <li key={k} className="grid grid-cols-[110px_1fr_64px] items-center gap-2.5 text-[13px]">
          <span className="truncate font-medium">{k}</span>
          <span className="h-2 overflow-hidden rounded-full bg-raised"><i className="block h-full rounded-full bg-chart opacity-85" style={{ width: `${Math.max(2, (v / max) * 100)}%` }} /></span>
          <span className="num text-right text-tx-2">{fmt(v)}</span>
        </li>
      ))}
    </ul>
  );
}

function PortfolioGlance() {
  const { data: base } = useBase();
  const { data: s } = useSummary();
  const { data: pos } = usePositions();
  const value = s?.value ?? base?.stats.actualValue ?? 0;
  const invested = base?.stats.netInvested ?? 0;
  const multi = (s?.accounts?.length ?? 1) > 1;
  const webull = s?.webullValue ?? value; // money put in is only known for Webull, so the gain compares Webull with it
  const total = pos ? pos.positions.reduce((a, p) => a + p.value, 0) + pos.cash : 0;
  const all = s?.total; // every account: gain vs money put in (Webull) / cost of current holdings (other brokers)
  const brokers = s?.byBroker ?? [];
  // the same stock held in several accounts counts once
  const holdings = useMemo(() => {
    const by = new Map<string, number>();
    (pos?.positions ?? []).forEach((p) => by.set(p.symbol, (by.get(p.symbol) ?? 0) + p.value));
    return [...by].sort((a, b) => b[1] - a[1]);
  }, [pos]);
  const tint = useChangeTint(s?.value);
  return (
    <Glance id="portfolio" title="Your portfolio at a glance" sub="Value, returns and where the money sits. Each page on the right opens the full analysis.">
      <Panel>
        {!base ? <Skeleton className="h-48" /> : (
          <>
            <div key={tint.n} className={`num -mx-1.5 w-fit rounded-lg px-1.5 text-[34px] font-medium leading-tight tracking-[-0.02em] ${tint.cls}`}>{money(value)}</div>
            <div className="mb-3.5 text-[13px] text-tx-2">
              {all && multi ? (
                <><span className={`num ${all.gain >= 0 ? "text-pos" : "text-neg"}`}>{signedMoney(all.gain)}</span> across {all.accounts.length} accounts{s ? " · live" : ""}
                  <span className="block text-xs">{brokers.map((b) => `${b.broker} ${b.gain >= 0 ? "+" : "−"}${money(Math.abs(b.gain))}`).join(" · ")}</span></>
              ) : (
                <><span className={`num ${webull >= invested ? "text-pos" : "text-neg"}`}>{signedMoney(webull - invested)}</span> on {money(invested)} put in{s ? " · live" : ""}</>
              )}
            </div>
            <p className="mb-1 text-xs text-tx-2">{multi ? "Webull account, compared" : "Compared"} at the last full refresh, {dayLabel(base.end)}</p>
            <dl className="grid grid-cols-[1fr_auto] text-[13px] [&>dd]:border-t [&>dd]:border-line [&>dd]:py-[11px] [&>dd]:text-right [&>dt]:border-t [&>dt]:border-line [&>dt]:py-[11px] [&>dt]:text-tx-2">
              <dt>Lead over the S&amp;P 500</dt><dd className={`num ${base.stats.actualValue - base.spy.value >= 0 ? "text-pos" : "text-neg"}`}>{signedMoney(base.stats.actualValue - base.spy.value)}</dd>
              <dt>Lead over the Nasdaq-100</dt><dd className={`num ${base.stats.actualValue - base.qqq.value >= 0 ? "text-pos" : "text-neg"}`}>{signedMoney(base.stats.actualValue - base.qqq.value)}</dd>
              <dt>Yearly return since {base.series[0]?.d.slice(0, 4)}</dt>
              <dd><span className="num">{plainPct(base.stats.irr)}</span><small className="block text-[11px] text-tx-2">S&amp;P <span className="num">{base.spy.irr == null ? "–" : plainPct(base.spy.irr)}</span> on the same dollars</small></dd>
            </dl>
          </>
        )}
      </Panel>
      <Panel title="Largest holdings" note="share of portfolio">
        {!pos ? <Skeleton className="h-40" /> : (
          <>
            <Bars rows={holdings.slice(0, 6).map(([sym, v]) => [sym, (v / total) * 100])} max={((holdings[0]?.[1] ?? 0) / total) * 100 || 1} fmt={(v) => `${v.toFixed(1)}%`} />
            <p className="mt-3 text-xs text-tx-2">and {Math.max(0, holdings.length - 6)} more · plus {money(pos.cash)} cash · <Link to="/portfolio" className="underline hover:text-tx">all positions</Link></p>
            {multi && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
                {brokers.map((b) => (
                  <Link key={b.broker} to={`/portfolio?broker=${encodeURIComponent(b.broker)}`} className="press rounded-full border border-line px-3 py-1 text-xs hover:border-orange">
                    <b className="font-semibold">{b.broker}</b> <span className="num text-tx-2">{money(b.value)}</span>
                  </Link>
                ))}
              </div>
            )}
          </>
        )}
      </Panel>
      <Panel title="Go deeper">
        <GoDeeper items={[
          ["/portfolio", "Portfolio", "Live value, watchlist, positions and allocation"],
          ["/analysis/benchmarks", "S&P 500 / Nasdaq", "Same dollars, same dates: who's ahead over time"],
          ["/analysis/compare", "Compare any ticker", "Replay your deposits into any stock or fund"],
          ["/analysis/dips", "Dip buying", "Your best months and the news behind each sell-off"],
          ["/analysis/sectors", "Re-orient", "Sector picks, a $X calculator and a mix builder"],
          ["/analysis/data", "Trades & data", "Every trade, the method, and a check against Webull"],
        ]} />
      </Panel>
    </Glance>
  );
}

function SpendingGlance() {
  const { data: sp, isLoading } = useSpending();
  const byId = useMemo(() => Object.fromEntries((sp?.transactions ?? []).map((t) => [t.id, t])), [sp]);
  if (!isLoading && !sp?.months.length) {
    return (
      <Glance id="spending" title="Your spending at a glance" sub="Connect a card to see every purchase here, compared with your usual month.">
        <Panel className="col-span-full flex items-center justify-between">
          <span className="text-[13px] text-tx-2">No card data yet. Cards connect through Plaid, read-only, and transactions stay on this Mac.</span>
          <Link to="/analysis/spending" className="press inline-flex items-center gap-2 rounded-full bg-sel px-4 py-2 text-[13px] font-medium text-sel-tx">Connect a card <ArrowRight size={14} /></Link>
        </Panel>
      </Glance>
    );
  }
  const months = sp?.months.slice(-12) ?? [];
  const cur = months.at(-1), prev = months.at(-2);
  const trail = sp ? sp.months.slice(-8, -2) : [];
  const usual = trail.length ? trail.reduce((a, m) => a + m.total, 0) / trail.length : 0;
  const daysIn = cur ? (cur.m === new Date().toISOString().slice(0, 7) ? new Date().getDate() : null) : null;
  // keep one outlier month from flattening the rest: cap the scale at 2.2× usual and mark the clipped bar
  const cap = Math.max(usual * 2.2, ...months.filter((m) => m.total <= usual * 2.2).map((m) => m.total), 1);
  const odd = (sp?.unusual ?? []).map((u) => ({ ...u, t: byId[u.id] })).filter((r) => r.t).sort((a, b) => b.t.date.localeCompare(a.t.date)).slice(0, 5);
  const cats = prev ? (Object.entries(prev.byCategory).filter(([, v]) => v > 0).slice(0, 6) as [string, number][]) : [];
  const vs = prev ? prev.total - usual : 0;
  return (
    <Glance id="spending" stretch aside={STATIC ? undefined : <CardSync items={sp?.items ?? []} />} title="Your spending at a glance" sub="Every card in one place, compared with your usual month. Card payments and transfers are left out.">
      <Panel className="flex flex-col">
        {!sp || !cur ? <Skeleton className="h-52" /> : (
          <>
            <p className="mb-2 text-[15px] leading-relaxed">
              <b className="num font-semibold">{money(cur.total)}</b> in {monthName(cur.m)}{daysIn ? <> so far ({daysIn} day{daysIn === 1 ? "" : "s"} in)</> : null}.
              {prev && <> {monthName(prev.m)} came to <b className="num font-semibold">{money(prev.total)}</b>, {Math.abs(vs) < usual * 0.05 ? "about your usual" : vs > 0 ? "above your usual" : "below your usual"} of <span className="num">{money(usual)}</span>.</>}
            </p>
            {usual > 0 && <p className="flex items-center gap-1.5 text-xs text-tx-2"><i className="w-4 border-t-[1.5px] border-dashed border-tx-2" />usual month · <span className="num">{money(usual)}</span></p>}
            <div className="relative mt-3 flex min-h-[150px] flex-1 items-end gap-1.5" role="img" aria-label={`Spending by month, last ${months.length} months`}>
              {months.map((m) => {
                const partial = m.m === cur.m && daysIn != null, clipped = m.total > cap;
                return (
                  <div key={m.m} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5" title={`${mlab(m.m)}: ${money(m.total)}`}>
                    {clipped && <span className="num text-[10.5px] text-tx-2">{money(m.total / 1000, 1)}k</span>}
                    <span className={`w-full rounded-t-[4px] rounded-b-[2px] ${partial ? "bg-[repeating-linear-gradient(135deg,var(--orange)_0_4px,color-mix(in_oklab,var(--orange)_55%,transparent)_4px_8px)]" : "bg-chart opacity-55"}`}
                      style={{ height: `${Math.min(m.total, cap) / cap * (clipped ? 86 : 100)}%` }} />
                    <span className="num text-[10.5px] text-tx-2">{mlab(m.m, false)}</span>
                  </div>
                );
              })}
              {usual > 0 && (
                <span className="pointer-events-none absolute inset-x-0 border-t-[1.5px] border-dashed border-tx-2" style={{ bottom: `calc((100% - 22px) * ${usual / cap} + 22px)` }} />
              )}
            </div>
          </>
        )}
      </Panel>
      <div className="flex flex-col gap-4">
        <Panel title={prev ? `Where ${monthName(prev.m)} went` : "Top categories"} note="top categories">
          {!sp ? <Skeleton className="h-40" /> : <Bars rows={cats} max={cats[0]?.[1] ?? 1} fmt={(v) => money(v)} />}
        </Panel>
        <Panel className="!py-3">
          <GoDeeper items={[["/analysis/spending", "Spending", "Month by month, by category, every transaction"], ["/analysis/spending-trends", "Spending trends", "Each category over the year, cards, merchants"]]} />
        </Panel>
      </div>
        <Panel title="Worth a look" note="unusual charges" className="h-full">
          {!sp ? <Skeleton className="h-28" /> : odd.length === 0 ? <p className="text-[13px] text-tx-2">Nothing unusual lately.</p> : (
            <ul className="divide-y divide-line">
              {odd.map(({ t, times }) => (
                <li key={t.id} className="flex justify-between gap-3 py-2.5 first:pt-0.5">
                  <div className="min-w-0"><b className="block truncate text-[13px] font-semibold">{t.merchant}</b><small className="text-xs text-tx-2">{dayLabel(t.date)} · {t.category}</small></div>
                  <div className="text-right"><span className="num text-[13px]">{money(t.amount, 2)}</span><small className="block text-xs text-orange">{times.toFixed(1)}× typical</small></div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
    </Glance>
  );
}
