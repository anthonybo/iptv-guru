/**
 * Xtream provider calls: the live channel list (JSON API, then M3U, then the
 * last saved copy) and the account's expiry and connection limits.
 */
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const logger = require('../../utils/logger');

// Browser User-Agent for outbound Xtream API requests. Many IPTV
// providers sit behind Cloudflare, which gates non-browser User-Agent
// strings (returns 403/503/captcha for anything matching a known bot
// pattern). The bulk-add path (m3uService.loadXtreamM3U) uses this
// same UA and consistently gets through; the refresh path's old
// 'EPG-Matcher/1.0' UA was Cloudflare-bait and turned otherwise-fine
// providers like cf.cloudserver4kpremium.org into 500-error machines.
const XTREAM_BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const XTREAM_API_HEADERS = {
    'User-Agent': XTREAM_BROWSER_UA,
    'Accept': 'application/json, */*',
};
const XTREAM_M3U_HEADERS = {
    'User-Agent': XTREAM_BROWSER_UA,
    'Accept': '*/*',
};

// Parse a chunk of M3U content into the channel shape that
// loadXtreamEPG returns from the JSON path. Used by the JSON→M3U
// fallback below. Returns [] on parse failure (caller handles the
// "no channels" case as a hard error).
function parseXtreamM3UToChannels(m3uContent) {
    if (!m3uContent || !m3uContent.includes('#EXTM3U')) return [];
    const lines = m3uContent.split(/\r?\n/);
    const out = [];
    let pending = null;
    for (const raw of lines) {
        const line = raw.trim();
        if (line.startsWith('#EXTINF')) {
            const tvgId   = (line.match(/tvg-id="([^"]*)"/i) || [, ''])[1];
            const tvgLogo = (line.match(/tvg-logo="([^"]*)"/i) || [, ''])[1];
            const group   = (line.match(/group-title="([^"]*)"/i) || [, 'Uncategorized'])[1];
            const name    = (line.match(/,(.+)$/) || [, 'Unknown'])[1].trim();
            pending = { tvgId, tvgLogo, group, name };
        } else if (pending && line && !line.startsWith('#')) {
            // Stream id is the last numeric path segment
            // ( /live/user/pass/12345.ts  or  /user/pass/12345 ).
            const idMatch = line.match(/\/(\d+)(?:\.[a-z0-9]+)?$/i);
            const streamId = idMatch ? idMatch[1] : null;
            if (streamId) {
                out.push({
                    id: `xtream_${streamId}`,
                    name: pending.name,
                    logo: pending.tvgLogo || null,
                    group: pending.group || 'Uncategorized',
                    url: line,
                    epgChannelId: pending.tvgId || null,
                    streamType: 'live',
                    added: new Date().toISOString(),
                    categoryId: 0,
                    customSid: null,
                    tvArchive: 0,
                    directSource: null,
                    tvArchiveDuration: 0,
                });
            }
            pending = null;
        }
    }
    return out;
}

/**
 * Load EPG data from an Xtream API source
 * @param {string} baseUrl - Base URL of the Xtream API
 * @param {string} username - Xtream API username
 * @param {string} password - Xtream API password
 * @param {Object} options - Options for loading EPG data
 * @returns {Promise<Object>} - Object containing EPG data
 */
