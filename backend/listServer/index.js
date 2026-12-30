/**
 * The channel lists on a small computer that is always on, such as a Raspberry Pi. TVs sign in here as on
 * the main app, and it needs that one only for new lists and accounts: it downloads the listings, keeps
 * checking which feeds play, and sends each TV straight to one that does.
 *
 *   LIST_DATA=<folder with lists.json> LIST_PORT=8090 node list-server.js
 */
const express = require('express');
const xtreamRouter = require('../routes/xtream/router');
const { store } = require('./store');
const { health: healthOf } = require('./health');
const { refresh, sites, unread, programsFor } = require('./guide');
const player = require('./play');

const HOUR = 3600e3;
const QUIET = 60e3;
const log = { info: (m) => console.log(m), warn: (m) => console.warn(m), error: (m) => console.error(m) };

function create(data) {
  const health = healthOf(data);
  const app = express();
  app.disable('x-powered-by');
  // For the app that installed it, asking on this computer (deploy/list-server.sh). Counts only.
  app.get('/status', (req, res) => {
    if (!/^(::1|(::ffff:)?127\.)/.test(req.socket.remoteAddress)) return res.status(404).send('Not here');
    const channels = data.channels();
    return res.json({
      since: Date.now() - Math.round(process.uptime() * 1000), memory: process.memoryUsage().rss, lists: data.lists.length,
      channels: channels.length, ready: channels.filter((c) => health.working(c)).length, guideAt: data.guide.at || null, made: data.made
    });
  });
  app.use(xtreamRouter({
    log,
    byLogin: async (username, password) => {
      const list = data.lists.find((l) => l.logins.some((o) => o.username === username && o.password === password));
      return list ? { ...list, username, password } : null;
    },
    ofList: async (list) => list.channels,
    programsFor: programsFor(data),
    live: player({ data, health, log })
  }));
  app.use((_req, res) => res.status(404).send('Not here'));
  return { app, health };
}

/** Which guides are due: all of them when old, or only those of a channel they were never read for. Null = none. */
function guideDue(data, now = Date.now()) {
  // Several channels are often added in a row, and a guide can take minutes to download: wait for the last.
  const added = now - data.sentAt() > QUIET ? unread(data) : [];
  if (added.length) return added;
  if (!data.lists.length || now - (data.guide.triedAt || 0) < HOUR) return null;
  return now - (data.guide.at || 0) > 8 * HOUR ? sites(data) : null;
}

function keepFresh(data, health) {
  let sent = data.sentAt();
  data.took();
  let reading = false; let checking = false; let checkedAt = 0;
  const work = async () => {
    const at = data.sentAt();
    if (at !== sent) {
      sent = at;
      if (data.reload()) { data.took(); log.info(`new lists: ${data.lists.length}, ${data.channels().length} channels`); checkedAt = 0; }
    }
    const due = !reading && guideDue(data);
    if (due) {
      reading = true;
      refresh(data, { log, only: due }).catch((e) => log.error(`guide: ${e.message}`)).finally(() => { reading = false; });
    }
    if (!checking && Date.now() - checkedAt > HOUR / 2) {
      checking = true; checkedAt = Date.now();
      health.round().then(({ tried, good }) => {
        health.save();
        const channels = data.channels();
        if (tried) log.info(`tried ${tried} feeds, ${good} play; ${channels.filter((c) => health.working(c)).length} of ${channels.length} channels have one`);
      }).catch((e) => log.error(`check: ${e.message}`)).finally(() => { checking = false; });
    }
  };
  work();
  return setInterval(work, 1e3);
}

if (require.main === module) {
  const data = store(process.env.LIST_DATA || '.');
  const { app, health } = create(data);
  const port = Number(process.env.LIST_PORT) || 8090;
  app.listen(port, () => log.info(`lists on port ${port}: ${data.lists.length}, ${data.channels().length} channels`));
  keepFresh(data, health);
  const end = () => { health.save(); process.exit(0); };
  process.on('SIGTERM', end); process.on('SIGINT', end);
}

module.exports = { create, guideDue };
