import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { ResponseError } from '@howuliking/api-client';
import { createElement } from 'react';
import { Linking } from 'react-native';
import { useDataExport } from '../src/use-data-export';
import DataDownload from '../app/data-download';
import { profileReturnPath } from '../src/auth-return';
import { ActivityRow } from '../src/features/feed/cards/activity-row';

const mockReadStatus = jest.fn();
const mockIsAvailable = jest.fn();
const mockShare = jest.fn();
const mockDownload = jest.fn();
const mockPush = jest.fn();
const mockMarkRead = jest.fn();
let mockFocused;
let mockParams;
let mockSession;
const requestId = 'c610d159-4b13-46a2-920b-256761a80be3';
const notificationId = 'c610d159-4b13-46a2-920b-256761a80be4';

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
  apiBaseUrl: 'https://example.test', createApiConfiguration: config => config, isApiSessionCurrent: () => true,
}));
jest.mock('@howuliking/api-client', () => ({
  ...jest.requireActual('@howuliking/api-client'),
  DataExportsApi: class {
    constructor({ sessionId }) { this.session = sessionId; }
    getDataExport({ signal }) { return mockReadStatus(this.session, signal); }
    async downloadDataExportRaw({ id, xDataExportToken }, { signal }) {
      return { raw: await mockDownload(this.session, id, xDataExportToken, signal) };
    }
    async recordDataExportLinkOpen() {}
  },
}));
jest.mock('@/state', () => ({
  useSession: () => mockSession,
  AuthError: class AuthError extends Error {},
  CodeVerificationError: class CodeVerificationError extends Error {},
}));
jest.mock('@/activity-read', () => ({
  useActivityRead: () => ({ markRead: mockMarkRead }),
  useMarkActivityAfterLoad: (id, loaded) => {
    require('react').useEffect(() => { if (id && loaded) mockMarkRead(id); }, [id, loaded]);
  },
}));
jest.mock('@/design-system/tokens', () => ({ useColors: () => ({}), themedStyles: () => () => ({}) }));
jest.mock('@/data-export-cache', () => ({
  withDataExportFile: callback => callback({ uri: 'cache://data.zip', writableStream: () => ({}) }),
}));
jest.mock('@/features/navigation/done-button', () => ({}));
jest.mock('../src/features/feed/cards/styles', () => ({ useStyles: () => ({}) }));
jest.mock('../src/features/feed/cards/thumbnail', () => ({ Thumbnail: () => null }));
jest.mock('@/design-system/ui', () => {
  const { createElement, Fragment } = require('react');
  const { Pressable, Text } = require('react-native');
  const Button = ({ label, onPress, disabled }) => createElement(Pressable, {
    accessibilityRole: 'button', accessibilityState: { disabled }, onPress, disabled,
  }, createElement(Text, null, label));
  return {
    Button,
    GalleryIcon: () => null,
    IconButton: () => null,
    ErrorState: ({ message, action }) => createElement(Fragment, null,
      createElement(Text, null, message), createElement(Button, action)),
    Notice: ({ message, action }) => message ? createElement(Fragment, null,
      createElement(Text, null, message), action && createElement(Button, action)) : null,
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
  mockMarkRead.mockReset();
  mockParams = {};
  mockFocused = true;
  mockSession = { sessionId: 'session', email: 'test@example.test', user: { id: 'account', username: 'test' } };
});

test('an initial status failure offers retry and only a matching loaded request marks the inbox item', async () => {
  mockParams = { request: requestId, readNotificationId: notificationId };
  mockReadStatus.mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ id: requestId, state: 'READY', deliveryState: 'ACCEPTED' });
  await render(createElement(DataDownload));

  expect(mockMarkRead).not.toHaveBeenCalled();
  expect(await screen.findByText('Couldn’t check your download. Try again.')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText(/Open the download link/)).toBeOnTheScreen();
  expect(mockMarkRead).toHaveBeenCalledWith(notificationId);
});

