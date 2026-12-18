/**
 * Pecunia API (v2) routes. Read-only toward Webull: positions come from the
 * last snapshot (scripts/fetch_positions.py) and are marked to live Yahoo quotes.
 */
import { existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join, relative } from "node:path";
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { logger } from "hono/logger";
import { serveStatic } from "@hono/node-server/serve-static";
import { DATA, IS_PROD, ROOT, UV, getSettings, readJson, saveSettings } from "./config.js";
import { getQuotes, validSymbol } from "./quotes.js";
import { allocation, history, positions, summary } from "./portfolio.js";
import { bus, currentJob, startRefresh, type JobState } from "./jobs.js";
import { benchmarks } from "./benchmarks.js";
import { shadowList, shadowSeries, tradeData } from "./analysis.js";
import { ask, askConfigured, askErrorMessage, askModel, askTools, provider, type AskEvent, type Topic, type Turn } from "./ask.js";
import { stream as honoStream } from "hono/streaming";
import { brokersStatus, connectLink, disconnect as disconnectBroker, syncBrokers } from "./brokers.js";
import { TICKER, getStock, listStocks, rateQualitative, stockErrorMessage } from "./stocks.js";
import { configured, exchange, linkToken, plaidEnv, publicItems, removeItem, syncSpending } from "./plaid.js";

export const app = new Hono();
if (!IS_PROD) app.use("/api/*", logger());
/**
 * Errors never leak server or third-party detail to the page: messages written for people (expose: true) pass
 * through; everything else becomes a plain sentence, with the detail in the server log.
 */
const fail = (c: Context, e: any, fallback = "Something went wrong on the server. The details are in the server log.") => {
  const raw = Number(e?.status);
  const status = raw >= 400 && raw < 600 && raw !== 410 ? raw : 502;
  console.error(`[api] ${c.req.method} ${c.req.path}: ${e?.detail ?? (e?.responseBody ? JSON.stringify(e.responseBody) : e?.message ?? e)}`);
  return c.json({ error: { code: e?.expose ? (e.code ?? "ERROR") : "SERVER_ERROR", message: e?.expose ? String(e.message) : fallback } }, status as any);
};

// Only same-origin requests may change state: browsers can't add this header cross-site without a CORS preflight.
const requireAppHeader = async (c: Context, next: () => Promise<void>) => {
  if (c.req.header("X-Pecunia") !== "1") return c.json({ error: { code: "FORBIDDEN", message: "missing X-Pecunia header" } }, 403);
  await next();
};

app.get("/api/health", (c) => c.json({ ok: true, data: existsSync(join(DATA, "analysis.json")) }));

app.get("/api/portfolio/summary", async (c) => {
  try { return c.json(await summary()); } catch (e) { return fail(c, e); }
});

app.get("/api/positions", async (c) => {
  try {
    const p = await positions();
    return c.json({ positions: p.positions, cash: p.cash, asOf: p.asOf, accounts: p.accounts, allocation: allocation(p.positions, p.cash) });
  } catch (e) { return fail(c, e); }
});

app.get("/api/portfolio/history", (c) => c.json(history((c.req.query("range") ?? "ALL").toUpperCase())));

app.get("/api/quotes", async (c) => {
  const syms = (c.req.query("symbols") ?? "").toUpperCase().split(",").map((s) => s.trim()).filter(Boolean).slice(0, 40);
  const bad = syms.filter((s) => !validSymbol(s));
  if (bad.length) return c.json({ error: { code: "BAD_SYMBOL", message: `invalid: ${bad.join(", ")}` } }, 400);
  return c.json(await getQuotes(syms));
});

app.get("/api/benchmarks", (c) => {
  try { return c.json(benchmarks()); } catch (e) { return fail(c, e); }
});

app.get("/api/shadows", (c) => c.json(shadowList()));
app.get("/api/shadows/series", (c) => {
  const syms = (c.req.query("symbols") ?? "").toUpperCase().split(",").filter(validSymbol).slice(0, 80);
  return c.json(shadowSeries(syms));
});
app.get("/api/trades", (c) => {
  try { return c.json(tradeData()); } catch (e) { return fail(c, e); }
});

app.get("/api/analysis/:name{benchmarks|dips|sectors|spending}", (c) => {
  const file = { benchmarks: "analysis.json", dips: "dips.json", sectors: "sectors.json", spending: "spending.json" }[c.req.param("name") as "dips"];
  const j = readJson(join(DATA, file));
  return j ? c.json(j) : c.json({ error: { code: "NOT_BUILT", message: "run ./run.sh first" } }, 404);
});