async function loadXtreamEPG(baseUrl, username, password, options = {}) {
    const defaultOptions = {
        forceRefresh: false,
        maxChannelsToProcess: 0, // No limit by default
        onProgress: (progress) => {
            logger.debug(`XtreamEPG Progress: ${JSON.stringify(progress)}`);
        }
    };
    
    const mergedOptions = { ...defaultOptions, ...options };
    logger.info(`Loading Xtream EPG from ${baseUrl} with options: ${JSON.stringify({
        ...mergedOptions,
        onProgress: mergedOptions.onProgress ? 'Function defined' : 'No function',
        password: '********' // Don't log the actual password
    })}`);

    // Hoisted outside the try block so the catch handler can read it
    // for the cache-fallback path. `const`/`let` declared inside try
    // are block-scoped and become a ReferenceError in catch.
    const normalizedUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    // Cache file pattern MUST match the one bulk-add writes (see
    // detailedProgressService.js + m3uService cache key
    // `${url}:${username}:${password}`.replace(/[\/\\:]/g, '_')).
    // Before this fix, loadXtreamEPG used a base64-encoded sourceId
    // for the cache filename, which meant the file bulk-add wrote
    // (`http___cf.cloud..._Lisa1_123456_channels.json`) and the file
    // loadXtreamEPG looked for (`xtream_<base64>_channels.json`) were
    // different paths — so the rate-limit cache fallback could never
    // actually find the cached channels and refreshes failed even
    // though we had perfectly good data on disk.
    const cacheKey = `${baseUrl}:${username}:${password}`.replace(/[\/\\:]/g, '_');
    const cacheFile = path.join(__dirname, '../../cache', `${cacheKey}_channels.json`);
    // Keep `sourceId` available for any internal callers — derived
    // here from the same base so it stays unique per credential set.
    const sourceId = `xtream_${cacheKey}`;

    try {
        
        if (!mergedOptions.forceRefresh && fs.existsSync(cacheFile)) {
            try {
                const cacheStats = fs.statSync(cacheFile);
                const cacheAge = Date.now() - cacheStats.mtimeMs;
                const cacheTtlMs = 24 * 60 * 60 * 1000; // 24 hours
                
                if (cacheAge < cacheTtlMs) {
                    logger.info(`Using cached Xtream data from ${cacheFile}, age: ${Math.round(cacheAge / 1000 / 60)} minutes`);
                    
                    mergedOptions.onProgress({
                        stage: 'cache',
                        percent: 10,
                        message: 'Found cached Xtream data',
                        details: {
                            cacheFile,
                            cacheAge: Math.round(cacheAge / 1000 / 60)
                        }
                    });
                    
                    // Read cached data
                    const cachedData = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
                    
                    mergedOptions.onProgress({
                        stage: 'complete',
                        percent: 100,
                        message: `Loaded ${cachedData.length} channels from Xtream cache`,
                        details: {
                            channelCount: cachedData.length,
                            fromCache: true
                        }
                    });
                    
                    return {
                        url: `${normalizedUrl}`,
                        channels: cachedData,
                        lastUpdated: new Date(cacheStats.mtimeMs).toISOString(),
                        fromCache: true,
                        success: true
                    };
                }
                
                logger.info(`Cached Xtream data expired (${Math.round(cacheAge / 1000 / 60)} minutes old)`);
            } catch (cacheError) {
                logger.warn(`Error reading Xtream cache: ${cacheError.message}, will fetch fresh data`);
            }
        }
        
        // Report progress
        mergedOptions.onProgress({
            stage: 'connecting',
            percent: 15,
            message: 'Connecting to Xtream API',
            details: {
                baseUrl: normalizedUrl
            }
        });

        // First, fetch category list to map category IDs to names
        const categoriesUrl = `${normalizedUrl}player_api.php?username=${username}&password=${password}&action=get_live_categories`;
        logger.info(`Fetching categories from Xtream API: ${categoriesUrl}`);

        let categoryMap = {};
        try {
            const categoriesResponse = await fetch(categoriesUrl, {
                method: 'GET',
                headers: XTREAM_API_HEADERS,
                timeout: 30000
            });

            if (categoriesResponse.ok) {
                const categoriesData = await categoriesResponse.json();
                if (Array.isArray(categoriesData)) {
                    categoryMap = categoriesData.reduce((acc, cat) => {
                        acc[cat.category_id] = cat.category_name;
                        return acc;
                    }, {});
                    logger.info(`Loaded ${Object.keys(categoryMap).length} categories from Xtream API`);
                }
            }
        } catch (categoryError) {
            logger.warn(`Could not fetch categories: ${categoryError.message}, channels will use Uncategorized`);
        }

        // Fetch channels from Xtream API. Try the JSON `player_api.php`
        // endpoint first; if that fails for any reason — non-OK
        // status, non-array body, Cloudflare 403, network error —
        // fall back to the `get.php?type=m3u_plus` endpoint and parse
        // the M3U content. This mirrors what bulk-add does
        // (m3uService.loadXtreamM3U) and is the asymmetry that was
        // making freshly-added Cloudflare-fronted providers fail
        // every subsequent refresh.
        const apiUrl = `${normalizedUrl}player_api.php?username=${username}&password=${password}&action=get_live_streams`;
        logger.info(`Fetching channels from Xtream JSON API: ${apiUrl}`);

        let channelsData = null;
        let jsonFailureReason = null;
        try {
            // 45s (was 30s): get_live_streams returns the provider's FULL
            // channel list — 30k+ entries for large panels like proxpanel —
            // and 30s occasionally timed out on a slow-but-alive provider,
            // forcing a needless M3U fallback (or a false failure).
            const response = await fetch(apiUrl, {
                method: 'GET',
                headers: XTREAM_API_HEADERS,
                timeout: 45000
            });

            if (!response.ok) {
                jsonFailureReason = `HTTP error ${response.status}: ${response.statusText}`;
            } else {
                const parsed = await response.json();
                if (Array.isArray(parsed) && parsed.length > 0) {
                    channelsData = parsed;
                } else if (Array.isArray(parsed)) {
                    jsonFailureReason = 'JSON API returned an empty array';
                } else {
                    jsonFailureReason = 'JSON API returned a non-array body';
                }
            }
        } catch (jsonErr) {
            jsonFailureReason = jsonErr.message || 'JSON API request threw';
        }

        // M3U fallback path. Many Cloudflare-fronted providers gate
        // /player_api.php specifically but leave /get.php?type=m3u_plus
        // alone. The bulk-add path already relies on this.
        let channels;
        if (channelsData) {
            mergedOptions.onProgress({
                stage: 'processing',
                percent: 50,
                message: `Processing ${channelsData.length} channels from Xtream JSON API`,
                details: { rawChannelCount: channelsData.length }
            });

            channels = channelsData.map(channel => {
            const categoryName = categoryMap[channel.category_id] || channel.category_name || 'Uncategorized';
            // Build stream URL with .ts extension for live streams (some providers require it)
            const streamUrl = `${normalizedUrl}${channel.stream_type}/${username}/${password}/${channel.stream_id}${channel.stream_type === 'live' ? '.ts' : ''}`;
            return {
                id: `xtream_${channel.stream_id}`,
                name: channel.name || `Channel ${channel.stream_id}`,
                logo: channel.stream_icon || null,
                group: categoryName,
                url: streamUrl,
                epgChannelId: channel.epg_channel_id || null,
                streamType: channel.stream_type || 'live',
                added: channel.added || new Date().toISOString(),
                categoryId: channel.category_id || 0,
                customSid: channel.custom_sid || null,
                tvArchive: channel.tv_archive || 0,
                directSource: channel.direct_source || null,
                tvArchiveDuration: channel.tv_archive_duration || 0
            };
            });
        } else {
            // JSON API didn't yield channels — fall back to the M3U
            // endpoint that bulk-add uses successfully.
            logger.warn(`Xtream JSON API failed (${jsonFailureReason}); falling back to M3U endpoint`);
            const m3uUrl = `${normalizedUrl}get.php?username=${username}&password=${password}&type=m3u_plus&output=ts`;
            mergedOptions.onProgress({
                stage: 'fallback',
                percent: 30,
                message: 'Xtream JSON API unavailable, falling back to M3U endpoint',
                details: { reason: jsonFailureReason }
            });

            let m3uContent;
            try {
                const m3uResponse = await fetch(m3uUrl, {
                    method: 'GET',
                    headers: XTREAM_M3U_HEADERS,
                    timeout: 60000
                });
                if (!m3uResponse.ok) {
                    throw new Error(`HTTP error ${m3uResponse.status}: ${m3uResponse.statusText}`);
                }
                m3uContent = await m3uResponse.text();
            } catch (m3uErr) {
                // Surface BOTH failures so the row's error column
                // makes the actual root cause discoverable.
                throw new Error(
                    `Failed to fetch channels from Xtream: JSON API "${jsonFailureReason}" and M3U fallback "${m3uErr.message}"`
                );
            }

            channels = parseXtreamM3UToChannels(m3uContent);
            if (channels.length === 0) {
                throw new Error(`Xtream M3U fallback returned no channels (content length: ${m3uContent ? m3uContent.length : 0})`);
            }
            logger.info(`Loaded ${channels.length} channels from Xtream M3U fallback`);

            mergedOptions.onProgress({
                stage: 'processing',
                percent: 50,
                message: `Processing ${channels.length} channels from Xtream M3U fallback`,
                details: { rawChannelCount: channels.length, viaM3U: true }
            });
        }

        // Apply channel limit if specified
        let filteredChannels = channels;
        if (mergedOptions.maxChannelsToProcess > 0 && channels.length > mergedOptions.maxChannelsToProcess) {
            logger.warn(`Limiting Xtream channels to ${mergedOptions.maxChannelsToProcess} (from ${channels.length})`);
            filteredChannels = channels.slice(0, mergedOptions.maxChannelsToProcess);
            
            mergedOptions.onProgress({
                stage: 'limiting',
                percent: 70,
                message: `Limiting to ${mergedOptions.maxChannelsToProcess} channels`,
                details: {
                    originalCount: channels.length,
                    limitedCount: filteredChannels.length,
                    limit: mergedOptions.maxChannelsToProcess
                }
            });
        }
        
        // Remove duplicate channels by checking for unique IDs
        const uniqueChannels = [];
        const seenIds = new Set();
        for (const channel of filteredChannels) {
            if (!seenIds.has(channel.id)) {
                uniqueChannels.push(channel);
                seenIds.add(channel.id);
            }
        }
        
        logger.info(`Filtered ${channels.length} M3U entries to ${uniqueChannels.length} unique channels`);
        
        // Cache the channels to disk
        try {
            fs.writeFileSync(cacheFile, JSON.stringify(uniqueChannels, null, 2));
            logger.info(`Saved ${uniqueChannels.length} channels to cache: ${cacheFile}`);
        } catch (writeError) {
            logger.error(`Failed to write Xtream cache: ${writeError.message}`);
        }
        
        mergedOptions.onProgress({
            stage: 'complete',
            percent: 100,
            message: `Successfully parsed ${uniqueChannels.length} channels from Xtream`,
            details: {
                channelCount: uniqueChannels.length,
                fromCache: false
            }
        });
        
        return {
            url: `${normalizedUrl}`,
            channels: uniqueChannels,
            lastUpdated: new Date().toISOString(),
            fromCache: false,
            success: true
        };
    } catch (error) {
        logger.error(`Error loading Xtream EPG: ${error.message}`);

        // Cache fallback. When the upstream provider is rate-limited
        // (e.g. Cloudflare 403 after a burst of bulk-add requests)
        // and we have a previously-saved cache file, return that
        // data instead of failing the refresh outright. The data is
        // still useful — it was fetched moments ago. The caller gets
        // `staleFallback: true` so it can update DB status accordingly
        // (e.g. mark the source as "rate-limited" rather than
        // "failed", and skip re-inserting channels we already have).
        const looksRateLimited = /403|429|forbidden/i.test(error.message || '');
        if (looksRateLimited && fs.existsSync(cacheFile)) {
            try {
                const cacheStats = fs.statSync(cacheFile);
                const cachedData = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
                if (Array.isArray(cachedData) && cachedData.length > 0) {
                    logger.warn(
                        `Xtream upstream rate-limited; falling back to cache (${cachedData.length} channels, ` +
                        `${Math.round((Date.now() - cacheStats.mtimeMs) / 60000)}m old): ${cacheFile}`
                    );
                    mergedOptions.onProgress({
                        stage: 'cache-fallback',
                        percent: 100,
                        message: `Provider rate-limited — using cached ${cachedData.length} channels`,
                        details: {
                            channelCount: cachedData.length,
                            fromCache: true,
                            staleFallback: true,
                            originalError: error.message
                        }
                    });
                    return {
                        url: `${normalizedUrl}`,
                        channels: cachedData,
                        lastUpdated: new Date(cacheStats.mtimeMs).toISOString(),
                        fromCache: true,
                        staleFallback: true,
                        rateLimitedError: error.message,
                        success: true
                    };
                }
            } catch (cacheReadError) {
                logger.warn(`Cache fallback read failed: ${cacheReadError.message}`);
            }
        }

        mergedOptions.onProgress({
            stage: 'error',
            percent: 0,
            message: `Error: ${error.message}`,
            details: {
                error: error.message,
                baseUrl
            }
        });

        return {
            url: baseUrl,
            error: error.message,
            channels: [],
            success: false
        };
    }
}

