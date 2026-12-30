/** Runs a shell command on the computer the TV list server is on: over SSH, or here when `host` is null. */
const { spawn } = require('child_process');

const HOST = /^[a-z_][a-z0-9_-]{0,31}@[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i;

/** SSH's own messages, as something to act on. */
function inWords(text, host) {
  if (/Permission denied|publickey/i.test(text)) return `${host} doesn't let this computer in yet. In a terminal here, run once: ssh-copy-id ${host}`;
  if (/Could not resolve|nodename nor servname|Name or service not known/i.test(text)) return `No computer called ${host.split('@')[1]} was found`;
  if (/timed out|No route to host|Host is down|Connection refused|Network is unreachable/i.test(text)) return `${host.split('@')[1]} doesn't answer. Is it on, and does it allow SSH?`;
  if (/HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(text)) return `${host.split('@')[1]} isn't the same computer as last time. If that's right, run: ssh-keygen -R ${host.split('@')[1]}`;
  return text;
}

/** Resolves with what it printed. `onOutput` is called when it first prints something. */
function run(host, command, { input, onOutput, timeout = 60e3 } = {}) {
  if (host && !HOST.test(host)) return Promise.reject(new Error('Write it as user@address, such as pi@raspberrypi'));
  return new Promise((resolve, reject) => {
    const child = host
      ? spawn('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=10', '-o', 'StrictHostKeyChecking=accept-new', '--', host, command], { timeout })
      : spawn('/bin/sh', ['-c', command], { timeout });
    let out = ''; let err = '';
    if (onOutput) child.stdout.once('data', onOutput);
    child.stdout.on('data', (d) => { out = (out + d).slice(-200e3); });
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) return resolve(out);
      const said = err.trim() || (code === null ? 'It took too long' : `It ended with code ${code}`);
      return reject(new Error(host ? inWords(said, host) : said));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

module.exports = { run, HOST };
