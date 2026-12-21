import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useBase, type BasePayload, type Cohort } from "../lib/api";
import { money, pct, tone } from "../lib/format";
import { Section, Segmented, Skeleton, axisTick } from "../components/ui";
import ShadowView from "../components/ShadowView";

type Payload = BasePayload;
const BENCH = [["SPY", "S&P 500"], ["QQQ", "Nasdaq-100"]] as const;

export default function Benchmarks() {
  const [params, setParams] = useSearchParams();
  const t = (params.get("vs") === "QQQ" ? "QQQ" : "SPY") as "SPY" | "QQQ";
  const { data, error } = useBase();
  const bench = useMemo(() => {
    if (!data) return null;
    const b = t === "SPY" ? data.spy : data.qqq;
    return {
      ...b, label: t === "SPY" ? "the S&P 500" : "the Nasdaq-100",
      vals: data.series.map((r) => (t === "SPY" ? r.spyVal : r.qqqVal)),
      idx: data.series.map((r) => (t === "SPY" ? r.spy : r.qqq)),
    };
  }, [data, t]);
  return (
    <div className="mx-auto max-w-[1320px] space-y-5 px-12 pb-12 pt-9">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Webull vs the market</h1>
          <p className="mt-1 text-[13px] text-tx-2">Your Webull trades replayed in an index fund: same dollars, same days.</p>
        </div>
        <Segmented value={t} options={BENCH} onChange={(v) => setParams(v === "SPY" ? {} : { vs: v })} />
      </header>
      {error && <div className="card p-5 text-[13px] text-neg">{(error as Error).message}</div>}
      {!data && !error && <Skeleton className="h-[640px]" />}
      {data && bench && <ShadowView base={data} b={bench} />}
      {data && data.cohorts?.length > 0 && <Cohorts rows={data.cohorts} />}
      {data && <Why data={data} />}
    </div>
  );
}

