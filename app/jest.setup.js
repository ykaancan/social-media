/* eslint-disable @typescript-eslint/no-require-imports */
// react-native-worklets' own jest mock (the Worklets testing guide's
// recommended setup). Without it the jest resolver loads the web build of
// worklets, whose getUIRuntimeHolder() throws; gesture-handler 3 calls that
// function on import (installUIRuntimeBindings), which fails the suite.
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));

// Reanimated's jest helpers: install the mocked animation clock so
// withTiming/withRepeat resolve synchronously in tests.
try {
  require('react-native-reanimated').setUpTests();
} catch {
  // setUpTests is only present in dev builds of reanimated; the mock preset
  // still works without it.
}

// react-native-gesture-handler's own jest setup: mocks the native module so
// Gesture.Pan() and <GestureDetector> render in tests (patterns/Swipe).
require('react-native-gesture-handler/jestSetup');

// AsyncStorage has no native module under jest; the package ships its own
// in-memory mock (src/prefs reads and writes through it).
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
