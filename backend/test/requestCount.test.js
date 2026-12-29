// The dashboard's request count: an answer counts once, however it was sent.
process.env.LOG_LEVEL = 'error';
const { test } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const H = require('./helpers/streamHarness');

test('each answer is counted once', async (t) => {
  const seen = [];
  H.stub('services/metricsService', { trackRequest: (path, ok) => seen.push([path, ok]) });
  const app = express();
  require('../config/server/countRequests')(app);
  app.get('/json', (req, res) => res.json({ a: 1 }));
  app.get('/text', (req, res) => res.send('x'));
  app.get('/end', (req, res) => res.status(204).end());
  app.get('/bad/:id', (req, res) => res.status(404).json({ error: 'no' }));
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  t.after(() => server.close());
  for (const p of ['json', 'text', 'end', 'bad/7']) await (await fetch(`http://127.0.0.1:${server.address().port}/${p}`)).text();
  assert.deepEqual(seen, [['/json', true], ['/text', true], ['/end', true], ['/bad/:id', false]]);
});
