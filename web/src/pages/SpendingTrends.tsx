import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { money, plainPct, signedMoney } from "../lib/format";
import { Section, Segmented, Skeleton, axisTick } from "../components/ui";
import { mlab, type SpendingT, type Txn } from "./Spending";

const RANGES = [["12", "12 months"], ["24", "24 months"]] as const;
const SCALES = [["row", "Per category"], ["all", "Overall"]] as const;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const compact = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : Math.round(v).toString());
/** sequential single-hue fill: stronger = more spend */
const heat = (k: number) => `color-mix(in oklab, var(--chart) ${Math.round(6 + 74 * Math.max(0, Math.min(1, k)))}%, transparent)`;

export default function SpendingTrends() {
  const { data, error, isLoading } = useQuery({ queryKey: ["spending"], queryFn: () => api<SpendingT>("/api/analysis/spending").catch(() => null) });
  return (
    <div className="mx-auto max-w-[1320px] space-y-5 px-12 pb-12 pt-9">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Spending trends</h1>
        <p className="mt-1 text-[13px] text-tx-2">Deep dives across months: how each category moves through the year, year over year, which days and cards you spend on, and which merchants are growing.</p>
      </header>
      {error && <div className="card p-5 text-[13px] text-neg">{(error as Error).message}</div>}
      {isLoading && <Skeleton className="h-[700px]" />}
      {!isLoading && !data?.months.length && (
        <div className="card px-6 py-5 text-[13px] text-tx-2">No spending data yet. Connect a card on the <Link to="/analysis/spending" className="underline">Spending</Link> page first.</div>
      )}
      {data && data.months.length > 0 && <Body sp={data} />}
    </div>
  );
}

function Body({ sp }: { sp: SpendingT }) {
  const [range, setRange] = useState<"12" | "24">("12");
  const months = sp.months.slice(-Number(range));
  const spend = useMemo(() => sp.transactions.filter((t) => !t.excluded && !t.pending), [sp]);
  const inRange = useMemo(() => spend.filter((t) => t.date.slice(0, 7) >= months[0].m), [spend, months]);
  const cats = useMemo(() => {
    const tot: Record<string, number> = {};
    for (const m of months) for (const [c, v] of Object.entries(m.byCategory)) tot[c] = (tot[c] ?? 0) + v;
    return Object.entries(tot).filter(([, v]) => v >= 20).sort((a, b) => b[1] - a[1]).map(([c]) => c);
  }, [months]);
  const firstByCard = useMemo(() => {
    const f: Record<string, string> = {};
    for (const t of spend) if (!f[t.account] || t.date < f[t.account]) f[t.account] = t.date;
    return f;
  }, [spend]);
  const shortHistory = Object.entries(firstByCard).filter(([, d]) => d.slice(0, 7) > months[0].m);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented value={range} options={RANGES} onChange={setRange} />
        {shortHistory.length > 0 && (
          <p className="text-xs text-tx-2">
            Shorter history for {shortHistory.map(([a, d]) => `${a} (from ${mlab(d.slice(0, 7))})`).join(", ")}: earlier months undercount spending on those cards.
          </p>
        )}
      </div>
      <Heatmap months={months} cats={cats} />
      <SmallMultiples months={months} cats={cats} />
      <div className="grid grid-cols-2 items-start gap-5">
        <YearOverYear sp={sp} />
        <Weekdays txns={inRange} months={months.length} />
      </div>
      <CardsByCategory txns={inRange} cats={cats} />
      <MerchantMovers spend={spend} />
    </>
  );
}

