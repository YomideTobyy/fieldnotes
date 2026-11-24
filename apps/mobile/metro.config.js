// Metro (the bundler) settings. Only additions to Expo's defaults, which
// already handle this monorepo.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The web build of expo-sqlite runs SQLite as WebAssembly: bundle .wasm files.
if (!config.resolver.assetExts.includes('wasm')) {
  config.resolver.assetExts.push('wasm');
}

// ...and needs these two headers so the browser allows shared memory
// (SharedArrayBuffer). This covers the web development server; the test
// server (scripts/serve-web.mjs) sends them too. Phones don't need them.
const enhanceMiddleware = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, metroServer) => {
  const enhanced = enhanceMiddleware ? enhanceMiddleware(middleware, metroServer) : middleware;
  return (req, res, next) => {
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    return enhanced(req, res, next);
  };
};

module.exports = config;