app.get("/api/shadow/:t", async (c) => {
  const t = c.req.param("t").toUpperCase();
  if (!validSymbol(t)) return c.json({ error: { code: "BAD_SYMBOL", message: "invalid ticker" } }, 400);
  const file = join(DATA, "shadows", `${t.replace("^", "_")}.json`);
  const end = readJson<any>(join(DATA, "analysis.json"))?.stats?.end;
  const cached = readJson<any>(file);
  if (cached && cached.end === end && c.req.query("refresh") !== "1") return c.json(cached);
  const code: number = await new Promise((res) => {
    const p = spawn(UV, ["run", "--quiet", "python", join(ROOT, "scripts", "shadow.py"), t], { cwd: ROOT });
    p.on("close", (k) => res(k ?? 1));
    p.on("error", () => res(1));
  });
  const fresh = readJson<any>(file);
  return code === 0 && fresh ? c.json(fresh) : c.json({ error: { code: "SHADOW_FAILED", message: `couldn't analyze ${t}` } }, 502);
});

// Plaid: card linking + transaction sync. Every state-changing call needs the app header.
app.get("/api/plaid/status", (c) => c.json({ configured: configured(), env: plaidEnv(), items: publicItems() }));
app.post("/api/plaid/link-token", requireAppHeader, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  try { return c.json(await linkToken(typeof body.itemId === "string" ? body.itemId : undefined)); } catch (e) { return fail(c, e); }
});
app.post("/api/plaid/exchange", requireAppHeader, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (typeof body.publicToken !== "string") return c.json({ error: { code: "BAD_REQUEST", message: "publicToken required" } }, 400);
  try {
    const r = await exchange(body.publicToken, body.institution);
    return c.json({ ...r, sync: await syncSpending() });
  } catch (e) { return fail(c, e); }
});
app.post("/api/plaid/sync", requireAppHeader, async (c) => {
  try { return c.json(await syncSpending()); } catch (e) { return fail(c, e); }
});
app.delete("/api/plaid/items/:id", requireAppHeader, async (c) => {
  try { await removeItem(c.req.param("id")!); return c.json({ ok: true, sync: await syncSpending() }); } catch (e) { return fail(c, e); }
});

// Ask: questions about spending (topic=spending) or investing (topic=portfolio), answered with the pecunia MCP tools.
// Streams NDJSON AskEvents.
const topicOf = (v: unknown): Topic => (v === "portfolio" ? "portfolio" : "spending");
app.get("/api/ask/status", async (c) => {
  const tools = await askTools(topicOf(c.req.query("topic"))).catch((e) => ({ error: String(e?.message ?? e) }));
  return c.json({ configured: askConfigured(), provider: provider(), model: askModel(), tools });
});
app.post("/api/ask", requireAppHeader, async (c) => {
  if (!askConfigured()) return c.json({ error: { code: "NOT_CONFIGURED", message: "Add GEMINI_API_KEY (or ANTHROPIC_API_KEY) to .env and restart the server" } }, 503);
  const body = await c.req.json().catch(() => ({}));
  const question = typeof body.question === "string" ? body.question.trim().slice(0, 2000) : "";
  if (!question) return c.json({ error: { code: "BAD_REQUEST", message: "question required" } }, 400);
  const history: Turn[] = (Array.isArray(body.history) ? body.history : [])
    .filter((t: any) => (t?.role === "user" || t?.role === "assistant") && typeof t.text === "string" && t.text)
    .slice(-12).map((t: any) => ({ role: t.role, text: t.text.slice(0, 8000) }));
  c.header("Content-Type", "application/x-ndjson");
  return honoStream(c, async (s) => {
    const ctrl = new AbortController();
    s.onAbort(() => ctrl.abort());
    const emit = (e: AskEvent) => { void s.write(JSON.stringify(e) + "\n"); };
    try {
      await ask(question, history, emit, ctrl.signal, topicOf(body.topic));
    } catch (e) {
      const message = askErrorMessage(e);
      if (!ctrl.signal.aborted) emit({ type: "error", message });
    }
  });
});

// Other brokerage accounts through SnapTrade Personal (read-only). Writes need the app header.
app.get("/api/brokers/status", async (c) => {
  try { return c.json(await brokersStatus()); } catch (e) { return fail(c, e, "Couldn't reach SnapTrade right now. Try again in a minute."); }
});
app.post("/api/brokers/connect", requireAppHeader, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (typeof body.broker !== "string" || !/^[A-Z0-9-]{2,40}$/.test(body.broker)) return c.json({ error: { code: "BAD_REQUEST", message: "broker required" } }, 400);
  // come back to this app's /portfolio (only a local origin is accepted as the return address)
  const origin = c.req.header("Origin") ?? "";
  const back = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) ? `${origin}/portfolio?connected=1` : "http://127.0.0.1:5173/portfolio?connected=1";
  try { return c.json({ url: await connectLink(body.broker, back, !!body.dark) }); } catch (e) { return fail(c, e, "Couldn't open the broker's sign-in. Try again in a minute."); }
});
app.post("/api/brokers/sync", requireAppHeader, async (c) => {
  try { const s = await syncBrokers(); return c.json({ ok: true, accounts: s.accounts.length, errors: s.accounts.filter((a) => a.error).length }); } catch (e) { return fail(c, e, "Couldn't sync your brokerage accounts. Try again in a minute."); }
});
app.delete("/api/brokers/connections/:id", requireAppHeader, async (c) => {
  try { await disconnectBroker(c.req.param("id")!); return c.json({ ok: true }); } catch (e) { return fail(c, e, "Couldn't disconnect that account. Try again in a minute."); }
});

