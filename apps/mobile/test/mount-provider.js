import { createElement } from 'react';
import { renderHook } from '@testing-library/react-native';

export async function mountProvider(Provider, useControls, props = {}) {
  const view = await renderHook(useControls, {
    wrapper: ({ children }) => createElement(Provider, props, children),
  });
  return { get state() { return view.result.current; }, close: view.unmount };
}

const cleanups = [];

export function afterTest(cleanup) {
  cleanups.push(cleanup);
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
