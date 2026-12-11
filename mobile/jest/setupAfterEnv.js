const { configure } = require('@testing-library/react-native');

// Screens mount the real navigator; the first render in a file can take over a second on Windows.
configure({ asyncUtilTimeout: 5000 });
jest.setTimeout(30000);
