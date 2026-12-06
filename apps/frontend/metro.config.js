// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro config is CommonJS
const { getSentryExpoConfig } = require('@sentry/react-native/metro');

// Expo's default config plus Sentry Debug IDs, so uploaded source maps match the bundle.
/** @type {import('expo/metro-config').MetroConfig} */
const config = getSentryExpoConfig(__dirname);

module.exports = config;
