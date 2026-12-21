/**
 * "Ask about your spending": answers questions with an LLM using the local pecunia MCP server's tools.
 *
 * Node connects to scripts/pecunia_mcp.py as an MCP client (stdio, no network port), hands its read-only
 * tools to the model, runs the lookups the model asks for, and streams progress and the answer back to
 * the browser as NDJSON. Only lookup results that answer the question are sent to the provider.
 *
 * Providers (ASK_PROVIDER, default: gemini when GEMINI_API_KEY is set, else anthropic):
 *  - gemini:    Google Gemini API. GEMINI_MODEL is a comma-separated fallback list (default
 *               gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash): when Google answers a model as busy (503),
 *               over quota (429) or missing (404) before any output, the next one is tried. On the free tier Google may
 *               use prompts to improve its products and human reviewers may read them, so this provider
 *               gets fewer tools: no card balances/limits (list_cards). Investing figures are allowed (the user chose
 *               the free tier for the portfolio chat on 2026-12-17).
 * Topics: "spending" (Spending page) and "portfolio" (Portfolio page) each get only their own tools.
 *  - anthropic: Claude Opus 5.5 (ANTHROPIC_API_KEY), medium effort, server-side refusal fallback.
 * The write tool (add_category_rule) is never offered: the web UI has no approval step.
 */
import Anthropic from "@anthropic-ai/sdk";
import { ApiError, GoogleGenAI, type Content, type Part } from "@google/genai";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { join } from "node:path";
import { DATA, ROOT, UV } from "./config.js";

const CLAUDE_MODEL = "claude-opus-5-5";
const MAX_ROUNDS = 8; // tool-call rounds per question
const GEMINI_TIMEOUT_MS = 120_000; // the free tier sometimes never answers: give up on a model after this and try the next
const EXCLUDED: Record<Provider, Set<string>> = {
  anthropic: new Set(["add_category_rule"]),
  gemini: new Set(["add_category_rule", "list_cards"]), // keep card balances and limits off the free tier
};
/** Each chat box gets only its own tools: the portfolio box can't read card spending and vice versa. */
export type Topic = "spending" | "portfolio";
const PORTFOLIO_TOOLS = new Set(["invested", "trades", "monthly_invested", "holdings", "portfolio_stats", "query_trades", "cash_flow"]);
const inTopic = (topic: Topic, name: string) => (topic === "portfolio" ? PORTFOLIO_TOOLS.has(name) : !PORTFOLIO_TOOLS.has(name) || name === "cash_flow");
const offeredTools = (all: McpTool[], p: Provider, topic: Topic) => all.filter((t) => !EXCLUDED[p].has(t.name) && inTopic(topic, t.name));

type Provider = "gemini" | "anthropic";
export const provider = (): Provider =>
  process.env.ASK_PROVIDER === "anthropic" || process.env.ASK_PROVIDER === "gemini"
    ? process.env.ASK_PROVIDER
    : process.env.GEMINI_API_KEY ? "gemini" : "anthropic";
const GEMINI_DEFAULT = "gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash";
export const geminiModels = () => (process.env.GEMINI_MODEL || GEMINI_DEFAULT).split(",").map((m) => m.trim()).filter(Boolean);
export const askModel = () => (provider() === "gemini" ? geminiModels()[0] : CLAUDE_MODEL);
export const askConfigured = () =>
  provider() === "gemini" ? !!process.env.GEMINI_API_KEY : !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

export type AskEvent =
  | { type: "tool"; id: string; name: string; input: unknown }
  | { type: "tool_done"; id: string; ok: boolean }
  | { type: "text"; text: string }
  | { type: "done"; usage: { input: number; output: number; rounds: number; model: string } }
  | { type: "error"; message: string };
export type Turn = { role: "user" | "assistant"; text: string };

// ---- MCP client (one long-lived connection to the Python server) ----
type McpTool = { name: string; description?: string; inputSchema: Record<string, unknown> };
let mcp: Promise<{ client: Client; tools: McpTool[] }> | null = null;
function connect() {
  mcp ??= (async () => {
    const transport = new StdioClientTransport({
      command: UV,
      args: ["run", "--quiet", "--with", "mcp>=2.3,<3", "python", join(ROOT, "scripts", "pecunia_mcp.py")],
      env: { ...(process.env as Record<string, string>), PECUNIA_DATA: DATA },
      stderr: "ignore",
    });
    const client = new Client({ name: "pecunia-web", version: "1.0.0" });
    transport.onclose = () => { mcp = null; }; // reconnect on next question
    await client.connect(transport);
    const { tools } = await client.listTools();
    return { client, tools: tools as McpTool[] };
  })().catch((e) => { mcp = null; throw e; });
  return mcp;
}

/** Names of the tools the chat can use (connects to the MCP server if needed). */
export async function askTools(topic: Topic = "spending") {
  return offeredTools((await connect()).tools, provider(), topic).map((t) => t.name);
}

