/**
 * The stream test behind the IPTV page's "Test" (POST /api/iptv/sources/:id/test-streams)
 * and bulk add's Check accounts. One implementation, moved here unchanged from
 * routes/iptvSources.js, so both give the same verdict for the same account:
 * pickTestChannels chooses the 5 channels, testChannel runs ffprobe on one, and
 * verdictOf turns the passes into healthy / partial / degraded / failing.
 */
const { execFile } = require('child_process');
const { promisify } = require('util');
const logger = require('../config/logger');

const execFileAsync = promisify(execFile);

let probeToolingCache = null; // { ok, error, checkedAt }
const PROBE_TOOLING_TTL_MS = 60 * 1000;

const isToolingFailure = (err) => {
    const text = `${err?.message || ''} ${err?.stderr || ''}`;
    return (
        err?.code === 'ENOENT' ||                    // binary missing
        err?.signal === 'SIGABRT' ||                 // crashed on launch
        /dyld|Library not loaded|image not found|Symbol not found/i.test(text)
    );
};

async function checkProbeTooling() {
    const now = Date.now();
    if (probeToolingCache && (now - probeToolingCache.checkedAt) < PROBE_TOOLING_TTL_MS) {
        return probeToolingCache;
    }
    try {
        await execFileAsync('ffprobe', ['-version'], { timeout: 5000, maxBuffer: 256 * 1024 });
        probeToolingCache = { ok: true, error: null, checkedAt: now };
    } catch (err) {
        const detail = ((err.stderr || err.message || '').split('\n')[0] || '').slice(0, 200);
        probeToolingCache = {
            ok: false,
            error: err.code === 'ENOENT'
                ? 'ffprobe is not installed or not on PATH.'
                : `ffprobe is installed but cannot run: ${detail}`,
            checkedAt: now
        };
        logger.error(`[StreamTest] ffprobe unusable — stream testing disabled: ${probeToolingCache.error}`);
    }
    return probeToolingCache;
}

