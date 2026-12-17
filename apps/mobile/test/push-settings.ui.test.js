import { act } from 'react';
import { mountProvider } from './mount-provider';

const fixture = { sync: jest.fn(), close: jest.fn(), remove: jest.fn() };
jest.doMock('react-native', () => ({ AppState: {
  currentState: 'active',
  addEventListener: (_, listener) => { fixture.foreground = listener; return { remove() {} }; },
} }));
jest.doMock('expo-network', () => ({
  getNetworkStateAsync: async () => ({ isConnected: true }),
  addNetworkStateListener: listener => { fixture.network = listener; return { remove: fixture.remove }; },
}));
jest.doMock('@/state', () => ({ useSession: () => ({
  user: { username: 'test' }, sessionId: 'session', sessionAccountId: 'account', providerSessionId: 'provider',
}) }));
jest.doMock('@/push', () => ({ phoneSubscription: () => fixture }));
jest.doMock('@/push-platform', () => ({ pushEnabled: true, firebasePush: false }));
jest.doMock('@/design-system/ui', () => ({}));

const { PushSettingsProvider, usePushSettings } = require('../src/push-settings.tsx');

test('device sync ignores connected updates and still runs on reconnect, foreground and explicit changes', async () => {
  const app = await mountProvider(PushSettingsProvider, usePushSettings);
  try {
    fixture.network({ isConnected: true });
    fixture.network({ isConnected: true });
    expect(fixture.sync).toHaveBeenCalledTimes(1);
    fixture.network({ isConnected: false });
    fixture.network({ isConnected: true });
    fixture.network({ isConnected: true });
    expect(fixture.sync).toHaveBeenCalledTimes(2);
    fixture.foreground('active');
    expect(fixture.sync).toHaveBeenCalledTimes(3);
    await act(async () => app.state.sync(false));
    expect(fixture.sync).toHaveBeenLastCalledWith(false);
  } finally { await app.close(); }
  expect(fixture.remove).toHaveBeenCalledTimes(1);
  expect(fixture.close).toHaveBeenCalledTimes(1);
});
