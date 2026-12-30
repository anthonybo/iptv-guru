-- Every guide channel each account carries, one row per account:
-- {"<epg source>|<epg channel>": ["<iptv channel id>", ...best first]}.
-- Written by the guide rebuild (workers/guideLinks.js). epg_guide_links stops at 60 feeds a channel over
-- all accounts, so a TV list limited to a few accounts missed most of what they carry.
-- No foreign key: an account deleted during a rebuild must not fail it; readers join iptv_sources.
CREATE TABLE IF NOT EXISTS epg_guide_account_feeds (
  user_id integer NOT NULL,
  iptv_source_id integer NOT NULL,
  feeds jsonb NOT NULL,
  PRIMARY KEY (user_id, iptv_source_id)
);