function pickTestChannels(channels) {
    // Smart channel selection: prioritize US channels
    const usPatterns = [
        /\bUS\b/i, /\bUSA\b/i, /\bUnited States\b/i, /\bAmerica\b/i,
        /\bCBS\b/i, /\bNBC\b/i, /\bABC\b/i, /\bFOX\b/i, /\bESPN\b/i,
        /\bCNN\b/i, /\bHBO\b/i, /\bShowtime\b/i, /\bNFL\b/i, /\bNBA\b/i,
        /\bMLB\b/i, /\bNHL\b/i, /\bHD\b/i, /\bFHD\b/i
    ];

    // Score channels by likelihood of being US/working
    const scoredChannels = channels.map(ch => {
        let score = 0;
        const name = ch.name || '';
        const group = ch.group_title || '';
        const combined = `${name} ${group}`;

        for (const pattern of usPatterns) {
            if (pattern.test(combined)) {
                score += 10;
            }
        }

        // Prefer channels with HD in name (usually more reliable)
        if (/HD|FHD|4K/i.test(name)) {
            score += 5;
        }

        // Penalize channels that look like they might be regional/foreign
        if (/\b(UK|CA|MX|AR|BR|DE|FR|IT|ES|PT|RU|IN|PK)\b/i.test(combined)) {
            score -= 5;
        }

        return { ...ch, score };
    });

    // Sort by score descending, then shuffle within score tiers for variety
    scoredChannels.sort((a, b) => b.score - a.score);

    // Spread the sample across provider categories before ranking bites.
    //
    // The score adds +10 per matching pattern, so a channel like
    // "NFL - Bengals (HD)" scores NFL(+10) + HD(+10) + HD bonus(+5) = 25
    // and sweeps the top of the list. On a provider carrying a full slate
    // of team feeds, every one of the top 20 was an NFL channel and all 5
    // picks came from that single category — so when the account did not
    // include that premium tier, all 5 returned 403 and a source whose
    // general channels worked fine was reported as completely failing.
    //
    // Taking at most one channel per group first guarantees the verdict
    // reflects the source, not its most restricted category. Duplicates
    // are only reused to top the sample up when a source has fewer
    // distinct groups than TEST_SAMPLE_SIZE.
    const TEST_SAMPLE_SIZE = 5;

    // Channels that cannot answer "is this account working". Sampling them
    // makes the verdict swing run to run on things that say nothing about
    // the account's health:
    //   * one-off event feeds ("Corea vs Japon", "EVENTOS DE DIA >> 1") are
    //     dead outside their match window BY DESIGN — one such pick was the
    //     only failure in an otherwise healthy 5-channel sample.
    //   * adult / webcam tiers are frequently a separate purchase, so a 403
    //     there means "not in the package", not "broken".
    // On one 2,927-channel source these were 299 event-shaped names, 183
    // adult channels and 215 in day-event categories — roughly a fifth of
    // the catalogue, all of it noise for this question.
    const EVENT_NAME_RE = /(\s+(?:vs\.?|v)\s+|\bppv\b|\bevent(?:o|os)?\b|\b\d{1,2}[/-]\d{1,2}\b)/i;
    const EXCLUDED_GROUP_RE = /(adult|xxx|porn|webcam|evento|event\s*of|ppv)/i;
    const isRepresentative = (ch) => (
        !EXCLUDED_GROUP_RE.test(ch.group_title || '') && !EVENT_NAME_RE.test(ch.name || '')
    );

    // Fall back to the full list if the exclusions would leave too little
    // to sample — a provider that is genuinely all-events still deserves
    // whatever verdict its own channels give.
    const representativeChannels = scoredChannels.filter(isRepresentative);
    const sampleSource = representativeChannels.length >= TEST_SAMPLE_SIZE
        ? representativeChannels
        : scoredChannels;

    const byGroup = new Map();
    for (const ch of sampleSource) {
        const key = (ch.group_title || '').trim().toLowerCase() || '__ungrouped__';
        if (!byGroup.has(key)) byGroup.set(key, []);
        byGroup.get(key).push(ch);
    }

    // Deterministic selection. This used to pick 5 at random from the top
    // 20, which made the result unrepeatable: four consecutive runs
    // against one unchanged account returned 2/5, 4/5, 4/5 and 1/5. Five
    // samples cannot estimate a pass rate — that spread is inherent to the
    // sample size, not something to tune away — so the number is only
    // useful if it is COMPARABLE. A stable pick means a change in the
    // score reflects a change in the account, which is the entire point of
    // re-testing one.
    //
    // Ordering: score first (the channels most likely to represent the
    // account), then channel_id as a stable tie-break so the same source
    // always yields the same five probes.
    const representatives = [...byGroup.values()].map((list) => list[0]);
    representatives.sort((a, b) => (
        b.score - a.score || String(a.channel_id).localeCompare(String(b.channel_id))
    ));
    const channelsToTest = representatives.slice(0, Math.min(TEST_SAMPLE_SIZE, representatives.length));

    // Fewer distinct groups than the sample size — backfill from the
    // overall ranking so small sources still get a full test.
    if (channelsToTest.length < TEST_SAMPLE_SIZE) {
        const chosen = new Set(channelsToTest.map((c) => c.channel_id));
        for (const ch of sampleSource) {
            if (channelsToTest.length >= TEST_SAMPLE_SIZE) break;
            if (!chosen.has(ch.channel_id)) {
                chosen.add(ch.channel_id);
                channelsToTest.push(ch);
            }
        }
    }

    return channelsToTest;
}

// 4K channels by name or category ("UHD | Sports", "ESPN 4K", "... 2160p").
const UHD_RE = /(^|[^a-z0-9])(4k|uhd|2160p)([^a-z0-9]|$)/i;

/**
 * One 4K channel to test as well, or null when the account lists none.
 * 2026-11-25: the 5 picks favour US and "HD" names and never included a 4K
 * channel, so no test ever measured above 1080p although 97 accounts carry
 * 4K categories. This probe only answers "does 4K play here": callers keep it
 * out of the plays count (a 4K tier is often a separate purchase).
 * Deterministic like the main picks: best US-ish score, then channel_id.
 */
