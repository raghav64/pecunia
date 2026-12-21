import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { BriefcaseBusiness, ChartColumn, Gauge, ChartLine, Compass, CreditCard, House, Menu, Moon, RefreshCw, Sun, TrendingDown, type LucideIcon } from "lucide-react";
import { ANALYSES } from "../App";
import RefreshPanel from "./RefreshPanel";
import { STATIC } from "../lib/api";
import type { useTheme } from "../lib/theme";

const ICONS: Record<string, LucideIcon> = { compare: ChartLine, "stock-score": Gauge, dips: TrendingDown, sectors: Compass, spending: CreditCard, "spending-trends": ChartColumn };

// One row of the rail: the icon sits in a fixed 44px square (so it never moves), and the
// label beside it fades in when the rail expands on hover.
function RailButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick?: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={onClick ? active : undefined}
      className={`flex h-11 w-full items-center overflow-hidden rounded-xl text-left transition-colors ${active ? "bg-raised/80 text-tx" : "text-tx-2 hover:bg-raised/50 hover:text-tx"}`}
    >
      <span className="grid size-11 flex-none place-items-center">{children}</span>
      <span className="rail-label whitespace-nowrap pr-3 text-[13px] font-medium">{label}</span>
    </button>
  );
}

export default function Rail({ theme }: { theme: ReturnType<typeof useTheme> }) {
  const [menu, setMenu] = useState(false);
  const [refresh, setRefresh] = useState(false);
  const loc = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  const refreshBtn = useRef<HTMLDivElement>(null);
  const refreshPanel = useRef<HTMLDivElement>(null);
  useEffect(() => setMenu(false), [loc.pathname]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t)) setMenu(false);
      // the refresh panel closes on any click outside it (its own button toggles it instead)
      if (!refreshPanel.current?.contains(t) && !refreshBtn.current?.contains(t)) setRefresh(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenu(false); setRefresh(false); } };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, []);

  return (
    <aside className="sticky top-0 z-30 h-screen w-[72px] flex-none">
     {/* The panel is wider than the 72px slot when expanded and floats over the page,
         so hovering it never reflows the content. Popovers live inside it so the rail
         stays open while you use them. */}
     <nav ref={ref} aria-label="Main" className="rail absolute inset-y-0 left-0 flex flex-col gap-1.5 border-r border-line px-[14px] py-5">
      <NavLink to="/" className="mb-3 flex h-11 items-center overflow-hidden rounded-xl">
        <span className="grid size-11 flex-none place-items-center">
          <img src={`${import.meta.env.BASE_URL}favicon.png`} alt="" className="size-9 rounded-lg" />
        </span>
        <span className="rail-label whitespace-nowrap pl-1 text-[17px] font-semibold tracking-tight text-tx">Pecunia</span>
      </NavLink>
      <NavLink to="/" end>{({ isActive }) => <RailButton label="Home" active={isActive}><House size={20} /></RailButton>}</NavLink>
      <RailButton label="Analysis menu" active={menu} onClick={() => setMenu((m) => !m)}><Menu size={20} /></RailButton>
      {(["invest", "spend"] as const).map((g) => (
        <div key={g} className="flex flex-col gap-1.5">
          <div className="relative my-1 flex h-px items-center" aria-hidden>
            <div className="rail-rule h-px bg-line" />
            <span className="rail-label pointer-events-none absolute left-2.5 whitespace-nowrap text-[10.5px] font-semibold uppercase tracking-wider text-tx-3">{g === "invest" ? "Invest" : "Spend"}</span>
          </div>
          {g === "invest" && <NavLink to="/portfolio">{({ isActive }) => <RailButton label="Portfolio" active={isActive}><BriefcaseBusiness size={20} /></RailButton>}</NavLink>}
          {ANALYSES.filter((a) => a.group === g).map((a) => {
            const Icon = ICONS[a.slug];
            return (
              <NavLink key={a.slug} to={`/analysis/${a.slug}`}>
                {({ isActive }) => <RailButton label={a.title} active={isActive}><Icon size={20} /></RailButton>}
              </NavLink>
            );
          })}
        </div>
      ))}
      <div className="flex-1" />
      {!STATIC && <div ref={refreshBtn} className="contents"><RailButton label="Refresh data" active={refresh} onClick={() => setRefresh((r) => !r)}><RefreshCw size={20} /></RailButton></div>}
      <RailButton label={theme.dark ? "Light theme" : "Dark theme"} onClick={theme.toggle}>
        {theme.dark ? <Sun size={20} /> : <Moon size={20} />}
      </RailButton>

      {(
        <div className="pop absolute left-[calc(100%+12px)] top-24 w-[340px] origin-top-left rounded-2xl border border-line-strong bg-card p-2 shadow-2xl shadow-black/30"
          data-open={menu} aria-hidden={!menu} inert={!menu}>
          {(["invest", "spend"] as const).map((g) => (
            <div key={g}>
          <div className="px-3 pb-2 pt-2 text-[10.5px] font-semibold uppercase tracking-wider text-tx-2">{g === "invest" ? "INVEST" : "SPEND"}</div>
          {ANALYSES.filter((a) => a.group === g).map((a) => {
            const Icon = ICONS[a.slug];
            return (
              <NavLink key={a.slug} to={`/analysis/${a.slug}`}
                className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 ${isActive ? "bg-raised" : "hover:bg-raised/60"}`}>
                <span className="grid size-[34px] place-items-center rounded-lg bg-orange/15 text-orange"><Icon size={18} /></span>
                <span>
                  <span className="block text-[13px] font-medium">{a.title}</span>
                  <span className="block text-xs text-tx-2">{a.desc}</span>
                </span>
              </NavLink>
            );
          })}
            </div>
          ))}
        </div>
      )}
      {!STATIC && <div ref={refreshPanel} className="contents"><RefreshPanel open={refresh} onClose={() => setRefresh(false)} /></div>}
     </nav>
    </aside>
  );
}
