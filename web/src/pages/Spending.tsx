import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronRight, CreditCard, Link2, RefreshCw, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { STATIC, api } from "../lib/api";
import { longDate, money, plainPct, signedMoney } from "../lib/format";
import { Kpi, Section, Segmented, Skeleton, axisTick, useReveal } from "../components/ui";
import AskBox from "../components/AskBox";

type Item = { item_id: string; institution: string; env: string; created: string };
type Status = { configured: boolean; env: string; items: Item[] };
export type Txn = { id: string; date: string; name: string; merchant: string; amount: number; category: string; excluded: boolean; pending: boolean; account: string; plaid: string | null; logo: string | null };
export type Month = { m: string; total: number; refunds: number; n: number; byCategory: Record<string, number>; topMerchants: Record<string, number> };
type Sub = { merchant: string; account: string; period: string; amount: number; perYear: number; count: number; first: string; last: string; active: boolean; category: string; logo: string | null; priceChange: number; priceChangeDate: string | null };
export type SpendingT = {
  generated: string; items: { item_id: string; institution: string; last_sync: string | null; status: string | null }[];
  accounts: { id: string; institution: string; name: string; mask: string; type: string; subtype: string; balance: number | null; limit: number | null }[];
  months: Month[]; subscriptions: Sub[]; unusual: { id: string; times: number; basis: string; typical: number }[]; transactions: Txn[]; rules: number;
};

export const mlab = (m: string, year = true) => new Date(m + "-15T12:00:00").toLocaleDateString("en-US", year ? { month: "short", year: "numeric" } : { month: "short" });
const RANGES = [["12", "12 months"], ["24", "24 months"]] as const;
const CAT_SORTS = [["spent", "Spent"], ["change", "vs usual"], ["name", "A–Z"]] as const;
const TX_SORTS = [["new", "Newest first"], ["old", "Oldest first"], ["high", "Largest first"], ["low", "Smallest first"], ["merchant", "Merchant A–Z"]] as const;
type TxSort = (typeof TX_SORTS)[number][0];
const sortTx = (rows: Txn[], by: TxSort) => [...rows].sort((a, b) =>
  by === "new" ? b.date.localeCompare(a.date) : by === "old" ? a.date.localeCompare(b.date) :
  by === "high" ? b.amount - a.amount : by === "low" ? a.amount - b.amount : a.merchant.localeCompare(b.merchant) || b.date.localeCompare(a.date));

function Select<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}
      className="rounded-full border border-line-strong bg-card px-3 py-1.5 text-xs text-tx outline-none hover:border-orange focus:border-orange">
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

// ---- Plaid Link (loaded from Plaid's CDN only when you click Connect) ----
let plaidJs: Promise<any> | null = null;
const loadPlaid = () =>
  (plaidJs ??= new Promise((res, rej) => {
    if ((window as any).Plaid) return res((window as any).Plaid);
    const s = document.createElement("script");
    s.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
    s.onload = () => res((window as any).Plaid);
    s.onerror = () => { plaidJs = null; rej(new Error("Couldn't load Plaid Link")); };
    document.head.appendChild(s);
  }));