function pickUhdChannel(channels, exclude = []) {
    const skip = new Set(exclude.map((c) => c.channel_id));
    const us = /\b(US|USA|United States|ESPN|FOX|NBC|CBS|ABC|NFL|NBA|MLB|NHL)\b/i;
    const candidates = channels.filter((ch) => !skip.has(ch.channel_id)
        && UHD_RE.test(`${ch.name || ''} ${ch.group_title || ''}`)
        && !/(adult|xxx|porn|webcam)/i.test(ch.group_title || '')
        && !/(\s+(?:vs\.?|v)\s+|\bppv\b|\bevent(?:o|os)?\b)/i.test(ch.name || ''));
    if (!candidates.length) return null;
    candidates.sort((a, b) => (Number(us.test(`${b.name} ${b.group_title}`)) - Number(us.test(`${a.name} ${a.group_title}`)))
        || String(a.channel_id).localeCompare(String(b.channel_id)));
    return candidates[0];
}

/**
 * Test one channel the way the IPTV page does: its stored stream URL (a fresh
 * create_link for Stalker), ffprobe with the player's User-Agent, and the
 * failure sorted into auth / notFound / blocked / timeout / connection / noVideo /
 * other. Throws an error with isToolingFailure when ffprobe itself can't run.
 * `exec` is for tests.
 */
