/**
 * The AI picker may reorder candidates but must never drop one that matched
 * an ESPN-confirmed carrier or is EPG-confirmed. On 2026-10-20 it rejected
 * "US MY 13 (KCOP) Los Angeles" (the Ducks' TV partner, the only working
 * feed) and the search tested 2,000 channels without finding one.
 */
const test = require('node:test');
const assert = require('node:assert');

process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
// Stub the LLM before aiChannelMatcher destructures it at require time.
const llm = require('../services/llm/client');
let verdict = null;
let lastPrompt = '';
llm.isLlmReady = () => true;
llm.generateJson = async ({ user }) => { lastPrompt = user; return verdict; };
const { rerankCandidates } = require('../services/ai/aiChannelMatcher');
// Keep test runs out of the real AI-match statistics.
require('../services/aiMatchStats').record = () => {};
test.after(() => require('../services/postgresService').pool.end());

const kcop = { id: 'xtream_1', name: 'US MY 13 (KCOP) Los Angeles', _matchDetails: { broadcasterMatched: 'KCOP' } };
const slot = { id: 'xtream_2', name: ':ESPN+  100', _matchDetails: { broadcasterMatched: 'ESPN+' } };
const vanity = { id: 'xtream_3', name: 'NHL: Anaheim Ducks 24/7', _matchDetails: {} };
const event = { sportType: 'Hockey', leagueName: 'NHL', homeTeam: 'New York Islanders', awayTeam: 'Anaheim Ducks', broadcasts: ['ESPN+', 'MSGSN', 'KCOP'] };

test('a carrier-matched candidate survives a reject verdict', async () => {
  verdict = { live: ['xtream_2'], reject: ['xtream_1', 'xtream_3'] };
  const out = await rerankCandidates({ channels: [kcop, slot, vanity], event });
  assert.deepStrictEqual(out.map((c) => c.id), ['xtream_2', 'xtream_1']);
});

test('the prompt tells the model which carriers ESPN lists', async () => {
  verdict = { live: [], reject: [] };
  await rerankCandidates({ channels: [kcop, slot], event });
  assert.match(lastPrompt, /Carried by \(per ESPN\): ESPN\+, MSGSN, KCOP/);
});