function Why({ data }: { data: Payload }) {
  const w = data.why, S = data.stats;
  let cum = 0;
  const q = w.quarters.map((x) => ({ ...x, cum: ((cum += x.amount) / w.totalBought) * 100 }));
  const simple = w.brokerSimpleReturn;
  return (
    <Section
      title={simple == null ? "Why your broker's return differs" : `Why Webull shows ${pct(simple)} when your time-weighted return is ${pct(S.twr)}`}
      sub="Webull's figure is unrealized P&L ÷ cost basis. Every dollar counts the same whether you invested it in your first month or last week, and most of your money went in recently, so it hasn't had much time to grow.">
      <div className="grid grid-cols-3 gap-3">
        <div className="card bg-page/40 px-4 py-3.5">
          <div className="text-xs text-tx-2">Average time your dollars have been invested</div>
          <div className="num mt-1 text-[22px] font-medium">{w.avgAgeMonths.toFixed(0)} months</div>
          <p className="mt-1 text-xs text-tx-2">The account is {w.accountMonths.toFixed(0)} months old, but a typical dollar has been invested for less than half that time.</p>
        </div>
        <div className="card bg-page/40 px-4 py-3.5">
          <div className="text-xs text-tx-2">Invested in the last 12 months</div>
          <div className="num mt-1 text-[22px] font-medium">{money(w.lastYear)} <span className="text-[15px] text-tx-2">({Math.round((w.lastYear / w.totalBought) * 100)}%)</span></div>
          <p className="mt-1 text-xs text-tx-2">{money(w.last6m)} of it in the last 6 months. Only {money(w.firstYear)} went in during {w.firstYearLabel}, the period with the biggest gains.</p>
        </div>
        <div className="card bg-page/40 px-4 py-3.5 text-[13px]">
          <div className="text-xs text-tx-2">So the measures say different things</div>
          <div className="mt-2 space-y-1">
            {simple != null && <div className="flex justify-between"><span>Simple return (Webull)</span><b className="num">{pct(simple)}</b></div>}
            <div className="flex justify-between"><span>Return on your money (IRR)</span><b className="num">{pct(S.irr)}/yr</b></div>
            <div className="flex justify-between"><span>Time-weighted, timing removed</span><b className="num">{pct(S.twr)}</b></div>
          </div>
          <p className="mt-2 text-xs text-tx-2">To judge your picks against an index, use time-weighted return or the dollar-for-dollar shadow.</p>
        </div>
      </div>
      <h3 className="mb-2 mt-6 text-[13px] font-semibold">When your money went in</h3>
      <div className="h-[230px]">
        <ResponsiveContainer>
          <ComposedChart data={q}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="q" tick={axisTick} axisLine={false} tickLine={false} />
            <YAxis yAxisId="l" tick={axisTick} axisLine={false} tickLine={false} tickFormatter={(v) => money(v)} width={70} />
            <YAxis yAxisId="r" orientation="right" domain={[0, 100]} tick={axisTick} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}%`} width={40} />
            <Tooltip cursor={{ fill: "var(--raised)", opacity: 0.5 }} content={({ active, payload }: any) => active && payload?.length ? (
              <div className="card px-3 py-2 text-xs shadow-lg">
                <div className="mb-1 text-tx-2">{payload[0].payload.q}</div>
                <div className="num">Invested <b>{money(payload[0].payload.amount)}</b></div>
                <div className="num text-tx-2">{payload[0].payload.cum.toFixed(0)}% of all money by then</div>
              </div>) : null} />
            <Bar yAxisId="l" dataKey="amount" fill="var(--chart)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
            <Line yAxisId="r" dataKey="cum" stroke="var(--orange)" strokeWidth={2} dot={{ r: 3, fill: "var(--orange)" }} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </Section>
  );
}

const MIN_YEARS = 0.5; // annualizing a few weeks of return turns noise into huge numbers
const mlabel = (m: string) => new Date(`${m}-15`).toLocaleDateString("en-US", { month: "short", year: "numeric" });
const pts = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)} pts`;
type SortKey = "m" | "invested" | "ret" | "irr" | "edge";
const SORTS: readonly (readonly [SortKey, string])[] = [["m", "Month"], ["edge", "vs S&P"], ["irr", "Annualized"], ["ret", "Return"], ["invested", "Invested"]];

/** Each month's buys followed to today: which month's money did best, on its own and against the same dollars in the S&P 500. */
function Cohorts({ rows }: { rows: Cohort[] }) {
  const [sort, setSort] = useState<SortKey>("m");
  const all = rows.map((r) => ({ ...r, edge: r.ret - r.spyRet, label: mlabel(r.m), long: r.years >= MIN_YEARS }));
  const val = (r: (typeof all)[number], k: SortKey) => (k === "m" ? r.m : k === "irr" ? (r.long && r.irr != null ? r.irr : -Infinity) : r[k]);
  const sorted = [...all].sort((a, b) => (sort === "m" ? (a.m < b.m ? 1 : -1) : (val(b, sort) as number) - (val(a, sort) as number)));
  const long = all.filter((r) => r.long && r.irr != null);
  const bestEdge = all.reduce((a, b) => (b.edge > a.edge ? b : a));
  const worstEdge = all.reduce((a, b) => (b.edge < a.edge ? b : a));
  const bestIrr = long.length ? long.reduce((a, b) => (b.irr! > a.irr! ? b : a)) : null;
  const beat = all.filter((r) => r.edge > 0).length;
  return (
    <Section title="Which month's money did best"
      sub={<>Each month's buys are followed to today as their own pot: the shares bought that month (sold shares come out of the oldest buys first, reinvested dividends stay with the shares that earned them). <b className="font-medium text-tx">vs S&amp;P</b> is the fairest way to rank months: both sides held for exactly the same time, so older months get no head start. <b className="font-medium text-tx">Annualized</b> (IRR) evens out time too, but it's only shown for money invested at least 6 months, because a few weeks' move annualizes to nonsense.</>}>
      <div className="grid grid-cols-3 gap-3">
        <Card label="Beat the S&P 500 by the most" title={bestEdge.label} value={pts(bestEdge.edge)} note={`${pct(bestEdge.ret)} vs ${pct(bestEdge.spyRet)} for the same dollars in the S&P · ${money(bestEdge.invested)} in, mostly ${bestEdge.top.slice(0, 2).join(", ")}`} tone="text-pos" />
        <Card label="Highest annualized return (6+ months)" title={bestIrr?.label ?? "—"} value={bestIrr ? `${pct(bestIrr.irr!)}/yr` : "—"} note={bestIrr ? `S&P 500 ${pct(bestIrr.spyIrr ?? 0)}/yr over the same days · ${money(bestIrr.invested)} → ${money(bestIrr.worth)}` : "No month has been invested 6 months yet"} tone={bestIrr && bestIrr.irr! < 0 ? "text-neg" : "text-pos"} />
        <Card label={worstEdge.edge < 0 ? "Trailed the S&P 500 by the most" : "Smallest lead over the S&P 500"} title={worstEdge.label} value={pts(worstEdge.edge)} note={`${pct(worstEdge.ret)} vs ${pct(worstEdge.spyRet)} · ${beat} of ${all.length} months beat the S&P`} tone={worstEdge.edge < 0 ? "text-neg" : "text-pos"} />
      </div>

      <h3 className="mb-2 mt-6 text-[13px] font-semibold">Return vs the same dollars in the S&amp;P 500, by month bought <span className="font-normal text-tx-3">(percentage points)</span></h3>
      <div className="h-[200px]">
        <ResponsiveContainer>
          <ComposedChart data={all}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={18} />
            <YAxis tick={axisTick} axisLine={false} tickLine={false} tickFormatter={(v) => `${(v * 100).toFixed(0)}`} width={40} />
            <ReferenceLine y={0} stroke="var(--border-strong, var(--border))" />
            <Tooltip cursor={{ fill: "var(--raised)", opacity: 0.5 }} content={({ active, payload }: any) => active && payload?.length ? (
              <div className="card px-3 py-2 text-xs shadow-lg">
                <div className="mb-1 text-tx-2">{payload[0].payload.label} · {money(payload[0].payload.invested)} invested</div>
                <div className="num">Your picks <b>{pct(payload[0].payload.ret)}</b> · S&amp;P <b>{pct(payload[0].payload.spyRet)}</b></div>
                <div className={`num ${tone(payload[0].payload.edge)}`}>{pts(payload[0].payload.edge)}</div>
              </div>) : null} />
            <Bar dataKey="edge" radius={[3, 3, 3, 3]} isAnimationActive={false}>
              {all.map((r) => <Cell key={r.m} fill={r.edge >= 0 ? "var(--pos)" : "var(--neg)"} fillOpacity={0.75} />)}
            </Bar>
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div className="mb-2 mt-6 flex items-center justify-between">
        <h3 className="text-[13px] font-semibold">Every month</h3>
        <Segmented size="sm" value={sort} options={SORTS} onChange={setSort} />
      </div>
      <div className="max-h-[460px] overflow-auto">
        <table className="w-full text-[13px]">
          <thead className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)]">
            <tr className="text-[11px] font-medium tracking-wide text-tx-3">
              <th className="py-2 text-left font-medium">Month</th>
              <th className="py-2 text-right font-medium">Invested</th>
              <th className="py-2 text-right font-medium">Worth today</th>
              <th className="py-2 text-right font-medium">Return</th>
              <th className="py-2 text-right font-medium">Annualized</th>
              <th className="py-2 text-right font-medium">S&amp;P, same dollars</th>
              <th className="py-2 text-right font-medium">vs S&amp;P</th>
              <th className="py-2 pl-5 text-left font-medium">Bought most</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.m} className="border-b border-line last:border-0">
                <td className="py-2">{r.label}</td>
                <td className="num py-2 text-right">{money(r.invested)}</td>
                <td className="num py-2 text-right">{money(r.worth)}</td>
                <td className={`num py-2 text-right ${tone(r.ret)}`}>{pct(r.ret)}</td>
                <td className="num py-2 text-right" title={r.long ? `S&P 500 over the same days: ${r.spyIrr == null ? "n/a" : pct(r.spyIrr) + "/yr"}` : "Invested less than 6 months ago: too short to annualize"}>
                  {r.long && r.irr != null ? <span className={tone(r.irr)}>{pct(r.irr)}/yr</span> : <span className="text-tx-3">—</span>}
                </td>
                <td className="num py-2 text-right text-tx-2">{pct(r.spyRet)}</td>
                <td className={`num py-2 text-right font-medium ${tone(r.edge)}`}>{pts(r.edge)}</td>
                <td className="py-2 pl-5 text-xs text-tx-2">{r.top.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Card({ label, title, value, note, tone: t }: { label: string; title: string; value: string; note: string; tone: string }) {
  return (
    <div className="card bg-page/40 px-4 py-3.5">
      <div className="text-xs text-tx-2">{label}</div>
      <div className="mt-1 flex items-baseline gap-2"><span className="text-[15px] font-medium">{title}</span><span className={`num text-[20px] font-medium ${t}`}>{value}</span></div>
      <p className="mt-1 text-xs text-tx-2">{note}</p>
    </div>
  );
}
