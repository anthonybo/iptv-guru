// routes/generate.js
/**
 * Generate Route - handles generating new XTREAM credentials
 */
const express = require('express');
const router = express.Router();
const logger = require('../config/logger');
const { authMiddleware } = require('../middleware/authMiddleware');
const { listCredentials, deleteCredential } = require('./generate/credentials');
const generate = require('./generate/create');
const updateAll = require('./generate/updateAll');

// Module loaded timestamp - this executes IMMEDIATELY when module is required
const MODULE_LOAD_TIME = new Date().toISOString();
logger.debug(`generate.js module loaded at ${MODULE_LOAD_TIME}`);

// Apply auth middleware to all routes
router.use(authMiddleware);

router.get('/', listCredentials);
router.delete('/:credentialId', deleteCredential);
router.post('/', generate);
router.post('/update-all', updateAll);

module.exports = router;
