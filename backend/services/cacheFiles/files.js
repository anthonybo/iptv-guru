/** Single cache files: age checks, reading, format checks, removal. */
const fs = require('fs');
const path = require('path');
const logger = require('../../config/logger');

/**
 * Check if a cache file exists and is not expired
 * @param {string} cacheFilePath - Path to the cache file
 * @param {number} ttlHours - Time to live in hours (default 24)
 * @returns {boolean} - True if cache is valid, false otherwise
 */
function isCacheValid(cacheFilePath, ttlHours = 24) {
  try {
    if (!fs.existsSync(cacheFilePath)) {
      logger.debug(`Cache miss: File does not exist: ${cacheFilePath}`);
      return false;
    }

    const stats = fs.statSync(cacheFilePath);
    const fileAge = Date.now() - stats.mtimeMs;
    const ttlMs = ttlHours * 60 * 60 * 1000;
    const isValid = fileAge < ttlMs;
    
    if (isValid) {
      const remainingValidTime = ttlMs - fileAge;
      const remainingHours = Math.round(remainingValidTime / (60 * 60 * 1000) * 10) / 10;
      logger.debug(`Cache hit: ${cacheFilePath} (valid for ${remainingHours} more hours, TTL: ${ttlHours}h)`);
    } else {
      logger.debug(`Cache expired: ${cacheFilePath} (TTL: ${ttlHours}h, age: ${Math.round(fileAge / (60 * 60 * 1000) * 10) / 10}h)`);
    }
    
    return isValid;
  } catch (error) {
    logger.error(`Error checking cache validity: ${error.message}`);
    return false;
  }
}

/**
 * Reads data from cache file
 * 
 * @param {string} filePath - Path to the cache file
 * @returns {any} Parsed cache data
 */
function readCache(filePath) {
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (e) {
        logger.error(`Failed to read cache: ${e.message}`, { filePath });
        return null;
    }
}

/**
 * Sanitizes a string to be safe for use in filenames
 * 
 * @param {string} filename - Input string
 * @returns {string} Safe filename
 */
function sanitizeFilename(filename) {
    return filename.replace(/[^a-z0-9]/gi, '_').toLowerCase();
}

/**
 * Gets the number of hours remaining in the cache TTL
 * @param {string} cachePath - Path to cache file
 * @returns {number} Hours remaining in cache TTL
 */
function getCacheRemainingHours(cachePath) {
  // If file doesn't exist, cache is expired
  if (!fs.existsSync(cachePath)) {
    return 0;
  }

  try {
    // Try to read metadata from cache file
    const stats = fs.statSync(cachePath);
    const lastModified = stats.mtime;
    
    // Handle case where lastModified is missing or invalid
    if (!lastModified || isNaN(lastModified.getTime())) {
      logger.warn(`Invalid lastModified timestamp for ${cachePath}`);
      return 0; // Treat as expired
    }

    const now = new Date();
    const ageHours = (now - lastModified) / (1000 * 60 * 60);
    
    // Get TTL from constants with a fallback of 24 hours
    const { EPG_CACHE_TTL_HOURS = 24 } = require('../../config/constants');
    
    // Return remaining hours
    return Math.max(0, EPG_CACHE_TTL_HOURS - ageHours);
  } catch (error) {
    logger.warn(`Error checking cache TTL for ${cachePath}: ${error.message}`);
    return 0; // Treat as expired on error
  }
}

/**
 * Validates if the provided data has a valid EPG cache structure
 * @param {Object} data - The data to validate
 * @returns {boolean} - Whether the data has a valid structure
 */
function isValidCacheStructure(data) {
  if (!data) return false;
  
  // Accept various valid formats
  const hasChannelsArray = Array.isArray(data.channels);
  const hasXml2jsFormat = data.tv && Array.isArray(data.tv.channel);
  const isChannelsArray = Array.isArray(data) && data.length > 0 && data[0].id;
  
  return hasChannelsArray || hasXml2jsFormat || isChannelsArray;
}

/**
 * Reads and validates JSON data from a file
 * @param {string} filePath - Path to the JSON file to read
 * @returns {Object|null} - Parsed JSON data or null if invalid/not found
 */
function readJsonFromFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      logger.debug(`File not found: ${filePath}`);
      return null;
    }
    
    const content = fs.readFileSync(filePath, 'utf8');
    if (!content || content.trim() === '') {
      logger.debug(`Empty file: ${filePath}`);
      return null;
    }
    
    const data = JSON.parse(content);
    
    // Validate the cache structure
    if (!isValidCacheStructure(data)) {
      logger.warn(`Invalid EPG cache format in: ${filePath}`);
      return null;
    }
    
    return data;
  } catch (error) {
    logger.error(`Error reading JSON from ${filePath}: ${error.message}`);
    return null;
  }
}

module.exports = {
    isCacheValid,
    readCache,
    sanitizeFilename,
    getCacheRemainingHours,
    isValidCacheStructure,
    readJsonFromFile
};
