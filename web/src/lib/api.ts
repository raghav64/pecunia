import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

export type Quote = {
  symbol: string; name: string; price: number; prevClose: number; change: number; changePct: number;
  spark: number[]; time: number; marketState: "open" | "closed";
};
export type Summary = {
  value: number; cash: number; marketValue: number; dayChange: number; dayChangePct: number; unrealizedPnl: number;
  positionsAsOf: string; positionsUpdated: string | null; accounts?: AccountTotal[]; webullValue?: number; byBroker?: BrokerTotal[]; total?: BrokerTotal; pricesAsOf: number | null; marketState: "open" | "closed"; count: number;
  benchmark: null | {
    asOf: string; you: number; spy: number; qqq: number; lead: number; irr: number; irrSpy: number;
    twr: number; twrSpy: number; dd: number; ddSpy: number; netInvested: number;
  };
};
export type Position = {
  symbol: string; name: string; sector: string; qty: number; avgCost: number; price: number; prevClose: number;
  value: number; dayChange: number; dayPct: number; weight: number; gain: number; gainPct: number; live: boolean; account: string;
};
export type BrokerTotal = {
  broker: string; source: "webull" | "snaptrade" | "all"; accounts: string[]; value: number; cash: number;
  dayChange: number; dayChangePct: number; gain: number; invested: number; gainPct: number; basis: "deposits" | "cost" | "mixed"; count: number;
};
export const brokerOf = (account: string) => account.split(" ··")[0];
export type AccountTotal = { name: string; source: "webull" | "snaptrade"; value: number; cash: number; count: number; error?: string; connectionId?: string; broker?: string };
export type Positions = { positions: Position[]; cash: number; asOf: string; accounts?: AccountTotal[]; allocation: { sector: string; value: number; weight: number }[] };
export type HistoryPoint = { d: string; value: number; invested: number; spy: number; qqq: number };
export type Settings = { theme: "light" | "dark" | "system"; watchlist: string[]; refreshSeconds: number; accountGroups?: { name: string; brokers: string[] }[]; brokerOrder?: string[] };

/** Built for GitHub Pages: reads JSON snapshots from <base>/api/ instead of a live server. */
export const STATIC = import.meta.env.VITE_STATIC === "1";

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  if (STATIC) return staticApi<T>(path, init);
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", "X-Pecunia": "1", ...init?.headers } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 409) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
  return body as T;
}

const snap = new Map<string, Promise<any>>();
function load(rel: string) {
  if (!snap.has(rel))
    snap.set(rel, fetch(`${import.meta.env.BASE_URL}api/${rel}`).then((r) => {
      if (!r.ok) { snap.delete(rel); throw Object.assign(new Error(`not in demo: ${rel}`), { status: r.status }); }
      return r.json();
    }));
  return snap.get(rel)!;
}
const pick = (all: Record<string, unknown>, csv: string | null) =>
  Object.fromEntries((csv ?? "").toUpperCase().split(",").filter((k) => k in all).map((k) => [k, all[k]]));

/** Maps an API path onto the exported snapshot files (server/src/export-static.ts). */
async function staticApi<T>(path: string, init?: RequestInit): Promise<T> {
  if (init?.method && init.method !== "GET") throw new Error("Not available in the demo: run Pecunia locally to refresh data.");
  const url = new URL(path, "http://x");
  const p = url.pathname.replace(/^\/api\//, "");
  if (p === "quotes") return pick(await load("quotes.json"), url.searchParams.get("symbols")) as T;
  if (p === "shadows/series") return pick(await load("shadows/series.json"), url.searchParams.get("symbols")) as T;
  if (p === "portfolio/history") return load(`portfolio/history-${(url.searchParams.get("range") ?? "ALL").toUpperCase()}.json`);
  if (p.startsWith("shadow/")) {
    const t = decodeURIComponent(p.slice(7));
    return load(`shadow/${t.replace("^", "_")}.json`).catch(() => {
      throw new Error(`${t} isn't precomputed in this demo (run Pecunia locally to analyze any ticker). Pick one from the leaderboard below`);
    });
  }
  if (p === "refresh") return { status: "idle" } as T;
  return load(`${p}.json`);
}

export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/api/settings"), staleTime: Infinity });
export const useSummary = () => useQuery({ queryKey: ["summary"], queryFn: () => api<Summary>("/api/portfolio/summary") });
export const usePositions = () => useQuery({ queryKey: ["positions"], queryFn: () => api<Positions>("/api/positions"), refetchInterval: STATIC ? false : 60_000 });
export const useHistory = (range: string) =>
  useQuery({ queryKey: ["history", range], queryFn: () => api<HistoryPoint[]>(`/api/portfolio/history?range=${range}`), staleTime: 5 * 60_000 });
export const useQuotes = (symbols: string[]) =>
  useQuery({
    queryKey: ["quotes", symbols.join(",")],
    queryFn: () => api<Record<string, Quote | null>>(`/api/quotes?symbols=${symbols.join(",")}`),
    enabled: symbols.length > 0,
  });

/** Subscribes to /api/stream and writes pushed data straight into the query cache. */
export function useLiveStream(watch: string[]) {
  const qc = useQueryClient();
  const key = watch.join(",");
  useEffect(() => {
    if (STATIC) return; // the demo is a snapshot: no live stream
    const es = new EventSource("/api/stream");
    es.addEventListener("portfolio", (e) => qc.setQueryData(["summary"], JSON.parse((e as MessageEvent).data)));
    es.addEventListener("quotes", (e) => {
      const all = JSON.parse((e as MessageEvent).data) as Record<string, Quote | null>;
      qc.setQueryData(["quotes", key], (old: Record<string, Quote | null> | undefined) => ({ ...old, ...all }));
    });
    return () => es.close();
  }, [qc, key]);
}

export type BenchSummary = { ticker: string; name: string; invested: number; value: number; gain: number; irr: number | null; twr: number; dd: number; lateStart: boolean; firstPrice: string };
/** One month's buys, followed to today. worth includes any sale proceeds; irr is annualized (null if it can't be solved). */
export type Cohort = { m: string; invested: number; n: number; worth: number; ret: number; irr: number | null; years: number; spyWorth: number; spyRet: number; spyIrr: number | null; vsSpy: number; top: string[] };
export type BasePayload = {
  end: string;
  stats: { actualValue: number; netInvested: number; gain: number; irr: number; twr: number; dd: number; nTrades: number; nBuys: number; years: number };
  spy: BenchSummary; qqq: BenchSummary;
  series: { d: string; v: number; inv: number; twr: number; spy: number; qqq: number; spyVal: number; qqqVal: number }[];
  monthly: { m: string; buy: number; sell: number; n: number }[];
  cohorts: Cohort[];
  why: { brokerSimpleReturn: number | null; avgAgeMonths: number; accountMonths: number; totalBought: number; lastYear: number; last6m: number; firstYear: number; firstYearLabel: string; quarters: { q: string; amount: number }[] };
};
/** Portfolio series + SPY/QQQ shadows: the base every analysis page compares against. */
export const useBase = () => useQuery({ queryKey: ["benchmarks"], queryFn: () => api<BasePayload>("/api/benchmarks"), staleTime: 5 * 60_000 });

/** The year investing started (first day of the portfolio history), for labels like "yearly return since 2024". */
export const useSinceYear = () => useBase().data?.series[0]?.d.slice(0, 4);