test('opening a download notification passes the unread item to its destination without marking it', async () => {
  const item = { id: notificationId, entityId: requestId, kind: 'DATA_EXPORT_READY', unread: true, createdAt: new Date() };
  await render(createElement(ActivityRow, { item, view: 'notifications' }));
  await fireEvent.press(screen.getByRole('button', { name: /Unread, Your data download is ready/ }));

  expect(mockPush).toHaveBeenCalledWith({ pathname: '/data-download', params: { request: requestId, readNotificationId: notificationId } });
  expect(mockMarkRead).not.toHaveBeenCalled();
});

test('opening an older download leaves its notification unread', async () => {
  mockParams = { request: requestId, readNotificationId: notificationId };
  mockReadStatus.mockResolvedValueOnce({ id: notificationId, state: 'READY', deliveryState: 'ACCEPTED' });
  await render(createElement(DataDownload));

  expect(await screen.findByText(/This link belongs to an older request/)).toBeOnTheScreen();
  expect(mockMarkRead).not.toHaveBeenCalled();
});

test('the return route accepts a canonical download notification without adding metadata to secret links', () => {
  const inbox = `/data-download?request=${requestId}&readNotificationId=${notificationId}`;
  const secret = 'A'.repeat(43);
  expect(profileReturnPath(inbox)).toBe(inbox);
  expect(profileReturnPath(`${inbox}#${secret}`)).toBeUndefined();
  expect(profileReturnPath(`${inbox}&readNotificationId=${notificationId}`)).toBeUndefined();
  expect(profileReturnPath('/settings/email?verify=1&fromDownload=1')).toBe('/settings/email?verify=1&fromDownload=1');
});

test('the email verification navigation preserves a download link on its original screen', async () => {
  mockParams = { request: requestId, '#': 'A'.repeat(43) };
  mockReadStatus.mockResolvedValueOnce({ id: requestId, state: 'READY', deliveryState: 'UNVERIFIED_EMAIL' });
  await render(createElement(DataDownload));
  await fireEvent.press(await screen.findByRole('button', { name: 'Verify email' }));
  expect(mockPush).toHaveBeenCalledWith('/settings/email?verify=1&fromDownload=1');
});

test('a store review support error stays visible and the action can be retried', async () => {
  mockSession.email = 'host-123456789abc@review.howuliking.test';
  const open = jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('OS error')).mockResolvedValueOnce(true);
  try {
    await render(createElement(DataDownload));
    const support = screen.getByRole('button', { name: 'Contact support' });
    await fireEvent.press(support);
    expect(await screen.findByText('Couldn’t open support. Try again.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Contact support' }));
    expect(open).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Couldn’t open support. Try again.')).toBeNull();
  } finally {
    open.mockRestore();
  }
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
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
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

test('an expired download keeps the request reference inside support details', async () => {
  mockReadStatus.mockResolvedValueOnce({ id: requestId, state: 'EXPIRED' });
  await render(createElement(DataDownload));
  expect(await screen.findByText('Your download expired. Request a new copy.')).toBeOnTheScreen();
  const reference = `Request reference ${requestId}`;
  expect(screen.queryByText(reference)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Show support details' }));
  expect(screen.getByText(reference)).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Hide support details' }));
  expect(screen.queryByText(reference)).toBeNull();
});

test('status checks share a read and a newer server receipt wins over its late response', async () => {
  const pending = Promise.withResolvers();
  mockReadStatus.mockReturnValueOnce(pending.promise);
  const view = await renderHook(() => useDataExport('session'));
  try {
    const refresh = view.result.current.refresh();
    expect(mockReadStatus).toHaveBeenCalledTimes(1);
    const receipt = { id: requestId, state: 'PREPARING' };
    await act(async () => view.result.current.setStatus(receipt));
    expect(mockReadStatus.mock.calls[0][1].aborted).toBe(true);
    await act(async () => { pending.resolve({ state: 'NONE' }); await refresh; });
    await waitFor(() => expect(view.result.current.status).toEqual(receipt));
    mockReadStatus.mockRejectedValueOnce(new ResponseError(new Response(null, { status: 403 })));
    await act(async () => { await view.result.current.refresh(); });
    await waitFor(() => expect(view.result.current.status).toBeUndefined());
    mockReadStatus.mockRejectedValueOnce(new Error('Offline'));
    await act(async () => { await view.result.current.refresh(); });
    expect(view.result.current.status).toBeUndefined();
  } finally { await view.unmount(); }
});
