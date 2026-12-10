import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { createElement } from 'react';
import DataDownload from '../app/data-download';

const mockReadStatus = jest.fn();

jest.mock('expo-router', () => ({
  useFocusEffect: callback => require('react').useEffect(callback, [callback]),
  useLocalSearchParams: () => ({}),
  useRouter: () => ({}),
}));
jest.mock('expo-sharing', () => ({}));
jest.mock('@/api', () => ({
  api: { dataExport: (...args) => mockReadStatus(...args) },
}));
jest.mock('@/state', () => ({
  useSession: () => ({ sessionId: 'session', email: 'test@example.test', user: { id: 'account', username: 'test' } }),
}));
jest.mock('@/settings-action', () => ({
  useSettingsAction: () => ({ busy: false }),
  useSettingsStyles: () => ({ detail: {} }),
}));
jest.mock('@/theme', () => ({ useColors: () => ({}) }));
jest.mock('@/data-export-cache', () => ({}));
jest.mock('@/components/done-button', () => ({}));
jest.mock('@/components/ui', () => {
  const { createElement } = require('react');
  const { Pressable, Text } = require('react-native');
  return {
    Button: ({ label, onPress, disabled }) => createElement(Pressable, {
      accessibilityRole: 'button', accessibilityState: { disabled }, onPress, disabled,
    }, createElement(Text, null, label)),
    Notice: ({ message }) => message ? createElement(Text, null, message) : null,
    ScreenHeader: () => null,
    ScrollScreen: ({ children }) => children,
  };
});

beforeEach(() => {
  mockReadStatus.mockReset();
});

test('checking the same request shows progress and confirms the completed check', async () => {
  let resolveStatus;
  const preparing = { id: 'request', state: 'PREPARING' };
  mockReadStatus.mockResolvedValueOnce(preparing)
    .mockImplementationOnce(() => new Promise(resolve => { resolveStatus = resolve; }))
    .mockResolvedValueOnce({ id: 'request', state: 'READY', deliveryState: 'ACCEPTED' });
  await render(createElement(DataDownload));

  await fireEvent.press(await screen.findByRole('button', { name: 'Check status' }));
  const checking = screen.getByRole('button', { name: 'Checking status…' });
  expect(checking).toBeDisabled();
  await fireEvent.press(checking);
  await act(async () => { resolveStatus(preparing); });

  expect(screen.getByText(/^Last checked at/)).toBeOnTheScreen();
  expect(mockReadStatus).toHaveBeenCalledTimes(2);
  await fireEvent.press(screen.getByRole('button', { name: 'Check status' }));
  expect(await screen.findByText(/We sent the download email/)).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Resend download email' })).toBeEnabled();
  expect(screen.queryByText(/^Last checked at/)).toBeNull();
});

test('a failed refresh leaves the last known download available and offers another check', async () => {
  const ready = { id: 'request', state: 'READY', deliveryState: 'ACCEPTED' };
  mockReadStatus.mockResolvedValueOnce(ready)
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(ready);
  await render(createElement(DataDownload));

  await fireEvent.press(await screen.findByRole('button', { name: 'Check status' }));
  expect(await screen.findByText('Couldn’t check your download. Try again.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Resend download email' })).toBeEnabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Check status' }));
  expect(await screen.findByText(/^Last checked at/)).toBeOnTheScreen();
  expect(screen.queryByText('Couldn’t check your download. Try again.')).toBeNull();
});

test('an eligible account with no export can request a download', async () => {
  mockReadStatus.mockResolvedValueOnce({ state: 'NONE' });
  await render(createElement(DataDownload));
  expect(await screen.findByRole('button', { name: 'Request download' })).toBeEnabled();
});
