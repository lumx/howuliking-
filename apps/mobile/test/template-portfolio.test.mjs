import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const react = JSON.stringify(import.meta.resolve('react'));
registerProvider('template-discovery.tsx', {
  '@react-native-async-storage/async-storage': `export default {
    getItem: async key => fixture.storage?.get(key) ?? null,
    setItem: async (key, value) => {
      if (fixture.saveFailure) throw new Error('Storage unavailable');
      fixture.storage.set(key, value);
    },
  };`,
  './safety-report-dialog': 'export const SafetyReportDialog = props => { fixture.reportDialog = props; return null; };',
  'expo-router': `import { useEffect } from ${react}; export const useFocusEffect = cb => useEffect(cb, [cb]); export const useRouter = () => fixture.router ?? {};`,
  'react-native': `
    import { createElement, Fragment } from ${react};
    export const ActivityIndicator = () => null, Alert = {}, Share = {}, StyleSheet = { hairlineWidth: 1 };
    export function View({ children, style }) {
      const summary = children?.[0];
      const onPress = summary?.props?.onPress ?? summary?.props?.preview?.onPress
        ?? summary?.props?.children?.[0]?.props?.onPress;
      const mergedStyle = Object.assign({}, ...[style].flat().filter(Boolean));
      if (onPress && (mergedStyle.paddingHorizontal || mergedStyle.marginHorizontal)) fixture.cardStyles?.set(onPress, mergedStyle);
      return children;
    }
    export function Text({ accessibilityRole, dynamicTypeRamp, children }) {
      if (typeof children === 'string') {
        fixture.text?.add(children);
        if (children.startsWith('@singer ·')) fixture.header = children;
        if (accessibilityRole === 'header' && children !== 'Questions in this set') {
          if (dynamicTypeRamp === 'title3') fixture.resultsHeading = children;
          fixture.headings?.add(children);
        }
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
      removeTemplateRating() { return fixture.rate(undefined); }
      favouriteTemplate({ shareId }) { return fixture.favourite(shareId, true); }
      unfavouriteTemplate({ shareId }) { return fixture.favourite(shareId, false); }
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
  './ui': `export const SearchField = ({ onChangeText, filter }) => {
    fixture.query = onChangeText;
    fixture.filterSummary = filter?.summary;
    fixture.filter = filter?.onPress;
    fixture.filterButton = filter;
    return null;
  }, Divider = () => null, ErrorState = () => null;
    export const Button = props => {
      if (props.label === 'Set as my default') fixture.saveDefault = props;
      if (props.label === 'Use template') fixture.useTemplate = props.onPress;
      if (props.label === 'Save to phone') fixture.saveToPhone = props.onPress;
      if (props.label === 'Customize a copy') fixture.customize = props.onPress;
      if (props.label === 'Remove rating') fixture.removeRating = props.onPress;
      if (props.label === 'Report') {
        fixture.report = props;
        fixture.reports?.set(props.accessibilityLabel, props.onPress);
      }
      return null;
    };
    export const Notice = props => {
      if (props.message) {
        fixture.notice = props;
        fixture.notices?.push(props);
      }
      return null;
    };
    export const ButtonRow = ({ children }) => children, KeyboardLayout = ButtonRow, RowGroup = ButtonRow;
    export const FormSection = ({ title, children }) => { fixture.sections?.add(title); return children; };
    export const IconButton = props => {
      fixture.hearts?.set(props.label, props);
      return null;
    };
    export const useSelectionColors = () => ({});`,
  '@/client-policy': 'export const searchDebounceMs = 1;',
  '@/use-focused-reload': `export * from ${JSON.stringify(import.meta.resolve('../src/use-focused-reload.ts'))};`,
  './template-tags': 'export const TagPicker = ({ onChange }) => { fixture.changeTags = onChange; return null; }, TemplateTags = () => null, templateTagLabel = id => id;',
  './template-art': `export const TemplateCover = () => null, TemplateThumbnail = ({ template }) => {
    fixture.thumbnails?.add(template.id);
    return null;
  };`,
  './listing-podium': `import { createElement, Fragment, useLayoutEffect } from ${react};
    export const templatePositions = [1, 2, 3];
    export const TemplatePreviewChevron = () => null;
    export function TemplateHighlight({template, position, expanded, useCount, discovery, preview, children}) {
      if (preview) {
        fixture.previews?.set(preview.label, preview.onPress);
        fixture.expand = preview.onPress;
        fixture.listingLabel = preview.label;
      }
      useLayoutEffect(() => {
        fixture.podium?.set(template.id, {position, expanded, useCount, discovery});
        return () => { fixture.podium?.delete(template.id); };
      }, [template.id, position, expanded, useCount, discovery]);
      return createElement(Fragment, null, children, preview?.trailingAction);
    }`,
  './template-favourite': `export * from ${JSON.stringify(import.meta.resolve('../src/components/template-favourite.tsx'))};`,
  './dialog': `export const Dialog = ({children, onClose}) => {
    fixture.done = onClose;
    fixture.filterControls = children;
    fixture.sorts?.clear();
    return children;
  };`,
  './action-row': `export const ChoiceRow = ({label, onPress, disabled}) => {
    fixture.sorts?.set(label, onPress);
    fixture.sortAvailability?.set(label, !disabled);
    return null;
  };`,
  './gallery-icon': 'export const TopicIcon = () => null, GalleryIcon = () => null;',
  './star-score': 'export const StarPicker = ({ onChange, value }) => { fixture.rateTemplate = onChange; fixture.myRating = value; return null; };',
  '@/theme': `export const bannerInk = '#211b2b', spacing = { sm: 8, md: 16, lg: 24 }, listRowInsets = { paddingHorizontal: spacing.sm },
    radius = { control: 10 }, typography = { caption: { lineHeight: 19 } }, useColors = () => ({}), themedStyles = factory => () => factory(useColors());`,
});
registerProvider('template-favourite.tsx', {});

const { DirectoryBrowser, ListingCard } = await import('../src/components/template-discovery.tsx');
const listing = { id: 'a', shareId: 'a', name: 'Karaoke', author: 'singer', questionCount: 1,
  ratingCount: 0, starSum: 0, useCount: 0, tagIds: [], saved: true, listed: true };
const template = { listing, questions: ['Sound?'] };

test('the preview explains how to unlock ratings, then shows and updates the saved stars', async () => {
  let current = { ...listing, saved: false };
  const votes = [];
  const fixture = globalThis.fixture = {
    sections: new Set(), text: new Set(),
    read: () => ({ ...template, listing: current }),
    savePhoneCopy() {
      current = { ...current, saved: true };
      return 'phone-a';
    },
    rate(stars) {
      votes.push(stars);
      current = { ...current, myRating: stars, ratingCount: stars ? 1 : 0, starSum: stars ?? 0 };
    },
  };
  const screen = await mountProvider(ListingCard, () => null, {
    summary: current, initial: { ...template, listing: current }, sessionId: 'session', owner: 'viewer',
    signal: new AbortController().signal, onUse() {}, onAuthor() {}, onUnavailable() {},
  });
  try {
    assert.deepEqual([...fixture.sections], ['Questions in this set', 'Your rating']);
    assert.ok(fixture.text.has('Save this template to leave a rating.'));
    assert.equal(fixture.rateTemplate, undefined);
    await act(async () => fixture.saveToPhone());
    await act(async () => fixture.rateTemplate(3));
    assert.equal(fixture.myRating, 3);
    assert.equal(fixture.notice.message, 'Rating submitted.');
    assert.equal(fixture.notice.tone, 'success');
    await act(async () => fixture.rateTemplate(5));
    assert.equal(fixture.myRating, 5);
    await act(async () => fixture.removeRating());
    assert.equal(fixture.myRating, undefined);
    assert.equal(fixture.notice.message, 'Rating removed.');
    assert.deepEqual(votes, [3, 5, undefined]);
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('a saved phone copy is confirmed even if listing details fail to refresh', async () => {
  const unsaved = { ...listing, saved: false };
  let copies = 0;
  let reads = 0;
  const fixture = globalThis.fixture = {
    notices: [],
    async read() {
      if (++reads === 2) throw new Error('Can’t refresh the listing right now.');
      return { ...template, listing: { ...unsaved, saved: copies > 0 } };
    },
    async savePhoneCopy() { copies++; return 'phone-a'; },
  };
  const screen = await mountProvider(ListingCard, () => null, {
    summary: unsaved, initial: { ...template, listing: unsaved }, sessionId: 'session', owner: 'viewer',
    signal: new AbortController().signal, onUse() {}, onAuthor() {}, onUnavailable() {},
  });
  try {
    await act(async () => fixture.saveToPhone());
    assert.ok(fixture.notices.some(({ message }) => message === 'Saved in My templates.'));
    const failure = fixture.notices.find(({ message }) => message === 'Can’t refresh the listing right now.');
    assert.equal(failure.action.label, 'Retry');
    assert.equal(fixture.rateTemplate, undefined);
    await act(async () => failure.action.onPress());
    assert.equal(copies, 1);
    assert.equal(reads, 3);
    assert.equal(typeof fixture.rateTemplate, 'function');
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('a collapsed podium card lets owners add and remove their listed template from favourites', async () => {
  let current = { ...listing, owned: true, useCount: 1, favourited: false };
  const updates = [];
  const fixture = globalThis.fixture = {
    hearts: new Map(), podium: new Map(),
    read: shareId => ({ ...template, listing: { ...current, shareId } }),
    favourite(shareId, favourited) {
      updates.push([shareId, favourited]);
      current = { ...current, favourited };
    },
  };
  const screen = await mountProvider(ListingCard, () => null, {
    summary: current, position: 1, podiumList: true, discovery: true,
    sessionId: 'session', owner: 'viewer', signal: new AbortController().signal,
    onUse() {}, onAuthor() {}, onUnavailable() {},
  });
  try {
    const add = fixture.hearts.get('Add Karaoke to favourites');
    assert.equal(add.icon, 'heart-outline');
    assert.equal(add.selected, false);
    await act(async () => add.onPress());
    const remove = fixture.hearts.get('Remove Karaoke from favourites');
    assert.equal(remove.icon, 'heart');
    assert.equal(remove.selected, true);
    await act(async () => remove.onPress());
    assert.deepEqual(updates, [[listing.shareId, true], [listing.shareId, false]]);
    assert.equal(fixture.podium.get(listing.id).expanded, false);
    assert.equal(fixture.useTemplate, undefined);
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('a committed favourite stays selected when detail refresh fails', async () => {
  const updates = [];
  let reads = 0;
  const summary = { ...listing, favourited: false };
  const fixture = globalThis.fixture = {
    hearts: new Map(),
    favourite(_shareId, favourited) { updates.push(favourited); },
    read() {
      if (++reads === 1) throw new Error('Can’t refresh the template.');
      return { ...template, listing: { ...summary, favourited: updates.at(-1) } };
    },
  };
  const screen = await mountProvider(ListingCard, () => null, {
    summary, sessionId: 'session', owner: 'viewer', signal: new AbortController().signal,
    onUse() {}, onAuthor() {}, onUnavailable() {},
  });
  try {
    await act(async () => fixture.hearts.get('Add Karaoke to favourites').onPress());
    assert.equal(fixture.hearts.get('Remove Karaoke from favourites').icon, 'heart');
    assert.equal(fixture.notice.action.label, 'Retry');
    await act(async () => fixture.notice.action.onPress());
    assert.equal(reads, 2);
    assert.deepEqual(updates, [true]);
    await act(async () => fixture.hearts.get('Remove Karaoke from favourites').onPress());
    assert.deepEqual(updates, [true, false]);
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('a committed rating updates the stars before retrying a failed detail refresh', async () => {
  const votes = [];
  let reads = 0;
  const fixture = globalThis.fixture = {
    notices: [],
    rate(stars) { votes.push(stars); },
    read() {
      if (++reads % 2 === 1) throw new Error('Can’t refresh the template.');
      return { ...template, listing: { ...listing, myRating: votes.at(-1) } };
    },
  };
  const screen = await mountProvider(ListingCard, () => null, {
    summary: listing, initial: template, sessionId: 'session', owner: 'viewer',
    signal: new AbortController().signal, onUse() {}, onAuthor() {}, onUnavailable() {},
  });
  try {
    await act(async () => fixture.rateTemplate(5));
    assert.equal(fixture.myRating, 5);
    assert.ok(fixture.notices.some(({ message }) => message === 'Rating submitted.'));
    const retry = fixture.notices.findLast(({ message }) => message === 'Can’t refresh the template.').action;
    assert.equal(retry.label, 'Retry');
    await act(async () => retry.onPress());
    assert.deepEqual(votes, [5]);
    fixture.notices.length = 0;
    await act(async () => fixture.removeRating());
    assert.equal(fixture.myRating, undefined);
    assert.ok(fixture.notices.some(({ message }) => message === 'Rating removed.'));
    assert.ok(fixture.notices.some(({ action }) => action?.label === 'Retry'));
    assert.deepEqual(votes, [5, undefined]);
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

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

test('customizing a Discover result preserves the template picker origin', async () => {
  const routes = [];
  const fixture = globalThis.fixture = {
    current: listing,
    router: { push: route => routes.push(route) },
    search: async () => ({ items: [listing] }),
    savePhoneCopy: async () => 'phone-a',
  };
  const screen = await mountProvider(DirectoryBrowser, () => {}, {
    sessionId: 'session', owner: 'viewer', initialAuthor: 'singer', picker: '1', favourites: false, onUse() {},
  });
  try {
    await settleSearch();
    await act(async () => fixture.expand());
    await act(async () => fixture.customize());
    assert.deepEqual(routes, [{ pathname: '/templates', params: { editPhone: 'phone-a', picker: '1' } }]);
  } finally {
    await screen.close();
    delete globalThis.fixture;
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
  await act(async () => (fixture.sorts.get(label) ?? fixture.sorts.get(label + ' · Default'))());
  await act(async () => fixture.done());
  await settleSearch();
}

test('removing the last rating drops the listing only from Top rated and preserves pagination', async () => {
  for (const sort of ['rated', 'used', 'newest']) {
    let first = { ...listing, ratingCount: 1, starSum: 4, myRating: 4 };
    const second = { ...first, id: 'b', shareId: 'b', name: 'Brunch', myRating: undefined };
    const third = { ...second, id: 'c', shareId: 'c', name: 'Game night' };
    const requests = [];
    const fixture = globalThis.fixture = {
      storage: new Map([['hul-discover-sort:viewer', sort]]),
      search(cursor, params) {
        requests.push({ cursor, sort: params.sort });
        if (cursor === 'page2') return { items: [second], nextCursor: 'page3' };
        if (cursor === 'page3') return { items: [third] };
        return { items: [first], nextCursor: 'page2' };
      },
      read: () => ({ ...template, listing: first }),
      rate(stars) {
        assert.equal(stars, undefined);
        first = { ...first, ratingCount: 0, starSum: 0, myRating: undefined };
      },
    };
    const screen = await mountProvider(DirectoryBrowser, () => null,
      { sessionId: 'session', owner: 'viewer', favourites: false, onUse() {} });
    try {
      await settleSearch();
      await act(async () => fixture.list.onEndReached());
      assert.deepEqual(fixture.list.data.map(row => row.id), ['a', 'b']);
      await act(async () => fixture.expand());
      await act(async () => fixture.removeRating());
      const expected = sort === 'rated' ? ['b'] : ['a', 'b'];
      assert.deepEqual(fixture.list.data.map(row => row.id), expected, sort);
      if (sort !== 'rated') assert.equal(fixture.list.data[0].ratingCount, 0);
      await act(async () => fixture.list.onEndReached());
      assert.deepEqual(fixture.list.data.map(row => row.id), [...expected, 'c']);
      assert.deepEqual(requests, [undefined, 'page2', 'page3'].map(cursor => ({ cursor, sort })));
    } finally {
      await screen.close();
      delete globalThis.fixture;
    }
  }
});

test('Discover defaults to Most used, restores saved browse sorts and starts text searches with Best match', async () => {
  const requests = [];
  const fixture = globalThis.fixture = {
    storage: new Map(), sorts: new Map(), sortAvailability: new Map(),
    search(_cursor, params) { requests.push(params); return { items: [] }; },
  };
  const open = owner => mountProvider(DirectoryBrowser, () => null, {
    sessionId: 'session', owner, favourites: false, onUse() {},
  });
  let screen = await open('viewer');
  try {
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'used');
    assert.equal(fixture.storage.has('hul-discover-sort:viewer'), false);
    await act(async () => fixture.filter());
    assert.equal(fixture.saveDefault.disabled, false);
    assert.equal(fixture.sortAvailability.get('Best match'), false);
    const description = () => {
      const helpIndex = fixture.filterControls.findIndex(child => child?.props?.accessibilityLiveRegion === 'polite');
      assert.equal(fixture.filterControls[helpIndex + 1].props.label, 'Set as my default');
      return fixture.filterControls[helpIndex].props.children;
    };
    assert.match(description(), /measured round uses/);
    await act(async () => fixture.sorts.get('Newest')());
    assert.match(description(), /recently listed/);
    fixture.saveFailure = true;
    await act(async () => fixture.saveDefault.onPress());
    assert.match(fixture.notice.message, /Couldn’t save/);
    assert.equal(fixture.storage.has('hul-discover-sort:viewer'), false);
    fixture.saveFailure = false;
    await act(async () => fixture.saveDefault.onPress());
    assert.equal(fixture.notice.message, 'Default sort saved.');
    assert.ok(fixture.sorts.has('Newest · Default'));
    await act(async () => fixture.done());
    assert.equal(fixture.storage.get('hul-discover-sort:viewer'), 'newest');
    await screen.close();
    screen = await open('viewer');
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'newest');
    await act(async () => fixture.query('Games'));
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'match');
    await act(async () => fixture.filter());
    assert.equal(fixture.saveDefault.disabled, true);
    assert.equal(fixture.sortAvailability.get('Best match'), true);
    assert.match(description(), /Exact title matches/);
    await act(async () => fixture.sorts.get('Newest · Default')());
    assert.equal(fixture.saveDefault.disabled, false);
    await act(async () => fixture.done());
    await act(async () => fixture.query(''));
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'newest');
    await chooseSort(fixture, 'Top rated');
    assert.equal(requests.at(-1).sort, 'rated');
    assert.equal(fixture.storage.get('hul-discover-sort:viewer'), 'newest');
    await act(async () => fixture.query('@singer'));
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'newest');
    await act(async () => fixture.filter());
    assert.equal(fixture.sortAvailability.get('Best match'), false);
    await act(async () => fixture.sorts.get('Most used')());
    await act(async () => fixture.saveDefault.onPress());
    await act(async () => fixture.done());
    await act(async () => fixture.query(''));
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'used');
    await screen.close();
    fixture.storage.set('hul-discover-sort:other', 'rated');
    screen = await open('other');
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'rated');
    await screen.close();
    fixture.storage.set('hul-discover-sort:invalid', 'toString');
    screen = await open('invalid');
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'used');
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('Discover displays a zero-use count in the same podium layout and keeps directory retries available', async () => {
  let browse = Promise.withResolvers();
  const unusedListing = { ...listing, useCount: 0 };
  const fixture = globalThis.fixture = {
    podium: new Map(), previews: new Map(), sorts: new Map(), text: new Set(),
    search(_cursor, params) {
      return !params.favourites && params.sort === 'used' && !params.q && !params.tags
        ? browse.promise : { items: [unusedListing] };
    },
  };
  const screen = await mountProvider(DirectoryBrowser, () => null, {
    sessionId: 'session', owner: 'viewer', favourites: false, onUse() {},
  });
  try {
    await settleSearch();
    assert.deepEqual(fixture.list.data, []);

    await act(async () => browse.resolve({ items: [unusedListing] }));
    assert.equal(fixture.resultsHeading, 'From the directory');
    assert.deepEqual(fixture.list.data, [unusedListing]);
    assert.deepEqual(fixture.podium.get(unusedListing.id), { position: 1, useCount: 0, discovery: true, expanded: false });
    assert.ok(fixture.text.has('No ratings yet'));
    assert.ok([...fixture.previews.keys()].some(label => label.includes('0 measured uses')));

    await act(async () => fixture.query('Karaoke'));
    await settleSearch();
    browse = Promise.withResolvers();
    await act(async () => fixture.query(''));
    await settleSearch();
    await act(async () => browse.reject(new Error('Directory offline')));
    assert.equal(fixture.list.ListEmptyComponent.props.message, 'Directory offline');

    browse = { promise: Promise.resolve({ items: [] }) };
    await act(async () => fixture.list.ListEmptyComponent.props.action.onPress());
    await settleSearch();
    assert.equal(fixture.list.ListEmptyComponent.props.children[0].props.children, 'No matching templates.');
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('Discover ranks follow the server order across pages and open a usable template preview', async () => {
  const entries = [
    ['z', 'Karaoke', 9], ['b', 'Game night', 9], ['a', 'Pizza', 3], ['c', 'Brunch', 2], ['d', 'Trivia', 0],
  ].map(([id, name, useCount]) => ({ ...listing, id, name, shareId: id, useCount }));
  const fourth = entries[3];
  fourth.description = 'Choose a weekend menu.';
  fourth.starSum = 9;
  fourth.ratingCount = 2;
  const requests = [];
  const pendingUsedPage = Promise.withResolvers();
  let deferContinuation = false;
  const fixture = globalThis.fixture = {
    podium: new Map(), previews: new Map(), reports: new Map(), sorts: new Map(), text: new Set(), cardStyles: new Map(),
    headings: new Set(), thumbnails: new Set(),
    read: shareId => ({ listing: entries.find(entry => entry.shareId === shareId), questions: ['Your pick?'] }),
    savePhoneCopy: (_owner, _session, detail) => 'phone-' + detail.listing.id,
    search(cursor, params) {
      requests.push(params);
      if (params.q) return { items: entries.filter(entry => entry.name.includes(params.q)) };
      if (params.tags) return { items: [fourth, entries[2]] };
      if (params.sort === 'rated') return { items: [entries[2], entries[1], entries[0], fourth] };
      if (params.sort === 'newest') return { items: entries.toReversed() };
      if (cursor && deferContinuation) return pendingUsedPage.promise;
      return cursor ? { items: entries.slice(1) } : { items: entries.slice(0, 2), nextCursor: 'next' };
    },
  };
  const drafts = [];
  const screen = await mountProvider(DirectoryBrowser, () => null, {
    sessionId: 'session', owner: 'viewer', favourites: false, onUse: id => drafts.push(id),
  });
  try {
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'used');
    assert.equal(fixture.resultsHeading, 'From the directory');

    const ranks = () => fixture.list.data.map(item => fixture.podium.get(item.id)?.position);
    assert.deepEqual(ranks(), [1, 2]);
    await act(async () => fixture.list.onEndReached());
    assert.equal(requests.at(-1).cursor, 'next');
    assert.deepEqual(fixture.list.data.map(item => item.id), entries.map(item => item.id));
    assert.deepEqual(ranks(), [1, 2, 3, undefined, undefined]);
    assert.equal(fixture.list.ItemSeparatorComponent, undefined);
    assert.deepEqual(entries.map((item, index) => Boolean(fixture.list.renderItem({ item, index }).props.children[0])),
      [false, false, false, false, true]);
    assert.deepEqual([...fixture.podium.values()].map(item => item.useCount), [9, 9, 3]);
    assert.ok([...fixture.podium.values()].every(item => item.discovery));
    assert.ok(fixture.thumbnails.has(fourth.id));
    assert.ok(fixture.headings.has('From the directory'));
    assert.ok(fixture.text.has('1 question · 2 measured uses'));
    assert.ok(fixture.text.has('4.5/5 · 2 ratings'));
    assert.ok(fixture.text.has('1 question · 0 measured uses'));
    assert.ok([...fixture.previews.keys()].some(label => label.includes('Trivia') && label.includes('0 measured uses')));
    const horizontalInset = ({ paddingHorizontal, marginHorizontal }) => (paddingHorizontal ?? 0) + (marginHorizontal ?? 0);
    assert.equal(horizontalInset(fixture.list.contentContainerStyle), 0);
    assert.deepEqual([...fixture.previews.values()].slice(-entries.length)
      .map(onPress => horizontalInset(fixture.cardStyles.get(onPress))), [8, 8, 8, 8, 8]);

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
    assert.deepEqual(ranks(), [1]);
    assert.equal(fixture.resultsHeading, 'From the directory');
    assert.ok(fixture.text.has('4.5/5 · 2 ratings'));
    assert.equal(fixture.text.has(fourth.description), false);
    assert.equal(requests.at(-1).sort, 'match');
    await chooseSort(fixture, 'Most used');
    const brunch = [...fixture.previews.keys()].find(label => label.includes('Brunch') && label.includes('2 measured uses'));
    assert.ok(brunch);
    await act(async () => fixture.previews.get(brunch)());
    assert.ok(fixture.text.has(fourth.description));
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
    assert.equal(requests.at(-1).sort, 'used');
    assert.equal(requests.at(-1).tags, '');
    assert.ok(fixture.list.data.length > 0);

    deferContinuation = true;
    await act(async () => fixture.list.onEndReached());
    assert.equal(requests.at(-1).cursor, 'next');
    await chooseSort(fixture, 'Newest');
    assert.equal(requests.at(-1).sort, 'newest');
    assert.equal(requests.at(-1).cursor, undefined);
    await act(async () => pendingUsedPage.resolve({ items: entries.slice(2) }));
    assert.deepEqual(fixture.list.data.map(item => item.id), entries.toReversed().map(item => item.id));
    assert.deepEqual(ranks(), [1, 2, 3, undefined, undefined]);
    assert.equal(fixture.podium.get('d').useCount, 0);
    assert.equal(fixture.filterButton.active, false);

    await chooseSort(fixture, 'Top rated');
    assert.equal(requests.at(-1).sort, 'rated');
    assert.deepEqual(fixture.list.data.map(item => item.id), ['a', 'b', 'z', 'c']);
    assert.deepEqual(ranks(), [1, 2, 3, undefined]);
    assert.equal(fixture.podium.get('a').useCount, 3);
    await act(async () => fixture.filter());
    await act(async () => fixture.changeTags(['food']));
    await act(async () => fixture.done());
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'rated');
    assert.equal(requests.at(-1).tags, 'food');
    assert.deepEqual(fixture.list.data.map(item => item.id), ['c', 'a']);
    assert.deepEqual(ranks(), [1, 2]);
    assert.equal(fixture.filterButton.active, false);
    assert.equal(fixture.filterSummary, 'Top rated · food');
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('Favourites highlight the first three in display order and use medals only for measured sorts', async () => {
  for (const [useCounts, medalIds] of [
    [[1, 0, 0, 0], ['0']],
    [[0, 0, 0, 0], []],
  ]) {
    const entries = useCounts.map((useCount, index) => ({ ...listing, id: String(index),
      name: `Template ${index}`, shareId: String(index), favourited: true, useCount }));
    const fixture = globalThis.fixture = {
      podium: new Map(), sorts: new Map(),
      search: (_cursor, params) => ({ items: params.q ? entries.slice(0, 1) : entries }),
    };
    const screen = await mountProvider(DirectoryBrowser, () => null, {
      sessionId: 'session', owner: 'viewer', favourites: true, onUse() {},
    });
    try {
      await settleSearch();
      assert.deepEqual([...fixture.podium.keys()], ['0', '1', '2']);
      assert.ok([...fixture.podium.values()].every(highlight => highlight.useCount === undefined));
      await chooseSort(fixture, 'Most used');
      assert.deepEqual(fixture.list.data.map(item => item.id), entries.map(item => item.id));
      assert.deepEqual([...fixture.podium.entries()]
        .filter(([, highlight]) => highlight.useCount !== undefined).map(([id]) => id), medalIds);
      assert.equal(fixture.resultsHeading, medalIds.length ? 'Most-used templates' : 'Favourited listings');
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
