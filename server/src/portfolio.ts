/**
 * Portfolio views: positions marked to live quotes, plus history from the analysis engine.
 * Positions come from the Webull snapshot (OpenAPI) and from other brokers connected through SnapTrade
 * (brokers.ts). The analysis (benchmarks, returns) is built from Webull's trade history only.
 */
import { join } from "node:path";
import { DATA, getSettings, instruments, readJson } from "./config.js";
import { getQuotes, type Quote } from "./quotes.js";
import { brokersSnapshot } from "./brokers.js";

type Snapshot = {
  as_of: string;
  as_of_time?: string;
  cash: number;
  net_liquidation: number;
  market_value: number;
  unrealized_pnl: number;
  positions: Record<string, [qty: number, avgCost: number, last: number, mv: number, pnl: number]>;
};
type SeriesPoint = { d: string; v: number; inv: number; shadow: number; shadow_q: number };
type Analysis = { stats: Record<string, any>; series: SeriesPoint[] };

export const snapshot = () => readJson<Snapshot>(join(DATA, "positions_snapshot.json"));
export const analysis = () => readJson<Analysis>(join(DATA, "analysis.json"));

export type Position = {
  symbol: string; name: string; sector: string;
  qty: number; avgCost: number; price: number; prevClose: number;
  value: number; dayChange: number; dayPct: number; weight: number;
  gain: number; gainPct: number; live: boolean; account: string;
};
/**
 * Totals for one broker (all its accounts) or for everything.
 * gain / invested: Webull = value minus the money put in (buys - sales from the full trade history, plus cash); other brokers = value of the
 * positions minus their cost (average price x shares) plus cash, because their trade history isn't imported yet.
 */
export type BrokerTotal = {
  broker: string; source: "webull" | "snaptrade" | "all"; accounts: string[]; value: number; cash: number;
  dayChange: number; dayChangePct: number; gain: number; invested: number; gainPct: number; basis: "deposits" | "cost" | "mixed"; count: number;
};
export const brokerOf = (account: string) => account.split(" ··")[0];
export type AccountTotal = { name: string; source: "webull" | "snaptrade"; value: number; cash: number; count: number; error?: string; connectionId?: string; broker?: string };

export async function positions(): Promise<{ positions: Position[]; cash: number; asOf: string; updated: string | null; quotes: Record<string, Quote | null>; accounts: AccountTotal[] }> {
  const snap = snapshot();
  if (!snap) throw Object.assign(new Error("No positions yet: run ./run.sh or press Refresh"), { status: 503, expose: true });
  const info = instruments();
  const others = (brokersSnapshot()?.accounts ?? []).filter((a) => !/webull/i.test(a.institution)); // Webull comes from its own API
  const syms = [...new Set([...Object.keys(snap.positions), ...others.flatMap((a) => a.positions.map((p) => p.quoteSymbol))])];
  const quotes = await getQuotes(syms);
  const row = (account: string, s: string, qs: string, qty: number, avgCost: number, last: number, name?: string): Position => {
    const q = quotes[qs];
    const price = q?.price ?? last;
    const prevClose = q?.prevClose ?? last;
    const value = qty * price;
    const cost = qty * avgCost;
    return {
      symbol: s, name: info[s]?.name ?? q?.name ?? name ?? s, sector: info[s]?.sector ?? "Other / unclassified",
      qty, avgCost, price, prevClose, value,
      dayChange: qty * (price - prevClose), dayPct: prevClose ? price / prevClose - 1 : 0,
      weight: 0, gain: cost ? value - cost : 0, gainPct: cost ? value / cost - 1 : 0, live: !!q, account,
    };
  };
  const rows: Position[] = Object.keys(snap.positions).map((s) => {
    const [qty, avgCost, last] = snap.positions[s];
    return row("Webull", s, s, qty, avgCost, last);
  });
  const accounts: AccountTotal[] = [{ name: "Webull", source: "webull", value: 0, cash: snap.cash, count: rows.length }];
  for (const a of others) {
    const label = `${a.institution}${a.mask ? ` ··${a.mask}` : ""}`;
    const r = a.positions.map((p) => row(label, p.symbol, p.quoteSymbol, p.units, p.avgCost ?? 0, p.price ?? 0, p.description));
    rows.push(...r);
    accounts.push({ name: label, source: "snaptrade", value: 0, cash: a.cash, count: r.length, error: a.error, connectionId: a.connectionId, broker: a.institution });
  }
  for (const acc of accounts) acc.value = rows.filter((r) => r.account === acc.name).reduce((s, r) => s + r.value, 0) + acc.cash;
  const cash = accounts.reduce((s, a) => s + a.cash, 0);
  const total = rows.reduce((a, r) => a + r.value, 0) + cash;
  rows.forEach((r) => (r.weight = total ? r.value / total : 0));
  rows.sort((a, b) => b.value - a.value);
  return { positions: rows, cash, asOf: snap.as_of, updated: snap.as_of_time ?? null, quotes, accounts };
}

