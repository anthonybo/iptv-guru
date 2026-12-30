-- What a login chose on a page: a theme, a view (routes/uiPrefs.js). Follows the login, not the browser.
CREATE TABLE IF NOT EXISTS ui_prefs (
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key text NOT NULL,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
