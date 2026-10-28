# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Today a single owner-operator: one person who manages every provider account and is also the viewer. Sharing with other users later is open, not decided; design should not assume a single user forever, nor build for multi-user now.

## Product Purpose

IPTV Guru pulls ~190 IPTV provider accounts (Xtream, Stalker portals, M3U) into one place: it matches channels to TV-guide (EPG) data, browses VOD, and above all lets the owner watch live sports and shows, several at once, in Multi-View. Success is a wall of streams that plays and keeps playing, reached in seconds rather than by hunting through accounts.

## Positioning

Click Play on any live game and the app finds a stream that actually works: candidates ranked from ESPN's listed broadcasters, the TV guide and team names across every account, then probed before playing. Tiles recover on their own when a feed dies (refresh, then find an alternative). Other feeds compares every source for what a tile is playing by real quality (resolution, fps, bitrate, speed).

## Operating Context

- Watched both at a desk on a monitor (mouse, close up, other apps open) and on a big screen across the room (cast or full screen, controlled occasionally from a distance), about equally.
- Sessions centre on live events: evenings and weekends, several games at once, the ESPN slate refreshing scores.
- Runs locally (React/Vite frontend, Node/Express backend, Postgres) on a shared 16GB laptop that also runs other projects.

## Capabilities and Constraints

- Multi-View: 1 to 12 tiles (IPTV and YouTube), presets, layouts, favorites, blacklist, theatre mode, drawers (Search, Trending, Today's Slate, Breaking, YouTube, Broadcaster Coverage, Other feeds, Settings).
- Per tile: mute/volume, refresh, minimize, favorite, switch source, find alternative, other feeds, info, different game, blacklist, remove.
- Provider feeds are unreliable and connection-limited (many accounts allow one connection); a second connection can knock a playing tile off.
- Channel names are messy and reused: per-event slots keep stale names, dates and opponents.
- Terminology in use: tile, stream, feed, source/account, carrier/broadcaster, slate, preset.

## Brand Commitments

Name: IPTV Guru. Favicon: a TV with a four-screen grid and a red live dot (frontend/public/favicon.svg).

## Evidence on Hand

The real channel catalog (~627k distinct channel names) and the live ESPN schedule and scores. No users, testimonials, metrics or press exist; do not invent any.

## Product Principles

1. The picture comes first: chrome must never cost the video more than it gives back.
2. Show what the system is doing: searches, tests and recoveries are visible, honest and interruptible.
3. Live is the default subject: a game in progress outranks everything else on screen.
4. Work at two distances: readable and operable at a desk and from across the room.
5. Never claim more than is measured: quality, status and progress shown are real readings.
