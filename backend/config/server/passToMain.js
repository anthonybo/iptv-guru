const http = require('http');
const logger = require('../logger');

const HOST = '127.0.0.1';
const RETRY_MS = 250;
const WAIT_MS = Number(process.env.MAIN_SERVER_WAIT_MS) || 20000;

/**
 * Hands a request to the main server as it came, and its answer back as it comes.
 *
 * The main server restarts on every code change. While it is down nothing was sent yet, so
 * the request simply waits for it (up to WAIT_MS) instead of failing.
 */
module.exports = function passToMain(port) {
  return (req, res) => {
    const started = Date.now();
    const from = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    const seen = req.headers['x-forwarded-for'];
    const headers = { ...req.headers, 'x-forwarded-for': seen ? `${seen}, ${from}` : from };
    let up = null;
    let retry = null;

    const fail = (message) => {
      if (res.headersSent) return res.destroy();
      logger.warn(`[streams] main server did not answer ${req.method} ${req.path || ''}: ${message}`);
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.end(JSON.stringify({ error: 'The server is restarting. Try again in a moment.' }));
    };

    const attempt = () => {
      retry = null;
      let connected = false;
      // A new connection each time: a kept one could be closed by the other side just as it is
      // used, and that request would be lost.
      up = http.request({ host: HOST, port, method: req.method, path: req.originalUrl || req.url, headers, agent: false });
      up.on('socket', (s) => s.once('connect', () => { connected = true; req.pipe(up); }));
      up.on('response', (r) => {
        // One by one, not as a list to writeHead: a stream request that main has to answer has been
        // through this process's middleware, and writeHead throws when headers are set already.
        // Main's answer has all of those too. rawHeaders keeps repeated ones (Set-Cookie).
        res.getHeaderNames().forEach((name) => res.removeHeader(name));
        for (let i = 0; i < r.rawHeaders.length; i += 2) res.appendHeader(r.rawHeaders[i], r.rawHeaders[i + 1]);
        res.writeHead(r.statusCode, r.statusMessage);
        res.flushHeaders(); // event streams send their headers long before their first event
        r.pipe(res);
        // Cut short there: cut short here, so the browser notices.
        r.on('close', () => { if (!r.complete) res.destroy(); });
      });
      up.on('error', (e) => {
        if (res.destroyed) return;
        if (!connected && Date.now() - started < WAIT_MS) retry = setTimeout(attempt, RETRY_MS);
        else fail(e.message);
      });
    };
    // The browser left: stop the work there too.
    res.on('close', () => { clearTimeout(retry); if (!res.writableFinished) up?.destroy(); });
    attempt();
  };
};
