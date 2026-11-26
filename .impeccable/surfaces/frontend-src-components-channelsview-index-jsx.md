---
version: 1
slug: "frontend-src-components-channelsview-index-jsx"
primary_target: "frontend/src/components/ChannelsView/index.jsx"
related_targets: ["frontend/src/components/ChannelsView"]
---

# Channels — surface brief

Scope: the Channels page (frontend/src/components/ChannelsView). Mode: operate.

Job: find a channel across 368 accounts and play it, and know which account copies actually play. Owner said (2026-11-23): main jobs are "find a channel and watch it" and "check which feeds work".

Constraints: 3.1M account copies, 627k distinct names, 5,005 categories; names are messy (region prefixes, quality suffixes, divider rows, event slots named for past dates). Feed results shown must be real test readings (stored per copy), never inferred. Many accounts allow one connection: testing must not hit an account a Multi-View tile is streaming from without warning. Phase 1 ships Category, Account, Guide data and Feed health facets; Region and Quality facets are phase 2 (need stored tags).

## Direction contract

THESIS: A catalog you narrow, not scroll: facets with live counts over a dense, sortable table of account copies, each row carrying its measured feed result beside Play. Refuses the 5,005-item category sidebar and the unfiltered 3M-row list.

OWN-WORLD: The My IPTV Sources world: slate-950 ground, slate-900 panels, slate-800 hairlines, cyan for selection and active filters, emerald/amber/rose only for feed state, tracked uppercase mono labels, system sans for names, mono for hosts and readings.

STORY: The owner types or picks facets, sees counts shrink, reads which copies play (picture, fps, last test), tests the untested in bulk, and plays or sends the best to Multi-View.

FIRST VIEWPORT: Header (Channels, mono counts, Auto-Find, Add channel); filter row: search 360px, facet dropdowns with counts (Category, Account, Guide data, Feed health), grouped/every-copy switch right; active-filter pills with Clear; cyan bulk bar when rows are selected; dense table: select, Channel (logo, clean name, region/quality/LIVE/STALE tags), Account (host #n), Category, Quality, Feed, Last test, Guide, Preview + Play/Test.

FORM: Faceted table, mockup 03, ranked 4 of 7 on the grounded list; seed key f6f97b63.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