export default function Spending() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["plaid-status"], queryFn: () => api<Status>("/api/plaid/status") });
  const data = useQuery({ queryKey: ["spending"], queryFn: () => api<SpendingT>("/api/analysis/spending").catch(() => null) });
  const reveal = useReveal(!!data.data);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const after = async (p: Promise<any>, label: string) => {
    setBusy(label); setMsg(null);
    try {
      const r = await p;
      const log: string[] = r?.sync?.log ?? r?.log ?? [];
      setMsg({ ok: r?.sync?.ok ?? r?.ok ?? true, text: log.filter((l) => !l.startsWith("  ")).slice(-4).join(" · ") || "Done" });
    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
    setBusy(null);
    qc.invalidateQueries({ queryKey: ["plaid-status"] });
    qc.invalidateQueries({ queryKey: ["spending"] });
  };

  async function connect(itemId?: string) {
    setBusy(itemId ? "Reconnecting…" : "Opening Plaid…"); setMsg(null);
    try {
      const [{ linkToken }, Plaid] = await Promise.all([
        api<{ linkToken: string }>("/api/plaid/link-token", { method: "POST", body: JSON.stringify({ itemId }) }), loadPlaid()]);
      const h = Plaid.create({
        token: linkToken,
        onSuccess: (publicToken: string, meta: any) =>
          after(itemId ? api("/api/plaid/sync", { method: "POST" })
                       : api("/api/plaid/exchange", { method: "POST", body: JSON.stringify({ publicToken, institution: meta?.institution }) }),
                "Importing transactions…"),
        onExit: (err: any) => { setBusy(null); if (err) setMsg({ ok: false, text: err.display_message || err.error_message || "Plaid Link closed with an error" }); },
      });
      h.open();
    } catch (e: any) { setBusy(null); setMsg({ ok: false, text: e.message }); }
  }

  return (
    <div className="mx-auto max-w-[1320px] space-y-5 px-12 pb-12 pt-9">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-baseline gap-3 text-2xl font-semibold tracking-tight">Spending <Link to="/analysis/spending-trends" className="text-[13px] font-medium text-orange">Trends & deep dives →</Link></h1>
          <p className="mt-1 text-[13px] text-tx-2">Every credit card in one place, categorized month by month. Read-only through Plaid; transactions are stored only on {STATIC ? "your own machine" : "this Mac"}.</p>
        </div>
      </header>

      {status.data && !status.data.configured ? (
        <Setup />
      ) : (
        <>
          <Cards status={status.data} sp={data.data ?? null} busy={busy} msg={msg}
            onConnect={() => connect()} onReconnect={(id) => connect(id)}
            onSync={() => after(api("/api/plaid/sync", { method: "POST" }), "Syncing…")}
            onRemove={(it) => { if (confirm(`Disconnect ${it.institution}? Its transactions will be deleted from this Mac.`)) after(api(`/api/plaid/items/${it.item_id}`, { method: "DELETE" }), "Disconnecting…"); }} />
          {data.data && data.data.months.length > 0 && <AskBox />}
          {data.isLoading && <Skeleton className="h-[600px]" />}
          {data.data && data.data.months.length > 0 && <div className={`space-y-5 ${reveal}`}><Body sp={data.data} /></div>}
          {data.data && data.data.months.length === 0 && status.data?.items.length ? (
            <div className="card px-6 py-5 text-[13px] text-tx-2">No posted transactions yet. Plaid can take a few minutes to prepare history for a newly connected card: press Sync in a minute.</div>
          ) : null}
        </>
      )}
    </div>
  );
}

function Setup() {
  return (
    <Section title="Connect Plaid" sub="Add your Plaid keys to the .env file in the project folder, then restart the server (npm run dev).">
      <pre className="num rounded-lg bg-page p-3 text-xs text-tx-2">{`PLAID_CLIENT_ID=...
PLAID_SECRET=...          # Production secret (free Trial plan)
PLAID_ENV=production`}</pre>
    </Section>
  );
}

