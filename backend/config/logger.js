/**
 * Logger utility for consistent logging throughout the application
 */
const winston = require('winston');
const DailyRotateFile = require('winston-daily-rotate-file');
const path = require('path');
const fs = require('fs');

// Ensure logs directory exists
const logDir = path.join(__dirname, '../logs');
if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir, { recursive: true });
}

// The streams and jobs processes write their own files (streams-combined-...): two processes
// rotating one file lose lines.
const prefix = process.env.LOG_NAME ? `${process.env.LOG_NAME}-` : '';

/**
 * Strip credentials before anything is written.
 *
 * Xtream and Stalker endpoints carry credentials in the URL, so any log line
 * quoting a stream or EPG URL publishes a working password. A scan of this
 * directory found 801 such occurrences. Logs get tailed, copied into issues,
 * shipped to aggregators and committed to gists — this is the last point where
 * we can guarantee they don't.
 *
 * Values are replaced, never the keys, so a redacted line still reads the same
 * and stays greppable.
 */
const REDACTIONS = [
  // http://user:pass@host
  [/(:\/\/)[^\/\s@"'`]+@/g, '$1[redacted]@'],
  // The same path forms in a full address, also when the line was cut off inside the login
  [/(:\/\/[^\/\s]+\/(?:live|movie|series|timeshift)\/)[^\/\s?#"'`]+(?:\/[^\/\s?#"'`]+)?/gi, '$1[redacted]/[redacted]'],
  // The short Xtream form: http://host/<user>/<pass>/<id>
  [/(:\/\/[^\/\s]+\/)[^\/\s?#"'`]+\/[^\/\s?#"'`]+(?=\/\d+(?:\.\w+)?(?:[\s?#"'`,.)]|$))/g, '$1[redacted]/[redacted]'],
  // ?password=… / &pass=… / ?username=… in query strings
  [/\b(password|pass|pwd|username|user|token|play_token|api_key|apikey|auth)=([^&\s"'`]+)/gi, '$1=[redacted]'],
  // Xtream path form: /live/<user>/<pass>/<id>, also /movie/ and /series/
  [/\/(live|movie|series)\/([^/\s]+)\/([^/\s]+)\//gi, '/$1/[redacted]/[redacted]/'],
  // The same without /live, in an access-log line of the user's own lists: GET /<user>/<pass>/<id>.ts
  [/\b((?:GET|HEAD) \/)(?!api\/|stream\/)[^/\s]+\/[^/\s]+(?=\/\d+(?:\.\w+)?(?:[\s?]|$))/g, '$1[redacted]/[redacted]'],
  // Stalker MAC cookies
  [/\bmac=([0-9A-Fa-f]{2}(?:(?::|%3A)[0-9A-Fa-f]{2}){2,})/gi, 'mac=[redacted]'],
  // Bearer tokens
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]{8,}=*/gi, '$1 [redacted]'],
];

const redact = (value) => {
  if (typeof value !== 'string') return value;
  let out = value;
  for (const [re, to] of REDACTIONS) out = out.replace(re, to);
  return out;
};

const redactFormat = winston.format((info) => {
  info.message = redact(info.message);
  if (info.stack) info.stack = redact(info.stack);
  return info;
})();

const customFormat = winston.format.combine(
  redactFormat,
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
  winston.format.printf(({ level, message, timestamp, stack }) => {
    if (stack) {
      return `${timestamp} [${level.toUpperCase()}]: ${message}\n${stack}`;
    }
    return `${timestamp} [${level.toUpperCase()}]: ${message}`;
  })
);

// Console format with colors for development
const consoleFormat = winston.format.combine(
  redactFormat,
  winston.format.colorize(),
  winston.format.timestamp({ format: 'HH:mm:ss' }),
  winston.format.printf(({ level, message, timestamp }) => {
    return `${timestamp} ${level}: ${message}`;
  })
);

// Daily rotate transport for combined logs
const combinedTransport = new DailyRotateFile({
  filename: path.join(logDir, `${prefix}combined-%DATE%.log`),
  datePattern: 'YYYY-MM-DD',
  maxSize: '20m',
  maxFiles: '7d', // Keep logs for 7 days
  format: customFormat
});

// Daily rotate transport for error logs
const errorTransport = new DailyRotateFile({
  filename: path.join(logDir, `${prefix}error-%DATE%.log`),
  datePattern: 'YYYY-MM-DD',
  level: 'error',
  maxSize: '20m',
  maxFiles: '14d', // Keep error logs for 14 days
  format: customFormat
});

// Create logger instance
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  transports: [
    // Console output with colors (only in development)
    new winston.transports.Console({
      format: consoleFormat,
      silent: process.env.NODE_ENV === 'production'
    }),

    // Daily rotating combined log
    combinedTransport,

    // Daily rotating error log
    errorTransport
  ],
  // Don't exit on error
  exitOnError: false
});

// Add stream for morgan HTTP logging
logger.stream = {
  write: function(message) {
    logger.info(message.trim());
  }
};

// Helper methods for structured logging
logger.logRequest = (method, url, user = 'anonymous') => {
  logger.info(`[REQUEST] ${method} ${url} from ${user}`);
};

logger.logResponse = (method, url, statusCode, duration) => {
  const level = statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info';
  logger[level](`[RESPONSE] ${method} ${url} ${statusCode} - ${duration}ms`);
};

logger.logError = (error, context = '') => {
  const message = context ? `${context}: ${error.message}` : error.message;
  logger.error(message, { stack: error.stack });
};

logger.redact = redact;

module.exports = logger;
