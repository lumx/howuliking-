import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const react = JSON.stringify(import.meta.resolve('react'));
registerProvider('template-discovery.tsx', {
  '@react-native-async-storage/async-storage': `export default {
    getItem: async key => fixture.storage?.get(key) ?? null,
    setItem: async (key, value) => fixture.storage.set(key, value),
  };`,
  './safety-report-dialog': 'export const SafetyReportDialog = props => { fixture.reportDialog = props; return null; };',
  'expo-router': `import { useEffect } from ${react}; export const useFocusEffect = cb => useEffect(cb, [cb]); export const useRouter = () => ({});`,
  'react-native': `
    import { createElement, Fragment } from ${react};
    export const ActivityIndicator = () => null, Alert = {}, Share = {}, StyleSheet = { hairlineWidth: 1 };
    export function View({ children, style }) {
      const onPress = children?.[0]?.props?.onPress;
      if (onPress) fixture.cardStyles?.set(onPress, Object.assign({}, ...[style].flat().filter(Boolean)));
      return children;
    }
    export function Text({ accessibilityRole, children }) {
      if (typeof children === 'string') {
        fixture.text?.add(children);
        if (children.startsWith('@singer ·')) fixture.header = children;
        if (accessibilityRole === 'header' && children !== 'Questions in this set') fixture.resultsHeading = children;
      }
      return null;
    }
    export function Pressable({ accessibilityLabel, children, onPress }) {
      fixture.expand = onPress;
      fixture.listingLabel = accessibilityLabel;
      fixture.previews?.set(accessibilityLabel, onPress);
      return children;
    }
    export function FlatList(props) {
      fixture.list = props;
      return createElement(Fragment, null, props.ListHeaderComponent,
        (fixture.podium ? props.data : props.data.slice(0, 1)).map((item, index) =>
          createElement(Fragment, {key: item.id}, props.renderItem({ item, index }))));
    }`,
  '@howuliking/api-client': `
    export class DiscoveryApi {
      searchListings(params) { return fixture.search(params.cursor, params); }
      getTemplateAuthorStats({ username }) { return fixture.stats(username); }
      rateTemplate({ templateStars }) { return fixture.rate(templateStars.stars); }
    }
    export class TemplatesApi {
      getPublicTemplate({ shareId }) { return fixture.read ? fixture.read(shareId) : { listing: fixture.current, questions: ['Sound?'] }; }
    }
    export class ModerationApi {}`,
  '@/api': 'export const apiBaseUrl = "", createApiConfiguration = () => ({}), isApiSessionCurrent = () => fixture.currentSession !== false;',
  '@/api-errors': 'export const accessDenialStatus = () => undefined, describeApiError = error => ({ message: error.message, status: error.status });',
  '@/phone-templates': 'export const matchesPublicSnapshot = () => false, savePhoneCopy = (...args) => fixture.savePhoneCopy(...args);',
  '@/use-directory': 'export const templateRow = row => row;',
  '@/save-template': 'export const copyOrRetryTemplate = () => {};',
  './ui': `export const SearchField = ({ onChangeText }) => { fixture.query = onChangeText; return null; }, Divider = () => null, ErrorState = () => null;
    export const Button = props => {
      if (props.label.startsWith('Filter and sort')) fixture.filter = props.onPress;
      if (props.label === 'Set as my default') fixture.saveDefault = props.onPress;
      if (props.label === 'Use template') fixture.useTemplate = props.onPress;
      if (props.label === 'Report') {
        fixture.report = props;
        fixture.reports?.set(props.accessibilityLabel, props.onPress);
      }
      return null;
    };
    export const Notice = props => { if (props.message) fixture.notice = props; return null; };
    export const ButtonRow = ({ children }) => children;
    export const IconButton = () => null;`,
  '@/client-policy': 'export const searchDebounceMs = 1;',
  '@/use-focused-reload': `export * from ${JSON.stringify(import.meta.resolve('../src/use-focused-reload.ts'))};`,
  './template-tags': 'export const TagPicker = () => null, TemplateTags = () => null, templateTagLabel = id => id;',
  './template-art': 'export const TemplateCover = () => null, TemplateThumbnail = () => null;',
  './listing-podium': `import { useLayoutEffect } from ${react};
    export const templatePositions = [1, 2, 3];
    export function TemplateHighlight({template, position, expanded, useCount}) {
      useLayoutEffect(() => {
        fixture.podium.set(template.id, {position, expanded, useCount});
        return () => { fixture.podium.delete(template.id); };
      }, [template.id, position, expanded, useCount]);
      return null;
    }`,
  './dialog': 'export const Dialog = ({children, onClose}) => { fixture.done = onClose; return children; };',
  './action-row': 'export const ChoiceRow = ({label, onPress}) => { fixture.sorts?.set(label, onPress); return null; };',
  './gallery-icon': 'export const TopicIcon = () => null, GalleryIcon = () => null;',
  './star-score': 'export const StarPicker = ({ onChange }) => { fixture.rateTemplate = onChange; return null; };',
  '@/theme': `export const spacing = { sm: 8, md: 16, lg: 24 }, listRowInsets = { paddingHorizontal: spacing.sm },
    typography = {}, useColors = () => ({}), themedStyles = factory => () => factory(useColors());`,
});

