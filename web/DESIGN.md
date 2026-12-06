---
name: Pecunia
description: Where your money goes. How it grows. A calm, local-first instrument for spending and investing.
colors:
  olive: "#66800b"
  olive-fill: "#879a39"
  signal-orange: "#bc5215"
  loss-red: "#af3029"
  paper: "#f2f0e5"
  card-paper: "#fffcf0"
  raised: "#e6e4d9"
  rail: "#fffcf0"
  hairline: "#e6e4d9"
  hairline-strong: "#cecdc3"
  ink: "#100f0f"
  ink-2: "#6f6e69"
  ink-3: "#b7b5ac"
  bench-grey: "#b7b5ac"
  selected: "#100f0f"
  selected-text: "#fffcf0"
typography:
  display:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "52px"
    fontWeight: 650
    lineHeight: 1.06
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.33
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  lede:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.625
  label:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.33
  column-head:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    letterSpacing: "0.025em"
  figure:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "22px"
    fontWeight: 500
    lineHeight: 1.25
    fontFeature: "tnum"
  figure-live:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "46px"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.025em"
    note: "Portfolio page live value only; its cents are set at 28px in ink-3"
  figure-live-cents:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "28px"
    fontWeight: 500
    lineHeight: 1
  figure-hero:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "34px"
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: "-0.02em"
    fontFeature: "tnum"
  axis:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "11px"
    fontWeight: 400
    fontFeature: "tnum"
rounded:
  bar: "4px"
  lg: "8px"
  tag: "10px"
  xl: "12px"
  card: "16px"
  panel: "20px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  2xl: "24px"
  page-top: "36px"
  page-x: "48px"
components:
  button-primary:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.selected-text}"
    typography: "{typography.body}"
    rounded: "{rounded.full}"
    padding: "10px 18px"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.full}"
    padding: "10px 18px"
  segmented:
    backgroundColor: "{colors.raised}"
    rounded: "{rounded.full}"
    padding: "4px"
  segmented-option-active:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.selected-text}"
    rounded: "{rounded.full}"
    padding: "6px 16px"
  segmented-option:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.full}"
    padding: "6px 16px"
  chip-filter:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.full}"
    padding: "4px 12px"
  chip-filter-active:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.selected-text}"
    rounded: "{rounded.full}"
    padding: "4px 12px"
  input-search:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "6px 12px"
  card:
    backgroundColor: "{colors.card-paper}"
    rounded: "{rounded.card}"
  section-card:
    backgroundColor: "{colors.card-paper}"
    rounded: "{rounded.card}"
    padding: "20px 24px"
  kpi:
    backgroundColor: "{colors.card-paper}"
    textColor: "{colors.ink}"
    typography: "{typography.figure}"
    rounded: "{rounded.card}"
    padding: "14px 16px"
  landing-panel:
    backgroundColor: "{colors.card-paper}"
    rounded: "{rounded.panel}"
    padding: "20px 22px"
  rail:
    backgroundColor: "{colors.rail}"
    width: "72px"
  rail-button:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.xl}"
    size: "44px"
  rail-button-active:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    size: "44px"
---

# Design System: Pecunia

## Overview

**Creative North Star: "The Honest Instrument"**

Pecunia looks like a well-made gauge on warm paper: Flexoki's ink-on-cream palette (and its charcoal night inverse), a single olive data colour, and figures set in a monospaced face so every digit lines up. Nothing pulses for attention. The page is a stack of quiet, hairline-bordered cards on a slightly darker paper ground; the content inside them is plain sentences and still charts that say who is ahead and by how much.

Density is moderate and desktop-first: a 72px icon rail on the left, a 1320px content column with 48px side gutters, 13px body text, 12px labels. Each page opens with a 24px headline and one line of plain explanation, then cards. The landing page is the one place the type scales up (a 52px two-line tagline) and the cards open up (20px corners, more air), because it introduces the product before it operates it.

