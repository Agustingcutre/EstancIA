const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// La vista previa web de expo-sqlite carga SQLite como WebAssembly.
config.resolver.assetExts.push('wasm');
module.exports = config;
