/**
 * Guide channels may only link to EPG sources the sync keeps current. A disabled
 * source's channel list stays in epg_channels; linking to it emptied the web guide.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { enabledSourceIds } = require('../workers/guideLinks');

test('only enabled sources from the config (and users\' own) are candidates', async () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '../config/epg_sources.json'), 'utf8'));
  const md5 = (u) => crypto.createHash('md5').update(u).digest('hex');
  const fakeDb = { query: async (sql) => ({ rows: /user_epg_sources/.test(sql) ? [{ id: 1, name: 'x', url: 'http://user.example/epg.xml', enabled: true }] : [] }) };
  const ids = await enabledSourceIds(fakeDb);
  for (const s of cfg.sources) {
    assert.strictEqual(ids.includes(md5(s.url)), Boolean(s.enabled), `${s.name}: ${s.enabled ? 'enabled' : 'disabled'}`);
  }
  assert.ok(ids.includes(md5('http://user.example/epg.xml')), "a user's own enabled source counts");
  assert.ok(cfg.sources.some((s) => !s.enabled), 'the config has a disabled source to check against');
});