function Cards({ status, sp, busy, msg, onConnect, onReconnect, onSync, onRemove }: {
  status?: Status; sp: SpendingT | null; busy: string | null; msg: { ok: boolean; text: string } | null;
  onConnect: () => void; onReconnect: (id: string) => void; onSync: () => void; onRemove: (it: Item) => void;
}) {
  if (!status) return <Skeleton className="h-24" />;
  const meta = Object.fromEntries((sp?.items ?? []).map((i) => [i.item_id, i]));
  const needsLogin = (s?: string | null) => s === "ITEM_LOGIN_REQUIRED" || s === "PENDING_EXPIRATION";
  return (
    <section className="card px-6 py-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-wrap gap-2.5">
          {status.items.length === 0 && <p className="py-2 text-[13px] text-tx-2">No cards connected yet. Connect Amex, Capital One, Citi or any other card; each one counts as one of the 10 free Plaid Trial connections.</p>}
          {status.items.map((it) => {
            const m = meta[it.item_id], accts = (sp?.accounts ?? []).filter((a) => a.institution === it.institution);
            const bad = needsLogin(m?.status);
            return (
              <div key={it.item_id} className={`group flex items-center gap-3 rounded-xl border px-3.5 py-2.5 ${bad ? "border-neg/60" : "border-line"}`}>
                <span className="grid size-8 place-items-center rounded-lg bg-orange/15 text-orange"><CreditCard size={16} /></span>
                <div>
                  <div className="text-[13px] font-semibold">{it.institution}{it.env === "sandbox" && <span className="ml-1.5 rounded bg-raised px-1 text-[10.5px] font-medium text-tx-3">SANDBOX</span>}</div>
                  <div className="text-[11px] text-tx-2">
                    {accts.map((a) => `··${a.mask}`).join(" ") || "syncing…"}
                    {m?.last_sync && !STATIC && ` · synced ${longDate(m.last_sync.slice(0, 10))}`}
                  </div>
                  {bad && <button onClick={() => onReconnect(it.item_id)} className="text-[11px] font-medium text-neg underline">Login expired: reconnect</button>}
                </div>
                {!STATIC && <button onClick={() => onRemove(it)} title="Disconnect" aria-label={`Disconnect ${it.institution}`} className="ml-1 text-tx-3 opacity-0 transition-opacity hover:text-neg group-hover:opacity-100"><Trash2 size={14} /></button>}
              </div>
            );
          })}
        </div>
        {STATIC ? (
          <p className="max-w-sm text-right text-xs text-tx-2">Sample data: made-up cards and transactions. On your own machine, Connect a card opens Plaid and imports your real history.</p>
        ) : <div className="flex gap-2">
          {status.items.length > 0 && (
            <button onClick={onSync} disabled={!!busy} className="press flex items-center gap-1.5 rounded-full border border-line-strong px-4 py-2 text-[13px] font-medium hover:border-orange disabled:opacity-50">
              <RefreshCw size={14} className={busy ? "animate-spin" : ""} /> Sync
            </button>
          )}
          <button onClick={onConnect} disabled={!!busy} className="press flex items-center gap-1.5 rounded-full bg-sel px-4 py-2 text-[13px] font-medium text-sel-tx disabled:opacity-50">
            <Link2 size={14} /> Connect a card
          </button>
        </div>}
      </div>
      {(busy || msg) && <p className={`mt-3 text-xs ${busy ? "text-tx-2" : msg?.ok ? "text-pos" : "text-neg"}`}>{busy ?? msg?.text}</p>}
      {status.env === "sandbox" && <p className="mt-2 text-[11px] text-tx-3">Plaid Sandbox: fake banks for testing. Log in with user_good / pass_good.</p>}
    </section>
  );
}

