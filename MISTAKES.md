# Mistakes

Fixes that were **tried here and did not work**, so nobody tries them again.

**Read this before changing anything in an area listed below. Add to it when a fix
turns out to be wrong.**

An entry earns its place when something was shipped or seriously attempted and did
not solve the problem. A bug found and fixed cleanly does not belong here — its
commit message is enough. This file is only for dead ends, and it stops being
worth reading the moment it fills up with successes.

Each entry should say:

- **what was changed**, and why it looked right at the time
- **what actually happened**
- **what was measured**, so the measurement is not repeated either

Mark a problem **not solved** when it is not solved. The last attempt reading as a
fix is how the next person repeats it.

---

## Cancelling the runaway VOD catalog INSERT

**Area:** `backend/services/vodCatalogService.js`, `vod_catalog_movies`

**What was changed:** Twice, on finding a single
`INSERT INTO vod_catalog_movies ...` running for 30-40 minutes and blocking
everything else, the fix was `pg_cancel_backend(<pid>)`. The database
immediately got fast again, which made it look like the right call.

**What actually happened:** It came back within minutes, every time. Cancelling
treats the symptom. Three separate causes kept regenerating it:

1. `status = 'building'` was written *inside* the rebuild transaction, so MVCC
   hid it from every other connection until COMMIT — 40 minutes later. Nothing
   outside that one process could tell a rebuild was already running. The
   `inFlight` Set that did work was per-process only.
2. `isStale()` returned true whenever `status = 'error'`, with no cooldown, so
   a failed rebuild was retried on **every browse request**.
3. The rebuild ran with `statement_timeout = 0`, so nothing bounded it.

And the reason it never succeeded on its own: **nodemon restarts orphan the
rebuild mid-transaction.** The Node process dies, the Postgres backend keeps
running the INSERT against a socket nobody will ever send COMMIT on. The work
completes, is rolled back, and the catalog stays stale — so the next request
starts another one.

**What was measured:** Backend connection `backend_start` times (21:13:50 and
21:21:20) predated the live Node process (21:27:30) — proof the backends were
orphans, not active work. A rebuild observed running 4+ minutes left
`vod_catalog_meta.status = 'error'` and `refreshed_at` unchanged at
2026-08-14, i.e. it committed nothing.

**Resolution (solved):** session-level `pg_try_advisory_lock` for cross-process
exclusion, `status='building'` committed *before* the long work, a finite
`statement_timeout`, a 30s heartbeat so an abandoned rebuild can be identified
and terminated (`reclaimAbandonedRefresh`), and `ERROR_BACKOFF_MS` to stop the
retry storm. See migration `055_vod_catalog_refresh_guard.sql`.
(`idle_in_transaction_session_timeout` and the keepalive settings are also set,
but see below — neither reaps an orphan.)

**Do not** respond to this INSERT appearing again by cancelling it. Check
first whether the advisory lock is held (`SELECT * FROM pg_locks WHERE
locktype='advisory'`) and how stale the holder's heartbeat is
(`SELECT NOW() - last_heartbeat FROM vod_catalog_meta`).

### Three timeouts that do NOT reap an orphaned rebuild

All three were tried against the orphan case and measured as ineffective.
Do not reach for them again expecting them to preempt a running statement:

- **`idle_in_transaction_session_timeout`** — the transaction is never idle.
  It is mid-`INSERT`, so the timeout does not begin until the statement has
  already finished doing all its work.
- **Client-side `keepAlive` on the `pg` pool** — that is the wrong half. It
  detects a dead *server*; the orphan case is a dead *client*.
- **Server-side `tcp_keepalives_*`** — settable per-session (`context: user`,
  confirmed working over TCP: `SHOW tcp_keepalives_idle` returned 30). Still
  useless here: keepalives probe *idle* sockets, and a backend busy inside a
  query never touches the socket to notice the error. **Measured:** with the
  client socket completely gone from the kernel (`netstat` showed no entry for
  the client port), the backend was still `state = active` 120 seconds later.
  They are kept for their real benefit — surviving NAT idle timeouts — not for
  this.

`statement_timeout` does eventually bound it, but at 15 minutes it is far too
coarse to be the answer.

**What works:** the new process terminates the old one's backend on the way in
(`reclaimAbandonedRefresh`), identifying it as `pg_locks.classid = <our
namespace>` whose `vod_catalog_meta.last_heartbeat` has gone stale. Note
`pg_terminate_backend` only *signals* — locks are released when the backend
actually exits a moment later, so a single immediate retry of
`pg_try_advisory_lock` loses the race. Poll for it.

### And one more rejected way to identify the orphan

