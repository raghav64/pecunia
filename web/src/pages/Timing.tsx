import { useSearchParams } from "react-router-dom";
import { Segmented } from "../components/ui";
import { DipsView } from "./Dips";
import { SectorsView } from "./Sectors";

type View = "dips" | "sectors";
const VIEWS: readonly (readonly [View, string])[] = [["dips", "Buying the dips"], ["sectors", "Re-orient sectors"]];
const COPY: Record<View, string> = {
  dips: "When you bought: what the market was doing each time you invested, and whether buying during sell-offs paid off.",
  sectors: "What you bought: would other sectors or a different mix have helped? Every number uses your real deposit dates; pick the date to measure at, because results look very different at a market peak than after a sell-off.",
};

/** Two "what if I'd done it differently" questions on one page: timing (dips) and what you bought (sectors). */
export default function Timing() {
  const [params, setParams] = useSearchParams();
  const view: View = params.get("view") === "sectors" ? "sectors" : "dips";
  return (
    <div className="mx-auto max-w-[1320px] space-y-5 px-12 pb-12 pt-9">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Timing &amp; sectors</h1>
          <p className="mt-1 max-w-3xl text-[13px] text-tx-2">{COPY[view]}</p>
        </div>
        <Segmented value={view} options={VIEWS} onChange={(v) => setParams(v === "dips" ? {} : { view: v }, { replace: true })} />
      </header>
      {view === "dips" ? <DipsView /> : <SectorsView />}
    </div>
  );
}