function Body({ sp }: { sp: SpendingT }) {
  const [range, setRange] = useState<"12" | "24">("12");
  const months = sp.months.slice(-Number(range));
  const [sel, setSel] = useState(sp.months[sp.months.length - 1].m);
  const cur = sp.months.find((m) => m.m === sel) ?? sp.months[sp.months.length - 1];
  const i = sp.months.indexOf(cur);
  const prev = sp.months[i - 1];
  const trailing = sp.months.slice(Math.max(0, i - 6), i);
  const avg = trailing.length ? trailing.reduce((s, m) => s + m.total, 0) / trailing.length : null;
  const subs = sp.subscriptions.filter((s) => s.active);
  const subYear = subs.reduce((s, x) => s + x.perYear, 0);
  const partial = cur.m === new Date().toISOString().slice(0, 7);

  return (
    <>
      <div className="grid grid-cols-5 gap-3">
        <Kpi hero label={`Spent in ${mlab(cur.m)}${partial ? " (so far)" : ""}`} value={money(cur.total)} sub={`${cur.n} transactions${cur.refunds ? ` · ${money(cur.refunds)} refunded` : ""}`} />
        <Kpi label={prev ? `vs ${mlab(prev.m, false)}` : "vs last month"} value={prev ? signedMoney(cur.total - prev.total) : "–"}
          tone={prev ? (cur.total > prev.total ? "text-neg" : "text-pos") : ""} sub={prev ? `${money(prev.total)} last month` : undefined} />
        <Kpi label="vs your 6-month average" value={avg ? signedMoney(cur.total - avg) : "–"} tone={avg ? (cur.total > avg ? "text-neg" : "text-pos") : ""}
          sub={avg ? `average ${money(avg)}/mo` : "needs more history"} />
        <Kpi label="Biggest category" value={Object.keys(cur.byCategory)[0] ?? "–"} sub={Object.values(cur.byCategory)[0] ? `${money(Object.values(cur.byCategory)[0])} · ${plainPct(Object.values(cur.byCategory)[0] / cur.total, 0)} of the month` : undefined} />
        <Kpi label="Subscriptions" value={`${money(subYear)}/yr`} sub={`${subs.length} active recurring charges`} />
      </div>

      <Section title="Spending by month" sub="Click a month to see its breakdown. Card payments, transfers and income are left out; refunds count against their category."
        right={<Segmented size="sm" value={range} options={RANGES} onChange={setRange} />}>
        <div className="h-[240px]">
          <ResponsiveContainer>
            <BarChart data={months} margin={{ top: 8, right: 4, left: 4, bottom: 0 }} onClick={(e: any) => e?.activeLabel && setSel(e.activeLabel)}>
              <XAxis dataKey="m" tickFormatter={(m) => mlab(m, false)} tick={axisTick} axisLine={false} tickLine={false} interval={0} />
              <YAxis tickFormatter={(v) => money(v)} tick={axisTick} axisLine={false} tickLine={false} width={64} />
              <Tooltip cursor={{ fill: "var(--raised)", opacity: 0.5 }} content={({ active, payload }) => {
                const m = active && (payload?.[0]?.payload as Month);
                if (!m) return null;
                return (
                  <div className="card px-3 py-2 text-xs shadow-lg">
                    <div className="font-medium">{mlab(m.m)}</div>
                    <div className="num">{money(m.total)} · {m.n} transactions</div>
                    {Object.entries(m.byCategory).slice(0, 3).map(([c, v]) => <div key={c} className="text-tx-2">{c}: <span className="num">{money(v)}</span></div>)}
                  </div>
                );
              }} />
              <Bar dataKey="total" radius={[4, 4, 0, 0]} isAnimationActive={false} cursor="pointer">
                {months.map((m) => <Cell key={m.m} fill={m.m === cur.m ? "var(--orange)" : "var(--chart)"} fillOpacity={m.m === cur.m ? 1 : 0.55} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Section>

      <div className="grid grid-cols-[1fr_400px] items-start gap-5">
        <Categories sp={sp} cur={cur} trailing={trailing} />
        <Section title={`Top merchants · ${mlab(cur.m)}`}>
          <Merchants cur={cur} />
        </Section>
      </div>

      <Subscriptions subs={sp.subscriptions} />
      <Transactions sp={sp} month={cur.m} />
      <Unusual sp={sp} />
    </>
  );
}

function Categories({ sp, cur, trailing }: { sp: SpendingT; cur: Month; trailing: Month[] }) {
  const [sort, setSort] = useState<(typeof CAT_SORTS)[number][0]>("spent");
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null); // stays rendered while it closes, so the close animates
  const [txSort, setTxSort] = useState<TxSort>("high");
  useEffect(() => { setOpen(null); setShown(null); }, [cur.m]);
  const last12 = sp.months.slice(Math.max(0, sp.months.indexOf(cur) - 11), sp.months.indexOf(cur) + 1);
  const monthTx = useMemo(() => sp.transactions.filter((t) => t.date.startsWith(cur.m) && !t.excluded && !t.pending), [sp, cur.m]);
  const cats = Object.keys({ ...Object.fromEntries(trailing.flatMap((m) => Object.keys(m.byCategory).map((c) => [c, 0]))), ...cur.byCategory })
    .map((c) => {
      const v = cur.byCategory[c] ?? 0;
      const a = trailing.length ? trailing.reduce((s, m) => s + (m.byCategory[c] ?? 0), 0) / trailing.length : null;
      return { c, v, a, d: a == null ? null : v - a, spark: last12.map((m) => ({ m: m.m, v: m.byCategory[c] ?? 0 })) };
    })
    .filter((r) => Math.abs(r.v) >= 1 || (r.a ?? 0) >= 20)
    .sort((x, y) => sort === "name" ? x.c.localeCompare(y.c) : sort === "change" ? (y.d ?? -Infinity) - (x.d ?? -Infinity) : y.v - x.v);
  const max = Math.max(...cats.map((r) => r.v), 1);
  return (
    <Section title={`Categories · ${mlab(cur.m)}`} sub="Compared with your average over the 6 months before. Click a category to see its transactions."
      right={<Segmented size="sm" value={sort} options={CAT_SORTS} onChange={setSort} />}>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-line text-[11px] font-medium tracking-wide text-tx-3">
            <th className="pb-2 text-left font-medium">CATEGORY</th>
            <th className="w-[30%] pb-2" />
            <th className="pb-2 text-right font-medium">SPENT</th>
            <th className="pb-2 text-right font-medium">VS USUAL</th>
            <th className="pb-2 pl-4 text-left font-medium">12 MONTHS</th>
          </tr>
        </thead>
        <tbody>
          {cats.map((r) => {
            const big = r.d != null && r.a != null && Math.abs(r.d) > Math.max(40, 0.3 * r.a);
            const isOpen = open === r.c;
            const tx = shown === r.c ? sortTx(monthTx.filter((t) => t.category === r.c), txSort) : [];
            return [
              <tr key={r.c} onClick={() => {
                  if (isOpen) return setOpen(null);
                  // mount the row closed, then open it on the next frame so the height can transition
                  setShown(r.c); setOpen(null);
                  requestAnimationFrame(() => requestAnimationFrame(() => setOpen(r.c)));
                }} aria-expanded={isOpen}
                className={`cursor-pointer border-b border-line hover:bg-raised/50 ${isOpen ? "bg-raised/60" : ""}`}>
                <td className="py-2 font-medium">
                  <span className="flex items-center gap-1.5"><ChevronRight size={14} className={`chev text-tx-3 ${isOpen ? "rotate-90" : ""}`} />{r.c}</span>
                </td>
                <td className="px-3 py-2"><div className="h-2 rounded-full bg-chart" style={{ width: `${Math.max(0, (r.v / max) * 100)}%`, opacity: 0.8 }} /></td>
                <td className="num py-2 text-right">{money(r.v)}</td>
                <td className={`num py-2 text-right ${big ? (r.d! > 0 ? "text-neg" : "text-pos") : "text-tx-2"}`}>{r.d == null ? "–" : Math.abs(r.d) < 1 ? "same" : signedMoney(r.d)}</td>
                <td className="py-1 pl-4">
                  <div className="h-7 w-28">
                    <ResponsiveContainer>
                      <LineChart data={r.spark}><Line dataKey="v" stroke="var(--chart)" strokeWidth={1.5} dot={false} isAnimationActive={false} /></LineChart>
                    </ResponsiveContainer>
                  </div>
                </td>
              </tr>,
              shown === r.c && (
                <tr key={r.c + "-tx"} className={isOpen ? "border-b border-line bg-raised/30" : ""}>
                  <td colSpan={5} className="p-0">
                   <div className="drill" data-open={isOpen} aria-hidden={!isOpen}>
                   <div>
                   <div className="px-4 pb-3 pt-2">
                    <div className="mb-2 flex items-center justify-between text-xs text-tx-2">
                      <span>{tx.length} transaction{tx.length === 1 ? "" : "s"} in {r.c} · {mlab(cur.m)}{r.a != null && ` · usually ${money(r.a)}/mo`}</span>
                      <Select label="Sort transactions" value={txSort} options={TX_SORTS} onChange={setTxSort} />
                    </div>
                    {tx.length === 0 ? <p className="text-xs text-tx-3">No posted transactions this month.</p> : (
                      <table className="w-full text-xs">
                        <tbody>
                          {tx.map((t) => (
                            <tr key={t.id} className="border-t border-line/60">
                              <td className="num w-14 py-1.5 text-tx-2">{t.date.slice(5)}</td>
                              <td className="py-1.5"><div className="flex items-center gap-2">{t.logo ? <img src={t.logo} alt="" className="size-4 rounded" /> : <span className="size-4 rounded bg-raised" />}<span className="truncate">{t.merchant}</span></div></td>
                              <td className="py-1.5 text-tx-2">{t.account}</td>
                              <td className={`num py-1.5 text-right ${t.amount < 0 ? "text-pos" : ""}`}>{t.amount < 0 ? `+${money(-t.amount, 2)}` : money(t.amount, 2)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                   </div>
                   </div>
                   </div>
                  </td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
    </Section>
  );
}

function Merchants({ cur }: { cur: Month }) {
  const rows = Object.entries(cur.topMerchants).filter(([, v]) => v > 0).slice(0, 12);
  const max = rows[0]?.[1] ?? 1;
  return (
    <div className="space-y-2.5">
      {rows.map(([m, v]) => (
        <div key={m}>
          <div className="flex justify-between text-[13px]"><span className="truncate pr-3">{m}</span><span className="num">{money(v)}</span></div>
          <div className="mt-1 h-1.5 rounded-full bg-raised"><div className="h-full rounded-full bg-chart" style={{ width: `${(v / max) * 100}%`, opacity: 0.8 }} /></div>
        </div>
      ))}
    </div>
  );
}

function Subscriptions({ subs }: { subs: Sub[] }) {
  const [all, setAll] = useState(false);
  const rows = subs.filter((s) => all || s.active);
  return (
    <Section title="Subscriptions & recurring charges" sub="Found automatically: the same merchant, a steady interval, a steady amount."
      right={<button onClick={() => setAll(!all)} className="text-xs text-tx-2 underline">{all ? "Active only" : "Include ended"}</button>}>
      {rows.length === 0 ? <p className="text-[13px] text-tx-2">None detected yet (needs at least 3 charges).</p> : (
        <table className="w-full text-[13px]">
          <thead><tr className="border-b border-line text-[11px] tracking-wide text-tx-3">
            <th className="pb-2 text-left font-medium">MERCHANT</th><th className="pb-2 text-left font-medium">EVERY</th>
            <th className="pb-2 text-right font-medium">CHARGE</th><th className="pb-2 text-right font-medium">PER YEAR</th>
          </tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.merchant + s.account} className={`border-b border-line last:border-0 ${s.active ? "" : "text-tx-3"}`}>
                <td className="py-2"><div className="font-medium">{s.merchant}</div><div className="text-[11px] text-tx-3">{s.account} · since {mlab(s.first.slice(0, 7))}{!s.active && " · ended"}</div></td>
                <td className="py-2 text-tx-2">{s.period.replace("ly", "")}</td>
                <td className="num py-2 text-right">{money(s.amount, 2)}{s.priceChangeDate && <div className={`text-[11px] ${s.priceChange > 0 ? "text-neg" : "text-pos"}`}>{s.priceChange > 0 ? "▲" : "▼"} {money(Math.abs(s.priceChange), 2)} since {mlab(s.priceChangeDate.slice(0, 7), false)}</div>}</td>
                <td className="num py-2 text-right">{money(s.perYear)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

function Unusual({ sp }: { sp: SpendingT }) {
  const byId = useMemo(() => Object.fromEntries(sp.transactions.map((t) => [t.id, t])), [sp]);
  const rows = sp.unusual.map((u) => ({ ...u, t: byId[u.id] })).filter((r) => r.t).sort((a, b) => b.t.date.localeCompare(a.t.date)).slice(0, 12);
  return (
    <Section title="Unusual charges" sub="Well above your norm: 3× what you usually pay that merchant, or 3× the category, or (for a first-time merchant in a rare category) 8× your typical purchase.">
      {rows.length === 0 ? <p className="text-[13px] text-tx-2">Nothing unusual.</p> : (
        <div className="space-y-2">
          {rows.map(({ t, times, basis, typical }) => (
            <div key={t.id} className="flex items-center justify-between gap-3 border-b border-line pb-2 text-[13px] last:border-0">
              <div className="min-w-0"><div className="truncate font-medium">{t.merchant}</div><div className="text-[11px] text-tx-3">{longDate(t.date)} · {t.category} · {t.account}</div></div>
              <div className="text-right"><div className="num">{money(t.amount, 2)}</div><div className="text-[11px] text-tx-2">{times}× {basis === "usual" ? "your usual" : basis === "category" ? "typical for the category" : "your typical purchase"} {money(typical)}</div></div>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

function Transactions({ sp, month }: { sp: SpendingT; month: string }) {
  const [q, setQ] = useState("");
  const [m, setM] = useState<string>(month);
  const [cat, setCat] = useState("all");
  const [sort, setSort] = useState<TxSort>("new");
  const [showExcluded, setShowExcluded] = useState(false);
  useEffect(() => setM(month), [month]); // follow the month picked on the chart
  const monthOpts = useMemo(() => [["all", "All time"] as const, ...[...sp.months].reverse().map((x) => [x.m, mlab(x.m)] as const)], [sp]);
  const catOpts = useMemo(() => [["all", "All categories"] as const, ...[...new Set(sp.transactions.map((t) => t.category))].sort().map((c) => [c, c] as const)], [sp]);
  const rows = sortTx(sp.transactions.filter((t) =>
    (m === "all" || t.date.startsWith(m)) && (cat === "all" || t.category === cat) && (showExcluded || !t.excluded) &&
    (!q || `${t.merchant} ${t.name} ${t.category} ${t.account}`.toLowerCase().includes(q.toLowerCase()))), sort);
  const total = rows.filter((t) => !t.excluded && !t.pending).reduce((s, t) => s + t.amount, 0);
  return (
    <Section title="Transactions" sub={`${rows.length.toLocaleString()} shown · ${money(total)} spent${cat !== "all" ? ` in ${cat}` : ""}${m !== "all" ? ` in ${mlab(m)}` : ""}`}
      right={
        <div className="flex flex-wrap items-center gap-2">
          <Select label="Month" value={m} options={monthOpts} onChange={setM} />
          <Select label="Category" value={cat} options={catOpts} onChange={setCat} />
          <Select label="Sort" value={sort} options={TX_SORTS} onChange={setSort} />
          <label className="flex items-center gap-1.5 text-xs text-tx-2"><input type="checkbox" checked={showExcluded} onChange={(e) => setShowExcluded(e.target.checked)} /> payments & transfers</label>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="w-40 rounded-full border border-line-strong bg-transparent px-3 py-1.5 text-xs outline-none placeholder:text-tx-3 focus:border-orange" />
        </div>
      }>
      <div className="max-h-[560px] overflow-auto">
        <table className="w-full text-[13px]">
          <thead className="sticky top-0 bg-card"><tr className="border-b border-line text-[11px] tracking-wide text-tx-3">
            {["DATE", "MERCHANT", "CATEGORY", "CARD"].map((h) => <th key={h} className="pb-2 text-left font-medium">{h}</th>)}
            <th className="pb-2 text-right font-medium">AMOUNT</th>
          </tr></thead>
          <tbody>
            {rows.slice(0, 500).map((t) => (
              <tr key={t.id} className={`border-b border-line last:border-0 ${t.excluded ? "text-tx-3" : ""}`}>
                <td className="num whitespace-nowrap py-1.5 pr-3 text-tx-2">{m === "all" ? t.date : t.date.slice(5)}</td>
                <td className="py-1.5 pr-3">
                  <div className="flex items-center gap-2">
                    {t.logo ? <img src={t.logo} alt="" className="size-5 rounded" /> : <span className="size-5 rounded bg-raised" />}
                    <span className="truncate">{t.merchant}</span>
                    {t.pending && <span className="rounded bg-raised px-1 text-[10.5px] text-tx-3">PENDING</span>}
                  </div>
                </td>
                <td className="py-1.5 pr-3 text-tx-2" title={t.plaid ?? undefined}>{t.category}</td>
                <td className="whitespace-nowrap py-1.5 pr-3 text-tx-2">{t.account}</td>
                <td className={`num py-1.5 text-right ${t.amount < 0 ? "text-pos" : ""}`}>{t.amount < 0 ? `+${money(-t.amount, 2)}` : money(t.amount, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > 500 && <p className="pt-2 text-xs text-tx-3">Showing the first 500. Narrow with the filters or search.</p>}
      </div>
    </Section>
  );
}
