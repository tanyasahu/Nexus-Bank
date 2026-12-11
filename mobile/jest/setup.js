/* global jest */
// Native modules are mocked here so screens can be tested without a device (ADR-0042 §6).

require('react-native-safe-area-context/jest/mock');
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

jest.mock('react-native-screens', () => {
  const actual = jest.requireActual('react-native-screens');
  return { ...actual, enableScreens: jest.fn() };
});

jest.mock('react-native-linear-gradient', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: View };
});

jest.mock('react-native-svg', () => {
  const React = require('react');
  const { View } = require('react-native');
  const Stub = ({ children, testID }) => React.createElement(View, { testID }, children);
  return { __esModule: true, default: Stub, Svg: Stub, Path: Stub, Circle: Stub, Rect: Stub, G: Stub };
});

jest.mock('react-native-qrcode-svg', () => {
  const React = require('react');
  const { View } = require('react-native');
  // The QR value is exposed as accessibilityHint so tests can read what would be encoded.
  return { __esModule: true, default: ({ value }) => React.createElement(View, { testID: 'qr-code', accessibilityHint: value }) };
});

jest.mock('@react-native-clipboard/clipboard', () => ({ __esModule: true, default: { setString: jest.fn(), getString: jest.fn() } }));

// Camera: tests drive permission, the camera device and scans through global.__camera.
// `device: null` simulates a phone that reports no camera (the real-phone crash).
global.__camera = { status: 'authorized', granted: true, onScan: null, device: { id: 'back-camera' } };
jest.mock('react-native-vision-camera', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    useCameraPermission: () => ({
      status: global.__camera.status,
      hasPermission: global.__camera.status === 'authorized',
      canRequestPermission: global.__camera.status === 'not-determined',
      requestPermission: jest.fn(async () => global.__camera.granted),
    }),
    useCameraDevice: () => global.__camera.device ?? undefined,
    useCameraDevices: () => (global.__camera.device ? [global.__camera.device] : []),
    Camera: ({ isActive }) => React.createElement(View, { testID: 'camera', accessibilityState: { busy: !isActive } }),
  };
});
jest.mock('react-native-vision-camera-barcode-scanner', () => ({
  useBarcodeScannerOutput: ({ onBarcodeScanned }) => {
    global.__camera.onScan = (value) => onBarcodeScanned([{ rawValue: value, format: 'qr-code' }]);
    return { id: 'scanner-output' };
  },
}));
