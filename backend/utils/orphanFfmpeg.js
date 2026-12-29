const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const logger = require('../config/logger');

/** End an ffmpeg that outlived a crashed server: it holds the account and writes into this folder (its `pid` file). */
function killOrphan(dir) {
    let pid;
    try { pid = parseInt(fs.readFileSync(path.join(dir, 'pid'), 'utf8'), 10); } catch (_) { return; }
    if (!pid) return;
    try {
        const [, parent, command] = /^\s*(\d+)\s+(.*)/.exec(execFileSync('ps', ['-ww', '-o', 'ppid=,command=', '-p', String(pid)]).toString()) || [];
        // Orphaned (parent 1) and writing here; anything else is somebody else's process.
        if (parent === '1' && command.includes(dir)) {
            process.kill(pid, 'SIGKILL');
            logger.info(`[HLS] Stopped a leftover ffmpeg (${pid})`);
        }
    } catch (_) { /* already gone */ }
}

module.exports = { killOrphan };
