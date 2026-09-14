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

## The slow VOD catalog rebuild — NOT SOLVED

**Area:** `backend/services/vodCatalogService.js` (`buildRefreshSql`), `vod_catalog_movies`

The catalog rebuild, which had been taking 125-222s, started taking 15+ minutes
and hitting its `statement_timeout`. **Two fixes were claimed and both were
wrong, for the same reason: the "after" measurement ran on a warm cache.**

### Attempt 1 — `ANALYZE movies`

`pg_stat_user_tables` showed `movies` with `n_live_tup = 1` and `last_analyze`
NULL against 11,078 real rows (`series` 68 vs 3,003; `vod_categories` 237 vs
12,191 — none had *ever* been analyzed). The rebuild `LEFT JOIN`s `movies`, so
a 1-row estimate plausibly explained a nested loop over ~1M `movie_streams`
rows.

ANALYZE did fix the estimate and the plan — `EXPLAIN (ANALYZE)` afterwards
showed a correct `rows=11078` and a Hash Left Join instead of a nested loop.
The rebuild was still slow: the next run took 818s.

### Attempt 2 — `REINDEX` the bloated catalog indexes

`vod_catalog_movies` had a 70 MB heap carrying **290 MB of indexes** (the
rating index alone was 77 MB for 167k numeric values, ~480 bytes/row against
~20 expected), because the rebuild is DELETE-all + INSERT-all. REINDEX brought
that to 60 MB in 59s, and the next rebuild ran in **56s** — apparently a 14.6x
win, and it was written up as solved.

**It was not.** That 56s run immediately followed an identical 818s run which
had just read everything into cache. Tested properly — freshly reindexed to
60 MB, nothing else touching the database — the rebuild **still timed out at
900s**. Index bloat was not the cause. The REINDEX is still worth keeping (the
bloat is real, and unbounded), it just is not this bug.

### What is actually known

- The rebuild is I/O bound: `wait_event_type = IO`, `wait_event = DataFileRead`.
- The SELECT alone, with no INSERT and nothing else running, also exceeds
  10 minutes cold. Warm it is ~61s. Every fast number recorded for this query
  was warm.
- The plan is a nested loop driving 74 index scans over `movie_streams`, i.e.
  ~170k random page fetches.
- `random_page_cost = 1.1` (set during the Postgres tuning earlier in this
  work) prices random reads at nearly sequential cost, and
  `effective_io_concurrency = 0` — the macOS default — means no prefetch at
  all. Together these plausibly push the planner toward a random-I/O plan that
  collapses on a cold cache.
- The purge left `movie_streams` at 1903 MB for 1.03M rows (1938 bytes/row)
  after deleting 46% of them. VACUUM returned the space to the free space map
  but did not compact the file, so the survivors are scattered across the same
  pages and scans do the same I/O for half the data.

**The last two points are untested hypotheses, not findings.** The obvious next
experiment is to compare the current plan against a forced sequential scan
(`SET enable_indexscan = off; SET enable_bitmapscan = off;`) under the same
cache conditions, and to try `random_page_cost = 4`.

**This does not block the app.** Browse and search read the existing catalog and
are unaffected (0.17-0.30s); only picking up newly ingested titles is stalled.
The rebuild was already failing before this work — `vod_catalog_meta` showed
`status = 'error'` with `refreshed_at` of 2026-08-14.

### The lesson worth keeping

Both wrong answers came from timing a query immediately after an identical run.
**For anything I/O bound, a second run measures the cache, not the fix.** Either
compare plans within one run of similar cache state, or check `Buffers: shared
read` vs `shared hit` in `EXPLAIN (ANALYZE, BUFFERS)` — a fix that only changes
`hit` has not been shown to do anything.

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