// Stock score: quantitative ratings (SEC + Yahoo) and Gemini-rated Theme/Moat. Weights are applied client-side.
app.get("/api/stocks", (c) => c.json(listStocks()));
app.get("/api/stock/:t", async (c) => {
  const t = (c.req.param("t") ?? "").toUpperCase();
  if (!TICKER.test(t)) return c.json({ error: { code: "BAD_SYMBOL", message: "invalid ticker" } }, 400);
  try { return c.json(await getStock(t, c.req.query("refresh") === "1")); }
  catch (e: any) { return c.json({ error: { code: "SCORE_FAILED", message: stockErrorMessage(e) } }, (e?.status ?? 500) as any); }
});
app.post("/api/stock/:t/qualitative", requireAppHeader, async (c) => {
  const t = (c.req.param("t") ?? "").toUpperCase();
  if (!TICKER.test(t)) return c.json({ error: { code: "BAD_SYMBOL", message: "invalid ticker" } }, 400);
  const body = await c.req.json().catch(() => ({}));
  try { return c.json(await rateQualitative(t, body.refresh === true)); }
  catch (e: any) { return c.json({ error: { code: "RATING_FAILED", message: stockErrorMessage(e) } }, (e?.status && e.status < 600 ? e.status : 502) as any); }
});

app.get("/api/settings", (c) => c.json(getSettings()));
app.put("/api/settings", requireAppHeader, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const patch: any = {};
  if (["light", "dark", "system"].includes(body.theme)) patch.theme = body.theme;
  if (Array.isArray(body.watchlist)) patch.watchlist = body.watchlist.map((s: string) => String(s).toUpperCase()).filter(validSymbol).slice(0, 8);
  if (Number.isFinite(body.refreshSeconds)) patch.refreshSeconds = Math.min(300, Math.max(15, body.refreshSeconds));
  return c.json(saveSettings(patch));
});

app.post("/api/refresh", requireAppHeader, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const { job, started } = startRefresh(body.mode === "prices" || body.mode === "cards" ? body.mode : "full");
  return c.json({ jobId: job.id, job }, started ? 202 : 409);
});
app.get("/api/refresh", (c) => c.json(currentJob() ?? { status: "idle" }));
app.get("/api/refresh/:id/events", (c) =>
  streamSSE(c, async (s) => {
    const send = (j: JobState) => s.writeSSE({ event: j.status === "running" ? "progress" : j.status, data: JSON.stringify(j) });
    const cur = currentJob();
    if (!cur || cur.id !== c.req.param("id")) { await s.writeSSE({ event: "error", data: JSON.stringify({ message: "unknown job" }) }); return; }
    await send(cur);
    if (cur.status !== "running") return;
    await new Promise<void>((done) => {
      const on = (j: JobState) => { send(j); if (j.status !== "running") { bus.off("job", on); done(); } };
      bus.on("job", on);
      s.onAbort(() => { bus.off("job", on); done(); });
    });
  }),
);

// Live stream: pushes portfolio summary + watchlist quotes while a client is connected.
app.get("/api/stream", (c) =>
  streamSSE(c, async (s) => {
    let alive = true;
    s.onAbort(() => { alive = false; });
    while (alive) {
      try {
        const st = getSettings();
        const [sum, quotes] = await Promise.all([summary(), getQuotes(["SPY", "QQQ", ...st.watchlist])]);
        await s.writeSSE({ event: "portfolio", data: JSON.stringify(sum) });
        await s.writeSSE({ event: "quotes", data: JSON.stringify(quotes) });
      } catch (e: any) {
        await s.writeSSE({ event: "error", data: JSON.stringify({ message: String(e?.message ?? e) }) });
      }
      await s.sleep(getSettings().refreshSeconds * 1000);
    }
  }),
);

app.all("/api/*", (c) => c.json({ error: { code: "NOT_FOUND", message: "no such endpoint" } }, 404));

if (IS_PROD) {
  app.use("/*", serveStatic({ root: relative(process.cwd(), join(ROOT, "web", "dist")) }));
  app.get("*", (c) => c.html(readFileSync(join(ROOT, "web", "dist", "index.html"), "utf8")));
}
