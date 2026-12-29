const metricsService = require('../../services/metricsService');

/** Counts every answer once, when it is sent: res.json calls res.send, and that calls res.end. */
module.exports = function countRequests(app) {
  app.use((req, res, next) => {
    res.on('finish', () => metricsService.trackRequest(req.route ? req.route.path : req.path, res.statusCode < 400));
    next();
  });
};