function Heatmap({ months, cats }: { months: SpendingT["months"]; cats: string[] }) {
  const [scale, setScale] = useState<"row" | "all">("row");
  const all = Math.max(...months.flatMap((m) => Object.values(m.byCategory)), 1);
  return (
    <Section title="Category × month" sub="Darker = more spending. 'Per category' shades each row against its own peak to show seasonality; 'Overall' compares categories with each other."
      right={<Segmented size="sm" value={scale} options={SCALES} onChange={setScale} />}>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-[2px] text-xs">
          <thead>
            <tr className="text-[10.5px] text-tx-3">
              <th className="pb-1 pr-2 text-left font-medium">CATEGORY</th>
              {months.map((m) => <th key={m.m} className="num pb-1 font-medium">{mlab(m.m, false)}{m.m.endsWith("-01") && <div className="text-[10.5px]">{m.m.slice(0, 4)}</div>}</th>)}
              <th className="pb-1 pl-2 text-right font-medium">AVG/MO</th>
            </tr>
          </thead>
          <tbody>
            {cats.map((c) => {
              const vals = months.map((m) => m.byCategory[c] ?? 0);
              const peak = Math.max(...vals, 1), avg = vals.reduce((s, v) => s + v, 0) / vals.length;
              return (
                <tr key={c}>
                  <td className="whitespace-nowrap pr-2 font-medium">{c}</td>
                  {vals.map((v, i) => (
                    <td key={months[i].m} title={`${c} · ${mlab(months[i].m)}: ${money(v)}`}
                      className="num h-7 min-w-[38px] rounded text-center text-tx" style={{ background: v > 0 ? heat(v / (scale === "row" ? peak : all)) : "var(--raised)" }}>
                      {v >= 1 ? compact(v) : ""}
                    </td>
                  ))}
                  <td className="num pl-2 text-right text-tx-2">{money(avg)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function SmallMultiples({ months, cats }: { months: SpendingT["months"]; cats: string[] }) {
  return (
    <Section title="Each category over time" sub="Monthly spend with the period average (dashed). The change compares the last 3 months with the 3 before.">
      <div className="grid grid-cols-3 gap-3">
        {cats.map((c) => {
          const rows = months.map((m) => ({ m: m.m, v: Math.max(0, m.byCategory[c] ?? 0) }));
          const avg = rows.reduce((s, r) => s + r.v, 0) / rows.length;
          const last3 = rows.slice(-3).reduce((s, r) => s + r.v, 0), prev3 = rows.slice(-6, -3).reduce((s, r) => s + r.v, 0);
          const ch = prev3 > 0 ? last3 / prev3 - 1 : null;
          return (
            <div key={c} className="rounded-xl border border-line px-4 pb-2 pt-3">
              <div className="flex items-baseline justify-between">
                <span className="text-[13px] font-semibold">{c}</span>
                <span className="num text-xs text-tx-2">{money(avg)}/mo</span>
              </div>
              <div className={`num text-[11px] ${ch == null ? "text-tx-3" : Math.abs(ch) < 0.1 ? "text-tx-2" : ch > 0 ? "text-neg" : "text-pos"}`}>
                {ch == null ? "new in the last 3 months" : `${ch >= 0 ? "▲" : "▼"} ${plainPct(Math.abs(ch), 0)} last 3 months vs the 3 before`}
              </div>
              <div className="mt-1 h-[86px]">
                <ResponsiveContainer>
                  <BarChart data={rows} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
                    <XAxis dataKey="m" hide />
                    <YAxis hide domain={[0, "dataMax"]} />
                    <Tooltip cursor={{ fill: "var(--raised)", opacity: 0.5 }} content={({ active, payload }) => {
                      const r = active && (payload?.[0]?.payload as { m: string; v: number });
                      return r ? <div className="card px-2.5 py-1.5 text-xs shadow-lg">{mlab(r.m)}: <span className="num">{money(r.v)}</span></div> : null;
                    }} />
                    <ReferenceLine y={avg} stroke="var(--tx-3)" strokeDasharray="3 3" />
                    <Bar dataKey="v" fill="var(--chart)" fillOpacity={0.85} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="num flex justify-between text-[10.5px] text-tx-3"><span>{mlab(rows[0].m, false)}</span><span>{mlab(rows[rows.length - 1].m, false)}</span></div>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function YearOverYear({ sp }: { sp: SpendingT }) {
  const last = sp.months[sp.months.length - 1].m;
  const [y, mm] = [Number(last.slice(0, 4)), last.slice(5)];
  const cur = sp.months.filter((m) => m.m.startsWith(`${y}-`) && m.m <= last);
  const prev = sp.months.filter((m) => m.m.startsWith(`${y - 1}-`) && m.m.slice(5) <= mm);
  if (!prev.length) return <Section title="Year over year"><p className="text-[13px] text-tx-2">Needs at least some of last year's history to compare.</p></Section>;
  const sum = (ms: typeof cur) => ms.reduce((acc, m) => { for (const [c, v] of Object.entries(m.byCategory)) acc[c] = (acc[c] ?? 0) + v; return acc; }, {} as Record<string, number>);
  const a = sum(cur), b = sum(prev);
  const rows = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .map((c) => ({ c, now: a[c] ?? 0, then: b[c] ?? 0, d: (a[c] ?? 0) - (b[c] ?? 0) }))
    .filter((r) => r.now >= 20 || r.then >= 20).sort((x, z) => Math.abs(z.d) - Math.abs(x.d));
  const max = Math.max(...rows.map((r) => Math.abs(r.d)), 1);
  const totNow = Object.values(a).reduce((s, v) => s + v, 0), totThen = Object.values(b).reduce((s, v) => s + v, 0);
  const label = `Jan–${mlab(last, false)}`;
  return (
    <Section title={`Year over year · ${label}`} sub={`${y}: ${money(totNow)} vs ${y - 1}: ${money(totThen)} (${signedMoney(totNow - totThen)}). Same months each year; biggest changes first.`}>
      <table className="w-full text-[13px]">
        <thead><tr className="border-b border-line text-[11px] tracking-wide text-tx-3">
          <th className="pb-2 text-left font-medium">CATEGORY</th><th className="pb-2 text-right font-medium">{y - 1}</th><th className="pb-2 text-right font-medium">{y}</th><th className="w-[38%] pb-2 text-center font-medium">CHANGE</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.c} className="border-b border-line last:border-0">
              <td className="py-1.5 font-medium">{r.c}</td>
              <td className="num py-1.5 text-right text-tx-2">{money(r.then)}</td>
              <td className="num py-1.5 text-right">{money(r.now)}</td>
              <td className="py-1.5 pl-3">
                <div className="flex items-center gap-2">
                  <div className="relative h-2 flex-1">
                    <div className="absolute inset-y-0 left-1/2 w-px bg-line-strong" />
                    <div className={`absolute inset-y-0 rounded-full ${r.d > 0 ? "left-1/2 bg-neg" : "right-1/2 bg-pos"}`} style={{ width: `${(Math.abs(r.d) / max) * 50}%`, opacity: 0.75 }} />
                  </div>
                  <span className={`num w-16 text-right text-xs ${r.d > 0 ? "text-neg" : "text-pos"}`}>{signedMoney(r.d)}</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

function Weekdays({ txns, months }: { txns: Txn[]; months: number }) {
  const per = DAYS.map(() => ({ v: 0, n: 0 }));
  for (const t of txns) {
    const d = (new Date(t.date + "T12:00:00").getDay() + 6) % 7;
    per[d].v += t.amount; per[d].n++;
  }
  const weeks = (months * 30.4) / 7;
  const rows = DAYS.map((d, i) => ({ d, v: per[i].v / weeks, n: per[i].n / weeks }));
  const total = per.reduce((s, x) => s + x.v, 0);
  const weekend = (per[5].v + per[6].v) / (total || 1);
  const top = [...rows].sort((a, b) => b.v - a.v)[0];
  return (
    <Section title="Day of the week" sub={`Average spend per weekday. ${top.d} is your biggest day; weekends are ${plainPct(weekend, 0)} of spending (2 of 7 days = 29%).`}>
      <div className="h-[220px]">
        <ResponsiveContainer>
          <BarChart data={rows} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
            <XAxis dataKey="d" tick={axisTick} axisLine={false} tickLine={false} />
            <YAxis tickFormatter={(v) => money(v)} tick={axisTick} axisLine={false} tickLine={false} width={52} />
            <Tooltip cursor={{ fill: "var(--raised)", opacity: 0.5 }} content={({ active, payload }) => {
              const r = active && (payload?.[0]?.payload as (typeof rows)[number]);
              return r ? <div className="card px-2.5 py-1.5 text-xs shadow-lg">{r.d}: <span className="num">{money(r.v)}</span> avg · {r.n.toFixed(1)} purchases</div> : null;
            }} />
            <Bar dataKey="v" radius={[4, 4, 0, 0]} isAnimationActive={false} fill="var(--chart)" fillOpacity={0.85} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Section>
  );
}

function CardsByCategory({ txns, cats }: { txns: Txn[]; cats: string[] }) {
  const cards = [...new Set(txns.map((t) => t.account))].sort();
  const m: Record<string, Record<string, number>> = {};
  for (const t of txns) ((m[t.category] ??= {})[t.account] = (m[t.category]?.[t.account] ?? 0) + t.amount);
  const cardTot = Object.fromEntries(cards.map((a) => [a, txns.filter((t) => t.account === a).reduce((s, t) => s + t.amount, 0)]));
  return (
    <Section title="Which card for what" sub="Spending per category on each card over the period. The shading shows each category's main card: useful for checking that every category goes on the card that earns the most for it.">
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-[2px] text-xs">
          <thead><tr className="text-[11px] text-tx-3">
            <th className="pb-1 text-left font-medium">CATEGORY</th>
            {cards.map((a) => <th key={a} className="pb-1 text-right font-medium">{a}</th>)}
          </tr></thead>
          <tbody>
            {cats.map((c) => {
              const row = m[c] ?? {}, tot = Object.values(row).reduce((s, v) => s + Math.max(0, v), 0) || 1;
              return (
                <tr key={c}>
                  <td className="whitespace-nowrap pr-2 font-medium">{c}</td>
                  {cards.map((a) => {
                    const v = row[a] ?? 0, share = Math.max(0, v) / tot;
                    return (
                      <td key={a} className="num rounded px-2 py-1 text-right" style={{ background: share > 0 ? heat(share) : undefined }} title={`${c} on ${a}: ${money(v)} (${plainPct(share, 0)})`}>
                        {Math.abs(v) >= 1 ? <>{money(v)} <span className="text-[10.5px] text-tx-2">{plainPct(share, 0)}</span></> : <span className="text-tx-3">–</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            <tr className="font-medium">
              <td className="pt-1">Total</td>
              {cards.map((a) => <td key={a} className="num pt-1 text-right">{money(cardTot[a])}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function MerchantMovers({ spend }: { spend: Txn[] }) {
  const end = spend.reduce((mx, t) => (t.date > mx ? t.date : mx), "");
  const day = (d: string) => Date.parse(d + "T12:00:00") / 864e5;
  const e = day(end);
  const cur: Record<string, number> = {}, prev: Record<string, number> = {}, first: Record<string, string> = {};
  for (const t of spend) {
    const age = e - day(t.date);
    if (age < 90) cur[t.merchant] = (cur[t.merchant] ?? 0) + t.amount;
    else if (age < 180) prev[t.merchant] = (prev[t.merchant] ?? 0) + t.amount;
    if (!first[t.merchant] || t.date < first[t.merchant]) first[t.merchant] = t.date;
  }
  const names = [...new Set([...Object.keys(cur), ...Object.keys(prev)])];
  const rows = names.map((n) => ({ n, now: cur[n] ?? 0, then: prev[n] ?? 0, d: (cur[n] ?? 0) - (prev[n] ?? 0), isNew: e - day(first[n]) < 90 }));
  const up = rows.filter((r) => r.d > 25 && !r.isNew).sort((a, b) => b.d - a.d).slice(0, 8);
  const down = rows.filter((r) => r.d < -25).sort((a, b) => a.d - b.d).slice(0, 8);
  const fresh = rows.filter((r) => r.isNew && r.now >= 25).sort((a, b) => b.now - a.now).slice(0, 8);
  const List = ({ title, items, val }: { title: string; items: typeof rows; val: (r: (typeof rows)[number]) => React.ReactNode }) => (
    <div>
      <h3 className="mb-2 text-[12px] font-semibold text-tx-2">{title}</h3>
      {items.length === 0 ? <p className="text-xs text-tx-3">None.</p> : items.map((r) => (
        <div key={r.n} className="flex justify-between border-b border-line py-1.5 text-[13px] last:border-0">
          <span className="truncate pr-3">{r.n}</span>{val(r)}
        </div>
      ))}
    </div>
  );
  return (
    <Section title="Merchant movers" sub="The last 90 days compared with the 90 days before.">
      <div className="grid grid-cols-3 gap-6">
        <List title="Spending more" items={up} val={(r) => <span className="num text-neg">{signedMoney(r.d)} <span className="text-[11px] text-tx-3">({money(r.now)})</span></span>} />
        <List title="Spending less" items={down} val={(r) => <span className="num text-pos">{signedMoney(r.d)} <span className="text-[11px] text-tx-3">({money(r.now)})</span></span>} />
        <List title="New merchants" items={fresh} val={(r) => <span className="num">{money(r.now)} <span className="text-[11px] text-tx-3">since {first[r.n].slice(5)}</span></span>} />
      </div>
    </Section>
  );
}