The first version of `reclaimAbandonedRefresh` decided a backend was abandoned
if its `pg_stat_activity.backend_start` was **earlier than this Node process's
own start time**. It worked in testing and healed several real orphans, but it
is wrong on two counts and was replaced with a heartbeat:

1. It compares two different clocks — `backend_start` is the *database*
   server's, `process.uptime()` is the *app*'s. Identical on localhost,
   silently wrong the moment the database is on another host with any skew.
2. "Started before me" is not abandonment. With a second app instance (a
   cluster, a rolling deploy, two dev servers), the older instance's
   perfectly live rebuild looks abandoned and gets terminated.

The heartbeat has neither problem: the rebuilding process writes
`last_heartbeat = NOW()` every 30s from a **separate pool connection** (its own
is blocked inside the INSERT and cannot write), staleness is evaluated as
`last_heartbeat < NOW() - interval` entirely inside Postgres so only one clock
is involved, and a dead process stops beating regardless of which host it was
on. Threshold is 5 minutes against a 30s interval — 10 missed beats — because
killing a live rebuild is much worse than waiting longer to reclaim a dead one.

---

## The slow VOD catalog rebuild — two wrong causes before the right one

**Area:** `backend/services/vodCatalogService.js` (`buildRefreshSql`), `vod_catalog_movies`

The catalog rebuild started exceeding its 15-minute `statement_timeout` and was
killed on every attempt. Two fixes were claimed and both were wrong.

### Attempt 1 — `ANALYZE movies`

`movies` showed `n_live_tup = 1` and `last_analyze` NULL against 11,078 real
rows (`series` 68 vs 3,003; `vod_categories` 237 vs 12,191 — none had *ever*
been analyzed). The rebuild `LEFT JOIN`s `movies`, so a 1-row estimate
plausibly explained a nested loop over ~1M `movie_streams` rows.

ANALYZE did fix the estimate and the plan (correct `rows=11078`, Hash Left Join
instead of a nested loop). The rebuild was still slow — the next run took 818s.
Worth doing anyway; those tables genuinely had no statistics. Just not this.

### Attempt 2 — `REINDEX` the bloated indexes

`vod_catalog_movies` had a 70 MB heap carrying 290 MB of indexes, because the
rebuild is DELETE-all + INSERT-all. REINDEX brought it to 60 MB in 59s and the
next rebuild ran in **56s** — an apparent 14.6x win, written up as solved.

**It was not.** Freshly reindexed to 60 MB with nothing else running, the
rebuild *still* timed out at 900s. The 56s figure was measured immediately
after an identical 818s run, so it was reading a warm cache.

### The actual cause: the machine, not the query

The rebuild backend was at **0.7% CPU** waiting on `DataFileRead`. It was not
slow, it was starved. `iostat` during the same window showed **4,000-6,800 IOPS
and 26-81 MB/s** of traffic from unrelated processes (wrangler deployments for
two other projects, a stormwire worker), and `pg_stat_activity` showed the
**`stormwire` database holding 12 backends on the same Postgres instance**,
sharing the disk and `shared_buffers` with `iptvguru`.

That single fact explains every inconsistent number recorded: 126-222s when the
machine was quiet, >900s when it was not. Both "fixes" above were measuring how
busy the laptop happened to be.

**Resolution (solved):** the rebuild needs ~19 minutes under real contention —
measured at **1,123,165ms for 167,006 rows** — and the 15-minute timeout was
killing it every time. Raised to 45 minutes
(`VOD_CATALOG_REFRESH_TIMEOUT_MS`). The timeout was never what made a long
rebuild safe: the advisory lock (one at a time), the heartbeat (abandoned ones
reclaimed) and `ERROR_BACKOFF_MS` (no retry storm) do that. A 40-minute rebuild
that commits beats a 15-minute one killed and retried forever.

### The lesson worth keeping

**Check whether the machine is healthy before profiling the query.** `iostat`
and `ps -r` would have answered this in five seconds; instead it cost two wrong
diagnoses and about an hour of 10-15 minute test queries.

And: for anything I/O bound, a second run measures the cache, not the fix.
Compare plans within one run of similar cache state, or read `Buffers: shared
read` vs `shared hit` in `EXPLAIN (ANALYZE, BUFFERS)` — a change that only
moves `hit` has not been shown to do anything.

---

## Two rejected fixes for slow VOD catalog search

**Area:** `backend/routes/vod.js`, catalog search path

Search on `/api/vod/movies?search=...` was returning 500 after hitting the 30s
statement timeout. Two plausible fixes were tried; **neither was the cause.**

### Attempt 1 — `ANALYZE` the catalog table

`vod_catalog_movies` had never been analyzed (`last_analyze` NULL,
`n_live_tup` 0). Missing planner statistics was the exact root cause of an
earlier `epg_matches` slowdown in this repo, so it looked like the same bug.

