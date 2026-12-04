import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, Fragment, useState } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const react = JSON.stringify(import.meta.resolve('react'));
registerProvider('/feed-cards.tsx', {
  'react-native': `import { createElement, useImperativeHandle, useLayoutEffect, useRef } from ${react};
    function PrivateRow({ id }) {
      useLayoutEffect(() => {
        globalThis.homeScrollFixture.privateRows.add(id);
        return () => globalThis.homeScrollFixture.privateRows.delete(id);
      }, [id]);
      return null;
    }
    export const SectionList = ({ ref, ...props }) => {
      const fixture = globalThis.homeScrollFixture;
      const viewport = useRef({ y: 0 });
      fixture.viewport = viewport.current;
      fixture.list = props;
      useImperativeHandle(ref, () => ({ getScrollResponder: () => ({ scrollTo: options => {
        viewport.current.y = options.y;
        fixture.commands.push(options);
      } }) }));
      return props.sections.flatMap(section => section.data.map(item => {
        const row = props.renderItem({ item, section });
        return createElement(props.CellRendererComponent, { key: item.id, cellKey: item.id, item, onFocusCapture: item.id },
          row?.type?.name === 'RoundRow' ? createElement(PrivateRow, { id: item.id }) : row);
      }));
    };
    export const View = ({ onFocusCapture, onLayout, children, style }) => {
      if (onFocusCapture) globalThis.homeScrollFixture.rows.set(onFocusCapture, { onLayout, style });
      return children;
    };
    export const ActivityIndicator = () => null, Image = View, Pressable = View, Text = () => null, StyleSheet = {}, useWindowDimensions = () => ({});`,
  'expo-router': 'export const Redirect = () => null, useFocusEffect = () => {}, useLocalSearchParams = () => ({}), useRouter = () => ({});',
  'react-native-gesture-handler/ReanimatedSwipeable': 'export default ({ children }) => children;',
  '@/feed-pages': `export * from ${JSON.stringify(import.meta.resolve('../src/feed-pages.ts'))};`,
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  '@/components/done-button': 'export const exitScreen = () => {};',
  '@/components/dialog': 'export const Dialog = () => null;',
  '@/components/featured-invitation': 'export const FeaturedInvitation = () => null;',
  '@/demo-photos': 'export const demoRoundPhoto = () => undefined;',
  '@/components/ui': `const noop = () => null;
    export const KeyboardLayout = ({ children }) => children;
    export const Button = noop, ErrorState = noop, Divider = noop, IconButton = noop, iconButtonSize = 44, Notice = noop,
      OptionsButton = noop, Screen = noop, ScreenHeader = noop, SearchField = noop, SearchToggleButton = noop, SectionHeading = noop;`,
  '@/media': 'export const AuthenticatedImage = () => null;',
  '@/round-deadline': 'export const votingTimeLeft = () => undefined;',
  '@/state': 'export const useSession = () => ({});',
  '@/theme': 'export const listRowInsets = {}, radius = {}, spacing = {}, typography = {}, themedStyles = () => () => ({}), useColors = () => ({});',
  '@/use-home-feed': 'export const useHomeFeed = () => ({});',
  '@/activity-read': 'export const useActivityRead = () => ({}), useMarkActivityAfterLoad = () => {};',
  '@/push-open': 'export const isNotificationId = () => false;',
  '@/auth-return': 'export const activityReturnPath = () => "";',
});

const { FeedList } = await import('../src/components/feed-cards.tsx');
const layout = (y, height = 68) => ({ nativeEvent: { layout: { y, height } } });
const rows = [
  { title: 'December', data: [{ id: 'round-1' }, { id: 'round-2' }] },
  { title: 'November', data: [{ id: 'round-3' }, { id: 'round-4' }] },
];

test('a suspended grouped feed keeps its native viewport and reserves row heights while access is stale', async t => {
  const native = globalThis.homeScrollFixture = { rows: new Map(), commands: [], privateRows: new Set() };
  const reports = [];
  let downloads = 0;
  t.mock.method(performance, 'now', () => 40_000);
  const makeFeed = (key, verifiedAt) => ({
    sections: rows,
    search: '',
    verified: new Map(rows.flatMap(section => section.data.map(({ id }) => [id, verifiedAt]))),
    viewChanged: ids => reports.push(ids),
    refresh: async () => { downloads++; },
    loadMore: () => { downloads++; },
    hasMore: true,
    scrollKey: key,
  });
  let setScreen;
  const screen = await mountProvider(({ children }) => {
    const [state, setState] = useState({ feed: makeFeed('all', 40_000), suspended: false });
    setScreen = setState;
    return createElement(Fragment, null, createElement(FeedList, {
      ...state, view: 'rounds', searchVisible: true, emptyTitle: 'Empty',
    }), children);
  }, () => undefined);
  t.after(() => screen.close());

  const viewport = native.viewport;
  viewport.y = 8_819;
  await act(async () => {
    native.rows.get('round-3').onLayout(layout(8_800));
    native.list.onViewableItemsChanged({ viewableItems: [{ item: { id: 'round-3' } }] });
  });
  assert.ok(native.privateRows.has('round-3'));
  assert.deepEqual(reports, [['round-3']]);

  await act(async () => setScreen({ feed: makeFeed('all', 40_000), suspended: true }));
  assert.strictEqual(native.viewport, viewport);
  assert.equal(viewport.y, 8_819);
  assert.equal(native.privateRows.size, 0);
  assert.deepEqual(native.rows.get('round-3').style.at(-1), { height: 68 });
  assert.equal(native.list.onEndReached, undefined);
  native.list.onRefresh();
  native.list.onViewableItemsChanged({ viewableItems: [] });
  assert.equal(downloads, 0);
  assert.deepEqual(reports, [['round-3']]);

  await act(async () => setScreen({ feed: makeFeed('all', 0), suspended: false }));
  assert.strictEqual(native.viewport, viewport);
  assert.equal(viewport.y, 8_819);
  assert.equal(native.privateRows.size, 0);
  assert.deepEqual(native.rows.get('round-3').style.at(-1), { height: 68 });

  await act(async () => setScreen({ feed: makeFeed('all', 40_000), suspended: false }));
  assert.ok(native.privateRows.has('round-3'));
  assert.equal(viewport.y, 8_819);
  assert.deepEqual(native.commands, []);

  await act(async () => setScreen({ feed: makeFeed('filtered', 40_000), suspended: false }));
  assert.deepEqual(native.commands, [{ y: 0, animated: false }]);
});