/** Runs one MCP tool and returns its text, emitting progress. Names outside the offered set are refused. */
async function runTool(client: Client, offered: Set<string>, id: string, name: string, args: Record<string, unknown>, emit: (e: AskEvent) => void) {
  emit({ type: "tool", id, name, input: args });
  if (!offered.has(name)) { emit({ type: "tool_done", id, ok: false }); return { ok: false, text: `tool ${name} is not available` }; }
  try {
    // the MCP server validates arguments against the tool's schema and returns isError on bad input
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as { type: string; text?: string }[]).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    emit({ type: "tool_done", id, ok: !r.isError });
    return { ok: !r.isError, text: text || JSON.stringify(r.structuredContent ?? {}) };
  } catch (e: any) {
    emit({ type: "tool_done", id, ok: false });
    return { ok: false, text: `tool failed: ${e?.message ?? e}` };
  }
}

const system = (topic: Topic) => `You are the assistant inside Pecunia, the user's personal finance app. You answer questions about their own ${topic === "portfolio" ? "investing (trades, holdings, returns)" : "credit card spending"} using the tools, which read their real data on this machine.

- Use the tools for every number; never guess or estimate figures. Call several tools at once when they're independent.
- Quote totals exactly as the tools return them. Avoid doing your own arithmetic; if you must add or subtract, list the figures you combined so the reader can check, and make sure the result is right.
${topic === "portfolio" ? `- "Invested in X" means dollars bought (and net of sales when there were any). Companies can be named loosely ("google", "apple"): pass them as the symbol and the tool resolves the ticker. Say which ticker(s) the answer covers.
- Trades cover Webull plus every broker linked through SnapTrade (Robinhood, Fidelity), synced daily. Retirement accounts (401(k), HSA) are included and marked: when an answer includes them, say how much came from retirement payroll purchases vs the user's own brokerage buys.
- Resolve relative dates yourself: "last month" is the previous calendar month, "this year" starts Jan 1. State the period you used.
- Use query_trades (read-only SQL) only when invested, trades, monthly_invested, holdings and portfolio_stats can't answer.
- This is information about the user's own account, not investment advice; don't recommend buying or selling.` : `- Before comparing periods, check data_status: some cards only have ~90 days of history, so older months undercount. Say so when it affects the answer.
- Spending totals exclude card payments, transfers and income; refunds are negative.`}
- Months are YYYY-MM. Today is ${new Date().toLocaleDateString("en-CA")} (the user's local date); the current month may be partial.
- Answer in a few short sentences or a short bulleted list, leading with the direct answer. Use **bold** for key figures. Round dollars to whole numbers unless cents matter. No tables, no headings.
- If the data can't answer the question, say what's missing.`;

/** Runs one question to completion, emitting progress and answer text as it streams. */
export async function ask(question: string, history: Turn[], emit: (e: AskEvent) => void, signal: AbortSignal, topic: Topic = "spending") {
  return provider() === "gemini" ? askGemini(question, history, emit, signal, topic) : askClaude(question, history, emit, signal, topic);
}

async function askClaude(question: string, history: Turn[], emit: (e: AskEvent) => void, signal: AbortSignal, topic: Topic) {
  const client = new Anthropic();
  const { client: mcpClient, tools: all } = await connect();
  const offered = offeredTools(all, "anthropic", topic);
  const offeredNames = new Set(offered.map((t) => t.name));
  const tools: Anthropic.Beta.BetaTool[] = offered.map((t) => ({
    name: t.name, description: t.description ?? "",
    input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
    eager_input_streaming: true,
  }));
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...history.map((t) => ({ role: t.role, content: t.text })),
    { role: "user", content: question },
  ];
  const usage = { input: 0, output: 0, rounds: 0, model: CLAUDE_MODEL };
  let retries = 0;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const stream = client.beta.messages.stream(
      {
        model: CLAUDE_MODEL,
        max_tokens: 64000,
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default", // a declined answer is retried on a fallback model instead of failing
        system: system(topic),
        tools,
        messages,
      },
      { signal },
    );
    stream.on("text", (text) => emit({ type: "text", text }));
    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await stream.finalMessage();
      retries = 0;
    } catch (e) {
      // unparseable streamed tool input or a dropped connection: re-issue the turn (capped); API errors surface
      if (e instanceof Anthropic.APIError || signal.aborted || retries++ >= 2) throw e;
      round--;
      continue;
    }
    usage.input += message.usage.input_tokens; usage.output += message.usage.output_tokens; usage.rounds = round + 1;
    usage.model = message.model;

    if (message.stop_reason === "refusal") { emit({ type: "error", message: "Claude declined to answer this one." }); return; }
    if (message.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: message.content }); continue; }
    const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (calls.length === 0) { emit({ type: "done", usage }); return; } // end_turn
    if (message.stop_reason === "max_tokens") { emit({ type: "error", message: "The answer ran too long; try a narrower question." }); return; }

    messages.push({ role: "assistant", content: message.content });
    // independent tool calls run together; all results go back in one user message
    const results = await Promise.all(calls.map(async (call): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
      const r = await runTool(mcpClient, offeredNames, call.id, call.name, call.input as Record<string, unknown>, emit);
      return { type: "tool_result", tool_use_id: call.id, content: r.text, is_error: !r.ok };
    }));
    messages.push({ role: "user", content: results });
  }
  emit({ type: "error", message: `Stopped after ${MAX_ROUNDS} rounds of lookups; try a more specific question.` });
}

