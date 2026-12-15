import assert from 'node:assert/strict';

import { act, createElement, Fragment, useState } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("react-native", () => {
  const { createElement, useImperativeHandle, useLayoutEffect, useRef } = require("react");
  function PrivateRow({ id }) {
      useLayoutEffect(() => {
        globalThis.homeScrollFixture.privateRows.add(id);
        return () => globalThis.homeScrollFixture.privateRows.delete(id);
      }, [id]);
      return null;
    }
  const View = ({ onFocusCapture, onLayout, children, style }) => {
      if (onFocusCapture) globalThis.homeScrollFixture.rows.set(onFocusCapture, { onLayout, style });
      return children;
    };
  return { SectionList: ({ ref, ...props }) => {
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
    }, View, ActivityIndicator: () => null, Image: View, Pressable: View, Text: () => null, StyleSheet: {}, useWindowDimensions: () => ({}) };
});
jest.doMock("expo-router", () => ({ Redirect: () => null, useFocusEffect: () => {}, useLocalSearchParams: () => ({}), useRouter: () => ({}) }));
jest.doMock("react-native-gesture-handler/ReanimatedSwipeable", () => ({ __esModule: true, default: ({ children }) => children }));
jest.doMock("@/features/navigation/done-button", () => ({ exitScreen: () => {} }));
jest.doMock("@/features/feed/featured-invitation", () => ({ FeaturedInvitation: () => null }));
jest.doMock("@/demo-photos", () => ({ demoRoundPhoto: () => undefined }));
jest.doMock("@/design-system/ui", () => {
  const noop = () => null;
  return {
    GalleryIcon: () => null,
    Dialog: () => null,
    KeyboardLayout: ({ children }) => children, Button: noop, ErrorState: noop, LoadingState: noop, Divider: noop, IconButton: noop, iconButtonSize: 44, Notice: noop, OptionsButton: noop, Screen: noop, ScreenHeader: noop, SearchField: noop, SearchToggleButton: noop, SectionHeading: noop };
});
jest.doMock("@/media", () => ({ AuthenticatedImage: () => null }));
jest.doMock("@/features/rounds/round-deadline", () => ({ votingTimeLeft: () => undefined }));
jest.doMock("@/state", () => ({ useSession: () => ({}) }));
jest.doMock("@/design-system/tokens", () => ({ ...jest.requireActual("@/design-system/tokens/semantic"), listRowInsets: {}, radius: {}, spacing: {}, typography: {}, themedStyles: () => () => ({}), useColors: () => ({}) }));
jest.doMock("@/use-home-feed", () => ({ useHomeFeed: () => ({}) }));
jest.doMock("@/activity-read", () => ({ useActivityRead: () => ({}), useMarkActivityAfterLoad: () => {} }));
jest.doMock("@/push-open", () => ({ isNotificationId: () => false }));
jest.doMock("@/auth-return", () => ({ activityReturnPath: () => "" }));

const { FeedList } = require('../src/features/feed/feed-cards.tsx');
const layout = (y, height = 68) => ({ nativeEvent: { layout: { y, height } } });
const rows = [
  { title: 'December', data: [{ id: 'round-1' }, { id: 'round-2' }] },
  { title: 'November', data: [{ id: 'round-3' }, { id: 'round-4' }] },
];

test('a suspended grouped feed keeps its native viewport and reserves row heights while access is stale', async () => {
  const native = globalThis.homeScrollFixture = { rows: new Map(), commands: [], privateRows: new Set() };
  const reports = [];
  let downloads = 0;
  jest.spyOn(performance, 'now').mockImplementation(() => 40_000);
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
  await mountProvider(({ children }) => {
    const [state, setState] = useState({ feed: makeFeed('all', 40_000), suspended: false });
    setScreen = setState;
    return createElement(Fragment, null, createElement(FeedList, {
      ...state, view: 'rounds', searchVisible: true, emptyTitle: 'Empty',
    }), children);
  }, () => undefined);

  const viewport = native.viewport;
  const initialList = native.list;
  assert.deepEqual(native.list.sections.map(section => native.list.renderSectionHeader({ section }).props),
    [{ title: 'December', divided: true }, { title: 'November', divided: true }]);
  viewport.y = 8_819;
  await act(async () => {
    native.rows.get('round-3').onLayout(layout(8_800));
    native.list.onViewableItemsChanged({ viewableItems: [{ item: { id: 'round-3' } }] });
  });
  assert.ok(native.privateRows.has('round-3'));
  assert.deepEqual(reports, [['round-3']]);
  assert.strictEqual(native.list, initialList, 'scrolling ordinary rows should not render the feed again');

  await act(async () => setScreen({ feed: makeFeed('all', 40_000), suspended: true }));
  assert.strictEqual(native.viewport, viewport);
  assert.equal(viewport.y, 8_819);
  assert.equal(native.privateRows.size, 0);
  assert.equal(native.list.renderSectionHeader({ section: rows[0] }), null);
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
  assert.equal(native.list.renderSectionHeader({ section: rows[0] }), null);
  assert.deepEqual(native.rows.get('round-3').style.at(-1), { height: 68 });

  await act(async () => setScreen({ feed: makeFeed('all', 40_000), suspended: false }));
  assert.ok(native.privateRows.has('round-3'));
  assert.equal(viewport.y, 8_819);
  assert.deepEqual(native.commands, []);

  await act(async () => setScreen({ feed: makeFeed('filtered', 40_000), suspended: false }));
  assert.deepEqual(native.commands, [{ y: 0, animated: false }]);
});