It helped, but the improvement was cache warmth, not a better plan. The plan
was *identical* before and after: Index Scan on
`idx_vod_catalog_movies_recent` (the ORDER BY index) with `ILIKE` as a filter.
Measured: `'%xxx%'` 7368ms → 990ms, same plan, same 51,337
`Rows Removed by Filter`. **A plan that does not change is the tell.**

### Attempt 2 — fence the filter in a `MATERIALIZED` CTE

Wrapping the search predicate in `WITH hits AS MATERIALIZED (...)` forces the
filter to run before the sort rather than underneath it. On the 353k-row table
this measured as a large win: `'%qz%'` 5815ms → 358ms, `'%xxx%'` 990ms →
507ms. It was implemented for both movies and series, then **reverted.**

Two things were wrong with it:

1. It was measured against a confound. The catalog was rebuilt from 353,717 to
   167,006 rows (the expired/failing-source filter) at the same time, and most
   of the gain was the smaller table.
2. On the current table it is a **net loss**, because it destroys the LIMIT
   early-exit. Five-sample averages:

   | term | unfenced | fenced |
   |---|---|---|
   | `qz` | 257ms | 260ms |
   | `xxx` | 390ms | 299ms |
   | `th` | **10ms** | **607ms** |
   | `q7` | 396ms | 276ms |

   `%th%` matches many *recent* titles, so the unfenced plan finds 31 and stops
   almost immediately; the fence materializes ~100k rows first. Common terms
   are the ones users actually type, so this trades ~100ms on rare terms for
   ~600ms on frequent ones.

### What actually fixed it

Three things, none of them the query shape:

- The runaway catalog rebuild was starving the database of I/O (see the entry
  above). Every timing taken before that was fixed was a contended number.
- The catalog was rebuilt for the first time since 2026-08-14, halving it to
  167k rows.
- `ANALYZE` (necessary, just not sufficient).

Measured after: search 0.02s-0.56s across `xxx`, `qz`, `batman`, `star wars`,
`th`; plain browse 6-10ms.

**If this regresses,** check contention and catalog size *first*. Do not
reintroduce the CTE fence without re-running the table above — and note that
a short token (<3 chars) yields no complete trigram, so the GIN index cannot
help it regardless of query shape.

**Also note:** `\di vod_catalog_movies*` matches indexes by *name*, so it
showed only the primary key and suggested the trgm/sort indexes were missing.
They were all present. Use `pg_indexes WHERE tablename = '...'`.

---

## `shared_buffers = 4GB` on the 16GB laptop — made every query slower

**Area:** local Postgres config (`/usr/local/var/postgresql@15/postgresql.auto.conf`),
everything that queries `iptv_channels_search` (multi-view Play / search-channel)

**What was changed:** On 2026-10-17 `ALTER SYSTEM SET shared_buffers = '4GB'`
(plus `effective_cache_size = 12GB`, `work_mem = 64MB`), up from the 128MB default.
It looked right because the hot search tables are ~1.4GB (`iptv_channels_search`
819MB heap + 396MB trgm GIN + smaller indexes) and would then fit in Postgres's
own cache, and 25% of RAM is the textbook setting.

**What actually happened:** the laptop is shared with Chrome, cmux, several
terminal sessions and two other Postgres databases (`stormwire`, `marina`).
macOS compressed/swapped the buffer pool itself, so a buffer "hit" became a page
fault. By 2026-10-20, Play in Today's Slate failed on every click: the
search-channel batch query and the EPG-first query both hit the 30s
`statement_timeout` before a single stream was tested.

**What was measured (2026-10-20 ~15:45):**
- `top -o mem`: postgres checkpointer `MEM 3708M, CMPRS 3666M`. ~99% of the
  pool was compressed. `vm_stat`: 2.83M pages in the compressor, 218M swapouts.
- `EXPLAIN (ANALYZE, BUFFERS)`, 4-term search: **54.6s** with
  `shared hit=46734 read=163`. Nearly everything was a buffer *hit*, yet it was
  slow. `%Lions%` alone: 13.3s, `hit=13937 read=192`. **Hits that slow mean the
  buffers are swapped**, not that the query reads disk.
- The real 12-term matchup query did not finish in 180s.
- Trivial statements were slow too: `user_sessions` by token 3.8s, an INSERT
  *parse* 2.5s.
- The startup `prewarmHotTables()` took 11.9s on 10-19 and **7+ minutes** on
  10-20. It was prewarming into memory that was being swapped out.

