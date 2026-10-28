---
version: 1
slug: "frontend-src-multiviewpage-js"
primary_target: "frontend/src/MultiViewPage.js"
related_targets: ["frontend/src/components/MultiView"]
---

# Multi-View — surface brief

Scope: the Multi-View page (frontend/src/MultiViewPage.js and components/MultiView). Mode: operate.

Job: build and keep a wall of live games and shows playing, and pick the next one without leaving the wall. Watched at a desk and across the room about equally (PRODUCT.md).

Constraints: the existing drawers (Search, Trending, Today's Slate, Breaking, YouTube, Coverage, Other feeds, Settings), tile actions, presets, layouts, favorites, blacklist and theatre mode keep working. Every large section collapses independently; one control collapses all. Collapse state persists per viewer.

Approved comps: `.impeccable/mocks/comp-1.png` (default, everything open, the measured layout), `.impeccable/mocks/comp-2.png` (per-section collapsed forms), `.impeccable/mocks/comp-3.png` (collapse all).

Unresolved: team marks in game cards (the comps drew real league logos; the build shows team abbreviations or ESPN-provided marks only, never invented ones).

## Direction contract

THESIS: The wall you watch sits above the shelf you choose from. Multi-View refuses the category's dashboard of chrome around video: the picture owns the screen, and the next game is one glance down, never a drawer away.

OWN-WORLD: Streaming title wall. Deep neutral ground (#0e0f12 / #1a1c22), the video and game artwork as the only colour, white type in one clean sans, a single red (#e50914) reserved for LIVE and the focused card's border. Same-ratio game cards; focus enlarges and lifts one card while the other rows dim.

STORY: The viewer sees four live tiles and today's live games beneath them, recognises the game they want, presses Play on its card, and watches it join the wall; when they want more picture they fold any section, or all of them, to labelled edges.

FIRST VIEWPORT: Left, the app nav and Multi-View tool rails; top, PRESETS with preset chips and Find anything ⌘K on the right; the 2x2 live wall in the top two-thirds, each tile with LIVE badge, channel, quality, a score line and its action row; below, the lineup shelf: Live now (focused card enlarged with Play), Starting soon, Your favorites. Each section has its own collapse control; one control collapses all to comp-3.

FORM: challenger "streaming-app title walls" (pop-culture-shelf-streaming-title-card-wall), chosen over the assigned Prevue Guide; seed key 8e7a9ab8.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
