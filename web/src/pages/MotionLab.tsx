/**
 * Motion lab (dev only, /lab/motion): try each proposed motion off/on, replay it, and slow it down
 * before anything goes into the app. Values follow Emil Kowalski's recipes; nothing here ships.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, CreditCard, Menu, RefreshCw, Search, TrendingDown } from "lucide-react";
import { money, signedMoney } from "../lib/format";

const CSS = `
.lab { --ease-out: cubic-bezier(0.23, 1, 0.32, 1); --slow: 1; }
.lab .reduce { }
/* 1 + 2: popovers grow from their trigger */
.lab .pop { opacity: 0; transform: scale(.96); visibility: hidden; pointer-events: none;
  transition: opacity calc(var(--close) * var(--slow)) var(--ease-out), transform calc(var(--close) * var(--slow)) var(--ease-out), visibility 0s linear calc(var(--close) * var(--slow)); }
.lab .pop[data-open="true"] { opacity: 1; transform: none; visibility: visible; pointer-events: auto;
  transition: opacity calc(var(--open) * var(--slow)) var(--ease-out), transform calc(var(--open) * var(--slow)) var(--ease-out), visibility 0s; }
.lab .off .pop, .lab .off .pop[data-open="true"] { transition: none; }
/* 3: drill-down height */
.lab .drill { display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows calc(200ms * var(--slow)) var(--ease-out), opacity calc(200ms * var(--slow)) var(--ease-out); }
.lab .drill[data-open="true"] { grid-template-rows: 1fr; opacity: 1; }
.lab .drill > div { overflow: hidden; }
.lab .off .drill { transition: none; }
.lab .chev { transition: transform calc(200ms * var(--slow)) var(--ease-out); }
.lab .off .chev { transition: none; }
/* 4: live value tint */
@keyframes lab-tint-up { from { background: color-mix(in oklab, var(--pos) 22%, transparent); } to { background: transparent; } }
@keyframes lab-tint-down { from { background: color-mix(in oklab, var(--neg) 22%, transparent); } to { background: transparent; } }
.lab .tint-up { animation: lab-tint-up calc(700ms * var(--slow)) ease-out; }
.lab .tint-down { animation: lab-tint-down calc(700ms * var(--slow)) ease-out; }
.lab .off .tint-up, .lab .off .tint-down { animation: none; }
/* 5: content fades in over its placeholder */
@keyframes lab-in { from { opacity: 0; } to { opacity: 1; } }
.lab .fadein { animation: lab-in calc(180ms * var(--slow)) ease-out both; }
.lab .off .fadein { animation: none; }
/* 6: press */
.lab .pressy { transition: transform calc(160ms * var(--slow)) var(--ease-out); }
.lab .pressy:active { transform: scale(.97); }
.lab .off .pressy { transition: none; }
.lab .off .pressy:active { transform: none; }
/* reduced motion preview: opacity only, half the time */
.lab .reduced .pop, .lab .reduced .pop[data-open="true"] { transform: none; }
.lab .reduced .pressy:active { transform: none; }
.lab .reduced { --slow: .5; }
`;

type Mode = "on" | "off";
function Demo({ n, title, purpose, recipe, children, mode, setMode, onReplay }: {
  n: number; title: string; purpose: string; recipe: string; children: ReactNode; mode: Mode; setMode: (m: Mode) => void; onReplay?: () => void;
}) {
  return (
    <section className="card flex flex-col px-6 py-5">
      <div className="mb-1 flex items-start justify-between gap-4">
        <h2 className="text-[15px] font-semibold"><span className="num mr-2 text-tx-2">{n}</span>{title}</h2>
        <div className="flex items-center gap-2">
          {onReplay && <button onClick={onReplay} className="pressy rounded-full border border-line-strong px-3 py-1 text-xs font-medium hover:border-orange">Replay</button>}
          <div className="inline-flex gap-0.5 rounded-full bg-raised/70 p-1">
            {(["off", "on"] as const).map((m) => (
              <button key={m} onClick={() => setMode(m)} className={`rounded-full px-3 py-1 text-[11px] font-medium ${mode === m ? "bg-sel text-sel-tx" : "text-tx-2 hover:text-tx"}`}>{m === "on" ? "Motion" : "Today"}</button>
            ))}
          </div>
        </div>
      </div>
      <p className="text-xs text-tx-2">{purpose}</p>
      <div className={`relative mt-4 flex min-h-[220px] flex-1 items-start rounded-xl border border-dashed border-line-strong bg-page/60 p-5 ${mode === "off" ? "off" : ""}`}>{children}</div>
      <p className="num mt-3 text-[11px] leading-relaxed text-tx-2">{recipe}</p>
    </section>
  );
}

function useMode(): [Mode, (m: Mode) => void] { return useState<Mode>("on"); }

export default function MotionLab() {
  const [slow, setSlow] = useState(1);
  const [reduced, setReduced] = useState(false);
  const modes = [useMode(), useMode(), useMode(), useMode(), useMode(), useMode()];
  const [menu, setMenu] = useState(false);
  const [refresh, setRefresh] = useState(false);
  const [drill, setDrill] = useState<string | null>(null);
  const [value, setValue] = useState(145789.91);
  const [tint, setTint] = useState<"" | "tint-up" | "tint-down">("");
  const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const live = useRef<number | undefined>(undefined);

  function nudge() {
    const d = (Math.random() - 0.45) * 220;
    setValue((v) => v + d); setTint(d >= 0 ? "tint-up" : "tint-down"); setTick((t) => t + 1);
  }
  useEffect(() => { live.current = window.setInterval(nudge, 4000); return () => clearInterval(live.current); }, []);
  function reload() { setLoading(true); setTimeout(() => setLoading(false), 900); }

  return (
    <div className={`lab mx-auto max-w-[1320px] px-12 pb-16 pt-9 ${reduced ? "reduced" : ""}`} style={{ ["--slow" as string]: reduced ? slow * 0.5 : slow }}>
      <style>{CSS}</style>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em]">Motion lab</h1>
          <p className="mt-1 max-w-[70ch] text-[13px] text-tx-2">Six proposals from the animation sweep. Flip each between <b>Today</b> and <b>Motion</b>, replay it, slow it down to judge the curve. Dev only; nothing here ships until you pick.</p>
        </div>
        <div className="flex items-center gap-3 text-xs text-tx-2">
          <span>Speed</span>
          <div className="inline-flex gap-0.5 rounded-full bg-raised/70 p-1">
            {[[1, "1×"], [3, "⅓×"], [8, "⅛×"]].map(([v, l]) => (
              <button key={v} onClick={() => setSlow(v as number)} className={`num rounded-full px-3 py-1 text-[11px] font-medium ${slow === v ? "bg-sel text-sel-tx" : "hover:text-tx"}`}>{l}</button>
            ))}
          </div>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={reduced} onChange={(e) => setReduced(e.target.checked)} /> Reduced motion</label>
        </div>
      </header>

      <div className="grid grid-cols-3 gap-4 max-[1100px]:grid-cols-1">
        <Demo n={1} title="Analysis menu grows from ☰" purpose="Spatial consistency: the menu visibly comes from the button that opened it." mode={modes[0][0]} setMode={modes[0][1]}
          recipe="origin top-left · opacity 0 + scale(.96) → 1 · open 150ms, close 100ms · cubic-bezier(.23,1,.32,1)">
          <button onClick={() => setMenu((m) => !m)} aria-label="Analysis menu" className={`grid size-11 place-items-center rounded-xl ${menu ? "bg-raised" : "hover:bg-raised/60"}`}><Menu size={20} /></button>
          <div className="pop absolute left-[74px] top-5 w-[260px] origin-top-left rounded-2xl border border-line-strong bg-card p-2 shadow-2xl shadow-black/30" data-open={menu}
            style={{ ["--open" as string]: "150ms", ["--close" as string]: "100ms" }}>
            {[["S&P 500 / Nasdaq", TrendingDown], ["Compare any ticker", Search], ["Spending", CreditCard]].map(([t, Icon]: any) => (
              <div key={t} className="flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-raised/60"><span className="grid size-8 place-items-center rounded-lg bg-orange/15 text-orange"><Icon size={16} /></span><span className="text-[13px] font-medium">{t}</span></div>
            ))}
          </div>
        </Demo>

        <Demo n={2} title="Refresh panel grows from ⟳" purpose="Spatial consistency: the panel opens out of the refresh button at the bottom of the rail." mode={modes[1][0]} setMode={modes[1][1]}
          recipe="origin bottom-left · opacity 0 + scale(.96) → 1 · open 200ms, close 150ms · cubic-bezier(.23,1,.32,1)">
          <div className="flex h-full min-h-[180px] w-full flex-col justify-end">
            <button onClick={() => setRefresh((r) => !r)} aria-label="Refresh data" className={`grid size-11 place-items-center rounded-xl ${refresh ? "bg-raised" : "hover:bg-raised/60"}`}><RefreshCw size={20} /></button>
          </div>
          <div className="pop absolute bottom-5 left-[74px] w-[260px] origin-bottom-left rounded-2xl border border-line-strong bg-card p-3 shadow-2xl shadow-black/30" data-open={refresh}
            style={{ ["--open" as string]: "200ms", ["--close" as string]: "150ms" }}>
            <b className="text-[13px]">Refresh data</b>
            {["Full refresh", "Cards only", "Prices only"].map((t) => <div key={t} className="mt-2 rounded-xl border border-line px-3 py-2 text-xs font-medium">{t}</div>)}
          </div>
        </Demo>

        <Demo n={3} title="Category drill-down opens" purpose="State indication: the row's transactions slide open instead of appearing in one frame." mode={modes[2][0]} setMode={modes[2][1]}
          recipe="grid-template-rows 0fr → 1fr + opacity · 200ms · cubic-bezier(.23,1,.32,1) · chevron rotates with it">
          <div className="w-full text-[13px]">
            {[["Groceries", 280, ["Whole Foods $82.85", "Trader Joe's $60.71", "Whole Foods $61.23"]], ["Dining", 177, ["Nopa $95.00", "Chipotle $14.20"]]].map(([c, v, tx]: any) => (
              <div key={c} className="border-b border-line last:border-0">
                <button onClick={() => setDrill(drill === c ? null : c)} className="flex w-full items-center justify-between py-2 text-left">
                  <span className="flex items-center gap-1.5 font-medium"><ChevronRight size={14} className={`chev text-tx-2 ${drill === c ? "rotate-90" : ""}`} />{c}</span>
                  <span className="num">{money(v)}</span>
                </button>
                <div className="drill" data-open={drill === c}><div>{tx.map((t: string) => <div key={t} className="py-1 pl-6 text-xs text-tx-2">{t}</div>)}<div className="h-2" /></div></div>
              </div>
            ))}
          </div>
        </Demo>

        <Demo n={4} title="Live value tints when it changes" purpose="State indication: you notice the 30-second price update without anything moving. Ticks every 4 s here." mode={modes[3][0]} setMode={modes[3][1]} onReplay={nudge}
          recipe="no movement · background color-mix(pos|neg 22%) → transparent · 700ms ease-out · number stays in place">
          <div>
            <div className="text-xs text-tx-2">Total portfolio value</div>
            <div key={tick} className={`num mt-1 inline-block rounded-lg px-1.5 text-[34px] font-medium tracking-[-0.02em] ${tint}`}>{money(value, 2)}</div>
            <div className="mt-1 text-xs text-tx-2">Live · prices every 30 s</div>
          </div>
        </Demo>

        <Demo n={5} title="Content fades in over its placeholder" purpose="Preventing a jarring change: the grey placeholder hands over to the real numbers instead of snapping." mode={modes[4][0]} setMode={modes[4][1]} onReplay={reload}
          recipe="opacity 0 → 1 · 180ms ease-out · once per section · no slide, no stagger">
          {loading ? <div className="w-full space-y-2"><div className="h-6 w-40 animate-pulse rounded-lg bg-raised" /><div className="h-16 animate-pulse rounded-lg bg-raised" /><div className="h-16 animate-pulse rounded-lg bg-raised" /></div> : (
            <div className="fadein w-full">
              <div className="num text-[22px] font-medium">{money(1050)}</div>
              <div className="text-xs text-tx-2">spent in December so far · usual month $2,107</div>
              <div className="mt-3 flex h-20 items-end gap-1.5">{[62, 40, 55, 52, 44, 36, 53, 66, 45, 100, 75, 30].map((h, i) => <span key={i} className={`flex-1 rounded-t ${i === 11 ? "bg-orange" : "bg-chart opacity-55"}`} style={{ height: `${h}%` }} />)}</div>
            </div>
          )}
        </Demo>

        <Demo n={6} title="Buttons confirm the press" purpose="Feedback: Sync, Connect a card and the Compare chips shrink slightly while held, like the landing buttons already do." mode={modes[5][0]} setMode={modes[5][1]}
          recipe=":active scale(.97) · 160ms · cubic-bezier(.23,1,.32,1) · the .press utility already in index.css">
          <div className="flex flex-wrap gap-2">
            <button className="pressy flex items-center gap-1.5 rounded-full border border-line-strong px-4 py-2 text-[13px] font-medium hover:border-orange"><RefreshCw size={14} /> Sync</button>
            <button className="pressy rounded-full bg-sel px-4 py-2 text-[13px] font-medium text-sel-tx">Connect a card</button>
            {["COST", "AMZN", "GOOGL"].map((s) => <button key={s} className="pressy rounded-xl border border-line px-3.5 py-2 text-left hover:border-line-strong"><div className="text-[13px] font-semibold">{s}</div><div className="num text-[11px] text-pos">You {signedMoney(1200)}</div></button>)}
          </div>
        </Demo>
      </div>

      <section className="card mt-4 px-6 py-5 text-[13px]">
        <h2 className="mb-2 text-[15px] font-semibold">Deliberately not animated</h2>
        <ul className="list-disc space-y-1 pl-5 text-tx-2">
          <li>Charts drawing themselves: you are reading the data; motion hinders.</li>
          <li>Page transitions between rail pages: core navigation, tens of times a day; instant is right.</li>
          <li>Staggered entrance of the home panels: a screen you open many times a day should just be there.</li>
          <li>Fading chat text as it streams: it's being read as it arrives.</li>
          <li>Theme switch cross-fade: every colour changes at once; costly and janky for a rare toggle.</li>
        </ul>
      </section>
    </div>
  );
}
