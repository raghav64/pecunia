import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, Landmark, Plus, RefreshCw, Trash2 } from "lucide-react";
import { STATIC, api, usePositions } from "../lib/api";
import { money } from "../lib/format";

type Status = {
  configured: boolean; syncedAt?: string | null;
  brokers: readonly { slug: string; name: string; note: string }[];
  connections: { id: string; broker: string; disabled: boolean; accounts: { id: string; name: string; mask: string; positions: number | null; error?: string }[] }[];
};

// shown if the status call fails, so connecting is never blocked by a status hiccup
const FALLBACK_BROKERS = [{ slug: "ROBINHOOD", name: "Robinhood", note: "Read-only" }, { slug: "FIDELITY", name: "Fidelity", note: "Read-only" }, { slug: "SCHWAB", name: "Charles Schwab", note: "Read-only" }];

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)} days ago`;
};

/** Brokerage accounts on the Portfolio page: Webull (its own API) plus others connected read-only through SnapTrade. */
export default function Accounts() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  // only used for connection state (expired logins) and the broker list; cards come from positions, so failures retry quietly
  const status = useQuery({ queryKey: ["brokers"], queryFn: () => api<Status>("/api/brokers/status"), enabled: !STATIC, retry: 3, retryDelay: (n) => 2000 * (n + 1), refetchInterval: (q) => (q.state.error ? 30_000 : false) });
  const { data: pos } = usePositions();
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const drill = (broker: string) => { params.set("broker", broker); setParams(params, { replace: true }); };
  const refreshAll = () => ["brokers", "positions", "summary"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  async function sync(label = "Syncing…") {
    setBusy(label); setMsg(null);
    try {
      const r = await api<{ accounts: number; errors: number }>("/api/brokers/sync", { method: "POST" });
      setMsg({ ok: r.errors === 0, text: r.errors ? `Synced ${r.accounts} account(s); ${r.errors} failed. See the account below.` : `Synced ${r.accounts} account(s).` });
    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
    setBusy(null); refreshAll();
  }
  // back from SnapTrade's connection portal: pull the new account right away
  useEffect(() => {
    if (params.get("connected")) { params.delete("connected"); setParams(params, { replace: true }); void sync("Importing your new account…"); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function connect(slug: string) {
    setMenu(false); setBusy("Opening the broker's sign-in…"); setMsg(null);
    try {
      const { url } = await api<{ url: string }>("/api/brokers/connect", { method: "POST", body: JSON.stringify({ broker: slug, dark: document.documentElement.classList.contains("dark") }) });
      window.location.assign(url); // the broker's own sign-in (SnapTrade); it returns to /portfolio?connected=1
    } catch (e: any) { setBusy(null); setMsg({ ok: false, text: e.message }); }
  }
  async function remove(id: string, name: string) {
    if (!confirm(`Disconnect ${name}? Pecunia stops reading it and removes its positions from this Mac.`)) return;
    setBusy("Disconnecting…");
    try { await api(`/api/brokers/connections/${id}`, { method: "DELETE" }); setMsg({ ok: true, text: `${name} disconnected.` }); }
    catch (e: any) { setMsg({ ok: false, text: e.message }); }
    setBusy(null); refreshAll();
  }

  if (STATIC) return null;
  const totals = Object.fromEntries((pos?.accounts ?? []).map((a) => [a.name, a]));
  const webull = totals.Webull;
  const st = status.data;
  return (
    <section className="card px-6 py-4" aria-labelledby="accounts-h">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 id="accounts-h" className="mr-1 text-[15px] font-semibold">Accounts</h2>
          <span className="flex items-center gap-2.5 rounded-xl border border-line px-3 py-2">
            <Landmark size={15} className="text-orange" />
            <button onClick={() => drill("Webull")} className="text-left"><b className="block text-[13px] font-semibold">Webull</b><span className="block text-[11px] text-tx-2">{webull ? money(webull.value) : "…"} · Webull API</span></button>
          </span>
          {(pos?.accounts ?? []).filter((t) => t.source === "snaptrade").map((t) => {
            const disabled = st?.connections.find((c) => c.id === t.connectionId)?.disabled;
            return (
              <span key={t.name} className={`group flex items-center gap-2.5 rounded-xl border px-3 py-2 ${t.error || disabled ? "border-neg/60" : "border-line"}`}>
                <Landmark size={15} className="text-orange" />
                <span role="button" tabIndex={0} onClick={() => drill(t.broker ?? t.name)} onKeyDown={(e) => e.key === "Enter" && drill(t.broker ?? t.name)} className="cursor-pointer">
                  <b className="block text-[13px] font-semibold">{t.name}</b>
                  <span className="block text-[11px] text-tx-2">
                    {disabled ? <span className="text-neg">Login expired: reconnect</span> : t.error ? <span className="text-neg">Last sync failed</span>
                      : `${money(t.value)} · ${t.count} position${t.count === 1 ? "" : "s"}`}
                  </span>
                </span>
                {t.connectionId && <button onClick={() => remove(t.connectionId!, t.broker ?? t.name)} aria-label={`Disconnect ${t.name}`} title="Disconnect" className="ml-1 text-tx-2 opacity-0 transition-opacity hover:text-neg focus-visible:opacity-100 group-hover:opacity-100"><Trash2 size={14} /></button>}
              </span>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          {st?.syncedAt && <span className="text-xs text-tx-2">Synced {ago(st.syncedAt)}</span>}
          {((st?.connections.length ?? 0) > 0 || (pos?.accounts?.length ?? 0) > 1) && (
            <button onClick={() => sync()} disabled={!!busy} className="press flex items-center gap-1.5 rounded-full border border-line-strong px-3.5 py-1.5 text-[13px] font-medium hover:border-orange disabled:opacity-50">
              <RefreshCw size={13} className={busy ? "animate-spin" : ""} /> Sync
            </button>
          )}
          <div ref={ref} className="relative">
            <button onClick={() => setMenu((m) => !m)} disabled={!!busy || st?.configured === false} aria-expanded={menu} aria-haspopup="menu"
              className="press flex items-center gap-1.5 rounded-full bg-sel px-4 py-1.5 text-[13px] font-medium text-sel-tx disabled:opacity-50">
              <Plus size={14} /> Connect an account <ChevronDown size={14} className={`chev ${menu ? "rotate-180" : ""}`} />
            </button>
            <div role="menu" data-open={menu} aria-hidden={!menu} inert={!menu}
              className="pop absolute right-0 top-[calc(100%+8px)] z-20 w-[320px] origin-top-right rounded-2xl border border-line-strong bg-card p-1.5 shadow-2xl shadow-black/30">
              <div className="flex items-center justify-between rounded-xl px-3 py-2 text-[13px] text-tx-2">
                <span><b className="font-semibold text-tx">Webull</b><span className="block text-[11px]">Connected through the Webull API</span></span><span className="text-xs text-pos">✓</span>
              </div>
              {(st?.brokers ?? FALLBACK_BROKERS).map((b) => (
                <button key={b.slug} role="menuitem" onClick={() => connect(b.slug)} className="block w-full rounded-xl px-3 py-2 text-left hover:bg-raised/60">
                  <b className="block text-[13px] font-semibold">{b.name}</b><span className="block text-[11px] text-tx-2">{b.note}</span>
                </button>
              ))}
              <p className="px-3 pb-1.5 pt-1 text-[11px] text-tx-2">You sign in on the broker's own page through SnapTrade. Pecunia gets read-only access and never sees your password.</p>
            </div>
          </div>
        </div>
      </div>
      {status.data && !status.data.configured && <p className="mt-2 text-xs text-tx-2">To connect Robinhood, Fidelity and others, add SNAPTRADE_CLIENT_ID and SNAPTRADE_CONSUMER_KEY (free at snaptrade.com/personal) to .env and restart the server.</p>}
      {(busy || msg) && <p className={`mt-2 text-xs ${busy ? "text-tx-2" : msg?.ok ? "text-pos" : "text-neg"}`}>{busy ?? msg?.text}</p>}
      {(pos?.accounts?.length ?? 0) > 1 && <p className="mt-2 text-[11px] text-tx-2">The total includes every account. Gains, yearly return and the S&amp;P comparison cover the Webull account, the one with full trade history.</p>}
    </section>
  );
}
