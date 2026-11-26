// Startup database init (EPG + IPTV Postgres services) and the empty-DB EPG
// parse fallback. Runs on require.
const path = require('path');
const fs = require('fs');
const logger = require('../logger');
const epgParser = require('../../services/epgParserService');
const { dbReady } = require('./dbReady');
const BACKEND_DIR = path.join(__dirname, '..', '..');

// Initialize database on startup
(async () => {
  try {
    await dbReady; // don't query while Postgres is still recovering
    // Initialize PostgreSQL EPG database service
    const epgDatabaseService = require('../../services/epgDatabaseService');
    const epgQueryService = require('../../services/epgQueryService');
    await epgDatabaseService.init();
    logger.info('EPG database initialized successfully (PostgreSQL)');

    // Get database stats
    const stats = await epgQueryService.getDatabaseStats();
    logger.info(`Database contains ${stats.channelCount} channels and ${stats.programCount} programs`);

    // Initialize IPTV database (Postgres)
    const iptvDb = require('../../services/iptvDatabase');
    await iptvDb.connect();
    logger.info(`IPTV database initialized successfully (${iptvDb.getDatabaseType()})`);
    
    // If database is empty and EPG sources exist, parse them
    if (stats.channelCount === 0) {
      logger.info('Database is empty, checking for EPG sources to parse');
      
      // Check settings for EPG URLs or check filesystem for local EPG files
      const settingsPath = path.join(BACKEND_DIR, 'data', 'settings.json');
      if (fs.existsSync(settingsPath)) {
        try {
          const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
          if (settings.epgUrls && settings.epgUrls.length > 0) {
            logger.info(`Found ${settings.epgUrls.length} EPG URLs in settings, starting parsing`);
            
            // Parse each EPG URL
            for (const url of settings.epgUrls) {
              logger.debug(`Parsing EPG from URL: ${url}`);
              epgParser.parseEpgFromUrl(url)
                .then(result => {
                  logger.info(`Parsed EPG from ${url}: ${result.channelCount} channels, ${result.programCount} programs in ${result.parseTimeSec}s`);
                })
                .catch(err => {
                  logger.error(`Error parsing EPG from ${url}: ${err.message}`);
                });
            }
          }
        } catch (error) {
          logger.error(`Error reading settings file: ${error.message}`);
        }
      }
      
      // Check for local EPG files in the data directory
      const epgDirectory = path.join(BACKEND_DIR, 'data', 'epg');
      if (fs.existsSync(epgDirectory)) {
        const files = fs.readdirSync(epgDirectory);
        const xmlFiles = files.filter(file => file.endsWith('.xml') || file.endsWith('.xml.gz'));
        
        if (xmlFiles.length > 0) {
          logger.info(`Found ${xmlFiles.length} local EPG files, starting parsing`);
          
          // Parse each EPG file
          for (const file of xmlFiles) {
            const filePath = path.join(epgDirectory, file);
            logger.debug(`Parsing EPG from file: ${filePath}`);
            epgParser.parseEpgFromFile(filePath)
              .then(result => {
                logger.info(`Parsed EPG from ${file}: ${result.channelCount} channels, ${result.programCount} programs in ${result.parseTimeSec}s`);
              })
              .catch(err => {
                logger.error(`Error parsing EPG from ${file}: ${err.message}`);
              });
          }
        }
      }
    }
  } catch (error) {
    logger.error(`Database initialization failed: ${error.message}`);
  }
})();
