/**
 * Stock score: quantitative ratings from scripts/stock_score.py (SEC filings + Yahoo prices), plus Theme and Moat
 * rated 1–5 by Gemini. Only public company information is sent to the model — never your own data.
 * Weights are applied in the browser so they can be edited.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ApiError, GoogleGenAI } from "@google/genai";
import { DATA, ROOT, UV, readJson } from "./config.js";

const DIR = () => join(DATA, "stock");
const QUANT_MAX_AGE = 24 * 3600_000;
const QUAL_MAX_AGE = 7 * 24 * 3600_000;
export const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

type Rated = { score: number; reason: string };
export type Qualitative = { theme: Rated & { name: string }; moat: Rated; risks: string[]; model: string; grounded: boolean; sources: string[]; built: string };

const fileFor = (t: string, kind: "" | ".qual" = "") => join(DIR(), `${t}${kind}.json`);
const fresh = (f: string, maxAge: number) => existsSync(f) && Date.now() - statSync(f).mtimeMs < maxAge;
const QUANT_SCHEMA = 2; // must match scripts/stock_score.py; older cached results are rebuilt

const running = new Map<string, Promise<void>>();
/** Runs stock_score.py when the cached result is missing, a day old, or a refresh is asked for. */
export function ensureQuant(t: string, refresh = false): Promise<void> {
  if (!refresh && fresh(fileFor(t), QUANT_MAX_AGE) && readJson<any>(fileFor(t))?.schema === QUANT_SCHEMA) return Promise.resolve();
  if (running.has(t)) return running.get(t)!;
  const p = new Promise<void>((res, rej) => {
    const proc = spawn(UV, ["run", "--quiet", "python", join(ROOT, "scripts", "stock_score.py"), t, ...(refresh ? ["--refresh"] : [])], { cwd: ROOT, env: process.env });
    let out = "";
    proc.stdout.on("data", (d) => (out += d)); proc.stderr.on("data", (d) => (out += d));
    proc.on("close", (code) => {
      if (code === 0) return res();
      const line = out.trim().split("\n").reverse().find((l) => /SystemExit|Error|not found|not enough|not a valid/i.test(l)) ?? out.trim().split("\n").pop() ?? "";
      rej(Object.assign(new Error(line.replace(/^.*SystemExit:\s*/, "").slice(0, 300) || `couldn't score ${t}`), { status: 422 }));
    });
    proc.on("error", (e) => rej(e));
  }).finally(() => running.delete(t));
  running.set(t, p);
  return p;
}

export async function getStock(t: string, refresh = false) {
  await ensureQuant(t, refresh);
  return { ...readJson<any>(fileFor(t)), qualitative: readJson<Qualitative>(fileFor(t, ".qual")) };
}

/** Every scored ticker (for the leaderboard). */
export function listStocks() {
  if (!existsSync(DIR())) return [];
  return readdirSync(DIR())
    .filter((f) => f.endsWith(".json") && !f.endsWith(".qual.json"))
    .map((f) => {
      const q = readJson<any>(join(DIR(), f));
      if (!q?.categories) return null;
      const { series, summary, ...rest } = q;
      return { ...rest, qualitative: readJson<Qualitative>(fileFor(q.ticker, ".qual")) };
    })
    .filter(Boolean);
}

const SCHEMA = {
  type: "object",
  properties: {
    theme: {
      type: "object",
      properties: { name: { type: "string" }, score: { type: "integer", minimum: 1, maximum: 5 }, reason: { type: "string" } },
      required: ["name", "score", "reason"],
    },
    moat: { type: "object", properties: { score: { type: "integer", minimum: 1, maximum: 5 }, reason: { type: "string" } }, required: ["score", "reason"] },
    risks: { type: "array", items: { type: "string" }, maxItems: 4 },
  },
  required: ["theme", "moat", "risks"],
};

