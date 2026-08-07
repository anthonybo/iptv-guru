/**
 * Tests for utils/epgStreamParser.parseEpgStream — the legacy buffering parser.
 *
 * Despite the name it streams the *file* but holds the whole *result* in the
 * heap, which is how a startup EPG load reached ~4.3GB of retained heap. It is
 * no longer on the bulk ingestion path (that is
 * xmltvParser.parseSinglePassStreaming), but it is still exported, so these
 * tests pin the guard rails that keep it from ballooning again:
 *
 *  - MAX_PROGRAMS_PER_CHANNEL is actually enforced. It used to be a no-op: the
 *    code sliced to the cap and stored the slice, then immediately overwrote
 *    that entry by mapping over the *unsliced* array.
 *  - No flat `programs` array. It held a second reference to every programme
 *    object purely so callers could read `.length`.
 *  - MAX_IN_MEMORY_PROGRAMS aborts a feed that is too large to buffer, rather
 *    than growing the heap until the machine suffers.
 */
const { test } = require('node:test');
const assert = require('node:assert');

const constants = require('../config/constants');
const { parseEpgStream } = require('../utils/epgStreamParser');
const { makeFixture } = require('./helpers/xmltvFixture');

// Both limits are read at call time, so tests can override them on the cached
// constants object and restore afterwards.
function withConstants(overrides, fn) {
  const saved = {};
  for (const k of Object.keys(overrides)) {
    saved[k] = constants[k];
    constants[k] = overrides[k];
  }
  return (async () => {
    try {
      return await fn();
    } finally {
      for (const k of Object.keys(saved)) constants[k] = saved[k];
    }
  })();
}

test('parses channels and programmes into a programMap', async () => {
  const file = makeFixture('legacy-basic', { channels: 3, programsPerChannel: 4 });

  const result = await parseEpgStream(file, false);

  assert.strictEqual(result.channels.length, 3);
  assert.strictEqual(result.totalPrograms, 12);
  assert.strictEqual(Object.keys(result.programMap).length, 3);
  assert.strictEqual(result.programMap['ch0.test'].length, 4);

  const p = result.programMap['ch0.test'][0];
  assert.strictEqual(p.channel, 'ch0.test');
  assert.ok(p.title.startsWith('Show 0-'), 'title extracted');
  assert.ok(p.start && p.stop, 'start/stop preserved');
});

test('does not return a flat programs array', async () => {
  // The duplicate array doubled the retained programme references for a value
  // every caller only ever read as `.length`.
  const file = makeFixture('legacy-noflat', { channels: 2, programsPerChannel: 3 });

  const result = await parseEpgStream(file, false);

  assert.strictEqual(result.programs, undefined, 'no flat programs array');
  assert.strictEqual(result.totalPrograms, 6, 'count still reported');
});

test('enforces MAX_PROGRAMS_PER_CHANNEL (previously a silent no-op)', async () => {
  const cap = 10;
  const file = makeFixture('legacy-cap', { channels: 2, programsPerChannel: 50 });

  const result = await withConstants({ MAX_PROGRAMS_PER_CHANNEL: cap }, () =>
    parseEpgStream(file, false)
  );

  assert.strictEqual(result.programMap['ch0.test'].length, cap, 'channel 0 capped');
  assert.strictEqual(result.programMap['ch1.test'].length, cap, 'channel 1 capped');
  assert.strictEqual(result.totalPrograms, cap * 2, 'totalPrograms reflects the cap');
});

test('kept programmes are the earliest ones, in start order', async () => {
  const file = makeFixture('legacy-order', { channels: 1, programsPerChannel: 20 });

  const result = await withConstants({ MAX_PROGRAMS_PER_CHANNEL: 5 }, () =>
    parseEpgStream(file, false)
  );

  const kept = result.programMap['ch0.test'];
  assert.strictEqual(kept.length, 5);
  const starts = kept.map((p) => p.start);
  assert.deepStrictEqual([...starts].sort(), starts, 'sorted by start time');
  assert.strictEqual(kept[0].title, 'Show 0-0', 'earliest programme retained');
});

test('aborts when a feed exceeds MAX_IN_MEMORY_PROGRAMS', async () => {
  // 5 channels x 60 programmes = 300, over the injected ceiling of 100.
  const file = makeFixture('legacy-ceiling', { channels: 5, programsPerChannel: 60 });

  await assert.rejects(
    () => withConstants({ MAX_IN_MEMORY_PROGRAMS: 100 }, () => parseEpgStream(file, false)),
    /exceeds the in-memory limit/,
    'throws instead of buffering without bound'
  );
});

test('a feed under the ceiling still parses normally', async () => {
  const file = makeFixture('legacy-under', { channels: 2, programsPerChannel: 10 });

  const result = await withConstants({ MAX_IN_MEMORY_PROGRAMS: 1000 }, () =>
    parseEpgStream(file, false)
  );

  assert.strictEqual(result.totalPrograms, 20);
});

test('channels carry the fields the matcher reads', async () => {
  const file = makeFixture('legacy-chan', { channels: 1, programsPerChannel: 1 });

  const result = await parseEpgStream(file, false);

  const c = result.channels[0];
  assert.strictEqual(c.id, 'ch0.test');
  assert.strictEqual(c.name, 'Channel 0');
  assert.ok(Array.isArray(c.altNames), 'altNames present');
  assert.ok(result.channelMap['ch0.test'], 'channelMap keyed by id');

  // Documents a PRE-EXISTING gap in this legacy parser, not desired behaviour:
  // the <icon src> is never captured. The closetag handler reads `parser.tag`,
  // but on a SAXStream the current tag lives on `parser._parser.tag` — the same
  // wrapper-vs-inner-parser confusion xmltvParser.js already documents for
  // `_parser.error` / `_parser.resume`. Asserted so that if anyone fixes the
  // icon path this test fails loudly and gets updated, rather than the gap
  // silently persisting. xmltvParser (the parser actually on the ingestion
  // path) reads icons correctly from node.attributes.src.
  assert.strictEqual(c.icon, '', 'legacy parser drops channel icons (known gap)');
});