/**
 * Fetch account information from Xtream API
 * @param {string} baseUrl - Base URL of the Xtream server (e.g., "http://server:port/")
 * @param {string} username - Xtream username
 * @param {string} password - Xtream password
 * @returns {Promise<Object>} Account information
 */
async function fetchXtreamAccountInfo(baseUrl, username, password) {
    const normalizedUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const apiUrl = `${normalizedUrl}player_api.php?username=${username}&password=${password}`;

    // Retry transient failures (403 rate-limit, 429, 5xx, network/timeout).
    // Concurrent bulk-adds regularly trip provider rate limits on this endpoint,
    // which used to leave the account saved with null exp_date/status/connections.
    const attemptDelays = [0, 3000, 8000]; // 3 attempts total
    const isTransient = (err) => {
        const msg = String(err?.message || '');
        if (/HTTP error (403|408|425|429|5\d\d)/i.test(msg)) return true;
        if (/timeout|ETIMEDOUT|ECONNRESET|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|network/i.test(msg)) return true;
        return false;
    };

    let lastError = null;
    for (let attempt = 0; attempt < attemptDelays.length; attempt += 1) {
        if (attemptDelays[attempt] > 0) {
            await new Promise((resolve) => setTimeout(resolve, attemptDelays[attempt]));
        }
        try {
            logger.info(`Fetching account info from Xtream API (attempt ${attempt + 1}/${attemptDelays.length}): ${apiUrl}`);
            const response = await fetch(apiUrl, {
                method: 'GET',
                headers: XTREAM_API_HEADERS,
                timeout: 15000,
            });

            if (!response.ok) {
                throw new Error(`HTTP error ${response.status}: ${response.statusText}`);
            }

            const data = await response.json();
            const userInfo = data.user_info || {};

            logger.info(`Successfully fetched account info for user: ${username}`);
            return {
                exp_date: userInfo.exp_date || null,
                max_connections: userInfo.max_connections ? parseInt(userInfo.max_connections) : null,
                active_connections: userInfo.active_cons ? parseInt(userInfo.active_cons) : null,
                account_status: userInfo.status || null,
                is_trial: userInfo.is_trial === "1" || userInfo.is_trial === 1 ? 1 : 0,
                account_created_at: userInfo.created_at || null
            };
        } catch (error) {
            lastError = error;
            const remaining = attemptDelays.length - attempt - 1;
            if (remaining > 0 && isTransient(error)) {
                logger.warn(`Xtream account info fetch failed (attempt ${attempt + 1}): ${error.message} — retrying in ${attemptDelays[attempt + 1]}ms`);
                continue;
            }
            break;
        }
    }

    logger.error(`Error fetching Xtream account info after ${attemptDelays.length} attempts: ${lastError?.message}`);
    return {
        exp_date: null,
        max_connections: null,
        active_connections: null,
        account_status: null,
        is_trial: 0,
        account_created_at: null,
    };
}

module.exports = {
    loadXtreamEPG,
    fetchXtreamAccountInfo
};
