import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const react = JSON.stringify(import.meta.resolve('react'));
registerProvider('template-discovery.tsx', {
  './safety-report-dialog': 'export const SafetyReportDialog = props => { fixture.reportDialog = props; return null; };',
  'expo-router': `import { useEffect } from ${react}; export const useFocusEffect = cb => useEffect(cb, [cb]); export const useRouter = () => ({});`,
  'react-native': `
    import { createElement, Fragment } from ${react};
    export const ActivityIndicator = () => null, Alert = {}, Share = {}, StyleSheet = { hairlineWidth: 1 };
    export const View = ({ children }) => children;
    export function Text({ children }) {
      if (typeof children === 'string' && children.startsWith('@singer ·')) fixture.header = children;
      return null;
    }
    export function Pressable({ accessibilityLabel, children, onPress }) {
      fixture.expand = onPress;
      fixture.listingLabel = accessibilityLabel;
      return children;
    }
    export function FlatList(props) {
      fixture.list = props;
      return createElement(Fragment, null, props.ListHeaderComponent,
        props.data.length ? props.renderItem({ item: props.data[0] }) : null);
    }`,
  '@howuliking/api-client': `
    export class DiscoveryApi {
      searchListings({ cursor }) { return fixture.search(cursor); }
      getTemplateAuthorStats({ username }) { return fixture.stats(username); }
      rateTemplate({ templateStars }) { return fixture.rate(templateStars.stars); }
    }
    export class TemplatesApi {
      getPublicTemplate() { return fixture.read ? fixture.read() : { listing: fixture.current, questions: ['Sound?'] }; }
    }
    export class ModerationApi {}`,
  '@/api': 'export const apiBaseUrl = "", createApiConfiguration = () => ({}), isApiSessionCurrent = () => fixture.currentSession !== false;',
  '@/api-errors': 'export const accessDenialStatus = () => undefined, describeApiError = error => ({ message: error.message, status: error.status });',
  '@/phone-templates': 'export const matchesPublicSnapshot = () => false, savePhoneCopy = (...args) => fixture.savePhoneCopy(...args);',
  '@/use-directory': 'export const templateRow = row => row;',
  '@/save-template': 'export const copyOrRetryTemplate = () => {};',
  './ui': `export const SearchField = () => null, Divider = () => null, ErrorState = () => null;
    export const Button = props => {
      if (props.label === 'Use template') fixture.useTemplate = props.onPress;
      if (props.label === 'Report') fixture.report = props;
      return null;
    };
    export const Notice = props => { if (props.message) fixture.notice = props; return null; };
    export const ButtonRow = ({ children }) => children;
    export const IconButton = () => null;`,
  '@/client-policy': 'export const searchDebounceMs = 1;',
  '@/use-focused-reload': `export * from ${JSON.stringify(import.meta.resolve('../src/use-focused-reload.ts'))};`,
  './template-art': 'export const TemplateCover = () => null, TemplateThumbnail = () => null;',
  './dialog': 'export const Dialog = () => null;',
  './action-row': 'export const ChoiceRow = () => null;',
  './gallery-icon': 'export const TopicIcon = () => null, GalleryIcon = () => null;',
  './star-score': 'export const StarPicker = ({ onChange }) => { fixture.rateTemplate = onChange; return null; };',
  '@/theme': 'export const spacing = {}, typography = {}, useColors = () => ({}), themedStyles = () => () => ({});',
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