const { DirectoryBrowser, ListingCard } = await import('../src/components/template-discovery.tsx');
const listing = { id: 'a', shareId: 'a', name: 'Karaoke', author: 'singer', questionCount: 1,
  ratingCount: 0, starSum: 0, tagIds: [], saved: true, listed: true };
const template = { listing, questions: ['Sound?'] };

test('a collapsed template card opens a report for its public share ID and hides the action for its author', async () => {
  for (const owned of [false, true]) {
    const fixture = globalThis.fixture = {};
    const screen = await mountProvider(ListingCard, () => null, { summary: { ...listing, shareId: 'public-edition', owned },
      sessionId: 'session', owner: 'viewer', signal: new AbortController().signal, onUse() {}, onAuthor() {}, onUnavailable() {} });
    try {
      assert.equal(fixture.useTemplate, undefined);
      if (owned) assert.equal(fixture.report, undefined);
      else {
        assert.equal(fixture.report.accessibilityLabel, 'Report template Karaoke');
        await act(async () => fixture.report.onPress());
        assert.equal(fixture.reportDialog.type, 'TEMPLATE');
        assert.equal(fixture.reportDialog.target, 'public-edition');
      }
    } finally {
      await screen.close();
      delete globalThis.fixture;
    }
  }
});

test('losing a listed action keeps an accessible link and removes a confirmed inaccessible template', async () => {
  const missing = Object.assign(new Error('This template is no longer available.'), { status: 404 });
  for (const templateReadable of [true, false]) {
    const fixture = globalThis.fixture = {
      read() {
        if (!templateReadable) throw missing;
        return { ...template, listing: { ...listing, listed: false } };
      },
      rate() { throw missing; },
    };
    let unavailable = 0;
    const screen = await mountProvider(ListingCard, () => null, { summary: listing, initial: template,
      sessionId: 'session', owner: 'viewer', signal: new AbortController().signal, onUse() {}, onAuthor() {},
      onUnavailable() { unavailable++; } });
    try {
      await act(async () => fixture.rateTemplate(5));
      assert.equal(unavailable, templateReadable ? 0 : 1);
      if (templateReadable) assert.equal(fixture.notice.message, 'This template is now shared by link only.');
    } finally {
      await screen.close();
      delete globalThis.fixture;
    }
  }
});

test('a saved phone copy does not open a draft after the listing visit or session ends', async () => {
  for (const signOut of [false, true]) {
    const signal = new AbortController();
    const saved = Promise.withResolvers();
    const fixture = globalThis.fixture = {
      current: listing,
      savePhoneCopy() { return saved.promise; },
    };
    const openedDrafts = [];
    const screen = await mountProvider(ListingCard, () => null, { summary: listing, initial: template,
      sessionId: 'session', owner: 'viewer', signal: signal.signal, onUse(id) { openedDrafts.push(id); }, onAuthor() {}, onUnavailable() {} });
    try {
      await act(async () => fixture.useTemplate());
      if (signOut) fixture.currentSession = false;
      else signal.abort();
      await act(async () => saved.resolve('phone-a'));
      assert.deepEqual(openedDrafts, []);
    } finally {
      await screen.close();
      delete globalThis.fixture;
    }
  }
});

