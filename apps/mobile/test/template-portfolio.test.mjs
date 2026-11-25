import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const react = JSON.stringify(import.meta.resolve('react'));
registerProvider('template-discovery.tsx', {
  'expo-router': `import { useEffect } from ${react}; export const useFocusEffect = cb => useEffect(cb, [cb]); export const useRouter = () => ({});`,
  'react-native': `
    import { createElement, Fragment } from ${react};
    export const ActivityIndicator = () => null, Alert = {}, Share = {};
    export const View = ({ children }) => children;
    export function Text({ children }) {
      if (Array.isArray(children) && children.includes(' · Portfolio ')) fixture.header = children.join('');
      return null;
    }
    export function Pressable({ children, onPress }) { fixture.expand = onPress; return children; }
    export function FlatList(props) {
      fixture.list = props;
      return createElement(Fragment, null, props.ListHeaderComponent,
        props.data.length ? props.renderItem({ item: props.data[0] }) : null);
    }`,
  '@expo/vector-icons': 'export const Ionicons = () => null;',
  '@howuliking/api-client': `
    export class DiscoveryApi {
      searchListings({ cursor }) { return fixture.search(cursor); }
      getTemplateAuthorStats({ username }) { return fixture.stats(username); }
      rateTemplate({ templateStars }) { return fixture.rate(templateStars.stars); }
    }
    export class TemplatesApi { getPublicTemplate() { return { listing: fixture.current, questions: ['Sound?'] }; } }
    export class ModerationApi {}`,
  '@/api': 'export const apiBaseUrl = "", createApiConfiguration = () => ({}), isApiSessionCurrent = () => true;',
  '@/api-errors': 'export const accessDenialStatus = () => undefined, describeApiError = error => ({ message: error.message });',
  '@/phone-templates': 'export const matchesPublicSnapshot = () => false, savePhoneCopy = () => {};',
  '@/use-directory': 'export const templateRow = row => row;',
  '@/save-template': 'export const copyOrRetryTemplate = () => {};',
  './ui': `export const SearchField = () => null, Button = () => null, Divider = () => null, Notice = () => null;
    export const ButtonRow = ({ children }) => children;
    export const IconButton = ({ label, onPress }) => { fixture.buttons.set(label, onPress); return null; };`,
  '@/client-policy': 'export const searchDebounceMs = 1;',
  './dialog': 'export const Dialog = () => null;',
  './action-row': 'export const ChoiceRow = () => null;',
  '@/theme': 'export const spacing = {}, typography = {}, useColors = () => ({}), themedStyles = () => () => ({});',
});

const { DirectoryBrowser } = await import('../src/components/template-discovery.tsx');

test('author ratings refresh from the server while the scrolled portfolio keeps its loaded pages', async () => {
  const first = { id: 'a', shareId: 'a', name: 'Karaoke', author: 'singer', questionCount: 1,
    ratingCount: 0, starSum: 0, tagIds: [], saved: true, listed: true };
  const second = { ...first, id: 'b', shareId: 'b', name: 'Brunch' };
  const calls = { cursors: [], authors: [], votes: [] };
  const lastPage = Promise.withResolvers();
  const fixture = globalThis.fixture = {
    current: { ...first, ratingCount: 1, starSum: 4 }, buttons: new Map(),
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
    assert.equal(fixture.header, '@singer · 2 templates · Portfolio No ratings yet');
    await act(async () => fixture.expand());
    assert.equal(fixture.header, '@singer · 2 templates · Portfolio ★ 4.0 (1 rating)');
    await act(async () => fixture.buttons.get('Rate 5 stars')());
    assert.equal(fixture.header, '@singer · 2 templates · Portfolio ★ 4.5 (2 ratings)');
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
