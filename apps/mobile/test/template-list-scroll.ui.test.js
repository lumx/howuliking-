import assert from 'node:assert/strict';
import { act } from 'react';
import { renderHook } from '@testing-library/react-native';
import { createDirectoryView } from '../src/features/templates/discovery/directory-view';
import { createListPosition, useTemplateListScroll } from '../src/features/templates/template-list-scroll';

const layout = height => ({ nativeEvent: { layout: { height } } });
const scroll = y => ({ nativeEvent: { contentOffset: { y } } });

test('tab offsets wait for fresh content, survive a temporarily short list, and reset for new searches', async () => {
  jest.useFakeTimers();
  const calls = [];
  const list = { scrollToOffset: ({ offset }) => calls.push(offset) };
  const mine = createListPosition();
  const discover = createListPosition();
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
    assert.equal(mine.read().offset, 480);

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

test('directory state keeps filters and page depth per tab and clears results on denial', () => {
  const discover = createDirectoryView('artist');
  const favourites = createDirectoryView();

  assert.equal(discover.getFilters().q, '@artist');
  discover.saveFilters({ q: 'Film', tags: ['media'], minRating: 3.5, searchSort: 'rated' });
  discover.saveDepth('Film', 3);
  discover.position.write('Film', 850);

  assert.deepEqual(discover.getFilters(), { q: 'Film', tags: ['media'], minRating: 3.5, searchSort: 'rated' });
  assert.equal(discover.getDepth('Film'), 3);
  assert.equal(discover.getDepth('Other search'), 1);
  assert.equal(favourites.getFilters().q, '');
  assert.equal(favourites.getDepth('Film'), 1);
  assert.equal(favourites.position.read().offset, 0);

  discover.forgetResults();
  assert.equal(discover.getFilters().q, 'Film');
  assert.equal(discover.getDepth('Film'), 1);
  assert.equal(discover.position.read().offset, 0);
});
