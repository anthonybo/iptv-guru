/**
 * Tests for xmltvParser.parseSinglePassStreaming — the EPG ingestion path used
 * by the nightly cron and by POST /api/epg-refresh/source.
 *
 * The headline case is the orphan race: channels are registered for orphan
 * checking at parse time, NOT after the async channel INSERT resolves. When it
 * was the latter, every programme SAX emitted while that write was in flight
 * failed the "is this channel declared?" test and was silently dropped —
 * 385 of 1260 programmes (30%) lost on a real open-epg feed, with the loss
 * reported only as an "orphans" count that looked plausible.
 */
const { test } = require('node:test');
const assert = require('node:assert');

const xmltvParser = require('../services/xmltvParser');
const { makeFixture } = require('./helpers/xmltvFixture');
const { createFakeDbService } = require('./helpers/fakeDbService');

test('keeps every programme when channels are declared before programmes', async () => {
  // Wide enough that SAX needs many chunks, so programmes are certain to be
  // parsed while the channel INSERT is still in flight.
  const channels = 35;
  const programsPerChannel = 36;
  const expected = channels * programsPerChannel; // 1260, mirrors the real feed

  const file = makeFixture('wellformed', {
    channels,
    programsPerChannel,
    descPadding: ' '.repeat(200) // grow the file past a single read chunk
  });
  const db = createFakeDbService({ latencyMs: 10 });

  const result = await xmltvParser.parseSinglePassStreaming(file, 'src-wellformed', null, db);

  assert.strictEqual(result.channelCount, channels, 'all channels ingested');
  assert.strictEqual(result.programCount, expected, `all ${expected} programmes ingested`);
  assert.strictEqual(db.programs.length, expected, 'every programme reached the db');
  assert.strictEqual(db.channels.length, channels, 'every channel reached the db');
});

test('slow channel INSERT does not cause programme loss', async () => {
  // Exaggerated DB latency: the whole file is parsed while the channel write is
  // outstanding. This is the exact regression, isolated.
  const file = makeFixture('slow-db', {
    channels: 10,
    programsPerChannel: 40,
    descPadding: ' '.repeat(400)
  });
  const db = createFakeDbService({ latencyMs: 120 });

  const result = await xmltvParser.parseSinglePassStreaming(file, 'src-slow', null, db);

  assert.strictEqual(result.programCount, 400);
  assert.strictEqual(db.programs.length, 400);
});

test('counts genuine orphans as orphans and still saves the valid ones', async () => {
  const file = makeFixture('orphans', {
    channels: 5,
    programsPerChannel: 10,
    orphanPrograms: 7 // reference channels that are never declared
  });
  const db = createFakeDbService({ latencyMs: 5 });

  const result = await xmltvParser.parseSinglePassStreaming(file, 'src-orphans', null, db);

  assert.strictEqual(result.programCount, 50, 'only the 50 valid programmes are stored');
  assert.strictEqual(db.programs.length, 50);
  const ids = new Set(db.programs.map((p) => p.channelId));
  assert.ok(![...ids].some((id) => id.startsWith('undeclared')), 'no orphan slipped through');
});

test('programmes whose channel has no display-name are treated as orphans', async () => {
  // A <channel> with no <display-name> is rejected, so its programmes have no
  // valid parent and must not be stored.
  const file = makeFixture('nameless', {
    channels: 3,
    programsPerChannel: 5,
    namelessChannels: 2
  });
  const db = createFakeDbService({ latencyMs: 5 });

  const result = await xmltvParser.parseSinglePassStreaming(file, 'src-nameless', null, db);

  assert.strictEqual(result.channelCount, 3, 'nameless channels are not ingested');
  assert.strictEqual(result.programCount, 15);
});

test('skips programmes with an empty title', async () => {
  const file = makeFixture('untitled', {
    channels: 2,
    programsPerChannel: 10,
    untitledPrograms: 6
  });
  const db = createFakeDbService({ latencyMs: 5 });

  const result = await xmltvParser.parseSinglePassStreaming(file, 'src-untitled', null, db);

  assert.strictEqual(result.programCount, 20, 'untitled programmes are dropped');
  assert.ok(db.programs.every((p) => p.title && p.title.trim()), 'no blank titles stored');
});

test('programme rows carry the fields the guide reads', async () => {
  const file = makeFixture('shape', { channels: 1, programsPerChannel: 3 });
  const db = createFakeDbService({ latencyMs: 0 });

  await xmltvParser.parseSinglePassStreaming(file, 'src-shape', null, db);

  const p = db.programs[0];
  assert.ok(p.id, 'has a primary key');
  assert.strictEqual(p.channelId, 'ch0.test');
  assert.strictEqual(p.sourceId, 'src-shape');
  assert.ok(p.title.startsWith('Show 0-'));
  assert.ok(p.start instanceof Date, 'start parsed to a Date');
  assert.ok(p.stop instanceof Date, 'stop parsed to a Date');
  assert.ok(p.stop > p.start, 'stop is after start');

  const c = db.channels[0];
  assert.strictEqual(c.id, 'ch0.test');
  assert.strictEqual(c.name, 'Channel 0');
  assert.strictEqual(c.sourceId, 'src-shape');
});

test('programme ids are unique so no row is lost to an upsert collision', async () => {
  const file = makeFixture('unique-ids', { channels: 8, programsPerChannel: 25 });
  const db = createFakeDbService({ latencyMs: 5 });

  const result = await xmltvParser.parseSinglePassStreaming(file, 'src-unique', null, db);

  const ids = db.programIds();
  assert.strictEqual(ids.length, 200);
  assert.strictEqual(new Set(ids).size, 200, 'all programme ids distinct');
  assert.strictEqual(result.programCount, 200);
});

test('a channels-only feed ingests channels and no programmes', async () => {
  const file = makeFixture('channels-only', { channels: 6, programsPerChannel: 0 });
  const db = createFakeDbService({ latencyMs: 5 });

  const result = await xmltvParser.parseSinglePassStreaming(file, 'src-conly', null, db);

  assert.strictEqual(result.channelCount, 6);
  assert.strictEqual(result.programCount, 0);
});

test('requires a dbService rather than silently buffering in memory', async () => {
  const file = makeFixture('needs-db', { channels: 1, programsPerChannel: 1 });
  await assert.rejects(
    () => xmltvParser.parseSinglePassStreaming(file, 'src-nodb', null, null),
    /requires a dbService/
  );
});

test('propagates a database write failure instead of reporting success', async () => {
  const file = makeFixture('db-fail', { channels: 3, programsPerChannel: 5 });
  const db = createFakeDbService({ latencyMs: 5, failOn: 'savePrograms' });

  await assert.rejects(
    () => xmltvParser.parseSinglePassStreaming(file, 'src-dbfail', null, db),
    /savePrograms failed/
  );
});
