/** Large guide sources, stored as several files because one JSON string would be too long. */
const fs = require('fs');
const path = require('path');
const logger = require('../../config/logger');
const { CACHE_DIR } = require('../../config/constants');
const { sanitizeFilename } = require('./files');

/**
 * Writes large EPG sources in chunks to avoid string length limitations
 * 
 * @param {Object} source - EPG source data
 * @param {string} sourceKey - Source identifier
 * @param {string} chunkDir - Directory to store chunks
 * @returns {Object} Metadata about the chunked source
 */
function writeChunkedCache(source, sourceKey, chunkDir) {
    try {
        logger.debug(`Using chunked storage for large source: ${sourceKey}`);
        const safeName = sanitizeFilename(sourceKey);
        const metadata = {
            isChunked: true,
            sourceKey: sourceKey,
            chunks: [],
            channelCount: source.channels ? source.channels.length : 0,
            programCount: source.programs ? source.programs.length : 0,
            timestamp: Date.now()
        };

        // Create chunk directory if it doesn't exist
        if (!fs.existsSync(chunkDir)) {
            fs.mkdirSync(chunkDir, { recursive: true });
        }

        // Write channels chunk
        if (source.channels && Array.isArray(source.channels)) {
            const channelsChunkPath = path.join(chunkDir, `${safeName}_channels.json`);
            fs.writeFileSync(channelsChunkPath, JSON.stringify({
                type: 'channels',
                data: source.channels
            }));
            metadata.chunks.push({
                type: 'channels',
                path: path.relative(CACHE_DIR, channelsChunkPath)
            });
        }

        // Write channelMap chunk
        if (source.channelMap && Object.keys(source.channelMap).length > 0) {
            const channelMapChunkPath = path.join(chunkDir, `${safeName}_channel_map.json`);
            fs.writeFileSync(channelMapChunkPath, JSON.stringify({
                type: 'channelMap',
                data: source.channelMap
            }));
            metadata.chunks.push({
                type: 'channelMap',
                path: path.relative(CACHE_DIR, channelMapChunkPath)
            });
        }

        // Write programMap chunk
        if (source.programMap && Object.keys(source.programMap).length > 0) {
            const programMapChunkPath = path.join(chunkDir, `${safeName}_program_map.json`);
            fs.writeFileSync(programMapChunkPath, JSON.stringify({
                type: 'programMap',
                data: source.programMap
            }));
            metadata.chunks.push({
                type: 'programMap',
                path: path.relative(CACHE_DIR, programMapChunkPath)
            });
        }

        // Write programs in multiple chunks if needed
        if (source.programs && Array.isArray(source.programs)) {
            const CHUNK_SIZE = 100000; // Adjust based on program size
            const chunks = Math.ceil(source.programs.length / CHUNK_SIZE);

            for (let i = 0; i < chunks; i++) {
                const startIdx = i * CHUNK_SIZE;
                const endIdx = Math.min((i + 1) * CHUNK_SIZE, source.programs.length);
                const programsChunk = source.programs.slice(startIdx, endIdx);

                const programsChunkPath = path.join(chunkDir, `${safeName}_programs_${i}.json`);
                fs.writeFileSync(programsChunkPath, JSON.stringify({
                    type: 'programs',
                    chunkIndex: i,
                    totalChunks: chunks,
                    startIndex: startIdx,
                    endIndex: endIdx - 1,
                    count: programsChunk.length,
                    data: programsChunk
                }));

                metadata.chunks.push({
                    type: 'programs',
                    chunkIndex: i,
                    totalChunks: chunks,
                    count: programsChunk.length,
                    path: path.relative(CACHE_DIR, programsChunkPath)
                });
            }
        }

        // Write metadata file
        const metadataPath = path.join(chunkDir, `${safeName}_metadata.json`);
        fs.writeFileSync(metadataPath, JSON.stringify(metadata));

        logger.info(`Successfully stored large source ${sourceKey} in ${metadata.chunks.length} chunks`);
        return metadata;
    } catch (e) {
        logger.error(`Failed to write chunked cache for ${sourceKey}: ${e.message}`, {
            error: e.message,
            stack: e.stack
        });
        return null;
    }
}

/**
 * Reads a chunked EPG source from disk
 * 
 * @param {Object} metadata - Metadata about the chunked source
 * @param {string} chunkDir - Directory containing chunks
 * @returns {Object} Reconstructed EPG source data
 */
function readChunkedCache(metadata, chunkDir) {
    try {
      logger.debug(`Reading chunked source: ${metadata.sourceKey}`);

      // Initialize the reconstructed source
      const source = {
        channels: [],
        programs: [],
        channelMap: {},
        programMap: {}
      };
      
      // Process each chunk
      for (const chunk of metadata.chunks || []) {
        const chunkPath = path.join(CACHE_DIR, chunk.path);
        
        if (!fs.existsSync(chunkPath)) {
          logger.warn(`Chunk file not found: ${chunkPath}`);
          continue;
        }
        
        try {
          const chunkData = JSON.parse(fs.readFileSync(chunkPath, 'utf8'));
          
          // Process based on chunk type
          switch (chunk.type) {
            case 'channels':
              source.channels = chunkData.data || [];
              break;

            case 'channelMap':
              source.channelMap = chunkData.data || {};
              break;

            case 'programMap':
              source.programMap = chunkData.data || {};
              break;

            case 'programs':
              // Add programs to the array
              if (chunkData.data && Array.isArray(chunkData.data)) {
                source.programs.push(...chunkData.data);
              }
              break;

            default:
              logger.warn(`Unknown chunk type: ${chunk.type}`);
          }
        } catch (chunkError) {
          logger.error(`Error loading chunk ${chunk.path}: ${chunkError.message}`);
        }
      }
      
      logger.debug(`Reconstructed chunked source ${metadata.sourceKey}: ${source.channels.length} channels, ${source.programs.length} programs`);
      return source;
    } catch (e) {
      logger.error(`Failed to read chunked cache: ${e.message}`, { error: e.message, stack: e.stack });
      return null;
    }
  }

module.exports = {
    writeChunkedCache,
    readChunkedCache
};
