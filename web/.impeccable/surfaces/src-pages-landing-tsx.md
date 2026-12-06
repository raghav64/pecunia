---
version: 1
slug: "src-pages-landing-tsx"
primary_target: "src/pages/Landing.tsx"
related_targets: ["src/App.tsx"]
---

# Surface: Pecunia home (landing)

Scope: the app's root route `/`. Mode: Operate, with a short introduction. Audience: the owner daily, self-hosters arriving from the demo. Job: know at a glance how both money halves are doing, then open the page that answers the next question. Constraints: existing Pecunia world (Flexoki tokens, Inter + JetBrains Mono, icon rail); real data only; works in the static demo (scaled portfolio, synthetic cards).

## Direction contract

THESIS: One page answers "how is my money doing?" for both halves, spending and investing, and hands off to the existing pages; it refuses the stat-tile dashboard wall.

OWN-WORLD: Pecunia's Flexoki dark/light, Inter for words, JetBrains Mono for every figure, olive data series, orange only for partial/attention states, rounded cards with hairline borders, icon rail grouped Invest / Spend.

STORY: The visitor reads what Pecunia is and the tagline, sees today's numbers in one sentence, sees the you-vs-S&P shadow chart, scans portfolio and spending glances, and clicks through to a detail page.

FIRST VIEWPORT: Left five columns: wordmark, two-line tagline (52px), lede, "right now" sentence with live figures, two buttons (Your portfolio, Your spending), three promises. Right six columns: the shadow chart card with the lead tag at the line ends.

FORM: Approved HTML preview (`.impeccable/mocks/landing-preview.html`), user-directed layout after the dealt round; seed:132b3900a762900b.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
