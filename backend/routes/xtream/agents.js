const http = require('http');
const https = require('https');
const logger = require('../../config/logger');

// Connection pooling agents for efficient HTTP/HTTPS requests
// This prevents opening too many concurrent connections and reuses existing ones
const httpAgent = new http.Agent({
  keepAlive: true,           // Reuse connections
  maxSockets: 10,            // Max 10 concurrent connections per host
  maxFreeSockets: 5,         // Keep 5 idle connections ready for reuse
  timeout: 60000,            // 60 second timeout
  keepAliveMsecs: 30000      // Send keep-alive packets every 30s
});

const httpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 10,
  maxFreeSockets: 5,
  timeout: 60000,
  keepAliveMsecs: 30000
});

logger.debug('[XTREAM] HTTP/HTTPS connection pooling enabled (maxSockets: 10, keepAlive: true)');

module.exports = { httpAgent, httpsAgent };
