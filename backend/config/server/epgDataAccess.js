// Legacy global EPG-data discovery (global.makeEpgDataAccessible + epgFinder),
// run once at startup. Runs on require.
const logger = require('../logger');
const epgService = require('../../services/epgService');
const epgFinder = require('../../utils/epgFinder');

// Share EPG data globally
global.makeEpgDataAccessible = () => {
  const startTime = Date.now();
  logger.info('Setting up global EPG data access');
  
  // Function to recursively search for EPG data
  const findEpgData = (obj, path = 'global') => {
    if (!obj || typeof obj !== 'object') return null;
    
    // Check if this object directly has channels
    if (obj.channels && Array.isArray(obj.channels) && obj.channels.length > 0) {
      logger.debug(`Found EPG channels at ${path}: ${obj.channels.length} channels`);
      return { type: 'direct', source: obj, path };
    }
    
    // Check if this is a container of sources
    let bestSource = null;
    let maxChannels = 0;
    
    // Skip checking some known complex objects that can cause issues
    if (path.includes('socket') || path.includes('require.cache')) {
      return null;
    }
    
    // If this is an object with properties, check each property
    if (typeof obj === 'object' && !Array.isArray(obj)) {
      let sourceCount = 0;
      let totalChannels = 0;
      
      for (const key in obj) {
        try {
          const val = obj[key];
          
          // Skip functions and null values
          if (typeof val === 'function' || val === null) continue;
          
          // Check if this is an EPG source with channels
          if (val && typeof val === 'object' && val.channels && Array.isArray(val.channels)) {
            sourceCount++;
            totalChannels += val.channels.length;
            
            // Keep track of the largest source
            if (val.channels.length > maxChannels) {
              maxChannels = val.channels.length;
              bestSource = { type: 'source', source: val, path: `${path}.${key}` };
            }
          }
        } catch (e) {
          // Ignore errors in accessing properties
        }
      }
      
      // If we found multiple sources, this might be a sources container
      if (sourceCount > 1) {
        logger.debug(`Found potential EPG sources container at ${path}: ${sourceCount} sources with ${totalChannels} channels`);
        return { type: 'container', source: obj, path, sourceCount, totalChannels };
      }
    }
    
    return bestSource;
  };
  
  // Start by checking common locations
  const epgSourcesLocations = [
    global._loadedEpgSources,
    global.epgSources,
    global._epgCache
  ];
  
  // Try direct known locations first
  for (const location of epgSourcesLocations) {
    if (location) {
      const result = findEpgData(location);
      if (result) {
        logger.info(`Found EPG data in known location: ${result.path}`);
        global._directEpgAccess = result.source;
        
        // If this is the epgService export
        if (epgService && !epgService._directSourceAccess) {
          epgService._directSourceAccess = result.source;
        }
        
        return result.source;
      }
    }
  }
  
  // If not found, scan the entire global object
  for (const key in global) {
    try {
      if (Date.now() - startTime > 5000) {
        logger.warn('EPG data search timeout after 5000ms');
        break;
      }
      
      const result = findEpgData(global[key], `global.${key}`);
      if (result) {
        logger.info(`Found EPG data in global.${key}`);
        global._directEpgAccess = result.source;
        
        // If we found a container of sources
        if (result.type === 'container') {
          global._epgSourcesContainer = result.source;
          
          // Store in epgService for access
          if (epgService) {
            epgService._directSourceAccess = result.source;
          }
        }
        
        return result.source;
      }
    } catch (e) {
      // Ignore errors in accessing global properties
    }
  }
  
  // Force create a centralized place to store EPG data
  if (!global._centralEpgData) {
    global._centralEpgData = {
      sources: {},
      addSource: function(url, source) {
        this.sources[url] = source;
        logger.debug(`Added EPG source to central store: ${url}`);
      }
    };
  }
  
  logger.info('EPG data scan complete, results stored for direct access');
  return null;
};

// DISABLED: These EPG scanners were causing 400%+ CPU usage by scanning the entire global object every minute
// Run the data accessibility setup ONCE on startup only
global.makeEpgDataAccessible();

// DISABLED: Periodic EPG scanner - was causing massive performance issues
// setInterval(() => {
//   if (!global._directEpgAccess) {
//     global.makeEpgDataAccessible();
//   }
// }, 60000); // Check every minute

// Set up EPG data finder - find any loaded EPG data and expose it ONCE on startup
logger.info('Initializing EPG data finder');
epgFinder.findAndExposeEpgData();

// DISABLED: Second periodic EPG scanner - was duplicating work and causing CPU spikes
// setInterval(() => {
//   if (!global._directEpgAccess) {
//     logger.info('Periodic EPG data scan triggered');
//     epgFinder.findAndExposeEpgData();
//   }
// }, 60000);
