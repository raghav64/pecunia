import { Fragment, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, CornerDownLeft, LoaderCircle, Sparkles, Square, X } from "lucide-react";
import { STATIC, api } from "../lib/api";

type ToolCall = { id: string; name: string; input: Record<string, unknown>; status: "running" | "ok" | "error" };
type Usage = { input: number; output: number; rounds: number; model: string };
type QA = { q: string; answer: string; tools: ToolCall[]; error?: string; usage?: Usage; pending: boolean };
type Status = { configured: boolean; provider: "gemini" | "anthropic"; model: string; tools: string[] | { error: string } };

type Topic = "spending" | "portfolio";
const SPENDING_SUGGESTIONS = [
  "How much did I spend last month, and on what?",
  "Is my dining spending going up?",
  "What subscriptions am I paying for, and what do they cost per year?",
  "Where does most of my grocery money go?",
  "Any unusual charges recently?",
  "How much did I spend vs invest over the last 6 months?",
];
const PORTFOLIO_SUGGESTIONS = [
  "How much did I invest last month, and in what?",
  "How much have I put into Google this year?",
  "Which stock have I added to most in the last 3 months?",
  "What's my average buy price for NVDA?",
  "How am I doing vs the S&P 500?",
  "Which holdings have the biggest unrealized gain?",
];
const COPY: Record<Topic, { title: string; placeholder: string; suggestions: string[] }> = {
  spending: { title: "Ask about your spending", placeholder: "Ask anything about your spending: “What did I spend on Uber this year?”", suggestions: SPENDING_SUGGESTIONS },
  portfolio: { title: "Ask about your portfolio", placeholder: "Ask anything about your investing: “How much did I put into Google last month?”", suggestions: PORTFOLIO_SUGGESTIONS },
};
const LABELS: Record<string, string> = {
  data_status: "Checking data coverage", list_cards: "Listing cards", list_categories: "Listing categories",
  spending_summary: "Month summary", category_trend: "Category trend", top_merchants: "Top merchants",
  search_transactions: "Searching transactions", subscriptions: "Subscriptions", unusual_charges: "Unusual charges", cash_flow: "Spending vs investing",
  invested: "Money invested", trades: "Trades", monthly_invested: "Monthly investing", holdings: "Holdings", portfolio_stats: "Portfolio stats", query_trades: "Querying trades",
};
// Claude Opus 5.5 list prices per million tokens (input / output), for a rough per-question cost
const PRICE = { "claude-opus-5-5": [4, 20] } as Record<string, [number, number]>;

/** Minimal formatter for the answer style the system prompt asks for: paragraphs, "- " bullets, **bold**. */
function Rich({ text }: { text: string }) {
  const bold = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <b key={i} className="font-semibold text-tx">{p.slice(2, -2)}</b> : <Fragment key={i}>{p}</Fragment>));
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) blocks.push(<ul key={blocks.length} className="ml-4 list-disc space-y-0.5">{list.map((l, i) => <li key={i}>{bold(l)}</li>)}</ul>); list = []; };
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*[-*•]\s+(.*)/);
    if (m) { list.push(m[1]); continue; }
    flush();
    if (line.trim()) blocks.push(<p key={blocks.length}>{bold(line)}</p>);
  }
  flush();
  return <div className="space-y-2">{blocks}</div>;
}

const brief = (input: Record<string, unknown>) =>
  Object.entries(input).filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => (["text", "category", "month", "card", "symbol", "side"].includes(k) ? String(v) : k === "sql" ? "SQL" : `${k} ${v}`)).join(" · ");

