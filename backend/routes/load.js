/**
 * Load Route - handles loading channels and EPG data
 */
const { EXTERNAL_EPG_URLS, CACHE_DIR, CACHE_TTL } = require('../config/constants');
const express = require('express');
const router = express.Router();
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { eventBus } = require('../utils/eventBus');
const logger = require('../config/logger');
const { getCacheKey, createSession, getSession, updateSession } = require('../utils/storageUtils');
const { fetchURL } = require('../utils/fetchUtils');
const { parseM3U, loadXtreamM3U } = require('../services/m3uService');
const { loadXtreamEPG, loadAllExternalEPGs } = require('../services/epgService');
const {
    isCacheValid,
    readCache,
    writeCache,
    readEpgSourcesCache,
    getChannelsCachePath,
    getEpgSourcesCachePath
} = require('../services/cacheService');
const { finalizeProcessing } = require('../services/dataProcessingService');
const { toDbChannel } = require('../utils/channelRows');
const { broadcastSSEUpdate } = require('../utils/sseUtils'); // Import the broadcastSSEUpdate function
const { processWithDetailedUpdates } = require('../services/detailedProgressService');
const iptvDatabaseService = require('../services/iptvDatabase');
const { optionalAuth } = require('../middleware/authMiddleware');

// Set up upload middleware
const upload = multer({ dest: 'uploads/' });

/**
 * POST /api/load
 * Loads channels and EPG data from various sources
 * With completely rewritten cache/reload logic
 */
router.post('/', optionalAuth, upload.single('m3uFile'), async (req, res) => {
    // Extract parameters from request
    // Extract and trim all parameters to avoid whitespace issues
    const {
        sessionId,
        m3uUrl: rawM3uUrl,
        epgUrl: rawEpgUrl,
        xtreamUsername: rawXtreamUsername,
        xtreamPassword: rawXtreamPassword,
        xtreamServer: rawXtreamServer,
        portalUrl: rawPortalUrl,
        macAddress: rawMacAddress,
        forceUpdate = false
    } = req.body;

    // Trim all string parameters
    const m3uUrl = rawM3uUrl ? rawM3uUrl.trim() : rawM3uUrl;
    const epgUrl = rawEpgUrl ? rawEpgUrl.trim() : rawEpgUrl;
    const xtreamUsername = rawXtreamUsername ? rawXtreamUsername.trim() : rawXtreamUsername;
    const xtreamPassword = rawXtreamPassword ? rawXtreamPassword.trim() : rawXtreamPassword;
    const xtreamServer = rawXtreamServer ? rawXtreamServer.trim() : rawXtreamServer;
    const portalUrl = rawPortalUrl ? rawPortalUrl.trim() : rawPortalUrl;
    const macAddress = rawMacAddress ? rawMacAddress.trim() : rawMacAddress;
    const m3uFile = req.file; // Access uploaded file from multer

    // Log what was received for debugging
    logger.debug(`Received load request:`, {
        hasSessionId: !!sessionId,
        hasM3uFile: !!m3uFile,
        hasM3uUrl: !!m3uUrl,
        hasEpgUrl: !!epgUrl,
        hasXtreamCreds: !!(xtreamUsername && xtreamPassword && xtreamServer),
        hasStalkerCreds: !!(portalUrl && macAddress)
    });

    if (!sessionId) {
        logger.error('No session ID provided in load request');
        return res.status(400).json({
            success: false,
            error: 'No session ID provided'
        });
    }

    // Check authentication status
    const userId = req.user?.id;
    if (userId) {
        logger.info(`Starting load process for session ${sessionId} with authenticated user ${userId}`);
    } else {
        logger.info(`Starting load process for session ${sessionId} without authentication`);
    }

    // Send an immediate response to the client
    res.status(200).json({
        success: true,
        message: 'Load process started',
        sessionId
    });

    // Start a progress update right away
    broadcastSSEUpdate({
        type: 'progress',
        stage: 'starting',
        progress: 5,
        message: 'Starting data loading process...',
        sessionId
    }, sessionId);

    // Continue processing in the background
    try {
        // Use the detailed progress service to handle the loading process
        processWithDetailedUpdates(sessionId, {
            m3uFile, // Pass the file object from multer
            m3uUrl,
            epgUrl,
            xtreamUsername,
            xtreamPassword,
            xtreamServer,
            portalUrl,
            macAddress,
            forceUpdate,
            userId // Pass authenticated user ID if available
        });
        
        logger.info(`Background processing started for session ${sessionId}`);
    } catch (error) {
        logger.error(`Error starting background processing for session ${sessionId}:`, { error: error.message });
        
        // Send an error update through SSE
        broadcastSSEUpdate({
            type: 'error',
            message: `Failed to start processing: ${error.message}`,
            sessionId
        }, sessionId);
    }
});

/**
 * Get channels for a specific session
 */
router.get('/channels/:sessionId', (req, res) => {
  const { sessionId } = req.params;
  
  if (!sessionId || sessionId === 'null' || sessionId === 'undefined') {
    logger.error('Invalid session ID provided for channels request', { sessionId });
    return res.status(400).json({ error: 'Invalid session ID', details: 'A valid session ID is required' });
  }

  const session = getSession(sessionId);
  if (!session) {
    logger.error('Session not found for channels request', { sessionId });
    return res.status(404).json({ error: 'Session not found', details: 'The requested session does not exist' });
  }

  // ...existing code...
});

module.exports = router;
