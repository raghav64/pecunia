/**
 * Keeps share counts fresh without a Full refresh: pulls positions from Webull (read-only, ~5 s)
 *  - at startup, if the snapshot is more than an hour old
 *  - every 15 minutes during US market hours (Mon–Fri 9:30–16:00 ET, plus a 15-min buffer after the close)
 * Only for your real data/ folder with Webull keys present. Disable with PECUNIA_AUTO_POSITIONS=0.
 *
 * Also syncs card transactions from Plaid (cursor-based, only what changed): at startup when the last
 * sync is over 6 hours old, then every 6 hours. Plaid refreshes card data a few times a day, so more often
 * buys nothing. Needs connected cards and Plaid keys. Disable with PECUNIA_AUTO_CARDS=0.
 *
 * Full refresh (trades, prices, analysis): once per weekday after 4:30 PM ET, so the money put in and the returns
 * keep up with live values. If the Mac was asleep or the server off then, it runs as soon as it's back.
 * A failed run is retried after an hour. Disable with PECUNIA_AUTO_FULL=0.
 *
 * Other brokers (SnapTrade): positions as above, and trade history once a day (data/broker_trades.json).
 */
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { DATA, ROOT, UV } from "./config.js";
import { bus, currentJob, startRefresh, type JobState } from "./jobs.js";
import { configured as plaidConfigured, loadItems, syncSpending } from "./plaid.js";
import { brokersConfigured, snapshotAge as brokersAge, syncBrokers, brokerTrades, syncBrokerTrades, tradesAge } from "./brokers.js";

const SNAP = join(DATA, "positions_snapshot.json");
const EVERY = 15 * 60_000, STALE = 60 * 60_000;
let pulling = false;
export const autoState = { lastRun: null as number | null, lastOk: null as number | null, lastError: null as string | null };

function marketHours(now = new Date()) {
  const et = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const day = et.getDay(), mins = et.getHours() * 60 + et.getMinutes();
  return day >= 1 && day <= 5 && mins >= 9 * 60 + 30 && mins <= 16 * 60 + 15;
}
const age = () => (existsSync(SNAP) ? Date.now() - statSync(SNAP).mtimeMs : Infinity);

export function pullPositions(reason: string): Promise<boolean> {
  if (pulling || currentJob()?.status === "running") return Promise.resolve(false); // a Full refresh fetches positions itself
  pulling = true;
  autoState.lastRun = Date.now();
  return new Promise((res) => {
    const p = spawn(UV, ["run", "--quiet", "--with", "webull-openapi-mcp", "python", join(ROOT, "scripts", "fetch_positions.py")], { cwd: ROOT, env: process.env });
    let out = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
    const done = (ok: boolean) => {
      pulling = false;
      const last = out.trim().split("\n").pop() ?? "";
      if (ok) { autoState.lastOk = Date.now(); autoState.lastError = null; }
      else autoState.lastError = last.slice(0, 300) || "failed";
      console.log(`[positions] ${reason}: ${ok ? last : "FAILED " + autoState.lastError}`);
      res(ok);
    };
    p.on("close", (code) => done(code === 0));
    p.on("error", (e) => { out += String(e); done(false); });
  });
}

const SPENDING = join(DATA, "spending.json");
const CARDS_EVERY = 6 * 60 * 60_000;
const cardsAge = () => (existsSync(SPENDING) ? Date.now() - statSync(SPENDING).mtimeMs : Infinity);
async function syncCards(reason: string) {
  if (currentJob()?.status === "running") return; // a refresh job is already running the pipeline
  const r = await syncSpending();
  console.log(`[cards] ${reason}: ${r.ok ? r.log.filter((l) => !l.startsWith("  ")).slice(-2).join(" · ") : "FAILED " + r.log.slice(-1)[0]}`);
}

function startAutoCards() {
  if (process.env.PECUNIA_AUTO_CARDS === "0" || DATA !== join(ROOT, "data") || !plaidConfigured() || loadItems().length === 0) {
    console.log("[cards] auto-sync off" + (loadItems().length === 0 ? " (no cards connected)" : ""));
    return;
  }
  if (cardsAge() > CARDS_EVERY) void syncCards("startup (last sync over 6h ago)");
  setInterval(() => { if (cardsAge() > CARDS_EVERY) void syncCards("every 6h"); }, 10 * 60_000).unref();
}

