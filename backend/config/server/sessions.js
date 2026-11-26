// Session-system bridging (sessionStorage <-> app.locals.sessions) and the
// SSE endpoints: /api/stream-updates CORS, sseService routes, /api/events/:sessionId.
const logger = require('../logger');
const { eventBus } = require('../../utils/eventBus');
const sessionStorage = require('../../utils/session');

module.exports = function setupSessionsAndSse(app) {
  // Set up event listener for SSE updates - Keep this but modify it
  eventBus.on('sse:update', ({ sessionId, data }) => {
    // Use the sseService instead of the old mechanism
    if (app && app.locals && app.locals.sessions && app.locals.sessions[sessionId]) {
      const sseService = require('../../services/sseService');
      sseService.broadcastToSession(app, sessionId, data.type, data);
    } else {
      // Fallback to the old method if needed
      const { broadcastSSEUpdate } = require('../../utils/sseUtils');
      broadcastSSEUpdate(data, sessionId);
    }
  });

  // Integrate the sessionStorage into app.locals.sessions for compatibility
  // Add this code to ensure compatibility between the two session systems
  const sessions = sessionStorage.getAllSessions();

  // Initialize app.locals.sessions and copy existing sessions from sessionStorage
  app.locals.sessions = app.locals.sessions || {};
  let migratedSessionCount = 0;
  Object.keys(sessions).forEach(sessionId => {
    const session = sessions[sessionId];
    if (!app.locals.sessions[sessionId]) {
      app.locals.sessions[sessionId] = {
        id: sessionId,
        created: new Date(),
        lastAccessed: new Date(),
        clients: [],
        channels: session.channels || [],
        categories: session.categories || []
      };
      migratedSessionCount++;
    }
  });
  if (migratedSessionCount > 0) {
    logger.info(`Migrated ${migratedSessionCount} session(s) from sessionStorage`);
  }

  // Add this code right before setting up the sseService routes
  // Special CORS handling for SSE connections
  app.use('/api/stream-updates/:sessionId', (req, res, next) => {
    // Set CORS headers specifically for SSE
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  
    // Handle preflight requests
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
  
    logger.debug(`SSE request from origin: ${req.headers.origin}`);
    next();
  });

  // Setup SSE route before other route handlers
  const sseService = require('../../services/sseService');
  sseService.setupSseRoutes(app);

  // After setting up the sseService, add this code to sync session systems
  // This will ensure both session mechanisms work together

  // Add a function to periodically sync sessions between systems
  async function syncSessionSystems() {
    try {
      // First, migrate from sessionStorage to app.locals.sessions
      const sessions = await sessionStorage.getAllSessions() || {};
      Object.keys(sessions).forEach(sessionId => {
        const session = sessions[sessionId];
        if (!app.locals.sessions[sessionId]) {
          app.locals.sessions[sessionId] = {
            id: sessionId,
            created: session.createdAt || new Date(),
            lastAccessed: session.lastAccessed || new Date(),
            clients: [],
            channels: session.channels || [],
            categories: session.categories || []
          };
          logger.debug(`Migrated session from sessionStorage to app.locals: ${sessionId}`);
        }
      });

      // Then, migrate from app.locals.sessions to sessionStorage
      for (const sessionId of Object.keys(app.locals.sessions)) {
        const session = app.locals.sessions[sessionId];
        if (!sessions[sessionId]) {
          try {
            await sessionStorage.createSession(sessionId, {
              channels: session.channels || [],
              categories: session.categories || []
            });
            logger.debug(`Migrated session from app.locals to sessionStorage: ${sessionId}`);
          } catch (err) {
            logger.error(`Failed to migrate session ${sessionId}: ${err.message}`);
          }
        }
      }

      logger.debug('Session synchronization complete');
    } catch (error) {
      logger.error(`Error synchronizing session systems: ${error.message}`);
    }
  }

  // Run sync immediately
  syncSessionSystems();

  // Set up periodic sync - reduced from 30s to 5 minutes for better performance
  setInterval(syncSessionSystems, 5 * 60 * 1000); // Sync every 5 minutes

  // Add the API events endpoint near the event bus listener for SSE
  // Set up the events endpoint for SSE
  app.get('/api/events/:sessionId', (req, res) => {
    const { sessionId } = req.params;
  
    // Validate session id
    if (!sessionId) {
      logger.error('SSE connection attempted without session ID');
      return res.status(400).send('Session ID is required');
    }
  
    logger.info(`SSE connection request for session ${sessionId}`);
  
    // Set up SSE connection headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // For NGINX proxy
  
    // Add explicit CORS headers
    const origin = req.headers.origin || '*';
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  
    // Send headers immediately
    res.flushHeaders();
  
    // Write initial comment to establish connection
    res.write(':ok\n\n');
  
    // Send a test event to confirm connection works
    const testData = {
      type: 'progress',
      message: 'Connected to server event stream',
      timestamp: new Date().toISOString(),
      percentage: 0
    };
    res.write(`data: ${JSON.stringify(testData)}\n\n`);
  
    // Store client for sending future updates
    if (!app.locals.sessions) {
      app.locals.sessions = {};
    }
  
    // Create session if it doesn't exist
    if (!app.locals.sessions[sessionId]) {
      app.locals.sessions[sessionId] = {
        id: sessionId,
        created: new Date(),
        lastAccessed: new Date(),
        clients: [],
        channels: [],
        categories: []
      };
      logger.info(`Created new session for SSE: ${sessionId}`);
    }
  
    // Add this client to the session
    const clientId = Date.now().toString(36) + Math.random().toString(36).substring(2);
    const client = {
      id: clientId,
      send: (type, data) => {
        if (!res.writableEnded) {
          try {
            logger.debug(`[SSE SEND] client ${clientId}: type=${type}, data.type=${data.type}`);
            res.write(`data: ${JSON.stringify(data)}\n\n`);
          } catch (error) {
            logger.error(`Error sending event to client ${clientId}: ${error.message}`);
          }
        } else {
          logger.debug(`[SSE SEND] Cannot send to client ${clientId} - connection ended`);
        }
      },
      res
    };
  
    app.locals.sessions[sessionId].clients.push(client);
    app.locals.sessions[sessionId].lastAccessed = new Date();
  
    logger.info(`Added client ${clientId} to session ${sessionId}`);
  
    // Set up a heartbeat to keep the connection alive
    const heartbeatInterval = setInterval(() => {
      if (!res.writableEnded) {
        res.write(':heartbeat\n\n');
      } else {
        clearInterval(heartbeatInterval);
      }
    }, 30000); // Every 30 seconds
  
    // Handle client disconnect
    req.on('close', () => {
      clearInterval(heartbeatInterval);
    
      // Remove client from session
      if (app.locals.sessions[sessionId]) {
        const { clients } = app.locals.sessions[sessionId];
        const clientIndex = clients.findIndex(c => c.id === clientId);
        if (clientIndex !== -1) {
          clients.splice(clientIndex, 1);
          logger.info(`Removed client ${clientId} from session ${sessionId}`);
        }
      }
    
      logger.info(`SSE connection closed for session ${sessionId}`);
    });
  });
};
