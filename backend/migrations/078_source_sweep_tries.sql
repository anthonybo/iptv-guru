-- Background stream-test sweep (2026-11-25, services/accountSweep.js).
--
-- When the sweep last tried an account, whatever came of it. A try that
-- learned nothing (connections in use, rate limited, unreachable) records no
-- test, so without this the same account stayed "oldest" and was asked again
-- every 90 s. The sweep orders by the later of its last test and its last try.
CREATE TABLE IF NOT EXISTS source_sweep_tries (
    source_id  integer     PRIMARY KEY REFERENCES iptv_sources(id) ON DELETE CASCADE,
    tried_at   timestamptz NOT NULL DEFAULT now(),
    outcome    text
);
