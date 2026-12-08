/**
 * Plaid Link + sync. Access tokens stay in data/plaid/items.json (mode 600) and are never sent to the browser.
 * Products: transactions only (read-only; cannot move money).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { DATA, ROOT, UV } from "./config.js";

type Env = "sandbox" | "production";
export type Item = { item_id: string; access_token: string; env: Env; institution: string; institution_id?: string; created: string };

const HOSTS: Record<Env, string> = { sandbox: "https://sandbox.plaid.com", production: "https://production.plaid.com" };
const ITEMS = () => join(DATA, "plaid", "items.json");
export const plaidEnv = (): Env => (process.env.PLAID_ENV === "sandbox" ? "sandbox" : "production");
const secretFor = (env: Env) => (env === "sandbox" ? process.env.PLAID_SANDBOX_SECRET || process.env.PLAID_SECRET : process.env.PLAID_SECRET);
export const configured = () => !!(process.env.PLAID_CLIENT_ID && secretFor(plaidEnv()));

async function plaid<T = any>(env: Env, path: string, body: object): Promise<T> {
  const res = await fetch(HOSTS[env] + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: process.env.PLAID_CLIENT_ID, secret: secretFor(env), ...body }),
    signal: AbortSignal.timeout(30_000),
  });
  const j: any = await res.json();
  if (!res.ok) throw Object.assign(new Error(j.display_message || "Plaid couldn't complete that request. Try again in a minute."), { code: j.error_code, status: 502, expose: true, detail: j.error_message });
  return j;
}

export const loadItems = (): Item[] => (existsSync(ITEMS()) ? JSON.parse(readFileSync(ITEMS(), "utf8")) : []);
function saveItems(items: Item[]) {
  mkdirSync(join(DATA, "plaid"), { recursive: true });
  const tmp = ITEMS() + ".tmp";
  writeFileSync(tmp, JSON.stringify(items, null, 1), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, ITEMS());
}
/** Items without their access tokens: safe to send to the browser. */
export const publicItems = () => loadItems().map(({ access_token, ...rest }) => rest);

/** A short-lived token that opens Plaid Link in the browser. Pass itemId to re-authenticate an existing card. */
export async function linkToken(itemId?: string) {
  const env = plaidEnv();
  const base = { user: { client_user_id: "pecunia-local-user" }, client_name: "Pecunia", country_codes: ["US"], language: "en" };
  const item = itemId ? loadItems().find((i) => i.item_id === itemId) : undefined;
  if (itemId && !item) throw Object.assign(new Error("That card isn't connected."), { status: 404, expose: true });
  const body = item ? { ...base, access_token: item.access_token } : { ...base, products: ["transactions"], transactions: { days_requested: 730 } };
  const r = await plaid<{ link_token: string; expiration: string }>(item?.env ?? env, "/link/token/create", body);
  return { linkToken: r.link_token, expiration: r.expiration, env: item?.env ?? env };
}

/** Swap Link's one-time public token for a long-lived access token and remember the card. */
export async function exchange(publicToken: string, institution?: { name?: string; institution_id?: string }) {
  const env = plaidEnv();
  const r = await plaid<{ access_token: string; item_id: string }>(env, "/item/public_token/exchange", { public_token: publicToken });
  const items = loadItems().filter((i) => i.item_id !== r.item_id);
  items.push({ item_id: r.item_id, access_token: r.access_token, env, institution: institution?.name ?? "Card", institution_id: institution?.institution_id, created: new Date().toISOString() });
  saveItems(items);
  return { itemId: r.item_id };
}

/** Disconnect a card: revoke it at Plaid and forget the token (its stored transactions are deleted on the next sync run). */
export async function removeItem(itemId: string) {
  const items = loadItems();
  const it = items.find((i) => i.item_id === itemId);
  if (!it) throw Object.assign(new Error("That card isn't connected."), { status: 404, expose: true });
  await plaid(it.env, "/item/remove", { access_token: it.access_token }).catch((e) => { if (e.code !== "ITEM_NOT_FOUND") throw e; });
  saveItems(items.filter((i) => i.item_id !== itemId));
}

let running: Promise<{ ok: boolean; log: string[] }> | null = null;
/** Runs fetch_transactions.py then spending_analysis.py. Concurrent callers share one run. */
export function syncSpending(): Promise<{ ok: boolean; log: string[] }> {
  if (running) return running;
  const run = (script: string) =>
    new Promise<{ code: number; out: string }>((res) => {
      const p = spawn(UV, ["run", "--quiet", "python", join(ROOT, "scripts", script)], { cwd: ROOT, env: process.env });
      let out = "";
      p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
      p.on("close", (code) => res({ code: code ?? 1, out })); p.on("error", (e) => res({ code: 1, out: String(e) }));
    });
  running = (async () => {
    const a = await run("fetch_transactions.py");
    const b = await run("spending_analysis.py");
    const log = (a.out + b.out).split("\n").filter(Boolean).slice(-12);
    return { ok: b.code === 0, log };
  })().finally(() => { running = null; });
  return running;
}
