// Detect platform for the VLC deep-link handoff. iOS/Android get
// native URL schemes; desktop falls back to a copy-to-clipboard
// because there's no universal "open VLC with URL" affordance from
// a browser.
const detectPlatform = () => {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = (navigator.userAgent || '').toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/android/.test(ua)) return 'android';
  return 'desktop';
};

/**
 * Hand a stream URL off to the user's external VLC.
 *
 * Schemes (verified working in 2026):
 *   iOS:     vlc-x-callback://x-callback-url/stream?url=<encoded>
 *            (Infuse: infuse://x-callback-url/play?url=<encoded>)
 *   Android: intent://<url>#Intent;package=org.videolan.vlc;type=video/*;end
 *   Desktop: there's no universal scheme — best UX is copy-to-clipboard
 *            with a toast, since users on macOS/Win typically have VLC
 *            already and can paste into "Open Network Stream".
 *
 * On every platform the URL we hand off is our proxy URL (so auth /
 * Stalker headers / range support all keep flowing through us) — NEVER
 * the raw upstream URL.
 */
const openInVlc = (proxyUrl) => {
  if (!proxyUrl) return;
  const platform = detectPlatform();
  if (platform === 'ios') {
    window.location.href = `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(proxyUrl)}`;
    return;
  }
  if (platform === 'android') {
    window.location.href = `intent:${proxyUrl}#Intent;package=org.videolan.vlc;type=video/*;end`;
    return;
  }
  // Desktop: clipboard + minimal feedback. We can't reliably launch
  // VLC from a browser context without a custom protocol handler the
  // user has registered; copy-paste is the universally-known path.
  try {
    navigator.clipboard.writeText(proxyUrl).then(
      () => {
        // eslint-disable-next-line no-alert
        alert('Stream URL copied. Open VLC → File → Open Network → paste.');
      },
      () => {
        // eslint-disable-next-line no-alert
        prompt('Copy this URL into VLC:', proxyUrl);
      }
    );
  } catch (_) {
    // eslint-disable-next-line no-alert
    prompt('Copy this URL into VLC:', proxyUrl);
  }
};

// Absolute URL builder for the "Open in VLC" handoff. The frontend
// uses relative URLs for the <video> element (cross-origin autoplay
// fights, see streamBase.js), but VLC handlers want a fully-qualified
// URL it can paste into a network stream.
const buildAbsoluteUrl = (relativePath) => {
  if (!relativePath) return null;
  if (/^https?:\/\//i.test(relativePath)) return relativePath;
  try {
    return new URL(relativePath, window.location.origin).toString();
  } catch (_) { return relativePath; }
};

export { detectPlatform, openInVlc, buildAbsoluteUrl };
