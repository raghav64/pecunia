/**
 * Other brokerage accounts (Robinhood, Fidelity, ...) through SnapTrade Personal, read-only.
 *
 * Connecting opens SnapTrade's connection portal (the broker's own sign-in); Pecunia never sees broker passwords
 * and requests connectionType "read" only. Positions and cash are cached in data/brokers_snapshot.json (git-ignored)
 * and merged into the portfolio next to the Webull positions, which keep coming from the Webull OpenAPI.
 * Keys: SNAPTRADE_CLIENT_ID and SNAPTRADE_CONSUMER_KEY in .env (SnapTrade Personal, free for your own accounts).
 */
import { existsSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Snaptrade, SnaptradeAuth } from "snaptrade-typescript-sdk";
import { DATA, readJson } from "./config.js";

export const SNAPSHOT = () => join(DATA, "brokers_snapshot.json");
export type BrokerPosition = { symbol: string; quoteSymbol: string; description: string; kind: string; units: number; price: number | null; avgCost: number | null };
export type BrokerAccount = {
  id: string; connectionId: string; institution: string; name: string; mask: string; cash: number;
  positions: BrokerPosition[]; asOf: string | null; error?: string;
};
export type BrokersSnapshot = { syncedAt: string; accounts: BrokerAccount[] };

/** Brokers offered in the Connect dropdown. `slug` is SnapTrade's broker id. Webull stays on its own OpenAPI. */
export const BROKERS = [
  { slug: "ROBINHOOD", name: "Robinhood", note: "Read-only" },
  { slug: "FIDELITY", name: "Fidelity", note: "Read-only · SnapTrade approves Fidelity access within ~2 business days" },
  { slug: "SCHWAB", name: "Charles Schwab", note: "Read-only" },
  { slug: "VANGUARD", name: "Vanguard", note: "Read-only" },
  { slug: "PUBLIC", name: "Public", note: "Read-only" },
  { slug: "MERRILL", name: "Merrill", note: "Read-only" },
] as const;

export const brokersConfigured = () => !!(process.env.SNAPTRADE_CLIENT_ID && process.env.SNAPTRADE_CONSUMER_KEY);
const makeClient = () =>
  new Snaptrade({ auth: SnaptradeAuth.personalApiKey({ clientId: process.env.SNAPTRADE_CLIENT_ID!, consumerKey: process.env.SNAPTRADE_CONSUMER_KEY! }) });
let client: ReturnType<typeof makeClient> | null = null;
const st = () => {
  if (!brokersConfigured()) throw Object.assign(new Error("Add SNAPTRADE_CLIENT_ID and SNAPTRADE_CONSUMER_KEY to .env and restart the server"), { status: 503, expose: true });
  client ??= makeClient();
  return client;
};
const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const mask = (n?: string | null) => (n ? n.replace(/\s/g, "").slice(-4) : "");
/** Yahoo symbol for live prices: crypto trades as BTC-USD, share classes use a dash (BRK.B -> BRK-B). */
const quoteSymbol = (sym: string, kind: string) => (kind === "crypto" ? `${sym}-USD` : sym.replace(".", "-"));

/** Investment accounts with their broker name. Personal keys use listAllUserAccounts (listUserAccounts returns 410). */
async function allAccounts() {
  const [auths, all] = await Promise.all([st().connections.listBrokerageAuthorizations(), st().accountInformation.listAllUserAccounts()]);
  const brokerOf = Object.fromEntries((auths.data ?? []).map((a) => [a.id, a.brokerage?.display_name ?? a.brokerage?.name ?? a.name ?? "Brokerage"]));
  const accounts = (all.data.results ?? []).filter((x: any) => x.kind === "investment").map((x: any) => ({
    id: x.id as string, brokerage_authorization: x.connection_id as string, institution_name: brokerOf[x.connection_id] ?? "Brokerage",
    name: (x.display_name as string | null) ?? null, number: x.masked_account_number as string,
  }));
  return { auths: auths.data ?? [], accounts };
}

export const brokersSnapshot = () => readJson<BrokersSnapshot>(SNAPSHOT());
export const snapshotAge = () => (existsSync(SNAPSHOT()) ? Date.now() - statSync(SNAPSHOT()).mtimeMs : Infinity);

