import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ResponseError } from '@howuliking/api-client';
import { createElement } from 'react';
import DataDownload from '../app/data-download';

const mockReadStatus = jest.fn();
const mockIsAvailable = jest.fn();
const mockShare = jest.fn();
const mockDownload = jest.fn();
const mockPush = jest.fn();
let mockFocused;
let mockParams;
const requestId = 'c610d159-4b13-46a2-920b-256761a80be3';

jest.mock('expo-router', () => ({
  useFocusEffect: callback => require('react').useEffect(() => mockFocused ? callback() : undefined, [callback, mockFocused]),
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('expo-sharing', () => ({
  isAvailableAsync: () => mockIsAvailable(),
  shareAsync: (...args) => mockShare(...args),
}));
jest.mock('@/api', () => ({
  api: {
    dataExport: (...args) => mockReadStatus(...args),
    downloadDataExport: (...args) => mockDownload(...args),
    recordDataExportLinkOpen: async () => {},
  },
  isApiSessionCurrent: () => true,
}));
jest.mock('@/state', () => ({
  useSession: () => ({ sessionId: 'session', email: 'test@example.test', user: { id: 'account', username: 'test' } }),
}));
jest.mock('@/settings-action', () => ({
  useSettingsAction: () => ({ busy: false, perform: action => action() }),
  useSettingsStyles: () => ({ detail: {} }),
}));
jest.mock('@/design-system/tokens', () => ({ useColors: () => ({}) }));
jest.mock('@/data-export-cache', () => ({
  withDataExportFile: callback => callback({ uri: 'cache://data.zip', writableStream: () => ({}) }),
}));
jest.mock('@/features/navigation/done-button', () => ({}));
jest.mock('@/design-system/ui', () => {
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
  mockIsAvailable.mockReset();
  mockShare.mockReset();
  mockDownload.mockReset();
  mockPush.mockReset();
  mockParams = {};
  mockFocused = true;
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
  expect(await screen.findByText(/Open the download link in your email/)).toBeOnTheScreen();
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

test('a session denial removes the last known export and its actions', async () => {
  mockReadStatus.mockResolvedValueOnce({ id: requestId, state: 'READY', deliveryState: 'ACCEPTED' })
    .mockRejectedValueOnce(new ResponseError(new Response(null, { status: 403 })));
  await render(createElement(DataDownload));

  await fireEvent.press(await screen.findByRole('button', { name: 'Check status' }));
  expect(await screen.findByText('Couldn’t check your download. Try again.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Resend download email' })).toBeNull();
  expect(screen.queryByText(`Request reference ${requestId}`)).toBeNull();
});

test('leaving the screen before the share capability check completes stops the download', async () => {
  mockParams = { request: requestId, '#': 'A'.repeat(43) };
  mockReadStatus.mockResolvedValueOnce({ id: requestId, state: 'READY' });
  let resolveSharing;
  mockIsAvailable.mockImplementationOnce(() => new Promise(resolve => { resolveSharing = resolve; }));
  const view = await render(createElement(DataDownload));

  await fireEvent.press(await screen.findByRole('button', { name: 'Download ZIP' }));
  mockFocused = false;
  await view.rerender(createElement(DataDownload));
  await act(async () => { resolveSharing(true); });

  expect(mockDownload).not.toHaveBeenCalled();
  expect(mockShare).not.toHaveBeenCalled();
});

test('leaving during the transfer aborts the stream before opening the share sheet', async () => {
  mockParams = { request: requestId, '#': 'A'.repeat(43) };
  mockReadStatus.mockResolvedValueOnce({ id: requestId, state: 'READY' });
  mockIsAvailable.mockResolvedValueOnce(true);
  let finishTransfer;
  const pipeTo = jest.fn(() => new Promise(resolve => { finishTransfer = resolve; }));
  mockDownload.mockResolvedValueOnce({ body: { pipeTo } });
  const view = await render(createElement(DataDownload));

  await fireEvent.press(await screen.findByRole('button', { name: 'Download ZIP' }));
  const signal = pipeTo.mock.calls[0][1].signal;
  mockFocused = false;
  await view.rerender(createElement(DataDownload));
  expect(signal.aborted).toBe(true);

  await act(async () => { finishTransfer(); });
  expect(mockShare).not.toHaveBeenCalled();
});
