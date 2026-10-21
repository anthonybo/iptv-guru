/**
 * A provider that fails (not a 429) must rotate to the back. From
 * 2026-10-17 groq's model was retired (HTTP 404) and every attempt went back
 * to groq, because getNextProvider orders by lastUsed and a failure did not
 * touch it — the fallback providers were never tried.
 */
const test = require('node:test');
const assert = require('node:assert');

process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.LLM_ENABLED = 'true';
process.env.LLM_PROVIDER = 'rotation';
process.env.LLM_ROTATION_ORDER = 'groq,cerebras,mistral';
process.env.LLM_API_KEY_GROQ = 'test-groq';
process.env.LLM_API_KEY_CEREBRAS = 'test-cerebras';
process.env.LLM_API_KEY_MISTRAL = 'test-mistral';

const reg = require('../services/llm/providers');

test('a failed provider is not picked again before the others', () => {
  reg.initProviderRegistry();
  const first = reg.getNextProvider();
  assert.ok(first, 'registry has providers');
  reg.signalProviderFailure(first.name);
  const second = reg.getNextProvider();
  assert.notStrictEqual(second.name, first.name);
  reg.signalProviderFailure(second.name);
  const third = reg.getNextProvider();
  assert.ok(![first.name, second.name].includes(third.name), `${third.name} repeated`);
});
