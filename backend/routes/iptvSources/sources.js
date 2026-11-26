/**
 * /api/iptv source management: list, activate, priority, nickname,
 * credentials, reorder, delete. Mounted by routes/iptvSources.js (which
 * applies authMiddleware first). Moved out unchanged.
 */
const express = require('express');
const router = express.Router();
const iptvDatabaseService = require('../../services/iptvDatabase');
const { requireAuth } = require('../../middleware/authMiddleware');
const logger = require('../../config/logger');
const tmdbEnrichmentService = require('../../services/tmdbEnrichmentService');

/**
 * GET /api/iptv/sources
 * Get all IPTV sources for the authenticated user
 */
router.get('/sources', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const sources = await iptvDatabaseService.getUserIPTVSources(userId);

        res.json({
            success: true,
            sources,
            count: sources.length
        });
    } catch (error) {
        logger.error(`Error getting user IPTV sources: ${error.message}`);
        res.status(500).json({
            success: false,
            error: 'Failed to retrieve IPTV sources'
        });
    }
});

/**
 * POST /api/iptv/sources/:sourceId/activate
 * Toggle source active state
 */
router.post('/sources/:sourceId/activate', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const sourceId = parseInt(req.params.sourceId);
        const { isActive } = req.body;

        if (typeof isActive !== 'boolean') {
            return res.status(400).json({
                success: false,
                error: 'isActive must be a boolean'
            });
        }

        await iptvDatabaseService.toggleSourceActive(userId, sourceId, isActive);

        res.json({
            success: true,
            message: `Source ${isActive ? 'activated' : 'deactivated'} successfully`
        });
    } catch (error) {
        logger.error(`Error toggling source active state: ${error.message}`);
        res.status(500).json({
            success: false,
            error: 'Failed to update source state'
        });
    }
});

/**
 * PUT /api/iptv/sources/:sourceId/priority
 * Update source priority
 */
router.put('/sources/:sourceId/priority', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const sourceId = parseInt(req.params.sourceId);
        const { priority } = req.body;

        if (typeof priority !== 'number' || priority < 1) {
            return res.status(400).json({
                success: false,
                error: 'Priority must be a positive number'
            });
        }

        await iptvDatabaseService.updateSourcePriority(userId, sourceId, priority);

        res.json({
            success: true,
            message: 'Source priority updated successfully'
        });
    } catch (error) {
        logger.error(`Error updating source priority: ${error.message}`);
        res.status(500).json({
            success: false,
            error: 'Failed to update source priority'
        });
    }
});

/**
 * PUT /api/iptv/sources/:sourceId/nickname
 * Update source nickname
 */
router.put('/sources/:sourceId/nickname', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const sourceId = parseInt(req.params.sourceId);
        const { nickname } = req.body;

        if (!nickname || typeof nickname !== 'string') {
            return res.status(400).json({
                success: false,
                error: 'Nickname must be a non-empty string'
            });
        }

        await iptvDatabaseService.updateSourceNickname(userId, sourceId, nickname.trim());

        res.json({
            success: true,
            message: 'Source nickname updated successfully'
        });
    } catch (error) {
        logger.error(`Error updating source nickname: ${error.message}`);
        res.status(500).json({
            success: false,
            error: 'Failed to update source nickname'
        });
    }
});

/**
 * PUT /api/iptv/sources/:sourceId/credentials
 * Update source credentials (URL, username, password)
 */
router.put('/sources/:sourceId/credentials', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const sourceId = parseInt(req.params.sourceId);
        const { url, username, password } = req.body;

        if (!url) {
            return res.status(400).json({
                success: false,
                error: 'URL is required'
            });
        }

        // Update credentials in database
        await iptvDatabaseService.updateSourceCredentials(userId, sourceId, {
            url,
            username,
            password
        });

        res.json({
            success: true,
            message: 'Source credentials updated successfully'
        });
    } catch (error) {
        logger.error(`Error updating source credentials: ${error.message}`);
        res.status(500).json({
            success: false,
            error: 'Failed to update source credentials'
        });
    }
});