Do **not** answer this by changing `shared_buffers` again. On 2026-10-16, still
at the 128MB default, the startup prewarm took **5,563s** and the day logged 22
statement timeouts. Both settings have failed. This search had already been
"fixed" four times by moving a knob: statement_timeout 5s -> 8s (fa6f7b7) -> 25s
(a7d2cec) -> 30s, then a prewarm (cdd7db6), then this. Each fix held for a few
weeks while `iptv_channels_search` kept growing.

**Also wrong along the way:** I quoted pg_stats' `n_distinct` for `name` as
~132k (a 20x duplication). The real count after backfill was **627,378**, so the
ratio is ~3.7x. `n_distinct` is a sampled estimate. Do not size a design on it
without a real count.

**Resolution (solved for the search-channel SQL, 2026-10-20):** two causes, both
structural.

1. **The expired-source purge never cleared the search shadow.** It deleted from
   `iptv_channels` only, so **622,884 rows (21%) from 62 accounts with no channels**
   stayed searchable forever. The purge now clears the shadow too, and
   `purgeOrphanedSearchRows()` runs weekly as a safety net.
2. **Every predicate in that query depends only on the name**, so it now ranks
   distinct names (`iptv_channel_names`, migration 056). It then expands only the
   names the test loop reaches, through a `(user_id, name)` index. Measured on
   the real 12-term Penn State query: **154,414 pages -> 2,293, identical 200
   rows in identical order**. ESPN: 16,994 -> 5,518. No-match: 11,209 -> 13.
   Wall time end to end: the channel lookup returned in <1s, and Play found
   `:BTN+ 02` (720p) after testing 10 streams.

**Still slow, not solved:** the same Play took 33s, almost all of it in
`epg_programs` (207 partitions). This time it is planning, not data. 4.5s of
planning vs 134ms warm, 600 pages either way, because each fresh pool
connection plans across every partition. That is the same fan-out migration 033
fixed for channels. It grows with EPG sources.

Lesson either way: on this machine **`Buffers: shared hit` does not mean fast**.
Check `top -o mem` CMPRS for postgres before reading a plan, and compare pages
touched, not wall time, across runs.

## Copying refreshed event listings to every account on a provider

**Area:** `backend/services/eventListingsRefresher.js`, `postgresService.replaceChannelGroups`