export async function summary() {
  const { positions: rows, cash, asOf, updated, quotes, accounts } = await positions();
  const mv = rows.reduce((a, r) => a + r.value, 0);
  const day = rows.reduce((a, r) => a + r.dayChange, 0);
  const cost = rows.reduce((a, r) => a + r.qty * r.avgCost, 0);
  const value = mv + cash;
  const live = Object.values(quotes).filter(Boolean) as Quote[];
  const a = analysis();
  const st = a?.stats ?? {};
  // per-broker totals (Webull, Robinhood, Fidelity...) and the all-accounts total
  const brokers = new Map<string, BrokerTotal>();
  for (const acc of accounts) {
    const broker = acc.source === "webull" ? "Webull" : acc.broker ?? brokerOf(acc.name);
    const own = rows.filter((r) => r.account === acc.name);
    const value = own.reduce((t, r) => t + r.value, 0) + acc.cash;
    const day = own.reduce((t, r) => t + r.dayChange, 0);
    let gain: number, invested: number;
    if (acc.source === "webull" && a) { invested = st.net_invested + acc.cash; gain = value - invested; } // net_invested = buys - sales, so cash is money put in, not profit
    else {
      const costed = own.filter((r) => r.avgCost > 0);
      const cost = costed.reduce((t, r) => t + r.qty * r.avgCost, 0);
      gain = costed.reduce((t, r) => t + r.value, 0) - cost;
      invested = cost + acc.cash + own.filter((r) => !(r.avgCost > 0)).reduce((t, r) => t + r.value, 0); // no cost known: count at value (no gain)
    }
    const g = brokers.get(broker) ?? { broker, source: acc.source, accounts: [], value: 0, cash: 0, dayChange: 0, dayChangePct: 0, gain: 0, invested: 0, gainPct: 0, basis: acc.source === "webull" && a ? "deposits" : "cost", count: 0 } as BrokerTotal;
    g.accounts.push(acc.name); g.value += value; g.cash += acc.cash; g.dayChange += day; g.gain += gain; g.invested += invested; g.count += own.length;
    brokers.set(broker, g);
  }
  const order = getSettings().brokerOrder ?? [];
  const rank = (b: string) => (order.includes(b) ? order.indexOf(b) : order.length);
  const byBroker = [...brokers.values()]
    .map((g) => ({ ...g, dayChangePct: g.value - g.dayChange ? g.dayChange / (g.value - g.dayChange) : 0, gainPct: g.invested ? g.gain / g.invested : 0 }))
    .sort((a, b) => rank(a.broker) - rank(b.broker) || a.broker.localeCompare(b.broker));
  const sum = (k: "value" | "cash" | "dayChange" | "gain" | "invested" | "count") => byBroker.reduce((t, g) => t + g[k], 0);
  const total: BrokerTotal = {
    broker: "All accounts", source: "all", accounts: byBroker.flatMap((g) => g.accounts), value: sum("value"), cash: sum("cash"),
    dayChange: sum("dayChange"), dayChangePct: 0, gain: sum("gain"), invested: sum("invested"), gainPct: 0, count: sum("count"),
    basis: byBroker.every((g) => g.basis === "deposits") ? "deposits" : byBroker.every((g) => g.basis === "cost") ? "cost" : "mixed",
  };
  total.dayChangePct = total.value - total.dayChange ? total.dayChange / (total.value - total.dayChange) : 0;
  total.gainPct = total.invested ? total.gain / total.invested : 0;
  return {
    byBroker, total,
    value, cash, marketValue: mv,
    dayChange: day, dayChangePct: value - day ? day / (value - day) : 0,
    unrealizedPnl: mv - cost,
    positionsAsOf: asOf,
    positionsUpdated: updated,
    pricesAsOf: live.length ? Math.max(...live.map((q) => q.time)) : null,
    marketState: live.some((q) => q.marketState === "open") ? "open" : "closed",
    count: rows.length,
    accounts, // per-account totals; benchmark figures below cover the Webull account only
    webullValue: accounts[0].value,
    benchmark: a ? {
      // from the last full analysis run (same dollars, same dates)
      asOf: st.end, you: st.actual_value, spy: st.shadow_value, qqq: st.shadow_q_value,
      lead: st.actual_value - st.shadow_value, irr: st.irr_you, irrSpy: st.irr_spy,
      twr: st.twr_you, twrSpy: st.twr_spy, dd: st.dd_you, ddSpy: st.dd_spy, netInvested: st.net_invested,
    } : null,
  };
}

const RANGE_DAYS: Record<string, number> = { "1W": 7, "1M": 31, "3M": 92, "1Y": 366 };
export function history(range: string) {
  const a = analysis();
  if (!a) return [];
  const s = a.series;
  const last = new Date(s.at(-1)!.d + "T12:00:00Z");
  let from = "";
  if (range === "YTD") from = `${last.getUTCFullYear()}-01-01`;
  else if (RANGE_DAYS[range]) from = new Date(last.getTime() - RANGE_DAYS[range] * 864e5).toISOString().slice(0, 10);
  return s.filter((p) => p.d >= from).map((p) => ({ d: p.d, value: p.v, invested: p.inv, spy: p.shadow, qqq: p.shadow_q }));
}

export function allocation(rows: Position[], cash: number) {
  const by = new Map<string, number>();
  rows.forEach((r) => by.set(r.sector, (by.get(r.sector) ?? 0) + r.value));
  const total = [...by.values()].reduce((a, b) => a + b, 0) + cash;
  return [...by.entries()].map(([sector, value]) => ({ sector, value, weight: value / total })).sort((a, b) => b.value - a.value);
}
