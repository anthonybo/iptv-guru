/**
 * How ffmpeg reads a live channel, shared by the HLS and TS players.
 *
 * Some providers close the connection every few seconds and, on reconnect, send the last
 * 20-40 s again (2026-12-25, "US | Reelz": 338 reconnects in 77 minutes). ffmpeg kept the
 * repeats and squeezed them in: one "2 s" segment held 2,472 frames (12 MB) instead of 120,
 * and the browser froze on it every time.
 *
 * So each stream drops packets it already has: those whose decode time is not past the newest
 * one kept. Decoding continues on exactly the next frame, so the join is invisible.
 *
 * It lets go when the time really went backwards: more than MAX_REPEAT_S (the provider restarted
 * its clock), or nothing new for MAX_WAIT_S of real time (repeats arrive as a fast burst).
 *
 * `+igndts` is left out on purpose: it replaces the decode times this relies on with guesses,
 * and one frame is lost at every join.
 * Input `-bsf` needs ffmpeg 7.1 or newer.
 */
const MAX_REPEAT_S = 120;
const MAX_WAIT_S = 8;

// ld(0): newest decode time kept. ld(1): when that was, on the wall clock.
const DROP_REPEATS = `noise=drop='if(eq(dts,nopts),0,if(lte(dts,ld(0))*gt(dts,ld(0)-${MAX_REPEAT_S}/tb)*lt(time(0)-ld(1),${MAX_WAIT_S}),1,0*(st(0,dts)+st(1,time(0)))))'`;

/** Input options; put them right before `-i`. */
const liveInputArgs = () => [
    '-fflags', '+genpts+discardcorrupt',
    '-err_detect', 'ignore_err',
    '-bsf:v', DROP_REPEATS,
    '-bsf:a', DROP_REPEATS
];

module.exports = { liveInputArgs };
