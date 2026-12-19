import assert from 'node:assert/strict';
import { act } from 'react';
import { renderHook } from '@testing-library/react-native';
import { useTemplateListScroll } from '../src/features/templates/template-list-scroll';

const layout = height => ({ nativeEvent: { layout: { height } } });
const scroll = y => ({ nativeEvent: { contentOffset: { y } } });

test('tab offsets wait for fresh content, survive a temporarily short list, and reset for new searches', async () => {
  jest.useFakeTimers();
  const calls = [];
  const list = { scrollToOffset: ({ offset }) => calls.push(offset) };
  const mine = { current: { offset: 0 } };
  const discover = { current: { offset: 0 } };
  const view = await renderHook(({ position, key, ready }) => useTemplateListScroll(position, key, ready), {
    initialProps: { position: mine, key: '', ready: true },
  });
  const measure = async (height, viewport = 200) => {
    view.result.current.ref.current = list;
    await act(async () => {
      view.result.current.onLayout(layout(viewport));
      view.result.current.onContentSizeChange(320, height);
      jest.advanceTimersToNextFrame();
    });
  };
  try {
    await measure(900);
    view.result.current.onScroll(scroll(480));

    await view.rerender({ position: discover, key: 'cats', ready: true });
    await measure(800);
    assert.equal(calls.at(-1), 0);
    view.result.current.onScroll(scroll(350));

    await view.rerender({ position: mine, key: '', ready: false });
    await measure(300);
    view.result.current.onScroll(scroll(0));
    assert.equal(calls.at(-1), 0);
    assert.equal(mine.current.offset, 480);

    await view.rerender({ position: mine, key: '', ready: true });
    await measure(500);
    assert.equal(calls.at(-1), 300);
    view.result.current.onScroll(scroll(300));
    await measure(900);
    assert.equal(calls.at(-1), 480);

    await view.rerender({ position: discover, key: 'cats', ready: false });
    await view.rerender({ position: discover, key: 'cats', ready: true });
    await measure(800);
    assert.equal(calls.at(-1), 350);
    await view.rerender({ position: discover, key: 'dogs', ready: false });
    assert.equal(calls.at(-1), 0);
  } finally {
    await view.unmount();
    jest.useRealTimers();
  }
});
