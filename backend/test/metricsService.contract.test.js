/**
 * metricsService: its methods, timers, what it writes and what it reports, with
 * the database replaced by a recorder. Written against the single-file version
 * before it was split up.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
const { test, after } = require('node:test');
const assert = require('node:assert');
const H = require('./helpers/streamHarness');

const now = Date.now();
const written = [];
let failNext = false;
const db = H.stub('services/postgresService', {
  query: async (sql, params) => {
    db.queries.push([sql.replace(/\s+/g, ' ').trim(), params]);
    return { rows: [{ session_id: 'old', user_name: 'ann', last_seen: now, is_active: true }] };
  },
  transaction: async (fn) => {
    if (failNext) { failNext = false; throw new Error('down'); }
    await fn({ query: async (sql, params) => written.push([sql.replace(/\s+/g, ' ').trim(), params]) });
  }
});
db.queries = [];

const intervals = [];
const realSetInterval = global.setInterval;
global.setInterval = (fn, ms) => { intervals.push(ms); return realSetInterval(fn, ms); };
const metrics = require('../services/metricsService');
global.setInterval = realSetInterval;
const flushed = async () => { written.length = 0; await metrics.flushWriteQueue(); return written; };
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

test('one shared instance with every method', () => {
  const names = new Set();
  for (let p = Object.getPrototypeOf(metrics); p !== Object.prototype; p = Object.getPrototypeOf(p)) Object.getOwnPropertyNames(p).forEach((n) => names.add(n));
  names.delete('constructor');
  assert.deepStrictEqual([...names].sort(), ['addToTimeSeries', 'cleanupOldMetrics', 'cleanupOldRequests', 'cleanupSessionCache', 'exportStreams', 'flushWriteQueue',
    'formatUptime', 'getActiveSessions', 'getBandwidthRate', 'getRequestsPerMinute', 'getSnapshot', 'getSystemMetrics', 'getTimeSeries', 'initDatabase',
    'markInactiveSessions', 'persistStreamEnd', 'persistStreamStart', 'populateSessionCache', 'queueWrite', 'requestTotals', 'reset', 'resetStreams', 'sampleAndPersistMetrics', 'shutdown', 'speedOf', 'syncStreams',
    'trackBandwidth', 'trackPageView', 'trackRequest', 'trackSession', 'trackStreamEnd', 'trackStreamStart', 'updateSSECount']);
  assert.equal(metrics.constructor.name, 'MetricsService');
  assert.strictEqual(require('../services/metricsService'), metrics);
  assert.deepEqual(intervals, [60000, 30000, 86400000, 120000, 10000, 300000]);
});

test('state it starts with', () => {
  assert.deepStrictEqual(Object.keys(metrics), ['recordsSystem', 'streamsUrl', 'ready', 'writeQueue', 'isProcessingQueue', 'maxQueueSize', 'sessionCache', 'sessionCacheTimeout', 'activeStreams',
    'timeSeriesMaxPoints', 'timeSeries', 'bandwidthStats', 'requestStats', 'sseConnections', 'startTime']);
  assert.equal(metrics.ready, true);
  assert.match(db.queries[0][0], /^SELECT \* FROM metrics_sessions WHERE is_active = TRUE AND last_seen > \$1/);
  assert.equal(metrics.sessionCache.get('old').user_name, 'ann', 'sessions still active are loaded at start');
});

test('a stream: counted, listed, and its start and end written', async () => {
  await metrics.flushWriteQueue();
  metrics.trackStreamStart('k', { channel: 'News', channelId: 'c1', source: 'S', sourceId: 3, user: 'ann', userId: 7, ip: '1.2.3.4' });
  metrics.trackBandwidth('k', 2 * 1024 * 1024, 10);
  metrics.trackBandwidth('unknown', 1024 * 1024);
  const snap = metrics.getSnapshot();
  assert.deepEqual(Object.keys(snap), ['timestamp', 'streams', 'bandwidth', 'requests', 'connections', 'system']);
  assert.deepEqual(snap.streams, { active: 1, list: [{
    streamKey: 'k', channel: 'News', channelId: 'c1', source: 'S', sourceId: 3, duration: 0, durationFormatted: '0s', bytesTransferred: 2097152, bytesMB: '2.00',
    user: 'ann', userId: 7, ip: '1.2.3.4', type: 'stream', mbps: 16.78, currentRate: { sent: 2097152, received: 10 }
  }] });
  assert.deepEqual([snap.bandwidth.total.sentMB, snap.bandwidth.current.uploadMbps, snap.bandwidth.current.downloadBps], ['3.00', '16.78', 10]);
  metrics.trackStreamEnd('k');
  metrics.trackStreamEnd('k');
  assert.equal(metrics.getSnapshot().streams.active, 0);
  const w = await flushed();
  assert.equal(w.length, 2, 'an end is written once');
  assert.match(w[0][0], /^INSERT INTO metrics_streams .* ON CONFLICT \(stream_key\) DO NOTHING$/);
  assert.deepEqual(w[0][1].slice(0, 9), ['k', 'News', 'c1', 'S', 3, 'stream', 'ann', 7, '1.2.3.4']);
  assert.match(w[1][0], /^UPDATE metrics_streams SET end_time = \$1/);
  assert.deepEqual(w[1][1].slice(1), [0, 2097152, 'k']);
});

test('speed is what was sent lately, not since the start', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  metrics.reset();
  metrics.trackStreamStart('s', { channel: 'News' });
  for (let i = 0; i < 60; i += 1) { t.mock.timers.tick(1000); metrics.trackBandwidth('s', i < 30 ? 5e6 : 1e6); } // 40 Mbps, then 8
  assert.equal(metrics.getSnapshot().streams.list[0].mbps, 8);
  assert.equal(metrics.getSnapshot().bandwidth.current.uploadMbps, '8.00');
  assert.ok(metrics.bandwidthStats.streamBandwidth.get('s').marks.length < 14, 'only the last seconds are kept');
  t.mock.timers.tick(11e3);
  assert.equal(metrics.getSnapshot().streams.list[0].mbps, 0, 'quiet');
  metrics.reset();
});

test('a movie or a phone stream is many requests but one thing being watched', async () => {
  const { countResponse } = require('../services/metrics/countResponse');
  metrics.reset();
  await flushed();
  const sent = [];
  const response = () => { const res = { write: (c) => sent.push(c) }; countResponse(res, 'm', { channel: 'Heat', sourceId: 3, type: 'movie' }, 120); return res; };
  response();
  assert.equal(metrics.getSnapshot().streams.active, 0, 'nothing sent yet: an error page is not watching');
  response().write(Buffer.alloc(1000)); response().write(Buffer.alloc(500));
  const [row] = metrics.getSnapshot().streams.list;
  assert.deepEqual([metrics.getSnapshot().streams.active, row.channel, row.bytesTransferred, sent.length], [1, 'Heat', 1500, 2]);
  await new Promise((r) => { setTimeout(r, 400); });
  assert.equal(metrics.getSnapshot().streams.active, 0);
  assert.equal((await flushed()).length, 2, 'one start, one end');
});

test('requests, sessions and page views', async () => {
  metrics.reset();
  metrics.trackRequest('/a'); metrics.trackRequest('/a', false); metrics.updateSSECount(4);
  const { requests, connections } = metrics.getSnapshot();
  assert.deepEqual(requests, { total: 2, successful: 1, errors: 1, errorRate: '50.00', perMinute: 2, byEndpoint: [{ endpoint: '/a', total: 2, errors: 1, errorRate: '50.00' }] });
  assert.equal(connections.sse, 4);

  await metrics.flushWriteQueue();
  metrics.trackSession('s1', 7, 'ann', '/guide', 'ip', 'ua');
  metrics.trackSession('s1', 7, 'ann', '/wall', 'ip', 'ua');
  metrics.trackPageView('s1', 7, '/wall');
  assert.deepEqual(metrics.getActiveSessions().map((s) => [s.session_id, s.current_page]).sort(), [['old', undefined], ['s1', '/wall']]);
  const w = await flushed();
  assert.deepEqual(w.map(([s]) => s.split(' ').slice(0, 3).join(' ')),
    ['INSERT INTO metrics_sessions', 'UPDATE metrics_sessions SET', 'INSERT INTO metrics_page_views', 'UPDATE metrics_page_views SET']);
  metrics.sessionCache.get('s1').last_seen = now - 6 * 60 * 1000;
  metrics.markInactiveSessions();
  assert.equal(metrics.sessionCache.get('s1').is_active, false);
  metrics.cleanupSessionCache();
  assert.equal(metrics.sessionCache.has('s1'), false);
});

test('sampling keeps 120 points and writes three rows', async () => {
  await metrics.flushWriteQueue();
  await metrics.sampleAndPersistMetrics();
  const w = await flushed();
  assert.deepEqual(w.map(([s]) => s.split(' ')[2]), ['metrics_bandwidth', 'metrics_requests', 'metrics_system']);
  for (let i = 0; i < 130; i += 1) metrics.addToTimeSeries('streams', { timestamp: Date.now(), count: i });
  assert.equal(metrics.getTimeSeries('streams').length, 120);
  assert.equal(metrics.getTimeSeries('memory').length, 1);
  assert.deepEqual(metrics.getTimeSeries('nope'), []);
});

test('the write queue: one transaction, full at 100, a failure drops the batch and unlocks', async () => {
  await metrics.flushWriteQueue();
  failNext = true;
  metrics.queueWrite('X');
  await metrics.flushWriteQueue();
  assert.deepEqual([metrics.writeQueue.length, metrics.isProcessingQueue], [0, false]);
  written.length = 0;
  for (let i = 0; i < 100; i += 1) metrics.queueWrite('Y', [i]);
  await new Promise((r) => { setImmediate(r); });
  assert.equal(written.length, 100);
  metrics.queueWrite('Z');
  await metrics.shutdown();
  assert.deepEqual(written.at(-1), ['Z', []]);
});

test('old rows are cleaned up, uptime is readable', async () => {
  db.queries.length = 0;
  await metrics.cleanupOldMetrics();
  assert.deepEqual(db.queries.map(([s]) => s.split(' ')[2]), ['metrics_bandwidth', 'metrics_requests', 'metrics_system', 'metrics_streams']);
  assert.equal(metrics.formatUptime(90061000), '1d 1h 1m 1s');
});
