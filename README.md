<h1 align="center">IPTV Guru</h1>

<p align="center">
  <strong>Every IPTV account you have, one guide, and a wall of live games that keeps playing.</strong><br>
  Bring your own Xtream, Stalker or M3U accounts. It runs on your own machine.
</p>

<p align="center">
  <img alt="Node.js 22" src="https://img.shields.io/badge/Node.js-22-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black">
  <img alt="Vite 6" src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white">
  <img alt="Tailwind CSS 4" src="https://img.shields.io/badge/Tailwind-4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white">
  <img alt="PostgreSQL 15" src="https://img.shields.io/badge/PostgreSQL-15-4169E1?style=flat-square&logo=postgresql&logoColor=white">
  <img alt="FFmpeg" src="https://img.shields.io/badge/FFmpeg-required-007808?style=flat-square&logo=ffmpeg&logoColor=white">
</p>

<p align="center">
  <img src="docs/screenshots/wall.webp" alt="The Multi-View wall: four live games in a grid with scores and clocks, and the same games in a lineup below" width="100%">
</p>

<p align="center"><sub>Demo data: channels, accounts and scores are examples. Game photos are public domain, from Wikimedia Commons (<a href="https://commons.wikimedia.org/wiki/File:USAFA_Football_vs_Hawai%E2%80%99i_2025.jpg">football</a>, <a href="https://commons.wikimedia.org/wiki/File:Boise_State_vs._Air_Force_(49425235272).jpg">basketball</a>, <a href="https://commons.wikimedia.org/wiki/File:Frozen_Four_2014_-_Daniel_Carr_and_Bill_Arnold_faceoff_(13777359384).jpg">hockey</a>, <a href="https://commons.wikimedia.org/wiki/File:Air_Force%E2%80%99s_Lauren_Steinlage_attempts_a_shot_during_a_home_game_against_University_of_Denver_at_the_Academy%E2%80%99s_Cadet_Soccer_Stadium_in_Colorado_Springs,_Colorado,_August_14,_2025.jpg">soccer</a>). This repository contains no channels, streams or logins.</sub></p>

## What it does

- **Multi-View wall.** Up to 12 live tiles with scores. Pick a game and it finds a channel
  carrying it, tests it, then plays it. A tile that dies refreshes itself or moves to another copy.
- **TV guide.** Listings from several XMLTV sources, matched to your channels, with keyboard control
  and a large-text mode for across the room.
- **Movies & TV.** One catalog across all accounts, with resume, My List and automatic switching
  between copies.
- **Accounts.** Bulk add from pasted text, health and expiry at a glance, and a ranking built from
  real stream tests.
- **Channels.** Search every account at once; filter by category, account, guide data or feed health.
- **Use it elsewhere.** Make your own channel lists, each with its own Xtream login and guide, for other players,
  or pair the companion Fire TV app.

<p align="center">
  <img src="docs/screenshots/guide.webp" alt="The TV guide: the selected game in large type above a timeline of channels" width="100%">
</p>

<p align="center">
  <img src="docs/screenshots/sources.webp" alt="My IPTV Sources: servers with account health, channel counts and expiry, and the top five accounts" width="49%">
  <img src="docs/screenshots/channels.webp" alt="Channels: one searchable table of every account's channels with test results" width="49%">
</p>

## Quick start

You need Node.js 22, Docker (or your own PostgreSQL 15) and `ffmpeg` on your PATH.

```bash
git clone https://github.com/anthonybo/iptv-guru.git
cd iptv-guru

cp .env.example .env            # set the passwords, JWT_SECRET and SESSION_SECRET
cp .env backend/.env            # Docker reads the first, the server reads this one

docker compose up -d            # PostgreSQL (tables are created on first start) and Redis
npm install && npm install --prefix backend && npm install --prefix frontend
npm start
```

Open <http://localhost:3000>, register, and add an account under **My IPTVs**.

- Generate each secret with `openssl rand -hex 32`. Don't keep the example values.
- Using your own PostgreSQL: `createdb -T template0 --lc-collate=C iptvguru`, then
  `psql -d iptvguru -f backend/schema.sql`. With another sort order, some channels are missing from lists.
- A few free guide sources are included. Add your own in the app under **EPG Sources**, or edit
  `backend/config/epg_sources.json` ([format](backend/config/README.md)).

## Optional settings

Everything works without these. Add them to `backend/.env`.

| Setting | Adds |
|---|---|
| `LLM_ENABLED=true` and `LLM_API_KEY_GROQ` (or `_CEREBRAS`, `_GEMINI`, `_SAMBANOVA`, `_MISTRAL`) | Language-model help matching channels to games |
| `YOUTUBE_API_KEY` | YouTube viewer counts in Trending |
| `YT_DLP_BIN` | Path to `yt-dlp`, for YouTube tiles on the wall |
| `FFMPEG_PATH`, `FFPROBE_PATH` | Tools that aren't on your PATH |

## How it works

```mermaid
flowchart LR
  A[Your accounts<br>Xtream · Stalker · M3U] --> V[Streams<br>:5001]
  V -->|ffmpeg: HLS / MPEG-TS| F[Web app<br>React :3000]
  V -->|Xtream API| P[Other players, Fire TV]
  V <-->|everything but video| M[Main server<br>Express, this machine only]
  A --> M
  E[Guide sources<br>XMLTV] --> M
  S[Live scores] --> M
  M <--> D[(PostgreSQL)]
  J[Background jobs<br>stream tests, counts, titles] <--> D
```

`npm start` runs these as separate processes, so restarting the main server or running heavy jobs
doesn't interrupt what anyone is watching. Other computers on your network open
`http://<this machine>:3000`.

After changing streaming code run `npm run restart:streams --prefix backend`; after changing a
background job, `npm run restart:jobs --prefix backend`. The main server restarts by itself.
`npm run dev --prefix backend` runs all three as one process.

| Path | What's there |
|---|---|
| `backend/streamServer.js`, `backend/server.js`, `backend/jobsWorker.js` | The three processes |
| `backend/routes`, `backend/services` | API, streaming, matching, ranking |
| `backend/workers` | Background guide sync |
| `backend/schema.sql`, `backend/schema/`, `backend/migrations` | Tables for a new install, a file a subject; changes for an existing one |
| `frontend/src` | The web app |
| `docs/player` | How playback works |
| `MISTAKES.md` | Fixes that were tried and didn't work, with measurements |

## Tests

```bash
npm test --prefix frontend
npm run test:db:setup --prefix backend   # once: creates iptvguru_test
npm test --prefix backend
```

Every push runs them, and checks that no file is over 700 lines.

## Good to know

- Built for a home network. The development server isn't hardened for the open internet.
- Many accounts allow one connection at a time, so each tile uses one account's slot.
- You are responsible for having the right to watch what your accounts provide.
