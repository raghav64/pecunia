import AskBox from "../components/AskBox";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Area, ComposedChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { STATIC, brokerOf, useHistory, useSinceYear, useLiveStream, usePositions, useQuotes, useSettings, useSummary, type BrokerTotal, type HistoryPoint, type Position, type Quote } from "../lib/api";
import { clock, longDate, money, pct, plainPct, shortDate, signedMoney, tone } from "../lib/format";
import { useChangeTint, useReveal } from "../components/ui";
import Accounts from "../components/Accounts";

const RANGES = ["1W", "1M", "3M", "YTD", "1Y", "ALL"] as const;
const INDEXES = [["SPY", "S&P 500"], ["QQQ", "Nasdaq-100"]] as const;

/** Which broker the page is drilled into (?broker=Robinhood); "All accounts" by default. */
function useBroker(): [string, (b: string) => void] {
  const [params, setParams] = useSearchParams();
  const b = params.get("broker") ?? "All accounts";
  return [b, (v) => { if (v === "All accounts") params.delete("broker"); else params.set("broker", v); setParams(params, { replace: true }); }];
}
/**
 * Views: "All accounts", combined groups from settings (e.g. Trading = Webull + Robinhood), then each broker in
 * the settings' order. inView decides whether an account belongs to the selected view.
 */
function useViews() {
  const { data: settings } = useSettings();
  const { data: s } = useSummary();
  const order = settings?.brokerOrder ?? [];
  const rank = (b: string) => (order.includes(b) ? order.indexOf(b) : order.length);
  const brokers = [...(s?.byBroker ?? [])].sort((a, b) => rank(a.broker) - rank(b.broker) || a.broker.localeCompare(b.broker));
  const present = new Set(brokers.map((b) => b.broker));
  const groups = (settings?.accountGroups ?? []).filter((g) => g.brokers.filter((b) => present.has(b)).length > 1); // needs 2+ connected brokers
  const inView = (view: string, account: string) => {
    if (view === "All accounts") return true;
    const g = groups.find((x) => x.name === view);
    return g ? g.brokers.includes(brokerOf(account)) : brokerOf(account) === view;
  };
  const isGroup = (view: string) => view === "All accounts" || groups.some((g) => g.name === view);
  return { brokers, groups, inView, isGroup };
}

