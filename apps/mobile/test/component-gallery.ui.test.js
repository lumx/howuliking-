import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { createElement } from 'react';

jest.mock('expo-file-system', () => ({ File: jest.fn(), Paths: {} }));
jest.mock('@/state', () => ({ useSession: () => ({}) }));
jest.mock('@/media', () => ({}));
jest.mock('@/api', () => ({}));
jest.mock('@howuliking/api-client', () => ({}));
jest.mock('expo-router', () => ({ useIsFocused: () => true }));

const { default: ComponentGallery } = require('../dev/component-gallery.tsx');

test('component gallery exposes each shared control family and representative states', async () => {
  await render(createElement(ComponentGallery));

  expect(screen.getByText('@mira')).toBeOnTheScreen();
  expect(screen.getByText('Sam')).toBeOnTheScreen();
  expect(screen.getByText('A weekend away')).toBeOnTheScreen();
  expect(screen.getByText('Component gallery')).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Buttons' })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Forms' })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Selection' })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Chips and rating' })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Progress and icons' })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Feedback' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Primary' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Disabled' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Busy' }).props.accessibilityState.busy).toBe(true);
  expect(screen.getByLabelText('Name')).toBeOnTheScreen();
  expect(screen.getByRole('switch', { name: 'Notifications' })).toBeOnTheScreen();
  expect(screen.getByRole('tab', { name: 'First' })).toBeSelected();
  expect(screen.getByRole('radio', { name: '3 out of 5 for Rate this template' })).toBeOnTheScreen();
  expect(screen.getByRole('progressbar').props.accessibilityValue).toEqual({ min: 0, max: 100, now: 60 });

  await fireEvent.press(screen.getByRole('button', { name: 'Primary' }));
  expect(screen.getByText('Saved state')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('switch', { name: 'Notifications' }));
  expect(screen.getByRole('switch', { name: 'Notifications' }).props.accessibilityState.checked).toBe(false);
  await fireEvent.changeText(screen.getByLabelText('Verification code'), '12x34567');
  expect(screen.getByLabelText('Verification code').props.value).toBe('123456');
  await fireEvent.changeText(screen.getByLabelText('Search templates'), 'test');
  await fireEvent.press(screen.getByRole('button', { name: 'Clear search' }));
  expect(screen.queryByText('No results')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Preview screen header' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close preview' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Open dialog' }));
  expect(screen.getByRole('header', { name: 'Example dialog' })).toBeOnTheScreen();
});

test('ratings keep zero distinct from unanswered and lock submitted scores', async () => {
  await render(createElement(ComponentGallery));
  const choice = score => screen.getByRole('radio', { name: score + ' out of 5 for Rate this template' });
  const clear = () => screen.getByRole('button', { name: 'Clear rating' });
  expect(screen.getByText('Unanswered')).toBeOnTheScreen();
  expect(clear()).toBeDisabled();
  expect(choice(0)).not.toBeChecked();
  await fireEvent.press(choice(0));
  expect(choice(0)).toBeChecked();
  expect(screen.getByText('Rated 0 out of 5')).toBeOnTheScreen();
  await fireEvent.press(choice(5));
  expect(choice(0)).not.toBeChecked();
  expect(choice(5)).toBeChecked();
  await fireEvent.press(clear());
  expect(choice(5)).not.toBeChecked();
  expect(screen.getByText('Unanswered')).toBeOnTheScreen();
  const locked = screen.getByRole('radio', { name: '3 out of 5 for Submitted rating' });
  expect(locked).toBeDisabled();
  expect(locked).toBeChecked();
});

const { parsePreview, useGalleryScene } = require('../dev/use-gallery-scene.ts');
const { sceneNames, ScreenExample } = require('../dev/screen-examples.tsx');

test.each(sceneNames)('renders the %s example and returns to the gallery', async scene => {
  expect(parsePreview('0123456789abcdef:' + scene)?.scene).toBe(scene);
  const open = jest.fn();
  await render(createElement(ScreenExample, { scene, open }));
  await fireEvent.press(screen.getByRole('button', { name: 'Back to gallery' }));
  expect(open).toHaveBeenCalledWith(null);
});

test('gallery capture accepts only known scenes and ignores its own acknowledgements', () => {
  expect(parsePreview('0123456789abcdef:component-gallery').scene).toBeNull();
  expect(parsePreview('0123456789abcdef:unknown')).toBeUndefined();
  expect(parsePreview('ready:0123456789abcdef:home')).toBeUndefined();
  expect(parsePreview('0123456789abcdef:profile?user=1')).toBeUndefined();
});

test('gallery retries a transient acknowledgement failure after the scene commits', async () => {
  const { File } = require('expo-file-system');
  const { AppState } = require('react-native');
  const request = '0123456789abcdef:home';
  const write = jest.fn().mockImplementationOnce(() => { throw new Error('Cache unavailable'); });
  jest.useFakeTimers();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  File.mockImplementation(() => ({ exists: true, textSync: () => request, write }));
  try {
    const gallery = await renderHook(useGalleryScene);
    await act(async () => jest.advanceTimersByTime(200));
    expect(gallery.result.current.scene).toBe('home');
    await act(async () => jest.advanceTimersByTime(400));
    expect(write).toHaveBeenLastCalledWith('ready:' + request);
    expect(write).toHaveBeenCalledTimes(2);
    await gallery.unmount();
  } finally {
    AppState.currentState = previous;
    File.mockReset();
    jest.useRealTimers();
  }
});

test('offline retry opens a working ballot with zero separate from unanswered', async () => {
  await render(createElement(ComponentGallery));
  await fireEvent.press(screen.getByRole('button', { name: 'Offline recovery' }));
  expect(screen.getByText('You’re offline. Reconnect to load this round.')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  const review = () => screen.getByRole('button', { name: 'Review ratings' });
  expect(review()).toBeDisabled();
  for (const prompt of ['Song choice', 'Sing-along value', 'Would sing again']) {
    await fireEvent.press(screen.getByRole('radio', { name: '0 out of 5 for ' + prompt }));
  }
  expect(review()).toBeEnabled();
  await fireEvent.press(review());
  expect(screen.getByLabelText('Your rating for Song choice, 0 out of 5 stars')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Back to gallery' }));
  expect(screen.getByText('@mira')).toBeOnTheScreen();
  expect(screen.getByText('Sam')).toBeOnTheScreen();
  expect(screen.getByText('A weekend away')).toBeOnTheScreen();
  expect(screen.getByText('Component gallery')).toBeOnTheScreen();
});