**What was changed:** Accounts on one provider host share one catalog (46 of
the user's accounts are on polarbear.mov), so the refresher fetched a host's
event categories once and wrote the rows to *every* account on that host. It
looked free: one provider fetch instead of 46.

**What actually happened:** The fetch is cheap; the writes are not. Each copy
inserts into `iptv_channels_search` and its trigram and tsvector GIN indexes,
plus the per-source partition. The first host's copy loop hit the 120 s
statement timeout and failed the whole provider.

**What was measured (2026-10-21):** 228-2,546 rows per account took 3-12 s
normally and 36-83 s while other queries were reading from disk. Capping at 4
accounts per provider (`EVENT_REFRESH_ACCOUNTS_PER_HOST`) brought a full
cycle to 4 providers / 14 accounts in 329 s. Four games with backups needs a
few connections per provider, not all of them.

## "NCAAM" / "NCAAW" as basketball markers

**Area:** `backend/utils/teamMatcher.js` `SPORT_KEYWORDS`, the other-sport
rejection in `eventChannelMismatch`

**What was changed:** To reject "NCAAF45: Georgia State at Kennesaw State"
(college football) for a college soccer game, "ncaaf" was added as a
football marker, and "ncaam"/"ncaaw" as basketball markers alongside it.

**What actually happened:** Providers write "NCAAM Soccer: Georgia State vs
Old Dominion @ Oct 21 :ESPN+ 22" — NCAAM means men's college, any sport. The
correct channel for the same game scored -9,370. Only "ncaaf", "ncaab",
"cbb", "cfb" are sport-specific; "ncaam"/"ncaaw" were removed.

**What was measured:** matchChannel on today's real names: -9,370 / -9,620 /
-9,870 with the markers, 750 / 500 / 250 without; the Oct 17 slot stays
rejected (-9,750). Test: `teamMatcher.eventChannel.test.js`.

## Guru Home and the TV app

Fire TV dead ends (Home-button flash, screensaver exit, ESPN date ranges) moved with
the code to `~/projects/iptv-guru-tv/MISTAKES.md`.

## ESPN scoreboard asked for a date range (`dates=A-B`)

**Area:** `backend/services/liveScoresService.js`

**What was changed:** asking each league for `?dates=<yesterday>-<tomorrow>`, so an
undated scoreboard jumping to the next matchday could not drop tonight's games
(Liga MX sat at "Halftime, live" for an hour after full time).

**What actually happened:** ESPN returns no events for a range, for any sport, so only
tennis and golf (undated) kept updating. Measured: `?dates=20261021` 5 events,
`?dates=20261021-20261023` 0 (gzipped; use `curl --compressed`).

**What fixed it:** hot leagues are asked once per date of their games on now
(`hotLeagueDates`); tournaments keep the undated feed.

## EPG sync worker in full macOS background mode (`taskpolicy -b`)

**Changed (2026-10-27):** the new background EPG sync (`backend/workers/epgSync.js`)
put itself and its two Postgres backends in Darwin background mode
(`taskpolicy -b -p <pid>`), the strongest "don't disturb the user" setting.

**Why it looked right:** background mode gives the lowest CPU priority and throttles
disk I/O, which is exactly "doesn't lag my computer".

**What happened:** it also throttles network. On a busy laptop the first download
(epg.pw, 20 MB, which curl fetched in 13 s) sat at 2.7 MB for minutes with the
worker at 0.6 s of CPU in state R. launchd's `ProcessType Background` applies the
same policy, so it is not used either.

**Also misread, same session:** load average climbed from 29 to 480 while the worker
ran, which looked like the worker's fault. Stopping the worker changed nothing.
The load came from a design agent launching headless Chrome every ~20 s right after
Chrome updated to 156 (each launch set off trustd/XProtect/Spotlight scans), plus an
orphaned `count(*)` over a 3M-row partition that kept running in Postgres after its
shell was killed. Measure before blaming: stop the suspect and watch load.

**What works:** the worker re-runs itself under `taskpolicy -c utility -d throttle`
at nice 15, and its backends get `renice 15` plus `taskpolicy -t 4 -l 4`. Downloads
are capped at 4 MB/s in code. Measured with that: 10–60% of one core, laptop load
back to 10–13 while it parsed the 2 GB EPG Share file.

## Replacing a source's EPG channels with DELETE + INSERT

**Changed (2026-10-27):** the sync worker's swap deleted every `epg_channels` row of
the source and re-inserted the new list, inside the transaction that replaces its
programmes.

**Why it looked right:** the programmes were already deleted, so the cascade from
`epg_programs_channel_id_fkey` had nothing to remove.

**What happened:** the FK still checks every remaining partition for each deleted
channel. EPG Share has 28k channels and there were 207 partitions; the DELETE ran
33 minutes (wait event DataFileRead) before it was cancelled. The old in-process
importer had the same shape, which is part of why a full refresh took 1h41m.

**What works:** upsert channels (`ON CONFLICT (id, source_id) DO UPDATE`) and delete
only ids that left the file. Fewer partitions (dropping dead ones) also shrinks the
per-row FK cost. After a swap that removes many rows, `VACUUM (ANALYZE)` the
partition: before it, a 13k-row guide read of a partition with 3M dead rows took
15–30 s (40 ms after, warm).

## Making the incremental VOD catalog rebuild faster than ~70 s (not solved)

**Area:** `backend/services/vodCatalogService.js` (`buildRefreshSql(kind, { keyed: true })`)

Incremental rebuilds (migration 068: `source_ids` + name-key index) replaced full ones on
2026-10-29: measured 70 s (movies, 4,115 titles of source 303) and 64 s (series) against
713 s / 578 s full. Four attempts to get the movie lookup to seconds, all measured:

1. **`ANALYZE movie_streams`** so the new expression index had statistics. The planner
   still read all 527k unenriched rows (Bitmap Heap Scan, recheck `movie_id IS NULL`). Its
   estimate is ~2,600 rows per name key; the real number is ~3 (max 35, measured over all
   unenriched rows), so 3.5k keys looked bigger than the table. ANALYZE itself took 467 s.
2. **`SET LOCAL enable_seqscan = off`**: plan switched to the bitmap scan above; still >300 s.
3. **Split into `UNION ALL` of the id half and the name half**: id half used its index, name
   half still the bitmap scan; 82 s.
4. **One `LATERAL` index lookup per key**: plan correct (nested loop, name-key index), but
   >240 s on the real keys — and 168 keys alone >60 s while ONE key took 151 ms.

**What actually limited every measurement:** the disk. At the same time a simple count over
`movie_streams` took 276 s and the "= ANY" form that measured 70 s earlier also hit 240 s.
Other work was saturating it (see the next entry). The form kept is "= ANY" (the one with
a real-world measurement). **Measure again with the disk quiet before trying a fifth form.**

**Update (research, then measured):** the ~2,600 estimate was Postgres 15 ignoring the
statistics of a PARTIAL expression index (selfuncs.c) and using the default 0.5%:
0.005 x 527k = 2,636. `CREATE STATISTICS ... ON (md5(lower(trim(provider_name))))`
(migration 070) + ANALYZE took the estimate to 1 row/key and the plan to a BitmapOr of
both indexes (cost 900k -> 28k). Wall time did NOT follow: 177 s, because the ~13k rows
sit on ~13k scattered heap pages (random reads, no prefetch on PG15/macOS). During that
run the disk did 127 MB/s while Postgres read 0 MB/s: macOS swap (5.6 of 6 GB used) owned
the disk. Timings taken while the laptop swaps are not comparable with each other.

## Disabling an EPG source emptied the web guide two days later (fixed 2026-10-30)

**What was changed:** "EPG Share 01 - All Sources" (a 48-minute parse) was disabled in
`config/epg_sources.json` in favour of the smaller US Locals / US Cable / US Sports files,
which carry the same `.us2` / `.us_locals1` channel ids. It looked safe: same channels,
less work, and the sync ran fine.

**What actually happened:** `workers/guideLinks.js` read channel ids from every source in
`epg_channels`, including the disabled one (its channel list is never deleted), and kept
the first source it saw per id. All 1,859 guide channels stayed linked to All Sources,
which was no longer downloaded. When its last listings ran out (2026-10-29 21:00) the
sync logged `guide listings: 0 for 1859 channels` and the web guide went empty, while
US Cable had 52,777 fresh listings for the same ids. (The launchd job had also dropped
out on Oct 28, which hid it: no sync ran to log the zero.)

**Fix:** guide links only consider enabled sources (`enabledSourceIds`, the sync's own
rule). **Check after changing EPG sources:** the sync log line `guide listings: N` must
not be 0, and `SELECT epg_source_id, count(*) FROM epg_guide_channels GROUP BY 1`
must only name enabled sources.

## Capping concurrency per provider host to avoid rate limits (bulk-add Check accounts)

**Area:** `backend/services/accountCheckService.js`, `frontend/src/hooks/useAccountCheck.js`

**What was changed:** Check accounts was built to be "light". It limited each
provider host to 2 account lookups and 1 channel-list download in flight, with 6
requests in flight from the browser. The idea was that a long list of accounts on
one panel would then never trip its rate limit.

**What actually happened:** A list of 834 accounts on one panel got the user's IP
blocked within about 40 s. The cap limited how many requests were open at once,
not how many went out per second. Lookups take about 200 ms each, so the cap
still allowed about 10 requests a second.

**What was measured (2026-11-03):**
- From 21:55:30 to 21:56:00, 321 lookups succeeded, plus channel-list downloads.
- From 21:56:10 on, the panel answered nginx `502 Bad Gateway` to every request
  from this IP, including `GET /`.
- check-host.net nodes in Brazil, Iran and New York got `302` for the same URL at
  the same time, so it was a block on this IP, not an outage.

**Replaced by:**
- One request at a time per host, at least `ACCOUNT_CHECK_HOST_GAP_MS` (1 s)
  apart, across lookups, list downloads and stream tests.
- A 10-minute cooldown after 3 refusals in a row; accounts on that host show
  "Not checked".
- At most 2 channel-list downloads per host per run.

Whether 1 s is slow enough for every panel is not known; the gap is configurable.

## Channel-name insert stalls: giving the owner as a value alone (2026-11-25)

**Area:** `backend/services/postgresService.js` `addChannelNames`, `iptv_channel_names`

**The problem:** the insert that adds an account's names to `iptv_channel_names`
sometimes ran 4-5 minutes (up to 17 min in older logs) instead of under a second,
and it holds the one save slot, so bulk adds waited 210 s each behind it. Postgres
was checking each name through `idx_iptv_channel_names_name_trgm` (trigram GIN)
instead of the primary key, picked because a stale partition estimate guessed
2,158 distinct names for 48,458.

**What was changed first:** pass the owner's `user_id` as a parameter instead of
joining `iptv_sources`, so the primary key (user_id, name) could match on both
columns. On the live data the plan switched to the primary key: 13 s instead of
4+ minutes for source 973.

**What actually happened:** `test/channelSave.test.js` ("the names step skips
names it already has") failed with it: 2,024 table-page reads for 1,990 known
names, against a pass on the old query. On the small test table Postgres chose
the trigram index again, owner given or not. The live result was the estimate
happening to fall the right way, not a fix.

**What worked:** `SET LOCAL enable_bitmapscan = off` for that statement. A GIN
index can only be used through a bitmap scan, so the trigram index drops out
whatever the estimates say. Source 973's check takes 1.8 s on live, plan on the
primary key (user_id, name).

**Correction, same day: no test guards this fix.** "the names step skips names
it already has" later failed WITH the fix (2,024 reads): on the test database's
never-analysed 2,000-row partition (guessed at 1 row) Postgres used the primary
key for user_id only and filtered names, a different bad plan. With both tables
ANALYZEd (now done in the test, as live tables are) it passes, but it also
passes with the fix removed. So the test checks the normal case only; the fix's
evidence is the live plan and timing above. Reproducing the trigram plan in a
test needs stale statistics that make the trigram index look cheaper, not found yet.

## Search "best match" ranking that only the backend ever used (2026-11-25, fixed 2026-11-26)

**Area:** `backend/routes/vod/catalogQuery.js` (relevance sort), `frontend/src/services/vodService.js`

**What was changed:** Exact title first ("Batman", "The Batman"), then titles that start
with the search, then the most carried. It became the server's default sort whenever a search
is given, and the grid's sort menu shows "Best match" while searching. A backend test
(`vodHome.test.js`, "an exact title wins a search") passed, and it was reported as done.

**What actually happened:** It never reached the page. `vodService.getMovies` and
`getSeriesList` sent `sort: opts.sort || 'recent'`, so every search without a chosen sort
asked for newest first. The menu said "Best match" because it computed its own default.
Searching "batman" showed "Batman: The Doom That Came to Gotham" first, and "Batman" (1989)
sat in the second row.

**What was measured:** In the browser, the grid order was newest-first. `catalogPage('movie', 2,
{ search: 'batman' })` called directly returned The Batman, then Batman, so the server was right
and the request was wrong. The fix was `sort: opts.sort || undefined`
(`vodService.sort.test.js` fails without it).

**Lesson:** a ranking change isn't done until the page's own request is checked. Read the
parameters the frontend actually sends, not the backend's default.

## "Seamless" copy switch that restarted the copy anyway (2026-11-26, fixed same day)

**Area:** `frontend/src/pages/VOD/detail/HandoffPlayer.jsx`

**What was changed:** When playback switches copy, the next copy loads hidden and muted
while the current one plays, and takes over on its `playing` event, so the picture never
goes black. Shipped with a test that checked the visible `<video>`'s `src` after the swap.

**What actually happened:** The hidden player was rendered inside its own wrapper `<div>`,
and the visible one directly under the outer div. React keeps an element across a re-render
only among siblings of one parent, so on the swap it unmounted the hidden (already playing)
`<video>` and mounted a new one with the same URL. That meant a black cold start every time,
plus a second connection to the provider, which a one-slot account can refuse. Also, A→B→A
before B played left B loading forever, and it later replaced A.

**What was measured:** A repro from the 2026-11-26 review: after `playing` on the hidden
video, the visible `<video>` was a different node, and the old node was disconnected with
src "". The shipped test passed because it only compared `src` strings.

**Fix:** Both players are siblings under one parent, keyed by their own id, so the same
element stays mounted. The test now asserts the element is the same node
(`detail/handoff.test.jsx`). **Lesson:** to test "the same element survives", compare nodes,
not attributes.

## Repeats in "Recent" paging: per-title NOT EXISTS checks timed out (2026-11-26, fixed same day)

**Area:** `backend/routes/vod/browseMovies.js`, `browseSeries.js` (one account, sort Recent)

**What was changed:** A title whose newest copy was above the page cursor came back on a later
page through its older copies. The first fix added two correlated `NOT EXISTS` checks per
grouped title in the `HAVING`: "this account has a copy of it newer than the cursor", by
`series_id` / `movie_id`, or by name key for unidentified titles.

**Why it looked right:** It said exactly what was wrong, and the test fixture (a few rows)
passed at once.

**What actually happened:** On account 52 the TV shows page 3 timed out at 30 s. The checks
were planned through the global `series_id` and name-key indexes, which cover every account,
once per grouped title. `EXPLAIN` of the same page without them: 2.5 ms.

**Fix:** One `shown` CTE, reading this account's copies above the cursor through the
`(source_id, added_at/updated_at)` index, and a single anti-join against it. 8 pages: 4.5 s for
shows, 0.7 s for movies, 0 repeats. **Lesson:** a correlated check per group is a query per
group; build the excluded set once from the index that already scopes to the account.

## Cutting a silent movie response "so the player can switch copies" (2026-11-25, found not working 2026-12-23)

**Area:** `backend/routes/vodStream.js`, `frontend/vite.config.mjs`, `frontend/src/pages/VOD/detail/StreamPlayer.jsx`

**What was changed:** When a provider goes silent for 10 s with the connection open, the server
destroys the response, expecting the browser to raise an error and the player to move on.

**What actually happened:** Movies load through the Vite proxy (:3000), which doesn't pass a cut
response on: the browser's connection stays open with no error. The player's own watchdog hid
this until it had already reported once with no other copy free. It reported once per player, so
the next freeze was permanent (Tropic Thunder, 10:02).

**What was measured:** Response cut after 1 s: seen at 1.0 s directly, still open at 8 s through
the proxy. In the log, the 22:08:31 cut was followed by no new request at all. The test for the
cut (`vodProxyIdle.test.js`) passed because it talks to Express without the proxy.

**The cause underneath (same day):** the providers weren't failing. The Vite proxy never dropped a
request the browser abandoned before its first byte (2.5 s on these providers, so most seeks and
copy switches), and each held a provider connection. 7 were stuck at once, on accounts that allow
2. Direct downloads ran at 3-6 MB/s meanwhile. Isolated test: 5 of 5 abandoned requests stayed
open, 0 of 5 with the `proxyReq` hook in `vite.config.mjs`.

**Lesson:** test a "the browser will notice" fix through the same path the browser uses. And before
blaming a provider, count the connections already open to it.

## Treating a freezing live tile as a starved account (2026-11-28, found wrong 2026-12-25)

**Area:** `backend/routes/streamHls.js`, `backend/services/liveInputArgs.js`, `frontend/src/hooks/multiview/useStreamDeadRecovery.js`

**What was changed:** A Reelz tile kept freezing on an account at 2/2 connections. It was put down
to other people starving the account, so the playlist window grew from 24 s to 60 s, and a tile that
died 3 times in 5 minutes went looking for another copy. The refresh in between only remounts the
player: it rejoins the same ffmpeg, so it "succeeded" in 200-400 ms and changed nothing.

**What actually happened:** The tile still froze (307 reconnects in about 70 minutes). The provider hangs up
every few seconds and sends the last 20-40 s again on reconnect. ffmpeg kept the repeats and
squeezed them in one tick apart: a "2 s" segment held 2,472 frames (12 MB), and the browser
froze on it.

**What was measured:** Frame times inside the segments, not the reconnect count. Fake provider, 5
cuts: about 600 squeezed frames per cut before, 0 after, none missing. Real provider after the fix:
10 reconnects, 0 squeezed, 0 gaps, largest segment 0.8 MB.

**Rejected on the way:** the same filter with `+igndts` kept. It guesses decode times, and one
frame went missing at every join.

**Lesson:** a reconnect in the log looks like the provider's fault. Look at what we made of it
(segment sizes and frame times) before saying it can't be fixed here.

## Waiting for the first bytes before reading a stream's byte count (2026-12-29)

- **Changed:** `splitServer.test.js` failed now and then on `bandwidth.total.sent > 0`. It was made to
  wait until the player had received some video.
- **Looked right:** the count was read right after the stream opened.
- **What happened:** passed on `dev`, then failed on `main` with the same commit.
- **Measured:** `routes/stream/live.js` reports bytes once a second, not as they are sent. Run alone, the
  test failed every time; it only passed when an earlier test had streamed for over a second.
- **Lesson:** run a flaky test alone, several times. One green run of a test that fails now and then
  proves nothing.

## TV lists limited to some accounts: matching their channels on demand (2026-12-29)

**The problem:** a limited list looked for its accounts among the Guide's 12 feeds a channel, picked
from all 489 accounts, so half the accounts had no channel at all.

**What was tried:** match the list's own accounts when the page or a TV asks, with the Guide's rules
(sharing the matcher out of `workers/guideLinks.js`), kept in memory for 10 minutes. It looked right
because a first measurement gave about 50 ms an account.

**What happened:** that measurement read accounts already in memory. Cold, one account took 7-12 s
(about 1,000 random page reads at 7 ms; the matching itself 3 ms), five took 15 s, forty over 25 s.
Joining on names the Guide already knows took over 20 s. Never shipped.

**Instead:** the guide rebuild, which reads every feed anyway, writes one row per account
(`epg_guide_account_feeds`, migration 087). Reading them: 50-170 ms for 1-40 accounts, measured on the
links that serve until the first rebuild.

## A skeleton between pages made switching pages worse (2026-12-29)

**Changed:** pages were blank for 0.4-0.9 s on a first visit, so `App.js` got a page-shaped skeleton as its Suspense
fallback, and the other pages' code was fetched ahead while idle.

**Why it looked right:** the blank time measured 0 ms on six pages.

**What actually happened:** every switch became three pictures: skeleton, the page's own spinner, content. React also
keeps a fallback up for about 300 ms once it shows, even when the page's code is already there, so the skeleton added
time to every first visit (skeleton gone at 316-349 ms with everything fetched). "Not blank" was the wrong thing to measure.

**Instead:** no placeholder between pages. The old page stays until the next has been drawn (`useDeferredValue` in
`App.js`), pages fetched ahead skip `React.lazy`, spinners wait 350 ms, and a page seen before shows what it last had. Keeping
that data was itself a trap: TV Lists then had 745 rows (10,700 elements) to draw before it could show, 0.5 s to over
1.7 s with the old page frozen on screen. Long lists now draw a screenful first (`utils/useFirstScreen.js`).