export default function Home() {
  const [broker] = useBroker();
  const { groups } = useViews();
  // the value-history chart and the S&P card describe Webull's history: shown wherever Webull is part of the view
  const webullView = broker === "All accounts" || broker === "Webull" || groups.some((g) => g.name === broker && g.brokers.includes("Webull"));
  const settings = useSettings();
  const watch = settings.data?.watchlist ?? [];
  const symbols = ["SPY", "QQQ", ...watch];
  useLiveStream(symbols);
  return (
    <div className="mx-auto max-w-[1320px] space-y-7 px-12 pb-12 pt-9">
      <Header />
      <Accounts />
      {webullView && <ValueChart />}
      <Watchlist symbols={symbols} />
      <AskBox topic="portfolio" />
      <div className="grid grid-cols-[1fr_372px] items-start gap-5">
        <PositionsTable />
        <div className="space-y-5">
          <Allocation />
          {webullView ? <BenchCard /> : (
            <section className="card px-5 py-4.5 text-[13px] text-tx-2">
              History, yearly return and the S&amp;P comparison cover the Webull account for now. {broker}'s trade history isn't imported yet.
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-lg bg-raised ${className}`} />;
}

function Header() {
  const { data: s, error } = useSummary();
  const [broker, setBroker] = useBroker();
  const { brokers, groups } = useViews();
  const tint = useChangeTint(broker === "All accounts" ? s?.value : s?.byBroker?.find((b) => b.broker === broker)?.value);
  const reveal = useReveal(!!s);
  const since = useSinceYear();
  if (error) return <div className="card p-5 text-[13px] text-neg">{(error as Error).message}</div>;
  if (!s) return <Skeleton className="h-28 w-[520px]" />;
  const groupDef = groups.find((x) => x.name === broker);
  // a combined view adds up its brokers' totals
  const combine = (bs: BrokerTotal[], name: string): BrokerTotal => {
    const value = bs.reduce((t, b) => t + b.value, 0), day = bs.reduce((t, b) => t + b.dayChange, 0);
    const gain = bs.reduce((t, b) => t + b.gain, 0), invested = bs.reduce((t, b) => t + b.invested, 0);
    return {
      broker: name, source: "all", accounts: bs.flatMap((b) => b.accounts), value, cash: bs.reduce((t, b) => t + b.cash, 0), dayChange: day,
      dayChangePct: value - day ? day / (value - day) : 0, gain, invested, gainPct: invested ? gain / invested : 0, count: bs.reduce((t, b) => t + b.count, 0),
      basis: bs.every((b) => b.basis === "deposits") ? "deposits" : bs.every((b) => b.basis === "cost") ? "cost" : "mixed",
    };
  };
  const g = (broker === "All accounts" ? s.total : groupDef ? combine(brokers.filter((b) => groupDef.brokers.includes(b.broker)), broker) : brokers.find((b) => b.broker === broker)) ?? s.total;
  const value = g?.value ?? s.value, day = g?.dayChange ?? s.dayChange, dayPct = g?.dayChangePct ?? s.dayChangePct;
  const allTime = g ? g.gain : s.benchmark ? s.value - s.benchmark.netInvested : s.unrealizedPnl;
  const invested = g?.invested ?? s.benchmark?.netInvested ?? 0;
  const [whole, cents] = money(value, 2).split(".");
  const basisText = !g || g.basis === "deposits" ? "put in" : g.basis === "cost" ? "cost of current holdings" : "(Webull deposits + other brokers' cost)";
  const showIrr = s.benchmark && (broker === "All accounts" || broker === "Webull" || !!groupDef?.brokers.includes("Webull"));
  return (
    <header className={`flex items-end justify-between ${reveal}`}>
      <div>
        {brokers.length > 1 && (
          <div className="mb-3 inline-flex gap-0.5 rounded-full bg-raised/70 p-1" role="tablist" aria-label="Account">
            {["All accounts", ...groups.map((x) => x.name), ...brokers.map((b) => b.broker)].map((b) => (
              <button key={b} role="tab" aria-selected={b === broker} onClick={() => setBroker(b)}
                className={`rounded-full px-3.5 py-1 text-xs font-medium transition-colors ${b === broker ? "bg-sel text-sel-tx" : "text-tx-2 hover:text-tx"}`}>{b}</button>
            ))}
          </div>
        )}
        <div className="text-[13px] text-tx-2">{broker === "All accounts" ? (brokers.length > 1 ? `Total across ${g?.accounts.length ?? ""} accounts` : "Total portfolio value") : groupDef ? `${broker}: ${groupDef.brokers.filter((b) => brokers.some((x) => x.broker === b)).join(" + ")} · ${g?.accounts.length} accounts` : `${broker} · ${g?.accounts.length ?? 1} account${(g?.accounts.length ?? 1) === 1 ? "" : "s"}`}</div>
        <div key={tint.n} className={`num -mx-1.5 mt-1 w-fit rounded-lg px-1.5 text-[46px] font-medium leading-none tracking-tight ${tint.cls}`}>
          {whole}<span className="text-[28px] text-tx-3">.{cents}</span>
        </div>
        <div className="mt-3 flex items-center gap-2.5 text-[13px]">
          <span className={`num text-[13px] ${tone(day)}`}>{signedMoney(day, 2)}</span>
          <span className={`num rounded-full px-2 py-0.5 text-xs font-medium ${day >= 0 ? "bg-pos/15 text-pos" : "bg-neg/15 text-neg"}`}>{pct(dayPct, 2)}</span>
          <span className="text-tx-2">today</span>
          <span className="text-tx-3">·</span>
          <span className={`num ${tone(allTime)}`}>{signedMoney(allTime)} <span className="text-tx-2">all-time</span></span>
        </div>
        {invested > 0 && (
          <div className="mt-1.5 text-[13px] text-tx-2">
            <span className={`num font-medium ${tone(allTime)}`}>{pct(allTime / invested, 1)}</span> total gain on{" "}
            <span className="num">{money(invested)}</span> {basisText}
            {showIrr && <><span className="text-tx-3"> · </span>yearly return{since ? ` since ${since}` : ""}{brokers.length > 1 && broker !== "Webull" ? " (Webull)" : ""} <span className="num">{plainPct(s.benchmark!.irr, 1)}</span></>}
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 text-xs text-tx-2">
        {STATIC ? (
          <><span className="size-2 rounded-full bg-orange" />Demo snapshot{s.pricesAsOf ? ` · prices ${longDate(new Date(s.pricesAsOf).toISOString().slice(0, 10))}, ${clock(s.pricesAsOf)}` : ""}</>
        ) : (
          <>
            <span className={`size-2 rounded-full ${s.marketState === "open" ? "bg-pos animate-pulse" : "bg-tx-3"}`} />
            {s.marketState === "open" ? "Live" : "Market closed"}
            {s.pricesAsOf ? ` · prices ${clock(s.pricesAsOf)}` : ""} · positions{" "}
            {s.positionsUpdated && new Date(s.positionsUpdated).toDateString() === new Date().toDateString()
              ? clock(Date.parse(s.positionsUpdated)) : s.positionsAsOf}
          </>
        )}
      </div>
    </header>
  );
}

function ValueChart() {
  const [range, setRange] = useState<(typeof RANGES)[number]>("ALL");
  const { data } = useHistory(range);
  const { data: s } = useSummary();
  const points = useMemo(() => {
    if (!data?.length) return [];
    const pts: HistoryPoint[] = [...data];
    const today = (STATIC && s?.pricesAsOf ? new Date(s.pricesAsOf) : new Date()).toISOString().slice(0, 10);
    const last = pts[pts.length - 1];
    if (s && today > last.d) pts.push({ ...last, d: today, value: s.webullValue ?? s.value }); // live point (the history is Webull's)
    return pts;
  }, [data, s]);
  const ticks = useMemo(() => {
    const n = 7;
    return points.length ? Array.from({ length: n }, (_, i) => points[Math.round((i * (points.length - 1)) / (n - 1))].d) : [];
  }, [points]);
  const first = points[0], last = points[points.length - 1];
  const change = first && last ? last.value - last.invested - (first.value - first.invested) : 0;
  return (
    <section>
      <div className="mb-2 flex items-center gap-5 text-xs text-tx-2">
        <Legend cls="bg-chart h-[3px]" label="Your portfolio" />
        <Legend cls="h-0.5 border-t-2 border-dashed border-bench" label="Same dollars in S&P 500" />
        <Legend cls="h-0.5 border-t-2 border-dotted border-tx-3" label="Net invested" />
        {range !== "ALL" && first && <span className={`num ml-auto ${tone(change)}`}>{signedMoney(change)} gain over {range}</span>}
      </div>
      <div className="h-[260px]">
        {points.length ? (
          <ResponsiveContainer>
            <ComposedChart data={points} margin={{ top: 8, right: 0, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="fillV" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-fill)" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="var(--chart-fill)" stopOpacity={0.04} />
                </linearGradient>
              </defs>
              <XAxis dataKey="d" ticks={ticks} tickFormatter={range === "1W" || range === "1M" ? (d) => d.slice(5) : shortDate}
                tick={{ fill: "var(--tx-3)", fontSize: 11, fontFamily: "JetBrains Mono" }} axisLine={false} tickLine={false} />
              <YAxis hide domain={["dataMin", "dataMax"]} />
              <Tooltip content={<ChartTip />} cursor={{ stroke: "var(--border-strong)" }} />
              <Line dataKey="invested" stroke="var(--tx-3)" strokeDasharray="2 4" dot={false} strokeWidth={1} isAnimationActive={false} />
              <Line dataKey="spy" stroke="var(--bench)" strokeDasharray="5 4" dot={false} strokeWidth={1.5} isAnimationActive={false} />
              <Area dataKey="value" stroke="var(--chart)" strokeWidth={2.2} fill="url(#fillV)" isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        ) : <Skeleton className="h-full w-full" />}
      </div>
      <div className="mt-3 flex justify-center">
        <div className="flex gap-0.5 rounded-full bg-raised/70 p-1">
          {RANGES.map((r) => (
            <button key={r} onClick={() => setRange(r)}
              className={`num rounded-full px-3 py-1 text-[11px] font-medium ${r === range ? "bg-sel text-sel-tx" : "text-tx-2 hover:text-tx"}`}>{r}</button>
          ))}
        </div>
      </div>
    </section>
  );
}

const Legend = ({ cls, label }: { cls: string; label: string }) => (
  <span className="flex items-center gap-1.5"><span className={`inline-block w-3.5 ${cls}`} />{label}</span>
);

function ChartTip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as HistoryPoint;
  return (
    <div className="card px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 text-tx-2">{longDate(p.d)}</div>
      <div className="num">You <b>{money(p.value)}</b></div>
      <div className="num text-tx-2">S&amp;P shadow {money(p.spy)} · invested {money(p.invested)}</div>
      <div className={`num ${tone(p.value - p.spy)}`}>{p.value >= p.spy ? `You're ahead by ${money(p.value - p.spy)}` : `S&P ahead by ${money(p.spy - p.value)}`}</div>
    </div>
  );
}

function Watchlist({ symbols }: { symbols: string[] }) {
  const { data } = useQuotes(symbols);
  const names: Record<string, string> = Object.fromEntries(INDEXES);
  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[15px] font-semibold">Markets &amp; watchlist</h2>
        <Link to="/analysis/compare" className="text-xs text-tx-2 hover:text-tx">Compare any ticker →</Link>
      </div>
      <div className="grid grid-cols-6 gap-3.5">
        {symbols.map((s) => <TickerCard key={s} symbol={s} q={data?.[s]} label={names[s]} />)}
      </div>
    </section>
  );
}

function TickerCard({ symbol, q, label }: { symbol: string; q?: Quote | null; label?: string }) {
  const up = (q?.changePct ?? 0) >= 0;
  const spark = q ? [q.prevClose, ...q.spark].map((v, i) => ({ i, v })) : [];
  return (
    <Link to={`/analysis/compare`} className="card block px-4 py-3.5 transition-colors hover:border-line-strong">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-[13px] font-semibold">{symbol}</div>
          <div className="max-w-[120px] truncate text-xs text-tx-2">{label ?? q?.name ?? "—"}</div>
        </div>
        {label && <span className="num rounded-full bg-raised px-1.5 py-0.5 text-[10.5px] font-medium text-tx-2">INDEX</span>}
      </div>
      <div className="mt-3.5 flex items-end justify-between">
        <div>
          <div className="num text-[17px] font-medium">{q ? money(q.price, 2) : "—"}</div>
          <div className={`num text-xs ${up ? "text-pos" : "text-neg"}`}>{q ? pct(q.changePct, 2) : ""}</div>
        </div>
        <div className="h-8 w-[72px]">
          {spark.length > 1 && (
            <ResponsiveContainer>
              <LineChart data={spark}>
                <YAxis hide domain={["dataMin", "dataMax"]} />
                <Line dataKey="v" dot={false} strokeWidth={1.6} stroke={up ? "var(--pos)" : "var(--neg)"} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </Link>
  );
}

type Row = Position & { accounts: string[] };
/**
 * One row per holding. In the all-accounts view the same symbol across accounts merges into one row:
 * shares, value, today and cost add up; the return is measured on the shares that have a known cost.
 * weight = share of this view's total (its positions plus its cash).
 */
function mergeBySymbol(rows: Position[], merge: boolean, cash: number): Row[] {
  let out: Row[];
  if (!merge) out = rows.map((r) => ({ ...r, accounts: [r.account] }));
  else {
    const by = new Map<string, Position[]>();
    rows.forEach((r) => by.set(r.symbol, [...(by.get(r.symbol) ?? []), r]));
    out = [...by.values()].map((g) => {
      const qty = g.reduce((t, r) => t + r.qty, 0), value = g.reduce((t, r) => t + r.value, 0);
      const day = g.reduce((t, r) => t + r.dayChange, 0);
      const costed = g.filter((r) => r.avgCost > 0);
      const cost = costed.reduce((t, r) => t + r.qty * r.avgCost, 0), costedValue = costed.reduce((t, r) => t + r.value, 0);
      const costedQty = costed.reduce((t, r) => t + r.qty, 0);
      return {
        ...g[0], qty, value, dayChange: day, dayPct: value - day ? day / (value - day) : 0,
        avgCost: costedQty ? cost / costedQty : 0, gain: costedValue - cost, gainPct: cost ? (costedValue - cost) / cost : 0,
        accounts: g.map((r) => r.account),
      };
    });
  }
  const total = out.reduce((t, r) => t + r.value, 0) + cash;
  return out.map((r) => ({ ...r, weight: total ? r.value / total : 0 })).sort((a, b) => b.value - a.value);
}

function PositionsTable() {
  const { data, error } = usePositions();
  const [broker] = useBroker();
  const { inView, isGroup } = useViews();
  // average price per share: every view except All accounts (in combined views it's the cost-weighted average across accounts)
  const perBroker = broker !== "All accounts";
  const multiAccount = (data?.accounts?.length ?? 1) > 1;
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  // click a sortable header: highest first, then lowest first, then back to the default (by value)
  const [sort, setSort] = useState<{ key: "weight" | "gain"; dir: "desc" | "asc" } | null>(null);
  const cycle = (key: "weight" | "gain") =>
    setSort((cur) => (!cur || cur.key !== key ? { key, dir: "desc" } : cur.dir === "desc" ? { key, dir: "asc" } : null));
  if (error) return <div className="card p-5 text-[13px] text-neg">{(error as Error).message}</div>;
  const cash = (data?.accounts ?? []).filter((a) => inView(broker, a.name)).reduce((t, a) => t + a.cash, 0);
  const mine = mergeBySymbol((data?.positions ?? []).filter((p) => inView(broker, p.account)), isGroup(broker), cash);
  const rows = mine
    .filter((p) => !q || (p.symbol + " " + p.name).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (sort ? (sort.dir === "desc" ? 1 : -1) * (b[sort.key] - a[sort.key]) : b.value - a.value));
  const shown = all || q ? rows : rows.slice(0, 8);
  return (
    <section className="card px-6 pb-2.5 pt-5">
      <div className="flex items-center justify-between pb-3.5">
        <div>
          <h2 className="text-[15px] font-semibold">Positions</h2>
          <div className="text-xs text-tx-2">{data ? `${mine.length} holdings · ${money(data.accounts ? cash : data.cash)} cash` : "…"}</div>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search holdings…"
          className="w-48 rounded-full border border-line-strong bg-transparent px-3 py-1.5 text-xs outline-none placeholder:text-tx-3 focus:border-orange" />
      </div>
      <table className="w-full text-[13px]">
        {/* header stays pinned to the top of the window while the page scrolls; a shadow stands in for the row border,
            which doesn't travel with a sticky row in a collapsed-border table */}
        <thead className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)]">
          <tr className="text-[11px] font-medium tracking-wide text-tx-3">
            <th className="pb-2 pt-2 text-left font-medium">SYMBOL</th>
            {["SHARES", ...(perBroker ? ["AVG PRICE"] : []), "PRICE", "TODAY", "VALUE"].map((h) => <th key={h} className="whitespace-nowrap pb-2 pt-2 pl-5 text-right font-medium">{h}</th>)}
            {([["weight", "% OF PORTFOLIO"], ["gain", "TOTAL RETURN"]] as const).map(([key, label]) => {
              const on = sort?.key === key;
              const Icon = !on ? ArrowUpDown : sort!.dir === "desc" ? ArrowDown : ArrowUp;
              return (
                <th key={key} className="whitespace-nowrap pb-2 pt-2 pl-5 text-right font-medium" aria-sort={on ? (sort!.dir === "desc" ? "descending" : "ascending") : "none"}>
                  <button onClick={() => cycle(key)} className={`inline-flex items-center gap-1 rounded tracking-wide hover:text-tx ${on ? "text-tx" : ""}`}
                    title={!on ? "Sort highest first" : sort!.dir === "desc" ? "Sort lowest first" : "Back to sorting by value"}>
                    {label} <Icon size={12} className={on ? "text-orange" : "opacity-60"} />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {!data && Array.from({ length: 6 }, (_, i) => <tr key={i}><td colSpan={perBroker ? 8 : 7} className="py-2"><Skeleton className="h-9" /></td></tr>)}
          {shown.map((p) => (
            <tr key={`${p.accounts.join("|")}:${p.symbol}`} className="border-b border-line last:border-0">
              <td className="py-2.5">
                <div className="flex items-center gap-3">
                  <span className="num grid size-8 place-items-center rounded-full bg-raised text-[11px] font-medium text-tx-2">{p.symbol.slice(0, 2)}</span>
                  <div className="min-w-0"><div className="font-semibold">{p.symbol}</div><div className="max-w-[120px] truncate text-xs text-tx-2" title={`${p.name} · ${p.accounts.join(", ")}`}>{p.name}{multiAccount && <span className="text-tx-2"> · {p.accounts.length > 1 ? `${p.accounts.length} accounts` : p.accounts[0]}</span>}</div></div>
                </div>
              </td>
              <td className="num whitespace-nowrap pl-5 text-right text-tx-2">{p.qty.toFixed(3)}</td>
              {perBroker && <td className="num whitespace-nowrap pl-5 text-right text-tx-2">{p.avgCost > 0 ? money(p.avgCost, 2) : "–"}</td>}
              <td className="num whitespace-nowrap pl-5 text-right">{money(p.price, 2)}</td>
              <td className={`num whitespace-nowrap pl-5 text-right ${tone(p.dayPct)}`}>{pct(p.dayPct)}</td>
              <td className="num whitespace-nowrap pl-5 text-right font-medium">{money(p.value)}</td>
              <td className="num whitespace-nowrap pl-5 text-right text-tx-2">{plainPct(p.weight, 1)}</td>
              <td className="whitespace-nowrap pl-5 text-right">
                <div className={`num ${tone(p.gain)}`}>{signedMoney(p.gain)}</div>
                <div className="num text-[11px] text-tx-2">{pct(p.gainPct)}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data && !q && mine.length > 8 && (
        <button onClick={() => setAll((a) => !a)} className="w-full pt-2.5 text-center text-xs font-medium text-orange">
          {all ? "Show top 8" : `View all ${mine.length} positions →`}
        </button>
      )}
    </section>
  );
}

function Allocation() {
  const { data } = usePositions();
  const [broker] = useBroker();
  const { inView } = useViews();
  // recomputed for the selected view: sector share of its positions plus its cash
  const a = useMemo(() => {
    if (!data) return [];
    if (broker === "All accounts" || !data.accounts) return data.allocation;
    const rows = data.positions.filter((p) => inView(broker, p.account));
    const cash = data.accounts.filter((x) => inView(broker, x.name)).reduce((t, x) => t + x.cash, 0);
    const by = new Map<string, number>();
    rows.forEach((r) => by.set(r.sector, (by.get(r.sector) ?? 0) + r.value));
    if (cash > 0) by.set("Cash", (by.get("Cash") ?? 0) + cash);
    const total = [...by.values()].reduce((t, v) => t + v, 0) || 1;
    return [...by].map(([sector, value]) => ({ sector, value, weight: value / total })).sort((x, y) => y.value - x.value);
  }, [data, broker, inView]);
  const max = a[0]?.weight ?? 1;
  const top2 = a.slice(0, 2);
  const conc = top2.reduce((s, x) => s + x.weight, 0);
  return (
    <section className="card space-y-3.5 px-5 py-4.5">
      <h2 className="text-[15px] font-semibold">Sector allocation</h2>
      {!data && <Skeleton className="h-48" />}
      {a.slice(0, 7).map((x, i) => (
        <div key={x.sector}>
          <div className="mb-1 flex justify-between text-xs"><span className="text-tx-2">{x.sector}</span><span className="num">{plainPct(x.weight)}</span></div>
          <div className="h-1.5 rounded-full bg-raised"><div className={`h-full rounded-full bg-orange ${i ? "opacity-70" : ""}`} style={{ width: `${(x.weight / max) * 100}%` }} /></div>
        </div>
      ))}
      {conc > 0.6 && (
        <div className="rounded-xl bg-orange/12 px-3 py-2 text-[11px] font-medium text-orange">
          {plainPct(conc, 0)} in {top2.map((x) => x.sector.toLowerCase()).join(" & ")}: see <Link to="/analysis/sectors" className="underline">Re-orient</Link>
        </div>
      )}
    </section>
  );
}

function BenchCard() {
  const since = useSinceYear();
  const { data: s } = useSummary();
  const b = s?.benchmark;
  if (!b) return <section className="card px-5 py-4.5"><Skeleton className="h-32" /></section>;
  const ahead = b.lead >= 0;
  return (
    <section className="card space-y-2.5 px-5 py-4.5">
      <div className="text-[13px] text-tx-2">{ahead ? "You outperformed the S&P 500 by" : "The S&P 500 outperformed you by"}</div>
      <div className={`num text-3xl font-medium ${ahead ? "text-pos" : "text-neg"}`}>{money(Math.abs(b.lead))}</div>
      <div className="text-xs text-tx-3">Same dollars, same dates · as of {b.asOf}</div>
      <div className="flex gap-6 pt-1.5">
        <div><div className="text-[11px] text-tx-3">Yearly return{since ? ` since ${since}` : ""}</div><div className="num text-[15px] font-medium">{plainPct(b.irr)}</div></div>
        <div><div className="text-[11px] text-tx-3">S&amp;P 500</div><div className="num text-[15px] font-medium text-tx-2">{plainPct(b.irrSpy)}</div></div>
      </div>
      <Link to="/analysis/benchmarks" className="block text-xs font-medium text-orange">Open comparison →</Link>
    </section>
  );
}
