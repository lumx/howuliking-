module.exports = {
  preset: 'jest-expo',
  testMatch: ['<rootDir>/test/**/*.ui.test.[jt]s?(x)'],
  moduleNameMapper: { '^react-native-reanimated/mock$': '<rootDir>/test/mock-animation.cjs' },
  setupFilesAfterEnv: ['<rootDir>/test/setup-native.cjs'],
  restoreMocks: true,
  passWithNoTests: false,
};
