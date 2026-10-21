/**
 * Alias tiers from ESPN team rows. ESPN's `nickname` is the CITY for every
 * NHL/NBA/MLB/WNBA team (measured 2026-10-20: 32/32, 30/30, 30/30, 15/15)
 * and the mascot only in some leagues (MLS). Filed as a mascot, the city
 * disabled the matcher's city guard: any New York team matched any other.
 */
const test = require('node:test');
const assert = require('node:assert');

process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
const { getAliasesForTeam } = require('../services/teamAliasesService');
const postgresService = require('../services/postgresService');

// rowToBundle is private; drive it through getAliasesForTeam with a stubbed
// query so no database is needed.
async function bundleFor(row) {
  const original = postgresService.query;
  postgresService.query = async () => ({ rows: [row] });
  try {
    return (await getAliasesForTeam(row.league, row.display_name)).tiered;
  } finally {
    postgresService.query = original;
  }
}

test.after(() => postgresService.pool.end());

test('a nickname that is the city goes to the city tier, not mascot', async () => {
  const t = await bundleFor({
    league: 'NHL', canonical_name: 'New York Islanders', display_name: 'New York Islanders',
    short_display_name: 'Islanders', abbreviation: 'NYI', nickname: 'New York', location: 'New York', manual_aliases: []
  });
  assert.deepStrictEqual(t.mascot, []);
  assert.ok(t.city.includes('new york'), JSON.stringify(t));
  assert.ok(t.short.includes('islanders'));
});

test('a real mascot nickname (MLS) stays a mascot', async () => {
  const t = await bundleFor({
    league: 'MLS', canonical_name: 'Colorado Rapids', display_name: 'Colorado Rapids',
    short_display_name: 'Colorado', abbreviation: 'COL', nickname: 'Rapids', location: 'Colorado Rapids', manual_aliases: []
  });
  assert.deepStrictEqual(t.mascot, ['rapids']);
});