/** Other brokers (SnapTrade): at startup when over 1h old, then every 15 min in market hours, like Webull positions. */
function startAutoBrokers() {
  if (process.env.PECUNIA_AUTO_POSITIONS === "0" || DATA !== join(ROOT, "data") || !brokersConfigured()) return;
  const run = (why: string) => syncBrokers()
    .then((s) => console.log(`[brokers] ${why}: ${s.accounts.length} account(s)${s.accounts.some((a) => a.error) ? " (some failed)" : ""}`))
    .catch((e) => console.log(`[brokers] ${why}: FAILED ${String(e?.message ?? e).slice(0, 160)}`));
  if (brokersAge() > STALE) void run("startup");
  setInterval(() => { if (marketHours() && brokersAge() > EVERY - 60_000) void run("market hours"); }, 60_000).unref();

  // trade history: once a day (at startup when the last pull is over 20h old, then checked hourly)
  let busy = false;
  const runTrades = (why: string) => {
    if (busy) return;
    busy = true;
    syncBrokerTrades()
      .then((t) => console.log(`[broker-trades] ${why}: ${t.trades.length} activities across ${t.accounts.length} account(s)${t.accounts.some((a) => a.error) ? " (some failed)" : ""}`))
      .catch((e) => console.log(`[broker-trades] ${why}: FAILED ${String(e?.message ?? e).slice(0, 160)}`))
      .finally(() => { busy = false; });
  };
  // an account that failed is retried after an hour instead of a day
  const due = () => tradesAge() > DAILY || (tradesAge() > 60 * 60_000 && !!brokerTrades()?.accounts.some((a) => a.error));
  if (due()) runTrades("startup");
  setInterval(() => { if (due()) runTrades(tradesAge() > DAILY ? "daily" : "retry failed account"); }, 60 * 60_000).unref();
}
const DAILY = 20 * 60 * 60_000;

const etWall = (t: number) => new Date(new Date(t).toLocaleString("en-US", { timeZone: "America/New_York" })).getTime();
/** The latest weekday 4:30 PM ET at or before `now`, as an ET wall-clock time (compare only with etWall values). */
function lastClose(now: number) {
  const d = new Date(etWall(now));
  const before = d.getHours() * 60 + d.getMinutes() < 16 * 60 + 30;
  d.setHours(16, 30, 0, 0);
  if (before) d.setDate(d.getDate() - 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return d.getTime();
}
/** Due when the trades or the analysis were last written before the latest close (a prices-only refresh leaves trades old). */
export const fullRefreshDue = (written: number, now = Date.now()) => etWall(written) < lastClose(now);

const mtime = (f: string) => (existsSync(join(DATA, f)) ? statSync(join(DATA, f)).mtimeMs : 0);
function startAutoFull() {
  if (process.env.PECUNIA_AUTO_FULL === "0") return;
  let lastTry = 0;
  const check = () => {
    if (pulling || currentJob()?.status === "running" || Date.now() - lastTry < 60 * 60_000) return;
    if (!fullRefreshDue(Math.min(mtime("orders_raw.json"), mtime("analysis.json")))) return;
    lastTry = Date.now();
    const { job, started } = startRefresh("full");
    if (!started) return;
    console.log("[full-refresh] daily run after the close: started");
    const onJob = (j: JobState) => {
      if (j.id !== job.id || j.status === "running") return;
      bus.off("job", onJob);
      console.log(`[full-refresh] ${j.status === "done" ? "done" : `FAILED at "${j.label}", retrying in an hour`}`);
    };
    bus.on("job", onJob);
  };
  check();
  setInterval(check, 60_000).unref();
}

export function startAutoPull() {
  startAutoCards();
  startAutoBrokers();
  const real = DATA === join(ROOT, "data");
  if (process.env.PECUNIA_AUTO_POSITIONS === "0" || !real || !process.env.WEBULL_APP_KEY) {
    console.log("[positions] auto-pull off" + (!real ? " (demo data)" : !process.env.WEBULL_APP_KEY ? " (no Webull keys in .env)" : ""));
    return;
  }
  startAutoFull();
  if (age() > STALE) pullPositions("startup (snapshot older than 1h)");
  setInterval(() => { if (marketHours() && age() > EVERY - 60_000) pullPositions("market hours"); }, 60_000).unref();
}