export default function AskBox({ topic = "spending" }: { topic?: Topic }) {
  const copy = COPY[topic];
  const status = useQuery({ queryKey: ["ask-status", topic], queryFn: () => api<Status>(`/api/ask/status?topic=${topic}`), enabled: !STATIC, staleTime: Infinity, retry: false });
  const [q, setQ] = useState("");
  const [thread, setThread] = useState<QA[]>([]);
  const ctrl = useRef<AbortController | null>(null);
  const busy = thread.some((t) => t.pending);

  if (STATIC) return null; // needs the local server (and your API key)
  if (status.data && !status.data.configured) {
    return (
      <section className="card flex items-start gap-3 px-6 py-4 text-[13px] text-tx-2">
        <Sparkles size={18} className="mt-0.5 text-orange" />
        <div>
          <b className="text-tx">{copy.title}</b> needs a model API key. Add <code className="num rounded bg-raised px-1">GEMINI_API_KEY=…</code> (free, from aistudio.google.com)
          or <code className="num rounded bg-raised px-1">ANTHROPIC_API_KEY=…</code> to <code className="num rounded bg-raised px-1">.env</code> and restart the server. Only the figures that answer each question are sent.
        </div>
      </section>
    );
  }

  const update = (i: number, f: (t: QA) => QA) => setThread((th) => th.map((t, j) => (j === i ? f(t) : t)));

  async function submit(question: string) {
    question = question.trim();
    if (!question || busy) return;
    const history = thread.filter((t) => !t.error && t.answer).flatMap((t) => [{ role: "user", text: t.q }, { role: "assistant", text: t.answer }]);
    const i = thread.length;
    setThread((th) => [...th, { q: question, answer: "", tools: [], pending: true }]);
    setQ("");
    ctrl.current = new AbortController();
    try {
      const res = await fetch("/api/ask", {
        method: "POST", signal: ctrl.current.signal,
        headers: { "Content-Type": "application/json", "X-Pecunia": "1" },
        body: JSON.stringify({ question, history, topic }),
      });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error?.message ?? `HTTP ${res.status}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const e = JSON.parse(line);
          if (e.type === "text") update(i, (t) => ({ ...t, answer: t.answer + e.text }));
          else if (e.type === "tool") update(i, (t) => ({ ...t, tools: [...t.tools, { id: e.id, name: e.name, input: e.input ?? {}, status: "running" }] }));
          else if (e.type === "tool_done") update(i, (t) => ({ ...t, tools: t.tools.map((c) => (c.id === e.id ? { ...c, status: e.ok ? "ok" : "error" } : c)) }));
          else if (e.type === "done") update(i, (t) => ({ ...t, usage: e.usage }));
          else if (e.type === "error") update(i, (t) => ({ ...t, error: e.message }));
        }
      }
    } catch (err: any) {
      if (err?.name !== "AbortError") update(i, (t) => ({ ...t, error: err?.message ?? String(err) }));
      else update(i, (t) => ({ ...t, error: t.answer ? undefined : "Stopped." }));
    }
    update(i, (t) => ({ ...t, pending: false }));
  }

  return (
    <section className="card px-6 py-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold"><Sparkles size={16} className="text-orange" /> {copy.title}</h2>
        {thread.length > 0 && !busy && <button onClick={() => setThread([])} className="text-xs text-tx-2 hover:text-tx">Clear</button>}
      </div>

      {thread.length > 0 && (
        <div className="mb-4 max-h-[520px] space-y-5 overflow-auto pr-1">
          {thread.map((t, i) => {
            const cost = t.usage && PRICE[t.usage.model] ? (t.usage.input * PRICE[t.usage.model][0] + t.usage.output * PRICE[t.usage.model][1]) / 1e6 : null;
            return (
              <div key={i} className="space-y-2">
                <div className="ml-auto w-fit max-w-[80%] rounded-2xl rounded-br-md bg-raised px-4 py-2 text-[13px]">{t.q}</div>
                {t.tools.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {t.tools.map((c) => (
                      <span key={c.id} className="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-0.5 text-[11px] text-tx-2" title={JSON.stringify(c.input)}>
                        {c.status === "running" ? <LoaderCircle size={11} className="animate-spin" /> : c.status === "ok" ? <Check size={11} className="text-pos" /> : <X size={11} className="text-neg" />}
                        {LABELS[c.name] ?? c.name}{brief(c.input) && <span className="text-tx-3">· {brief(c.input)}</span>}
                      </span>
                    ))}
                  </div>
                )}
                <div className="text-[13px] leading-relaxed text-tx-2">
                  {t.answer ? <Rich text={t.answer} /> : t.pending && <span className="flex items-center gap-2 text-tx-3"><LoaderCircle size={14} className="animate-spin" /> {t.tools.length ? "Reading your data…" : "Thinking…"}</span>}
                </div>
                {t.error && <p className="text-xs text-neg">{t.error}</p>}
                {t.usage && (
                  <p className="num text-[10.5px] text-tx-3">
                    {t.usage.model}{status.data?.provider === "anthropic" && t.usage.model !== status.data.model && " (fallback)"} · {t.tools.length} lookup{t.tools.length === 1 ? "" : "s"} · {(t.usage.input + t.usage.output).toLocaleString()} tokens{status.data?.provider === "gemini" ? " · free tier" : cost != null && ` · ≈$${cost.toFixed(3)}`}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {thread.length === 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {copy.suggestions.map((s) => (
            <button key={s} onClick={() => submit(s)} className="rounded-full border border-line px-3 py-1.5 text-xs text-tx-2 hover:border-orange hover:text-tx">{s}</button>
          ))}
        </div>
      )}

      <form onSubmit={(e) => { e.preventDefault(); submit(q); }} className="flex items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={2000} disabled={busy}
          placeholder={thread.length ? "Ask a follow-up…" : copy.placeholder}
          className="flex-1 rounded-full border border-line-strong bg-transparent px-4 py-2.5 text-[13px] outline-none placeholder:text-tx-3 focus:border-orange disabled:opacity-60" />
        {busy ? (
          <button type="button" onClick={() => ctrl.current?.abort()} className="flex items-center gap-1.5 rounded-full border border-line-strong px-4 py-2.5 text-[13px] font-medium"><Square size={12} /> Stop</button>
        ) : (
          <button disabled={!q.trim()} className="flex items-center gap-1.5 rounded-full bg-sel px-4 py-2.5 text-[13px] font-medium text-sel-tx disabled:opacity-40">Ask <CornerDownLeft size={13} /></button>
        )}
      </form>
      <p className="mt-2 text-[10.5px] text-tx-3">
        {status.data?.provider === "gemini"
          ? topic === "portfolio"
            ? <>Answered by {status.data.model} (Google Gemini, free tier) using read-only lookups on this Mac. The trades, holdings and amounts needed for each answer go to Google, which may use free-tier prompts to improve its products; human reviewers may read them. Account numbers and keys are never sent. Not investment advice.</>
            : <>Answered by {status.data.model} (Google Gemini, free tier) using read-only lookups on this Mac. The merchants, amounts and dates needed for each answer go to Google, which may use free-tier prompts to improve its products; human reviewers may read them. Card balances and limits are never sent.</>
          : <>Answered by Claude using read-only lookups on this Mac; only the figures needed for each answer are sent to the Anthropic API.</>}
      </p>
    </section>
  );
}
