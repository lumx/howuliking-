const { getSentryExpoConfig } = require('@sentry/react-native/metro');

const config = getSentryExpoConfig(__dirname);
const workerLimit = process.env.MOBILE_METRO_MAX_WORKERS;

if (workerLimit !== undefined) {
  const maxWorkers = Number(workerLimit);
  if (!Number.isSafeInteger(maxWorkers) || maxWorkers < 1) {
    throw new Error('MOBILE_METRO_MAX_WORKERS must be a positive integer.');
  }
  config.maxWorkers = Math.min(config.maxWorkers, maxWorkers);
}

module.exports = config;