// ---- Gemini (Google GenAI SDK) ----
async function askGemini(question: string, history: Turn[], emit: (e: AskEvent) => void, signal: AbortSignal, topic: Topic) {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const models = geminiModels();
  let mi = 0; // index of the model in use; moves down the list when Google reports one busy, over quota or missing
  const { client: mcpClient, tools: all } = await connect();
  const offered = offeredTools(all, "gemini", topic);
  const offeredNames = new Set(offered.map((t) => t.name));
  const functionDeclarations = offered.map((t) => ({ name: t.name, description: t.description ?? "", parametersJsonSchema: t.inputSchema }));
  const contents: Content[] = [
    ...history.map((t) => ({ role: t.role === "assistant" ? "model" : "user", parts: [{ text: t.text }] })),
    { role: "user", parts: [{ text: question }] },
  ];
  const usage = { input: 0, output: 0, rounds: 0, model: models[0] };

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const parts: Part[] = []; // the model's turn, kept as-is (thought signatures must be sent back unchanged)
    let finish: string | undefined, meta: any;
    const timeout = AbortSignal.timeout(GEMINI_TIMEOUT_MS);
    try {
      const stream = await ai.models.generateContentStream({
        model: models[mi], contents,
        config: { systemInstruction: system(topic), tools: [{ functionDeclarations }], abortSignal: AbortSignal.any([signal, timeout]) },
      });
      for await (const chunk of stream) {
        const cand = chunk.candidates?.[0];
        for (const p of cand?.content?.parts ?? []) {
          parts.push(p);
          if (p.text && !p.thought) emit({ type: "text", text: p.text });
        }
        finish = cand?.finishReason ?? finish;
        meta = chunk.usageMetadata ?? meta;
      }
    } catch (e) {
      // busy / over quota / missing before any output: retry this round on the next model in the list
      const timedOut = timeout.aborted && !signal.aborted;
      if ((timedOut || (e instanceof ApiError && [404, 429, 503].includes(e.status))) && parts.length === 0 && mi < models.length - 1 && !signal.aborted) {
        mi++; round--; continue;
      }
      if (timedOut) throw new GeminiTimeout();
      throw e;
    }
    usage.model = models[mi];
    usage.input += meta?.promptTokenCount ?? 0;
    usage.output += (meta?.candidatesTokenCount ?? 0) + (meta?.thoughtsTokenCount ?? 0);
    usage.rounds = round + 1;

    const calls = parts.filter((p) => p.functionCall).map((p) => p.functionCall!);
    if (calls.length === 0) {
      if (!parts.some((p) => p.text && !p.thought)) { emit({ type: "error", message: `No answer from ${models[mi]}${finish ? ` (${finish})` : ""}.` }); return; }
      emit({ type: "done", usage });
      return;
    }
    contents.push({ role: "model", parts });
    const responses = await Promise.all(calls.map(async (call, i): Promise<Part> => {
      const id = call.id ?? `${round}-${i}`;
      const r = await runTool(mcpClient, offeredNames, id, call.name ?? "", call.args ?? {}, emit);
      return { functionResponse: { id: call.id, name: call.name, response: r.ok ? { result: r.text } : { error: r.text } } };
    }));
    contents.push({ role: "user", parts: responses });
  }
  emit({ type: "error", message: `Stopped after ${MAX_ROUNDS} rounds of lookups; try a more specific question.` });
}

class GeminiTimeout extends Error {}

/** Friendly message for provider errors (keys, quotas). */
export function askErrorMessage(e: unknown): string {
  console.error("[ask]", (e as any)?.message ?? e);
  if (e instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected: check ANTHROPIC_API_KEY in .env";
  if (e instanceof Anthropic.RateLimitError) return "Rate limited by the Anthropic API: try again in a moment";
  if (e instanceof Anthropic.APIError) return "Claude couldn't answer right now. Try again in a minute.";
  if (e instanceof GeminiTimeout) return "Gemini didn't respond (the free tier is overloaded right now). Try again in a few minutes.";
  if (e instanceof ApiError) {
    if (e.status === 429) return "Gemini free-tier limit reached (per minute or per day; daily limits reset at midnight Pacific). Try again later.";
    if (e.status === 400 && /API key/i.test(e.message)) return "The Gemini API key was rejected: check GEMINI_API_KEY in .env";
    if (e.status === 403) return "The Gemini API key isn't allowed to use this model: check GEMINI_API_KEY / GEMINI_MODEL in .env";
    if (e.status === 404) return `None of the Gemini models (${geminiModels().join(", ")}) were found for this key: set GEMINI_MODEL in .env`;
    if (e.status === 503) return "Google's Gemini models are busy right now (high demand on the free tier). Try again in a minute.";
    return "Gemini couldn't answer right now. Try again in a minute.";
  }
  return "Couldn't answer that one. Try again, or ask it a different way.";
}