/** Connections (one per broker login) and their accounts, for the Accounts panel. */
export async function brokersStatus() {
  if (!brokersConfigured()) return { configured: false, brokers: BROKERS, connections: [] };
  const { auths, accounts } = await allAccounts();
  const snap = brokersSnapshot();
  return {
    configured: true,
    brokers: BROKERS,
    syncedAt: snap?.syncedAt ?? null,
    connections: auths.map((a) => ({
      id: a.id ?? "", broker: a.brokerage?.display_name ?? a.brokerage?.name ?? a.name ?? "Brokerage", disabled: !!a.disabled,
      accounts: accounts.filter((x) => x.brokerage_authorization === a.id).map((x) => {
        const s = snap?.accounts.find((y) => y.id === x.id);
        return { id: x.id, name: x.name ?? x.institution_name, mask: mask(x.number), positions: s?.positions.length ?? null, error: s?.error };
      }),
    })),
  };
}

/** A one-time SnapTrade connection-portal link for one broker, read-only, returning to /portfolio. */
export async function connectLink(broker: string, returnTo: string, dark: boolean) {
  const r = await st().authentication.loginSnapTradeUser({
    broker, immediateRedirect: true, customRedirect: returnTo, connectionType: "read", showCloseButton: true, darkMode: dark, connectionPortalVersion: "v4",
  });
  const uri = (r.data as { redirectURI?: string }).redirectURI;
  if (!uri) throw new Error("SnapTrade did not return a connection link");
  return uri;
}

/** Pull positions + cash for every connected account and cache them. One failing account doesn't stop the rest. */
export async function syncBrokers(): Promise<BrokersSnapshot> {
  const { accounts } = await allAccounts();
  const out: BrokerAccount[] = [];
  for (const a of accounts) {
    const base = { id: a.id, connectionId: a.brokerage_authorization, institution: a.institution_name, name: a.name ?? a.institution_name, mask: mask(a.number) };
    try {
      const [pos, bal] = await Promise.all([
        st().accountInformation.getAllAccountPositions({ accountId: a.id }),
        st().accountInformation.getAccountBalancesV2({ accountId: a.id }),
      ]);
      const positions: BrokerPosition[] = (pos.data.results ?? [])
        .filter((p) => !p.cash_equivalent && num(p.units))
        .map((p) => {
          const ins = p.instrument as { symbol?: string; description?: string | null; kind?: string };
          const kind = ins.kind ?? "other", symbol = (ins.symbol ?? "?").toUpperCase();
          return { symbol, quoteSymbol: quoteSymbol(symbol, kind), description: ins.description ?? symbol, kind, units: num(p.units)!, price: num(p.price), avgCost: num(p.cost_basis) };
        });
      const cash = (bal.data.cash ?? []).filter((c) => !c.currency || c.currency === "USD").reduce((s, c) => s + (num(c.amount) ?? 0), 0);
      out.push({ ...base, cash, positions, asOf: pos.data.data_freshness?.as_of ?? null });
    } catch (e: any) {
      const prev = brokersSnapshot()?.accounts.find((x) => x.id === a.id); // keep the last good data, flag the error
      out.push({ ...base, cash: prev?.cash ?? 0, positions: prev?.positions ?? [], asOf: prev?.asOf ?? null, error: "Couldn't read this account from the broker. Try Sync again; if it keeps failing, reconnect it." });
      console.error(`[brokers] ${a.institution_name} ··${mask(a.number)}: ${e?.responseBody ? JSON.stringify(e.responseBody) : e?.message ?? e}`);
    }
  }
  const snap = { syncedAt: new Date().toISOString(), accounts: out };
  writeFileSync(SNAPSHOT(), JSON.stringify(snap), { mode: 0o600 });
  return snap;
}

/** Disconnect a broker login at SnapTrade and drop its accounts from the cache. */
export async function disconnect(connectionId: string) {
  await st().connections.deleteConnection({ connectionId });
  const snap = brokersSnapshot();
  if (snap) writeFileSync(SNAPSHOT(), JSON.stringify({ ...snap, accounts: snap.accounts.filter((a) => a.connectionId !== connectionId) }), { mode: 0o600 });
}
