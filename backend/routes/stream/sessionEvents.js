// GET /:sessionId: Server-Sent Events for a session
const logger = require('../../config/logger');
const { registerSSEClient, removeSSEClient, broadcastSSEUpdate } = require('../../utils/sseUtils');

// Middleware to set SSE headers and prevent connection timeout
function sseHeaders(req, res, next) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // Prevent Nginx buffering
  res.flushHeaders();
  
  // Set up a heartbeat to prevent connection timeout
  const heartbeatInterval = setInterval(() => {
    if (!res.finished) {
      try {
        res.write(`:heartbeat ${new Date().toISOString()}\n\n`);
        // Don't use res.flush() here to avoid potential errors
      } catch (error) {
        logger.error(`Error sending heartbeat: ${error.message}`);
        clearInterval(heartbeatInterval);
      }
    } else {
      clearInterval(heartbeatInterval);
    }
  }, 30000); // Every 30 seconds
  
  // Cleanup function to ensure interval is cleared (runs only once)
  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    clearInterval(heartbeatInterval);
    const sessionId = req.params.sessionId || null;
    if (sessionId && sessionId !== 'null' && sessionId !== 'undefined') {
      removeSSEClient(sessionId, res);
    }
  };

  // Clean up on client disconnect - multiple event handlers for safety
  req.on('close', cleanup);
  req.on('error', cleanup);
  res.on('error', cleanup);
  res.on('finish', cleanup);

  next();
}

/**
 * GET /api/stream-updates/:sessionId
 * Establishes an SSE connection for real-time updates
 */
function openSessionEvents(req, res) {
  const { sessionId } = req.params;
  
  // Validate session ID
  if (!sessionId || sessionId === 'null' || sessionId === 'undefined') {
    logger.error('Invalid session ID provided for SSE connection', { sessionId });
    return res.status(400).json({ error: 'Invalid session ID' });
  }
  
  try {
    // Log the connection
    logger.info(`New SSE connection established for session: ${sessionId}`);
    
    // Register the client
    registerSSEClient(sessionId, res);
    
    // Send initial connection event
    broadcastSSEUpdate({
      type: 'connection',
      message: 'SSE connection established',
      sessionId
    }, sessionId);
    
  } catch (error) {
    logger.error(`Error establishing SSE connection: ${error.message}`, { 
      sessionId, 
      error: error.message 
    });
    res.status(500).end();
  }
}

module.exports = { sseHeaders, openSessionEvents };