test('author ratings refresh from the server while the scrolled portfolio keeps its loaded pages', async () => {
  const first = listing;
  const second = { ...first, id: 'b', shareId: 'b', name: 'Brunch' };
  const calls = { cursors: [], authors: [], votes: [] };
  const lastPage = Promise.withResolvers();
  const fixture = globalThis.fixture = {
    current: { ...first, ratingCount: 1, starSum: 4 },
    search(cursor) {
      calls.cursors.push(cursor);
      if (cursor === 'page3') return lastPage.promise;
      return cursor ? { items: [second], nextCursor: 'page3' } : { items: [first], nextCursor: 'page2',
        authorTemplateCount: 2, authorRatingCount: 0, authorStarSum: 0 };
    },
    stats(username) {
      calls.authors.push(username);
      if (!this.current.listed) return { authorTemplateCount: 0, authorRatingCount: 0, authorStarSum: 0 };
      return { authorTemplateCount: 2, authorRatingCount: this.current.ratingCount, authorStarSum: this.current.starSum };
    },
    rate(stars) {
      calls.votes.push(stars);
      this.current = { ...this.current, myRating: stars, ratingCount: 2, starSum: 4 + stars };
    },
  };
  const screen = await mountProvider(DirectoryBrowser, () => null,
    { sessionId: 'session', owner: 'viewer', initialAuthor: 'singer', favourites: false, onUse() {} });
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
    await act(async () => fixture.list.onEndReached());
    assert.equal(fixture.header, '@singer · 2 templates · No portfolio ratings yet');
    await act(async () => fixture.expand());
    assert.equal(fixture.header, '@singer · 2 templates · Portfolio rating 4.0 out of 5 (1 rating)');
    assert.match(fixture.listingLabel, /Template rating 4.0 out of 5/);
    await act(async () => fixture.rateTemplate(5));
    assert.equal(fixture.header, '@singer · 2 templates · Portfolio rating 4.5 out of 5 (2 ratings)');
    assert.deepEqual(fixture.list.data.map(row => row.id), ['a', 'b']);
    assert.deepEqual(calls, { cursors: [undefined, 'page2'], authors: ['singer', 'singer'], votes: [5] });

    // The author disappears while the next page is in flight.
    await act(async () => fixture.list.onEndReached());
    fixture.current = { ...fixture.current, listed: false };
    await act(async () => fixture.expand()); // collapse
    await act(async () => fixture.expand()); // reopen and recheck visibility
    assert.deepEqual(fixture.list.data, []);
    await act(async () => lastPage.resolve({ items: [second] }));
    assert.deepEqual(fixture.list.data, []);
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('a rejected rating with a transient access check can be retried without repeating the rating', async () => {
  const rejection = Object.assign(new Error('Save the current listing to rate it.'), { status: 403 });
  let reads = 0;
  let votes = 0;
  let unavailable = 0;
  const fixture = globalThis.fixture = {
    read() {
      if (++reads === 1) throw new Error('The service is temporarily unavailable.');
      return template;
    },
    rate() { votes++; throw rejection; },
  };
  const screen = await mountProvider(ListingCard, () => null, { summary: listing, initial: template,
    sessionId: 'session', owner: 'viewer', signal: new AbortController().signal, onUse() {}, onAuthor() {},
    onUnavailable() { unavailable++; } });
  try {
    await act(async () => fixture.rateTemplate(5));
    assert.equal(unavailable, 0);
    assert.equal(fixture.notice.message, 'The service is temporarily unavailable.');
    assert.equal(fixture.notice.action.label, 'Retry');
    await act(async () => fixture.notice.action.onPress());
    assert.equal(reads, 2);
    assert.equal(votes, 1);
    assert.equal(unavailable, 0);
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

async function settleSearch() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
}

async function chooseSort(fixture, label) {
  await act(async () => fixture.filter());
  await act(async () => fixture.sorts.get(label)());
  await act(async () => fixture.done());
  await settleSearch();
}

test('Discover restores an account’s saved browse sort and starts text searches with Best match', async () => {
  const requests = [];
  const fixture = globalThis.fixture = {
    storage: new Map(), sorts: new Map(),
    search(_cursor, params) { requests.push(params); return { items: [] }; },
  };
  const open = owner => mountProvider(DirectoryBrowser, () => null, {
    sessionId: 'session', owner, favourites: false, onUse() {},
  });
  let screen = await open('viewer');
  try {
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'newest');
    await act(async () => fixture.filter());
    await act(async () => fixture.sorts.get('Most used')());
    await act(async () => fixture.saveDefault());
    await act(async () => fixture.done());
    assert.equal(fixture.storage.get('hul-discover-sort:viewer'), 'used');
    await screen.close();
    screen = await open('viewer');
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'used');
    await act(async () => fixture.query('Games'));
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'match');
    await act(async () => fixture.query(''));
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'used');
    await chooseSort(fixture, 'Top rated');
    assert.equal(requests.at(-1).sort, 'rated');
    assert.equal(fixture.storage.get('hul-discover-sort:viewer'), 'used');
    await screen.close();
    fixture.storage.set('hul-discover-sort:other', 'toString');
    screen = await open('other');
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'newest');
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('Discover medals follow the server order across pages and open a usable template preview', async () => {
  const entries = [
    ['z', 'Karaoke', 9], ['b', 'Game night', 9], ['a', 'Pizza', 3], ['c', 'Brunch', 2], ['d', 'Trivia', 0],
  ].map(([id, name, useCount]) => ({ ...listing, id, name, shareId: id, useCount }));
  const fourth = entries[3];
  fourth.description = 'Choose a weekend menu.';
  const requests = [];
  const fixture = globalThis.fixture = {
    podium: new Map(), previews: new Map(), reports: new Map(), sorts: new Map(), text: new Set(), cardStyles: new Map(),
    read: shareId => ({ listing: entries.find(entry => entry.shareId === shareId), questions: ['Your pick?'] }),
    savePhoneCopy: (_owner, _session, detail) => 'phone-' + detail.listing.id,
    search(cursor, params) {
      requests.push(params);
      if (params.q) return { items: entries.filter(entry => entry.name.includes(params.q)) };
      return cursor ? { items: entries.slice(1) } : { items: entries.slice(0, 2), nextCursor: 'next' };
    },
  };
  const drafts = [];
  const screen = await mountProvider(DirectoryBrowser, () => null, {
    sessionId: 'session', owner: 'viewer', favourites: false, onUse: id => drafts.push(id),
  });
  try {
    await settleSearch();
    assert.equal(fixture.podium.size, 0);
    assert.equal(fixture.resultsHeading, 'From the directory');
    await chooseSort(fixture, 'Most used');
    assert.equal(requests.at(-1).sort, 'used');
    assert.equal(fixture.resultsHeading, 'Most-used templates');

    const ranks = () => fixture.list.data.map(item => fixture.podium.get(item.id)?.position);
    assert.deepEqual(ranks(), [1, 2]);
    await act(async () => fixture.list.onEndReached());
    assert.equal(requests.at(-1).cursor, 'next');
    assert.deepEqual(fixture.list.data.map(item => item.id), entries.map(item => item.id));
    assert.deepEqual(ranks(), [1, 2, 3, undefined, undefined]);
    const horizontalInset = ({ paddingHorizontal, marginHorizontal }) => (paddingHorizontal ?? 0) + (marginHorizontal ?? 0);
    assert.equal(horizontalInset(fixture.list.contentContainerStyle), 0);
    assert.deepEqual([...fixture.previews.values()].slice(-entries.length)
      .map(onPress => horizontalInset(fixture.cardStyles.get(onPress))), [0, 0, 0, 8, 8]);

    const winner = [...fixture.previews.keys()].find(label => label.includes('Karaoke') && /rank 1\b/i.test(label));
    assert.ok(winner);
    assert.match(winner, /9 measured uses/);
    await act(async () => fixture.previews.get(winner)());
    assert.equal(fixture.podium.get('z').expanded, true);
    await act(async () => fixture.useTemplate());
    assert.deepEqual(drafts, ['phone-z']);
    await act(async () => fixture.reports.get('Report template Karaoke')());
    assert.equal(fixture.reportDialog.target, 'z');
    await act(async () => fixture.reportDialog.onClose());
    await act(async () => fixture.previews.get(winner)());
    assert.equal(fixture.podium.get('z').expanded, false);

    const fourthReport = 'Report template Brunch';
    assert.equal(fixture.text.has(fourth.description), false);
    assert.equal(fixture.reports.has(fourthReport), false);
    const fourthLabel = [...fixture.previews.keys()].find(label => label.includes('Brunch'));
    await act(async () => fixture.previews.get(fourthLabel)());
    assert.ok(fixture.text.has(fourth.description));
    assert.ok(fixture.reports.has(fourthReport));
    await act(async () => fixture.useTemplate());
    assert.deepEqual(drafts, ['phone-z', 'phone-c']);
    await act(async () => fixture.previews.get(fourthLabel)());

    fixture.previews.clear();
    fixture.reports.clear();
    fixture.text.clear();
    await act(async () => fixture.query('Brunch'));
    await settleSearch();
    assert.equal(requests.at(-1).q, 'Brunch');
    assert.deepEqual(fixture.list.data.map(item => item.id), [fourth.id]);
    assert.equal(fixture.podium.size, 0);
    assert.equal(fixture.resultsHeading, 'From the directory');
    assert.ok(fixture.text.has(fourth.description));
    assert.equal(requests.at(-1).sort, 'match');
    await chooseSort(fixture, 'Most used');
    assert.ok([...fixture.previews.keys()].some(label => label.includes('Brunch') && label.includes('2 measured uses')));
    await act(async () => fixture.reports.get(fourthReport)());
    assert.equal(fixture.reportDialog.target, fourth.shareId);
    await act(async () => fixture.query('Unknown template'));
    await settleSearch();
    assert.equal(fixture.list.data.length, 0);
    const clear = fixture.list.ListEmptyComponent.props.children[1];
    assert.equal(clear.props.label, 'Clear search and filters');
    await act(async () => clear.props.onPress());
    await settleSearch();
    assert.equal(requests.at(-1).q, '');
    assert.equal(requests.at(-1).sort, 'newest');
    assert.equal(requests.at(-1).tags, '');
    assert.ok(fixture.list.data.length > 0);
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('Favourites highlight the first three in display order and use medals only for measured sorts', async () => {
  for (const [favourites, useCounts, medalIds] of [
    [false, [1, 0, 0, 0], ['0']],
    [true, [1, 0, 0, 0], ['0']],
    [true, [0, 0, 0, 0], []],
    [false, [0, 0, 0, 0], []],
  ]) {
    const entries = useCounts.map((useCount, index) => ({ ...listing, id: String(index),
      name: `Template ${index}`, shareId: String(index), favourited: favourites, useCount }));
    const fixture = globalThis.fixture = {
      podium: new Map(), sorts: new Map(),
      search: (_cursor, params) => ({ items: params.q ? entries.slice(0, 1) : entries }),
    };
    const screen = await mountProvider(DirectoryBrowser, () => null, {
      sessionId: 'session', owner: 'viewer', favourites, onUse() {},
    });
    try {
      await settleSearch();
      assert.deepEqual([...fixture.podium.keys()], favourites ? ['0', '1', '2'] : []);
      assert.ok([...fixture.podium.values()].every(highlight => highlight.useCount === undefined));
      await chooseSort(fixture, 'Most used');
      assert.deepEqual(fixture.list.data.map(item => item.id), entries.map(item => item.id));
      assert.deepEqual([...fixture.podium.entries()]
        .filter(([, highlight]) => highlight.useCount !== undefined).map(([id]) => id), medalIds);
      assert.equal(fixture.resultsHeading, medalIds.length ? 'Most-used templates' : favourites ? 'Favourited listings' : 'From the directory');
      await act(async () => fixture.query('Template 0'));
      await settleSearch();
      assert.equal(fixture.list.data.length, 1);
      assert.equal(fixture.podium.size, 0);
    } finally {
      await screen.close();
      delete globalThis.fixture;
    }
  }
});