const prompt = (q: any) => `Rate the company below on two judgment-based categories of a stock-screening framework ("theme + quality + fair price"). Be skeptical and specific; this is a screen, not a recommendation.

Company: ${q.name} (${q.ticker})${q.sector ? ` · ${q.sector} / ${q.industry}` : ""}
${q.summary ? `Business: ${q.summary}\n` : ""}Latest figures from its SEC filings (period ending ${q.asOf}):
${q.categories.map((c: any) => `- ${c.name}: ${c.reason}`).join("\n")}

1. THEME (1–5): does it sit on a strong, current market theme, ideally as a bottleneck the theme can't do without? Name the theme.
   5 = core supplier to a dominant, accelerating theme and hard to route around; 4 = clearly exposed to a strong theme; 3 = some exposure or a maturing theme; 2 = weak or fading theme; 1 = no theme or on the wrong side of one.
2. MOAT (1–5): how durable is its competitive advantage — switching costs, network effects, scale cost advantage, IP, regulation or national-security preferences, brand, installed base? Weigh real competitors (including cheaper foreign rivals).
   5 = wide, durable moat; 4 = solid; 3 = narrow or unproven; 2 = weak; 1 = commodity, no moat.
Also list up to 4 key risks, one short line each.
Each reason: 1–2 sentences with concrete facts. Use current information where you can.`;

let searchAllowed = process.env.GEMINI_SEARCH !== "0"; // flips off after the first refusal

/** Theme + Moat ratings from Gemini (search-grounded when the key allows it), cached for a week. */
export async function rateQualitative(t: string, refresh = false): Promise<Qualitative> {
  const f = fileFor(t, ".qual");
  if (!refresh && fresh(f, QUAL_MAX_AGE)) return readJson<Qualitative>(f)!;
  if (!process.env.GEMINI_API_KEY) throw Object.assign(new Error("Set GEMINI_API_KEY in .env to rate Theme and Moat"), { status: 503 });
  await ensureQuant(t);
  const quant = readJson<any>(fileFor(t));
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  // GEMINI_MODEL is a comma-separated fallback list (shared with the chat); busy, over-quota or missing models fall through
  const models = (process.env.GEMINI_MODEL || "gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash").split(",").map((m) => m.trim()).filter(Boolean);
  const run = (model: string, grounded: boolean) =>
    ai.models.generateContent({
      model,
      contents: prompt(quant),
      config: { responseMimeType: "application/json", responseJsonSchema: SCHEMA, ...(grounded ? { tools: [{ googleSearch: {} }] } : {}) },
    });
  let grounded = searchAllowed, res, model = models[0], last: unknown;
  for (const m of models) {
    model = m;
    try {
      try {
        res = await run(m, grounded);
      } catch (e) {
        // Search grounding isn't in the free tier (instant 429) and some models reject it with a JSON schema (400):
        // remember that and answer from the model's own knowledge instead.
        if (!grounded || !(e instanceof ApiError) || (e.status !== 400 && e.status !== 429)) throw e;
        searchAllowed = grounded = false;
        res = await run(m, false);
      }
      break;
    } catch (e) {
      last = e;
      if (!(e instanceof ApiError) || ![404, 429, 500, 503].includes(e.status)) throw e;
    }
  }
  if (!res) throw last;
  const j = JSON.parse(res.text ?? "{}");
  const ok = (r: any) => r && Number.isInteger(r.score) && r.score >= 1 && r.score <= 5 && typeof r.reason === "string";
  if (!ok(j.theme) || !ok(j.moat)) throw Object.assign(new Error(`${model} returned an invalid rating; try again`), { status: 502 });
  const sources = (res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? []).map((c: any) => c.web?.title || c.web?.uri).filter(Boolean).slice(0, 6);
  const qual: Qualitative = {
    theme: { name: String(j.theme.name ?? ""), score: j.theme.score, reason: j.theme.reason },
    moat: { score: j.moat.score, reason: j.moat.reason },
    risks: (Array.isArray(j.risks) ? j.risks : []).map(String).slice(0, 4),
    model: res.modelVersion ?? model, grounded: grounded && sources.length > 0, sources, built: new Date().toISOString(),
  };
  writeFileSync(f, JSON.stringify(qual));
  return qual;
}

export function stockErrorMessage(e: any): string {
  if (e instanceof ApiError) {
    if (e.status === 429) return "Gemini free-tier limit reached; Theme and Moat can be rated later (daily limits reset at midnight Pacific).";
    return `Gemini error ${e.status}: ${e.message.slice(0, 200)}`;
  }
  return String(e?.message ?? e);
}
