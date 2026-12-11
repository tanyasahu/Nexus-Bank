module.exports = {
  preset: '@react-native/jest-preset',
  setupFiles: ['./jest/setup.js'],
  setupFilesAfterEnv: ['./jest/setupAfterEnv.js'],
  testPathIgnorePatterns: ['/node_modules/', '/e2e/', '/android/', '/ios/'],
  // ESM-only RN libraries that must go through Babel.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-native/.*|@react-navigation/.*|react-native-.*|@react-native-clipboard/.*)/)',
  ],
};
