const http = require('http');
const https = require('https');
const logger = require('../../config/logger');

// Connection pooling agents for efficient HTTP/HTTPS requests
// CRITICAL: Keep socket limits LOW to prevent network exhaustion
// Multi-view with 6 streams only needs 6-12 connections total
const httpAgent = new http.Agent({
  keepAlive: true,           // Reuse connections
  maxSockets: 15,            // Max 15 concurrent connections per host (reduced to prevent exhaustion)
  maxFreeSockets: 5,         // Keep 5 idle connections ready for reuse
  timeout: 20000,            // 20 second socket timeout (faster release of stuck sockets)
  keepAliveMsecs: 5000,      // Send keep-alive packets every 5s
  scheduling: 'fifo'         // First-in-first-out for fair socket allocation
});

const httpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 15,
  maxFreeSockets: 5,
  timeout: 20000,
  keepAliveMsecs: 5000,
  scheduling: 'fifo'
});

logger.info('HTTP/HTTPS connection pooling enabled (maxSockets: 15, keepAlive: true)');

module.exports = { httpAgent, httpsAgent };
