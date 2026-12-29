/**
 * The streams process: the address every player, computer and TV uses (PORT, 5001).
 *
 * It plays video and passes every other request to the main server (API_PORT, reachable from
 * this machine only). It is not restarted by code changes, so neither a restart of the main
 * server nor heavy work there interrupts what someone is watching.
 *
 *   npm start                                  streams + main server + background jobs
 *   npm run restart:streams --prefix backend   after changing streaming code
 *
 * server.js alone still does all of it in one process (npm run dev).
 */
require('dotenv').config();
const express = require('express');
const logger = require('./config/logger');
const metricsService = require('./services/metricsService');
const passToMain = require('./config/server/passToMain');
const { isStreamPath } = require('./config/server/streamPaths');

metricsService.recordsSystem = false; // the main server records it, with what plays here
require('./utils/exitWithParent')();

const PORT = Number(process.env.PORT) || 5001;
const API_PORT = Number(process.env.API_PORT) || 5002;

const app = express();
const toMain = passToMain(API_PORT);
app.locals.mainServer = toMain; // for a channel only the main server's memory knows

// What is playing, for the main server's metrics page. From this machine only, and only with
// a header that a web page cannot send across sites.
app.all('/internal/metrics', (req, res) => {
  const from = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (!['127.0.0.1', '::1'].includes(from) || !req.headers['x-internal']) return res.status(404).end();
  if (req.method === 'DELETE') metricsService.reset();
  res.json(metricsService.exportStreams());
});

// Before any middleware, so bodies pass through unread.
app.use((req, res, next) => (isStreamPath(req.path) && req.method !== 'OPTIONS' ? next() : toMain(req, res)));

require('./config/server/middleware')(app);
app.use('/api/stream/hls', require('./routes/streamHls'));
app.use('/api/stream', require('./routes/stream'));
app.use('/stream', require('./routes/stream'));
app.use('/api/vod-stream', require('./routes/vodStream'));
app.use('/api/xtream', require('./routes/xtream'));
app.use(require('./routes/xtream'));

require('./config/server/processHandlers');
app.listen(PORT, () => logger.info(`[streams] on http://localhost:${PORT}, passing the rest to ${API_PORT}`));
