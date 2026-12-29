const logger = require('../../../config/logger');

/**
 * Parse XMLTV timestamp (format: 20231115140000 +0000)
 *
 * @param {string} timestamp - XMLTV timestamp string
 * @returns {Date} JavaScript Date object
 */
function parseXMLTVTimestamp(timestamp) {
  if (!timestamp) return null;

  // XMLTV format: YYYYMMDDHHmmss +ZZZZ
  // Example: 20231115140000 +0000
  const match = timestamp.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4})?$/);

  if (!match) {
    logger.warn(`[XMLTV Parser] Invalid timestamp format: ${timestamp}`);
    return null;
  }

  const [_, year, month, day, hour, minute, second, timezone] = match;

  // Create UTC date
  const date = new Date(Date.UTC(
    parseInt(year),
    parseInt(month) - 1, // Month is 0-indexed
    parseInt(day),
    parseInt(hour),
    parseInt(minute),
    parseInt(second)
  ));

  // Apply timezone offset if provided
  if (timezone) {
    const sign = timezone[0] === '+' ? -1 : 1; // Reversed because we're adjusting TO UTC
    const hours = parseInt(timezone.slice(1, 3));
    const minutes = parseInt(timezone.slice(3, 5));
    const offsetMs = sign * (hours * 60 + minutes) * 60 * 1000;
    date.setTime(date.getTime() + offsetMs);
  }

  return date;
}

module.exports = {
  parseXMLTVTimestamp
};
