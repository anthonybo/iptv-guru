const os = require('os');

/**
 * Get the local network IP address of the server
 * (Same logic as /api/network-info endpoint used for Chromecast)
 */
function getServerIpAddress() {
  const networkInterfaces = os.networkInterfaces();
  const addresses = [];

  // Find all non-internal IPv4 addresses
  Object.keys(networkInterfaces).forEach(interfaceName => {
    networkInterfaces[interfaceName].forEach(iface => {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push(iface.address);
      }
    });
  });

  // Return the first valid address, or localhost if none found
  return addresses.length > 0 ? addresses[0] : 'localhost';
}

module.exports = { getServerIpAddress };
