---
version: 1
slug: "frontend-src-components-watch-watchpage-jsx"
primary_target: "frontend/src/components/Watch/WatchPage.jsx"
related_targets: ["frontend/src/components/Watch"]
---

# Watch — surface brief

Scope: the dedicated Watch page that replaces Video Preview (frontend/src/components/Watch). Mode: operate.

Job: play one channel and keep it playing, flip to another without leaving, swap to another account's feed when one fails, send it to Multi-View or VLC, and show what is on. Reached from the Guide, Live Events, Channels and the IPTV Editor.

Constraints: the matcher moved to the IPTV Editor ("Fix guide data" drawer); the Watch page only links to it. Engine choice lives in one Playback menu. "Open on TV" is not built: the TV app has no way to receive a channel yet. Feed testing uses the existing quality probe and never tests an account a Multi-View tile is streaming from without a warning.

## Direction contract

THESIS: Watching and surfing are one motion: the guide lives directly under the picture, so flipping never leaves the page. It refuses the category's player-with-sidebar-of-settings.

OWN-WORLD: Multi-View's streaming title wall and the Couch guide: ground #0e0f12 / surface #1a1c22, white type in DM Sans, Anton for the programme title, the picture and programme art as the only colour, one red #e50914 for LIVE, the now line and the highlighted cell.

STORY: The viewer sees the picture playing, what it is and how long is left, moves ↑/↓ through the strip to see what else is on while the picture keeps playing, and presses Enter to switch; when a feed fails the page says which feed it moved to and why.

FIRST VIEWPORT: Breadcrumb back to where they came from and the clock on top; 16:9 picture left with channel and measured quality; info column right (WATCHING / PREVIEWING label, Anton title, episode, time and progress, description, next, the feed box "Feed 2 of 12", Add to Multi-View, VLC, Playback); beneath, a five-row guide strip over 2.5 hours with the red now line, centred on the playing channel; key hints along the bottom.

FORM: Surf Strip, mockup 05, ranked 3 of 7 on the grounded list; seed key 75cbf525.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