async function testChannel(testChannel, { sourceId = null, exec = execFileAsync } = {}) {
    const result = {
        // Identity — exposed so the frontend can play the
        // channel back through the resilient proxy for visual
        // verification. ffprobe says the stream is reachable;
        // a human eye is the only thing that can tell if the
        // upstream is returning an "account expired" splash
        // frame instead of real content.
        channelId: testChannel.channel_id,
        sourceId,
        channelName: testChannel.name,
        category: testChannel.group_title || 'Unknown',
        status: 'unknown',
        error: null,
        errorType: null,
        resolution: null,
        responseTime: null
    };

    const startTime = Date.now();

    try {
        let streamUrl = testChannel.stream_url;
        let ffprobeHeaders = null;

        // Prefer the stored stream_url — it carries the provider's
        // real numeric stream_id (e.g. .../53602.ts) and is exactly
        // what the playback path uses. Only rebuild a URL when it's
        // missing.
        //
        // The previous code rebuilt for EVERY xtream channel from
        // channel_id, assuming channel_id == "xtream_<streamId>".
        // But some providers' M3Us give name-based channel_ids
        // (e.g. "AMC.us", "AMCPlus.us"), so the rebuild produced
        // .../AMC.us.ts → the provider returned 403 "Stream not
        // found" and the test reported 0/5 even though every
        // channel played fine. Using the stored URL fixes that.
        if (!streamUrl && testChannel.source_type === 'xtream'
            && testChannel.source_url && testChannel.source_username && testChannel.source_password) {
            // Fallback only: channel_id is expected to be
            // "xtream_<streamId>" in this path.
            const channelNum = testChannel.channel_id.replace(/^xtream_/, '');
            const baseUrl = testChannel.source_url.replace(/\/+$/, '');
            streamUrl = `${baseUrl}/live/${testChannel.source_username}/${testChannel.source_password}/${channelNum}.ts`;
        }

        // Handle Stalker portal - need to get fresh token
        if (testChannel.source_type === 'stalker' && streamUrl && streamUrl.includes('portal.php') && streamUrl.includes('action=create_link')) {
            try {
                const axios = require('axios');
                const stalkerHeaders = {
                    'User-Agent': 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3',
                    'X-User-Agent': 'Model: MAG250; Link: WiFi'
                };
                if (testChannel.source_mac) {
                    stalkerHeaders['Cookie'] = `mac=${testChannel.source_mac}; stb_lang=en; timezone=America/New_York`;
                }

                const createLinkResponse = await axios.get(streamUrl, {
                    headers: stalkerHeaders,
                    timeout: 5000
                });

                if (createLinkResponse.data?.js?.cmd) {
                    const freshCmd = createLinkResponse.data.js.cmd;
                    // Extract fresh play_token from response
                    const freshTokenMatch = freshCmd.match(/play_token=([^&\s"]+)/);
                    const freshToken = freshTokenMatch ? freshTokenMatch[1] : null;

                    // Extract stream ID from ORIGINAL URL
                    const originalCmdMatch = streamUrl.match(/cmd=([^&]+)/);
                    if (originalCmdMatch && freshToken) {
                        const originalCmd = decodeURIComponent(originalCmdMatch[1]);
                        const originalStreamMatch = originalCmd.match(/stream=(\d+)/);
                        const originalStreamId = originalStreamMatch ? originalStreamMatch[1] : null;

                        if (originalStreamId) {
                            const baseUrlMatch = freshCmd.match(/http[s]?:\/\/[^\/]+/);
                            const macParam = testChannel.source_mac ? `mac=${testChannel.source_mac}` : '';
                            if (baseUrlMatch) {
                                streamUrl = `${baseUrlMatch[0]}/play/live.php?${macParam}&stream=${originalStreamId}&extension=ts&play_token=${freshToken}`;
                                ffprobeHeaders = `Cookie: mac=${testChannel.source_mac}; stb_lang=en\r\nUser-Agent: Mozilla/5.0 (QtEmbedded; U; Linux; C)`;
                            }
                        }
                    }

                    // Fallback: try to extract URL directly from response
                    if (!streamUrl || streamUrl.includes('portal.php')) {
                        const match = freshCmd.match(/http[s]?:\/\/[^\s"]+/);
                        if (match && !match[0].includes('stream=&')) {
                            streamUrl = match[0];
                            ffprobeHeaders = `Cookie: mac=${testChannel.source_mac}; stb_lang=en\r\nUser-Agent: Mozilla/5.0 (QtEmbedded; U; Linux; C)`;
                        }
                    }
                }
            } catch (stalkerError) {
                result.status = 'failed';
                result.error = `Stalker auth failed: ${stalkerError.message}`;
                result.errorType = 'connection';
                return result;
            }
        }

        if (!streamUrl) {
            result.status = 'failed';
            result.error = 'No stream URL available';
            result.errorType = 'other';
            return result;
        }

        // URL omitted — for xtream it embeds username/password in the path.
        logger.debug(`Testing stream: ${testChannel.name} (${testChannel.source_type})`);

        // Use ffprobe to validate stream (matching liveEvents.js args)
        const FFPROBE_TIMEOUT = 5000;
        const ffprobeArgs = [
            '-v', 'error',
            '-select_streams', 'v:0',
            '-show_entries', 'stream=width,height,codec_name',
            '-of', 'json',
            '-timeout', String(FFPROBE_TIMEOUT * 1000)
        ];

        // Send the SAME player User-Agent the playback path uses
        // (routes/stream.js). Many Xtream providers gate `.ts`
        // requests by UA and reject ffprobe's default "Lavf/…"
        // with HTTP 403 — which made the test report 0/5 for
        // sources whose channels actually play fine. Mirroring
        // the playback UA removes that false negative. Stalker
        // keeps its existing -headers blob (MAG UA + cookie),
        // built above, so only set -user_agent for non-stalker.
        if (testChannel.source_type !== 'stalker') {
            ffprobeArgs.push(
                '-user_agent',
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/96.0.4664.110 Safari/537.36'
            );
        }

        if (ffprobeHeaders) {
            ffprobeArgs.push('-headers', ffprobeHeaders);
        }
        ffprobeArgs.push(streamUrl);

        const { stdout } = await exec('ffprobe', ffprobeArgs, {
            timeout: FFPROBE_TIMEOUT + 2000,
            maxBuffer: 1024 * 1024
        });

        result.responseTime = Date.now() - startTime;
        const probeData = JSON.parse(stdout);
        const videoStream = probeData.streams?.[0];

        if (videoStream) {
            result.status = 'passed';
            result.resolution = videoStream.height ? `${videoStream.height}p` : 'unknown';
            logger.debug(`Stream test PASSED: ${testChannel.name} (${result.resolution})`);
        } else {
            result.status = 'failed';
            result.error = 'No video stream found';
            result.errorType = 'noVideo';
        }
    } catch (streamError) {
        result.responseTime = Date.now() - startTime;
        result.status = 'failed';
        // Classify from stderr and the real exit signals — NOT from
        // streamError.message, which begins "Command failed: ffprobe -v
        // error ... -timeout 10000000 ...". That echoed command line
        // contains the literal word "timeout", so the timeout branch
        // below matched EVERY failure, whatever actually went wrong.
        const rawMsg = streamError.message || String(streamError);
        const stderrText = streamError.stderr || '';
        // Drop the "Command failed: <argv>" preamble before matching.
        // Addresses and "[http @ 0x…]" labels go too: a port, login or channel number with
        // 404 or 444 in it is not an HTTP status.
        const errorMsg = `${stderrText} ${rawMsg.replace(/^Command failed:[^\n]*/i, '')}`
            .replace(/\w+:\/\/\S+/g, '').replace(/\[[^\]\n]*\]/g, '').trim();
        // ffprobe starts its line with the stream URL, which holds the account's
        // username and password: keep only what went wrong.
        result.error = (stderrText.split('\n')[0] || rawMsg.split('\n')[0] || '').replace(/^\w+:\/\/\S*?: /, '').substring(0, 200);

        if (isToolingFailure(streamError)) {
            // Our problem, not the provider's. Surface it as such and
            // stop — recording this as a stream failure would slander a
            // healthy source.
            probeToolingCache = { ok: false, error: result.error, checkedAt: Date.now() };
            const toolingErr = new Error(result.error || 'ffprobe could not run');
            toolingErr.isToolingFailure = true;
            throw toolingErr;
        }

        if (/\b401\b/.test(errorMsg) || errorMsg.includes('Unauthorized')) {
            result.errorType = 'auth';
            result.error = 'HTTP 401 Unauthorized';
        } else if (/\b403\b/.test(errorMsg) || errorMsg.includes('Forbidden')) {
            result.errorType = 'auth';
            result.error = 'HTTP 403 Forbidden';
        } else if (/\b404\b/.test(errorMsg) || errorMsg.includes('Not Found')) {
            result.errorType = 'notFound';
            result.error = 'HTTP 404 Not Found';
        } else if (/\b444\b/.test(errorMsg) || errorMsg.includes('not one of 40{0,1,3,4}')) {
            // nginx 444 = connection closed with no response. IPTV
            // providers use it to reject stream requests they don't
            // like (IP not whitelisted / anti-leech / geo-block) even
            // when player_api auth succeeds. ffprobe otherwise
            // surfaces this as a "timed out", which misleads — it's a
            // provider-side rejection, not a network timeout. Checked
            // BEFORE the timeout branch for that reason. Note: actual
            // playback gets the same 444, so this is a true failure,
            // just correctly attributed.
            result.errorType = 'blocked';
            // ffprobe names only 400/401/403/404; any other 4xx (456, 458…) comes as
            // "not one of 40{0,1,3,4}", with the real code, if at all, on its "HTTP error" line.
            const code = /\b444\b/.test(errorMsg) ? '444' : (/HTTP error (\d{3})/.exec(errorMsg) || [])[1] || '4xx';
            result.error = `Provider rejected stream (HTTP ${code} — IP block / anti-leech)`;
        } else if (streamError.killed || errorMsg.includes('timed out') || errorMsg.includes('ETIMEDOUT')) {
            // streamError.killed is the authoritative signal: execFile
            // hit its own timeout and killed the process.
            result.errorType = 'timeout';
            result.error = 'Connection timed out';
        } else if (errorMsg.includes('ECONNREFUSED') || errorMsg.includes('ECONNRESET') || errorMsg.includes('ENOTFOUND')) {
            result.errorType = 'connection';
            result.error = 'Connection failed';
        } else {
            result.errorType = 'other';
        }

        logger.debug(`Stream test FAILED: ${testChannel.name} - ${result.error}`);
    }

    return result;
}

/** The page's overall verdict for `passed` of `tested`. */
function verdictOf(passed, tested) {
    const passRate = tested > 0 ? passed / tested : 0;
    if (passRate === 1) return 'healthy';
    if (passRate >= 0.5) return 'partial';
    if (passRate > 0) return 'degraded';
    return 'failing';
}

module.exports = { checkProbeTooling, isToolingFailure, pickTestChannels, pickUhdChannel, UHD_RE, testChannel, verdictOf };
