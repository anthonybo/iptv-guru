-- So a sync can tell what it need not do again (workers/epgSync.js, workers/guidePrograms.js).
ALTER TABLE epg_source_state ADD COLUMN IF NOT EXISTS content_hash text; -- of the file last loaded, without its header (it holds the time it was made)

-- What of each source is in the Guide's own copy of listings (epg_guide_programs).
CREATE TABLE IF NOT EXISTS epg_guide_copy_state (
  source_id text PRIMARY KEY,
  copied_to timestamptz NOT NULL,   -- listings that start before this are in the copy
  channels_hash text NOT NULL       -- the Guide's channels of this source when it was copied
);
