jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

jest.mock('react-native-reanimated', () => require('./mock-animation.cjs'));

// Register the renderer cleanup before restoring real time.
require('@testing-library/react-native');

afterEach(() => {
  jest.useRealTimers();
});
