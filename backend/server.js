/**
 * Main server entry point for IPTV Guru
 */
// Load environment variables from .env file FIRST
require('dotenv').config();

const express = require('express');
const logger = require('./config/logger'); // Import logger first

// Boot sequence. The modules in config/server/ hold what used to be inline
// here; they are required/called in the original order, which matters
// (Express mount order, and startup side effects).
require('./config/server/bootstrap');

// Create Express app
const app = express();

// Behind streamServer.js (npm start): it has the public port and passes requests on, so this one
// listens on API_PORT, for this machine only. Alone (npm run dev) it has the public port itself.
const PUBLIC_PORT = process.env.PORT || 5001;
const API_PORT = process.env.API_PORT;
if (API_PORT) {
  app.set('trust proxy', 'loopback'); // the caller's address comes from streamServer.js
  require('./services/metricsService').streamsUrl = `http://127.0.0.1:${PUBLIC_PORT}`;
  require('./services/processEvents').listen();
}

// Store app in global for access from services
global.app = app;

require('./config/server/middleware')(app);
require('./config/server/routes')(app);
require('./config/server/sessions')(app);
require('./config/server/memoryMonitor');
const { dbReady } = require('./config/server/dbReady');

// Start server
const listening = () => logger.info(`Backend running on http://localhost:${API_PORT || PUBLIC_PORT}`);
if (API_PORT) app.listen(API_PORT, '127.0.0.1', listening);
else app.listen(PUBLIC_PORT, listening);

require('./config/server/warmupJobs');
require('./config/server/processHandlers');
require('./config/server/dbInit');
require('./config/server/scheduledJobs');
require('./config/server/frontendStatic')(app);

module.exports = app;