/**
 * PUT /api/iptv/sources/reorder
 * Batch update priorities for multiple sources (for drag-and-drop reordering)
 */
router.put('/sources/reorder', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const { sources } = req.body;

        if (!Array.isArray(sources)) {
            return res.status(400).json({
                success: false,
                error: 'sources must be an array'
            });
        }

        // Validate all entries
        for (const source of sources) {
            if (!source.sourceId || typeof source.priority !== 'number') {
                return res.status(400).json({
                    success: false,
                    error: 'Each source must have sourceId and priority'
                });
            }
        }

        // Update all priorities
        for (const source of sources) {
            await iptvDatabaseService.updateSourcePriority(userId, source.sourceId, source.priority);
        }

        res.json({
            success: true,
            message: 'Source priorities updated successfully'
        });
    } catch (error) {
        logger.error(`Error reordering sources: ${error.message}`);
        res.status(500).json({
            success: false,
            error: 'Failed to reorder sources'
        });
    }
});

/**
 * DELETE /api/iptv/sources/:sourceId
 * Remove source from user's account
 */
router.delete('/sources/:sourceId', requireAuth, async (req, res) => {
    // Pause the TMDB enrichment worker for the duration of this
    // delete. The cascade from iptv_sources → movie_streams contends
    // for row-level locks that the enrichment worker's regex-based
    // UPDATE can hold for ~30 seconds. Pausing prevents NEW
    // enrichment work from starting; any in-flight UPDATE must still
    // run to completion, but at least the delete doesn't queue
    // behind a stream of additional 30-second UPDATEs. Restored in
    // the finally block so a thrown error doesn't leak a permanent
    // pause hold.
    const releaseEnrichmentPause = tmdbEnrichmentService.pause();
    try {
        const userId = req.user.id;
        const sourceId = parseInt(req.params.sourceId);

        logger.info(`User ${userId} deleting source ${sourceId}`);

        // Get source details before deleting to clean up cache
        // Use getUserIPTVSources to ensure user owns this source
        const userSources = await iptvDatabaseService.getUserIPTVSources(userId);
        const source = userSources.find(s => s.id === sourceId);

        if (source) {
            // Generate cache key based on source type (key contains
            // credentials, so never log it).
            let cacheKey;
            if (source.type === 'xtream' && source.url && source.username && source.password) {
                cacheKey = `${source.url}:${source.username}:${source.password}`.replace(/[\/\\:]/g, '_');
            } else if (source.type === 'stalker' && source.url && source.mac_address) {
                cacheKey = `${source.url}:${source.mac_address}`.replace(/[\/\\:]/g, '_');
            } else {
                logger.debug(`Could not generate cache key for source ${sourceId} (type: ${source.type})`);
            }

            // Delete cache file if cacheKey exists
            if (cacheKey) {
                const path = require('path');
                const fs = require('fs');
                const cacheDir = path.join(process.cwd(), 'cache');
                const cacheFile = path.join(cacheDir, `${cacheKey}_channels.json`);

                if (fs.existsSync(cacheFile)) {
                    try {
                        fs.unlinkSync(cacheFile);
                        logger.debug(`Deleted cache file for source ${sourceId}`);
                    } catch (cacheError) {
                        logger.warn(`Failed to delete cache file for source ${sourceId}: ${cacheError.message}`);
                    }
                }
            }
        } else {
            logger.warn(`Source ${sourceId} not found in database`);
        }

        await iptvDatabaseService.deleteSource(sourceId, userId);
        logger.info(`Deleted source ${sourceId} for user ${userId}`);

        res.json({
            success: true,
            message: 'Source removed from your account successfully'
        });
    } catch (error) {
        logger.error(`Error deleting user source: ${error.message}`);
        res.status(500).json({
            success: false,
            error: 'Failed to remove source'
        });
    } finally {
        releaseEnrichmentPause();
    }
});

module.exports = router;
