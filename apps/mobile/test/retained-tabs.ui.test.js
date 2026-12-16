import { createElement } from 'react';
import { render } from '@testing-library/react-native';

const push = jest.fn();
const switchTab = jest.fn();
let bar;
let renderScene;
jest.doMock('expo-router', () => ({ useRouter: () => ({ push }) }));
jest.doMock('expo-router/ui', () => ({
  useTabsWithTriggers: () => ({ NavigationContent: ({ children }) => children }),
  useTabTrigger: () => ({
    getTrigger: name => name === 'index' ? { isFocused: true } : undefined,
    switchTab,
  }),
  TabSlot: ({ renderFn }) => { renderScene = renderFn; return null; },
}));
jest.doMock('@/features/navigation/main-tab-bar', () => ({
  DestinationBar: props => { bar = props; return null; },
}));
const { RetainedTabs } = require('../src/features/navigation/retained-tabs');

test('cold Android tabs can open Profile before it has a route key', async () => {
  await render(createElement(RetainedTabs));
  expect(bar.active).toBe('index');
  bar.onPress('index');
  bar.onPress('profile');
  bar.onPress('newRound');
  expect(switchTab).toHaveBeenCalledTimes(1);
  expect(switchTab).toHaveBeenCalledWith('profile', {});
  expect(push).toHaveBeenCalledWith('/new-round');
});

test('unvisited tabs stay unmounted and retained scenes cannot intercept touches', async () => {
  await render(createElement(RetainedTabs));
  const descriptor = { render: jest.fn(() => null) };
  expect(renderScene(descriptor, { loaded: false, isFocused: false })).toBeNull();
  expect(descriptor.render).not.toHaveBeenCalled();
  expect(renderScene(descriptor, { loaded: true, isFocused: false }).props.pointerEvents).toBe('none');
  expect(renderScene(descriptor, { loaded: false, isFocused: true }).props.pointerEvents).toBe('auto');
});
