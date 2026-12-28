/**
 * A provider URL fit for the logs (2026-11-26): Xtream puts the login in the
 * path (/movie/<user>/<pass>/1.mp4) and the old mask only hid the host, so every
 * direct play logged the username and password. Hides the path login, userinfo
 * (http://u:p@host) and username=/password=/mac= query values.
 */
const PATH_LOGIN = /\/(movie|series|live|timeshift)\/[^/?#]+\/[^/?#]+\//i;

function redactUrl(url) {
  return String(url || '')
    .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, '$1***@')
    .replace(PATH_LOGIN, '/$1/***/***/')
    .replace(/([?&](?:username|password|mac)=)[^&#\s]*/gi, '$1***');
}

/** Any provider URLs inside free text (ffmpeg's error output quotes them). */
const redactText = (text) => String(text || '').replace(/[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi, (u) => redactUrl(u));

module.exports = { redactUrl, redactText };
