/**
 * Main server entry point for IPTV Guru
 */
// Load environment variables from .env file FIRST
require('dotenv').config();

require('./readChunkedCache');

const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const logger = require('./config/logger'); // Import logger first
const { CACHE_DIR } = require('./config/constants');
const { storage } = require('./utils/storageUtils'); // Import storage utils
const { setupPeriodicCleanup } = require('./utils/cacheCleanup');
const { eventBus } = require('./utils/eventBus');
const { sendSSEUpdate, registerSSEClient, removeSSEClient } = require('./utils/sseUtils');
const v8 = require('v8');
const http = require('http');
const bodyParser = require('body-parser');
const morgan = require('morgan');
const { ensureCacheDirectory, scheduleCacheCleanup } = require('./services/cacheService');
const { initializeSession } = require('./utils/storageUtils');
const epgService = require('./services/epgService');
const epgParser = require('./services/epgParserService');

// Import EPG Finder to locate any EPG data in memory
const epgFinder = require('./utils/epgFinder');

// Boot sequence. The modules in config/server/ hold what used to be inline
// here; they are required/called in the original order, which matters
// (Express mount order, and startup side effects).
require('./config/server/bootstrap');

// Create Express app
const app = express();

// Store app in global for access from services
global.app = app;

require('./config/server/middleware')(app);
require('./config/server/routes')(app);
require('./config/server/sessions')(app);
require('./config/server/memoryMonitor');
const { dbReady } = require('./config/server/dbReady');

// Start server
const PORT = process.env.PORT || 5001;
app.listen(PORT, () => logger.info(`Backend running on http://localhost:${PORT}`));

require('./config/server/warmupJobs');
require('./config/server/processHandlers');
require('./config/server/epgDataAccess');
require('./config/server/dbInit');
require('./config/server/scheduledJobs');
require('./config/server/frontendStatic')(app);

module.exports = app;