Both themes are first-class. Light is cream paper (#f2f0e5 ground, #fffcf0 cards); dark is near-black (#100f0f ground, #1c1b1a cards, #0a0a0a rail). Every colour is a CSS variable that swaps under `.dark`; components never hard-code a hex.

**Key Characteristics:**
- Flexoki warm neutrals in light and dark, swapped wholesale by one `.dark` class.
- One olive data colour for "you"; grey and dashed for what you are measured against.
- Orange is the attention colour: the partial month, the compared benchmark, focus, hover hints, the hero figure.
- Green and red mean gain and loss and nothing else.
- Inter for words, JetBrains Mono with tabular numerals for every figure.
- Flat cards with hairline borders; shadows only on things that float.
- Pills for every control; still charts with no entry animation.

## Colors

Warm Flexoki paper and ink with one olive data hue, one orange signal, and a red reserved for losses. Frontmatter values are the light theme; dark values are listed with each colour and live in `.dark` in `src/index.css`.

### Primary
- **Flexoki Olive** (light #66800b, dark #879a39): the "you" series in every chart (`--chart`), bar fills in bar lists, the heatmap base (mixed 6%–80% into transparent), and gains (`--pos`). In light the series and the gain colour are the same hex; that is deliberate, your line is the thing that gains.
- **Olive Fill** (#879a39 in both themes): only as the gradient stop under area charts (`--chart-fill`).

### Secondary
- **Signal Orange** (light #bc5215, dark #da702c): attention and comparison. The current, partial month (solid bar, or a 135° hatched stripe on the landing), the compared benchmark line in the shadow views, the focus ring, text selection (35% mix), hover on arrows and outline buttons, the hero KPI tint (40% border, 6% fill), the analysis-menu icon tiles (15% fill), the "×typical" note on unusual charges, the Demo banner (10% fill).

### Tertiary
- **Loss Red** (light #af3029, dark #d14d41): negative outcomes only (`--neg`): a losing lead, a negative return, a down-day sparkline, error text.

### Neutral
- **Paper** (light #f2f0e5, dark #100f0f): the page ground behind cards.
- **Card Paper** (light #fffcf0, dark #1c1b1a): every card, tooltip, popover.
- **Raised** (light #e6e4d9, dark #282726): skeletons, the segmented track (70%), active rail button, hover rows (55–60%), progress tracks, inline code.
- **Rail** (light #fffcf0, dark #0a0a0a): the icon rail; in dark it sits a step below the page.
- **Hairline** (light #e6e4d9, dark #282726): card borders, dividers, chart grid lines.
- **Hairline Strong** (light #cecdc3, dark #403e3c): input and outline-button strokes, popover borders, chart cursor.
- **Ink / Ink 2 / Ink 3** (light #100f0f / #6f6e69 / #b7b5ac; dark #cecdc3 / #878580 / #575653): primary text; secondary text and every label or sub-line; tertiary text, axis ticks, column heads, the "put in" line.
- **Bench Grey** (light #b7b5ac, dark #575653): the S&P reference line when another benchmark is being compared.
- **Selected / Selected Text** (light #100f0f on #fffcf0; dark #cecdc3 on #100f0f): the inverted fill for primary buttons and active segments. Selection is ink, not a hue.

### Named Rules
**The Gain-Loss Only Rule.** Olive-as-`--pos` and red-as-`--neg` mark signed outcomes. Never use red for decoration, warnings that aren't losses, or brand.

**The Ink Selects Rule.** The active state of any control is the inverted ink fill (`--sel` / `--sel-tx`), never orange and never olive.

**The Variables Only Rule.** Components reference `var(--token)` or the Tailwind mapping (`bg-card`, `text-tx-2`, `border-line`); no hex appears in component code. Tints are made with Tailwind opacity (`bg-orange/15`) or `color-mix(in oklab, …)`.

## Typography

**Body Font:** Inter Variable (with Inter, ui-sans-serif, system-ui)
**Figure Font:** JetBrains Mono 400/500 (with ui-monospace, SFMono-Regular, Menlo), always with `tabular-nums` via the `.num` utility.

**Character:** A neutral grotesk for sentences and a crisp monospace for money, so numbers read as measurements and columns of figures align without effort.

### Hierarchy
- **Display** (650, 52px, 1.06, -0.035em, balanced wrap): the landing tagline only; the second line drops to ink-2.
- **Headline** (600, 24px, tracking-tight): every page `h1`. Landing section heads use the same size at 650 and -0.02em.
- **Title** (600, 15px): card and section titles (`Section`); in-card sub-heads and panel titles drop to 13px 600 with an optional 400-weight ink-2 note.
- **Body** (400, 13px): the working size for tables, rows, explanations. 15px with 1.7 leading for summary sentences that carry live figures; 17px relaxed for the landing lede, capped at 56ch.
- **Label** (400, 12px, ink-2): KPI labels, sub-lines, legends, footers.
- **Column head** (500, 11px, tracking-wide, ink-3): table headers, written in capitals.
- **Figure** (JetBrains Mono 500, 22px): KPI values. 26px for wider stat cards, 34px (-0.02em) for the landing portfolio value. Inline figures inside sentences are `.num` at the surrounding size, bold 600.
- **Axis** (JetBrains Mono, 11px, ink-3): every Recharts tick, from the shared `axisTick` object.

### Named Rules
**The Mono Money Rule.** Every dollar amount, percentage, share count, date tick, and ticker field is set in JetBrains Mono with tabular numerals. Words are never set in mono.

**The Answer First Rule.** A figure is introduced by a plain sentence or a 12px ink-2 label, never by a decorative eyebrow above a headline.

## Layout

- **Shell:** a sticky 72px rail (full height, hairline right border) beside a fluid `main`. In the static demo a 12px orange-tinted banner sits atop `main`.
- **Content column:** centered, max 1320px, 48px side padding, 36px top, 48px bottom; sections stacked 20px apart (28px on the densest page).
- **Page header:** headline plus a 13px ink-2 explanation on the left, controls (segmented, search) on the right, wrapping with a 16px gap.
- **Grids:** KPI rows in 3–4 equal columns with 12px gaps; card grids at 16px gaps. The landing uses a 5:6 two-column hero (56px gap) and a 1.05 : 1 : 0.95 three-panel glance row, both collapsing to one column below 1100px.
- **Card interiors:** 20px vertical by 24px horizontal for section cards; 14px by 16px for KPIs.
- **Charts:** fixed heights (230–340px) inside `ResponsiveContainer`; horizontal grid lines only, in hairline; no axis lines or tick marks.

## Elevation & Depth

Flat by default. Depth comes from tonal layering (paper ground, cream card, raised fill) and 1px hairline borders, not shadow. Shadows appear only on layers that float above content.

### Shadow Vocabulary
- **Tooltip** (`box-shadow: 0 10px 15px -3px rgb(0 0 0 / .1), 0 4px 6px -4px rgb(0 0 0 / .1)`, Tailwind `shadow-lg`): chart tooltips, which are small cards.
- **Popover** (`box-shadow: 0 25px 50px -12px rgb(0 0 0 / .3)`, `shadow-2xl shadow-black/30`): the analysis menu and refresh panel opening from the rail.
- **Callout tag** (`box-shadow: 0 6px 18px -8px rgba(0,0,0,.35)`): the "Ahead by" tag pinned beside a chart's line ends.

### Named Rules
**The Float Only Rule.** A shadow means "this sits above the page and will go away". Cards resting in the layout carry a border, never a shadow.

## Shapes

Soft, consistent rounding with pills for anything you press or type into.
- **Pills (full radius):** buttons, segmented tracks and options, filter chips, status chips, search inputs.
- **Cards (16px):** the `.card` utility; section cards, KPIs, tooltips, chat bubbles.
- **Landing panels (20px):** the landing page's chart and glance panels.
- **Rows and rail buttons (12px):** rail buttons, menu rows, go-deeper link rows.
- **Small fills (8px):** skeletons, icon tiles, number inputs and selects, the logo mark.
- **Bars (4px top, 2px bottom):** monthly spending bars; horizontal bar tracks are fully rounded.
- Borders are always 1px hairlines; strokes in charts are 1.2–2.5px.

## Components

### Buttons
Quiet pills; ink does the work.
- **Shape:** full pill.
- **Primary:** inverted ink fill (`--sel`) with cream text (`--sel-tx`), 13px 500, 10px by 18px, optional trailing 15px arrow icon.
- **Secondary:** transparent with a hairline-strong stroke; on hover the stroke turns orange.
- **Press:** the `.press` utility scales to 0.97 on `:active` over 160ms `cubic-bezier(0.23, 1, 0.32, 1)`, with 150ms border and background colour transitions; disabled under reduced motion.
- **Focus:** global 2px orange outline, 3px offset.

### Segmented control and chips
- **Segmented:** a raised (70%) pill track with 4px padding and 2px gaps; options are 13px 500 (11px at small size), ink-2 until hover (ink) or active (inverted ink fill).
- **Filter chips:** raised (60%) fill, 12px 500, ink-2; active is the inverted ink fill. Sectors' horizon chips use an outline variant whose active state is orange-stroked with a 10% orange fill.
- **Status chips:** tiny pills tinted 15% of `--pos` or `--neg` with matching text, mono for figures (day change, "top pick").

### Cards / Containers
- **Corner Style:** 16px (`.card`); 20px on landing panels.
- **Background:** card paper on paper ground; secondary stat cards may use the page colour at 40% inside a card.
- **Shadow Strategy:** none at rest (see Elevation).
- **Border:** 1px hairline.
- **Internal Padding:** 20px by 24px for sections, 14px by 16px for KPIs, 20px by 22px for landing panels.
- **KPI:** 12px ink-2 label, 22px mono figure, optional 12px sub-line. The hero KPI adds a 40% orange border and 6% orange tint.

### Inputs / Fields
- **Search:** pill, transparent, hairline-strong stroke, 12px text, ink-3 placeholder; focus turns the stroke orange and removes the outline. The ticker field in Compare is the same at 13px, mono, uppercase.
- **Number / select:** 8px radius, same stroke, 13px.
- **Range:** native slider tinted orange via `accent-color`.

### Navigation
- **Rail:** 72px, sticky, cream (near-black in dark), hairline right border. Top: the 36px logo mark linking home. Then Home, an analysis-menu toggle, and two groups (Invest, Spend) separated by 28px hairline rules. Bottom: refresh (not in the demo) and theme toggle.
- **Rail buttons:** 44px, 12px radius, 20px Lucide icons, ink-2; hover gives a 60% raised fill and ink; active is the full raised fill. Labels live in `title` and `aria-label`.
- **Analysis menu:** a 340px popover opening 84px from the left, card paper, hairline-strong border, popover shadow. Group labels are 10.5px 600 capitals in ink-2; rows pair a 34px orange-tinted icon tile with a 13px title and 12px description.

### Charts
Still, honest, legible in both themes.
- **You:** solid olive (`--chart`), 2.2–2.5px, with a soft olive area gradient beneath where an area is shown.
- **What you're measured against:** dashed. In the benchmark views the chosen benchmark is solid orange 1.8px and the S&P reference dashed bench grey (5 4); on the landing the S&P is dashed ink-2 (7 6).
- **Money put in:** dotted ink-3, 1.2–1.5px.
- **Grid and axes:** horizontal hairline grid only; no axis lines or tick lines; ticks from `axisTick` (mono 11px ink-3).
- **Tooltips:** a small card (12px text, mono figures, shadow-lg) with a hairline-strong cursor.
- **Legends:** 14px swatches drawn as a 3px bar or a 2px dashed/dotted rule, beside 12px ink-2 labels.
- **Monthly bars:** olive at 55% opacity; the current month in orange.

### Go-deeper row (signature)
A full-width link row with a 13.5px 600 title, 12px ink-2 description, and a trailing 16px arrow in ink-3 that turns orange on hover; rows separated by hairlines, 55% raised fill on hover. It is how every summary hands off to a detail page.

### Named Rules
**The Still Charts Rule.** Chart series never animate in (`isAnimationActive={false}` on every series). The numbers are the event; motion would only delay them.

## Do's and Don'ts

### Do:
- **Do** take every colour from the CSS variables in `src/index.css` and let `.dark` swap them; check every new surface in both themes.
- **Do** set every figure in JetBrains Mono with tabular numerals (`.num`), including figures inside sentences.
- **Do** draw the user's own series in solid olive and anything they're compared against in grey or orange, dashed or thinner.
- **Do** use the inverted ink fill (`--sel`) for active and primary states.
- **Do** keep cards flat with a 1px hairline border at 16px radius; reserve shadows for tooltips, popovers and pinned callouts.
- **Do** make controls pills and give pressable ones the `.press` feedback.
- **Do** lead every view with a plain sentence or label carrying the takeaway, then the chart that verifies it.

### Don't:
- **Don't** use green or red for anything but a signed gain or loss.
- **Don't** use orange as a large decorative fill; it appears as a stroke, a small tint (6–15%), a single bar, or text.
- **Don't** animate chart series in or add pulsing, flashing or ticking figures.
- **Don't** put a shadow on a card that rests in the layout.
- **Don't** set words in the monospace or figures in Inter.
- **Don't** hard-code hex values in components.
