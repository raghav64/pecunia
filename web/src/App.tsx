import { Navigate, Route, Routes } from "react-router-dom";
import Rail from "./components/Rail";
import Home from "./pages/Home";
import Benchmarks from "./pages/Benchmarks";
import Compare from "./pages/Compare";
import Dips from "./pages/Dips";
import Sectors from "./pages/Sectors";
import Data from "./pages/Data";
import Spending from "./pages/Spending";
import SpendingTrends from "./pages/SpendingTrends";
import { useTheme } from "./lib/theme";
import { STATIC } from "./lib/api";

export const ANALYSES = [
  { slug: "benchmarks", title: "S&P 500 / Nasdaq", desc: "Same dollars, same dates", page: Benchmarks },
  { slug: "compare", title: "Compare any ticker", desc: "Shadow your deposits into any stock", page: Compare },
  { slug: "dips", title: "Dip buying", desc: "Best months & the news behind each sell-off", page: Dips },
  { slug: "sectors", title: "Re-orient", desc: "Sector picks, $X calculator, mix builder", page: Sectors },
  { slug: "spending", title: "Spending", desc: "Every card, categorized month by month", page: Spending },
  { slug: "spending-trends", title: "Spending trends", desc: "Category trends, year over year, days, cards, merchants", page: SpendingTrends },
  { slug: "data", title: "Trades & data", desc: "Every trade, method, reconciliation", page: Data },
] as const;

export default function App() {
  const theme = useTheme();
  return (
    <div className="flex min-h-full">
      <Rail theme={theme} />
      <main className="min-w-0 flex-1">
        {STATIC && (
          <div className="border-b border-line bg-orange/10 px-12 py-2 text-center text-xs text-tx-2">
            <b className="text-orange">Demo</b> · a frozen snapshot, so there's no live data or Refresh ·{" "}
            <a href="https://github.com/raghav64/pecunia" className="font-medium text-tx underline">run it yourself →</a>
          </div>
        )}
        <Routes>
          <Route path="/" element={<Home />} />
          {ANALYSES.map(({ slug, page: Page }) => <Route key={slug} path={`/analysis/${slug}`} element={<Page />} />)}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}
