/**
 * "Ask about your spending": answers questions with Claude, using the local pecunia MCP server's tools.
 *
 * Node connects to scripts/pecunia_mcp.py as an MCP client (stdio, no network port), hands its read-only
 * tools to Claude through the Anthropic API, runs the tool calls Claude asks for, and streams progress
 * and the answer back to the browser as NDJSON. Only tool results that answer the question are sent to
 * the API; the raw data stays on this machine. The write tool (add_category_rule) is not offered here.
 */
import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { join } from "node:path";
import { DATA, ROOT, UV } from "./config.js";

const MODEL = "claude-opus-5-5";
const MAX_ROUNDS = 8; // tool-call rounds per question
const EXCLUDED_TOOLS = new Set(["add_category_rule"]); // writes need an approval step the web UI doesn't have

export const askConfigured = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

export type AskEvent =
  | { type: "tool"; id: string; name: string; input: unknown }
  | { type: "tool_done"; id: string; ok: boolean }
  | { type: "text"; text: string }
  | { type: "done"; usage: { input: number; output: number; rounds: number; model: string } }
  | { type: "error"; message: string };
export type Turn = { role: "user" | "assistant"; text: string };

// ---- MCP client (one long-lived connection to the Python server) ----
let mcp: Promise<{ client: Client; tools: Anthropic.Beta.BetaTool[] }> | null = null;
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
    return {
      client,
      tools: tools
        .filter((t) => !EXCLUDED_TOOLS.has(t.name))
        .map((t) => ({
          name: t.name,
          description: t.description ?? "",
          input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
          eager_input_streaming: true,
        })),
    };
  })().catch((e) => { mcp = null; throw e; });
  return mcp;
}

/** Names of the tools the chat can use (connects to the MCP server if needed). */
export async function askTools() {
  return (await connect()).tools.map((t) => t.name);
}

const system = () => `You are the assistant inside Pecunia, the user's personal finance app. You answer questions about their own credit card spending and investing using the tools, which read their real data on this machine.

- Use the tools for every number; never guess or estimate figures. Call several tools at once when they're independent.
- Before comparing periods, check data_status: some cards only have ~90 days of history, so older months undercount. Say so when it affects the answer.
- Months are YYYY-MM. Today is ${new Date().toISOString().slice(0, 10)}; the current month may be partial.
- Spending totals exclude card payments, transfers and income; refunds are negative.
- Answer in a few short sentences or a short bulleted list, leading with the direct answer. Use **bold** for key figures. Round dollars to whole numbers unless cents matter. No tables, no headings.
- If the data can't answer the question, say what's missing.`;

/** Runs one question to completion, emitting progress and answer text as it streams. */
export async function ask(question: string, history: Turn[], emit: (e: AskEvent) => void, signal: AbortSignal) {
  const client = new Anthropic();
  const { client: mcpClient, tools } = await connect();
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...history.map((t) => ({ role: t.role, content: t.text })),
    { role: "user", content: question },
  ];
  const usage = { input: 0, output: 0, rounds: 0, model: MODEL };
  let retries = 0;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const stream = client.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 64000,
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default", // a declined answer is retried on a fallback model instead of failing
        system: system(),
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
      emit({ type: "tool", id: call.id, name: call.name, input: call.input });
      try {
        // the MCP server validates arguments against the tool's schema and returns isError on bad input
        const r = await mcpClient.callTool({ name: call.name, arguments: call.input as Record<string, unknown> });
        const text = (r.content as { type: string; text?: string }[]).filter((c) => c.type === "text").map((c) => c.text).join("\n");
        emit({ type: "tool_done", id: call.id, ok: !r.isError });
        return { type: "tool_result", tool_use_id: call.id, content: text || JSON.stringify(r.structuredContent ?? {}), is_error: !!r.isError };
      } catch (e: any) {
        emit({ type: "tool_done", id: call.id, ok: false });
        return { type: "tool_result", tool_use_id: call.id, content: `tool failed: ${e?.message ?? e}`, is_error: true };
      }
    }));
    messages.push({ role: "user", content: results });
  }
  emit({ type: "error", message: `Stopped after ${MAX_ROUNDS} rounds of lookups; try a more specific question.` });
}
