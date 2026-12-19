import assert from 'node:assert/strict';

import { act, createElement, Fragment } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: {
    getItem: async key => fixture.storage?.get(key) ?? null,
    setItem: async (key, value) => {
      if (fixture.saveFailure) throw new Error('Storage unavailable');
      fixture.storage.set(key, value);
    },
  } }));
jest.doMock("../src/features/moderation/safety-report-dialog", () => ({ SafetyReportDialog: props => { fixture.reportDialog = props; return null; } }));
jest.doMock("@/state", () => ({ useSession: () => ({}) }));
jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  return { useFocusEffect: cb => useEffect(cb, [cb]), useRouter: () => fixture.router ?? {} };
});
jest.doMock("react-native", () => {
  const { createElement, Fragment } = require("react");
  function View({ children, style }) {
      const summary = children?.[0];
      const onPress = summary?.props?.onPress ?? summary?.props?.preview?.onPress
        ?? summary?.props?.children?.[0]?.props?.onPress;
      const mergedStyle = Object.assign({}, ...[style].flat().filter(Boolean));
      if (onPress && mergedStyle.paddingVertical !== undefined) fixture.cardStyles?.set(onPress, mergedStyle);
      return children;
    }
  function Text({ accessibilityRole, dynamicTypeRamp, children }) {
      if (typeof children === 'string') {
        fixture.text?.add(children);
        if (children.startsWith('@singer ·')) fixture.header = children;
        if (accessibilityRole === 'header' && children !== 'Questions') {
          if (dynamicTypeRamp === 'title3') fixture.resultsHeading = children;
          fixture.headings?.add(children);
        }
      }
      return null;
    }
  function Pressable({ accessibilityLabel, children, onPress }) {
      fixture.expand = onPress;
      fixture.listingLabel = accessibilityLabel;
      fixture.previews?.set(accessibilityLabel, onPress);
      return children;
    }
  function FlatList(props) {
      fixture.list = props;
      return createElement(Fragment, null, props.ListHeaderComponent,
        (fixture.podium ? props.data : props.data.slice(0, 1)).map((item, index) =>
          createElement(Fragment, {key: item.id}, props.renderItem({ item, index }))));
    }
  return { ActivityIndicator: () => null, Alert: {}, Share: {}, StyleSheet: { hairlineWidth: 1 }, View, Text, Pressable, FlatList };
});
jest.doMock("@howuliking/api-client", () => {
  class DiscoveryApi {
      searchListings(params) { return fixture.search(params.cursor, params); }
      getTemplateAuthorStats({ username }) { return fixture.stats(username); }
    }
  class TemplateEditsApi {
      updateTemplateInteraction({ shareId, templateInteraction: change }) {
        if ('stars' in change) return fixture.rate(change.stars ?? undefined);
        return fixture.favourite(shareId, change.favourite);
      }
    }
  class TemplatesApi {
      getPublicTemplate({ shareId }) { return fixture.read ? fixture.read(shareId) : { listing: fixture.current, questions: ['Sound?'] }; }
    }
  class ModerationApi {}
  return { DiscoveryApi, TemplateEditsApi, TemplatesApi, ModerationApi };
});
jest.doMock("@/api", () => ({ apiBaseUrl: "", createApiConfiguration: () => ({}), isApiSessionCurrent: () => fixture.currentSession !== false }));
jest.doMock("@/api-errors", () => ({ accessDenialStatus: error => error.denial, describeApiError: error => ({ message: error.message, status: error.status }) }));
jest.doMock("@/features/templates/phone-templates", () => ({
  matchesPublicSnapshot: () => false,
  savePhoneCopy: (...args) => fixture.savePhoneCopy(...args),
  savePhoneSnapshot: (...args) => fixture.savePhoneSnapshot(...args),
  syncReceipt: (...args) => fixture.syncReceipt(...args),
}));
jest.doMock("@/use-directory", () => ({ templateRow: row => row }));
jest.doMock("@/features/templates/save-template", () => ({
  copyOrRetryTemplate: (_client, owner, shareId) => fixture.saveOnline?.(owner, shareId),
}));
jest.doMock("../src/design-system/ui", () => {
  const { createElement } = require('react');
  const ButtonRow = ({ children }) => children, KeyboardLayout = ButtonRow, RowGroup = ButtonRow;
  return {
    Dialog: ({children, onClose, titleAction, primaryAction}) => {
    if (!primaryAction) return children;
    fixture.cancelFilters = onClose;
    fixture.resetFilters = titleAction?.props;
    fixture.done = primaryAction.props.onPress;
    fixture.filterControls = children.props.children;
    fixture.sorts?.clear();
    return children;
  },
    ChoiceRow: ({label, onPress, disabled}) => {
    fixture.sorts?.set(label, onPress);
    fixture.sortAvailability?.set(label, !disabled);
    return null;
  },
    TopicIcon: () => null, GalleryIcon: ({ name }) => {
  fixture.icons?.add(name);
  return null;
},
    StarPicker: ({ onChange, value }) => { fixture.rateTemplate = onChange; fixture.myRating = value; return null; },
    SearchField: ({ onChangeText, filter }) => {
    fixture.query = onChangeText;
    fixture.filterSummary = filter?.summary;
    fixture.filter = filter?.onPress;
    fixture.filterButton = filter;
    return null;
    }, Divider: () => null, SectionHeading: ({ title }) => createElement(require('react-native').Text,
      { accessibilityRole: 'header', dynamicTypeRamp: 'title3' }, title), ErrorState: () => null, LoadingState: () => null, Button: props => {
      if (props.label === 'Advanced filters') fixture.advanced = props.onPress;
      if (props.label.startsWith('Show all ')) fixture.showAll = props;
      if (props.label === 'Opening…') fixture.opening = props;
      if (props.label === 'Use in a round') { fixture.useTemplate = props.onPress; fixture.useButton = props; }
      if (props.label === 'Save on this phone') fixture.saveToPhone = props.onPress;
      if (props.label === 'Save privately to my account') fixture.saveToAccount = props.onPress;
      if (props.label === 'Save a copy') fixture.saveCopy = props.onPress;
      if (props.label === 'Customize a copy') fixture.customize = props.onPress;
      if (props.label === 'Remove rating') fixture.removeRating = props.onPress;
      if (props.label.startsWith('@') || props.label === 'More by this creator') fixture.authorLink = props;
      if (props.label === 'Report') {
        fixture.report = props;
        fixture.reports?.set(props.accessibilityLabel, props.onPress);
      }
      return null;
    }, Notice: props => {
      if (props.message) {
        fixture.notice = props;
        fixture.notices?.push(props);
      }
      return null;
    }, ScreenModal: ({ children, onRequestClose }) => { fixture.closeQuestions = onRequestClose; return children; },
    ScreenHeader: () => null, ActionFooter: ({ children, pinned }) => { fixture.pinned = pinned; return children; },
    ScrollScreen: ({ children, footer }) => createElement(Fragment, null, children, footer),
    ButtonRow, KeyboardLayout, RowGroup, FormSection: ({ title, children }) => { fixture.sections?.add(title); return children; }, IconButton: props => {
      if (props.label.endsWith('minimum rating')) fixture.ratingChoices?.set(props.label, props);
      else if (props.label.startsWith('More options for ')) fixture.copyOptions = props.onPress;
      else fixture.hearts?.set(props.label, props);
      return null;
    }, useSelectionColors: () => ({}) };
});
jest.doMock("@/client-policy", () => ({ searchDebounceMs: 1 }));
jest.doMock("../src/features/templates/template-tags", () => ({ TagPicker: ({ onChange }) => { fixture.changeTags = onChange; return null; }, TemplateTags: () => null, templateTagLabel: id => id }));
jest.doMock("../src/features/templates/template-art", () => ({ TemplateCover: () => null, TemplateThumbnail: ({ template }) => {
    fixture.thumbnails?.add(template.id);
    return null;
  } }));
jest.doMock("../src/features/templates/listing-podium", () => {
  const { createElement, Fragment, useLayoutEffect } = require("react");
  function TemplateHighlight({template, position, detail, expanded, useCount, discovery, preview, children}) {
      if (preview) {
        fixture.previews?.set(preview.label, preview.onPress);
        fixture.expand = preview.onPress;
        fixture.listingLabel = preview.label;
      }
      useLayoutEffect(() => {
        fixture.podium?.set(template.id, {position, expanded, useCount, discovery});
        return () => { fixture.podium?.delete(template.id); };
      }, [template.id, position, expanded, useCount, discovery]);
      return createElement(Fragment, null, typeof detail === 'string' ? null : detail, children, preview?.trailingAction);
    }
  return { templatePositions: [1, 2, 3], TemplateHighlight,
    templatePosterInk: position => position ? '#211E28' : undefined };
});
jest.doMock("@/design-system/tokens", () => {
  const bannerInk = '#211b2b', spacing = { sm: 8, md: 16, lg: 24 }, listRowInsets = { paddingHorizontal: spacing.sm },
    radius = { control: 10, surface: 12 }, typography = { caption: { lineHeight: 19 } }, useColors = () => ({}), themedStyles = factory => () => factory(useColors());
  return { bannerInk, spacing, listRowInsets, radius, typography, useColors, themedStyles };
});

const { ListingCard } = require('../src/features/templates/discovery/listing-card');
const { DirectoryBrowser: Browser, useDirectoryView } = require('../src/features/templates/discovery/directory-browser');
function DirectoryBrowser(props) {
  const view = useDirectoryView(props.favourites ? undefined : props.initialAuthor);
  return createElement(Browser, { ...props, view });
}
const listing = { id: 'a', shareId: 'a', name: 'Karaoke', author: 'singer', questionCount: 1,
  ratingCount: 0, starSum: 0, useCount: 0, tagIds: [], saved: true, listed: true };
const template = { listing, questions: ['Sound?'] };

test('the preview explains how to unlock ratings, then shows and updates the saved stars', async () => {
  let current = { ...listing, saved: false };
  const votes = [];
  const fixture = globalThis.fixture = {
    sections: new Set(), text: new Set(),
    read: () => ({ ...template, listing: current }),
    savePhoneSnapshot: () => ({ id: 'phone-a' }),
    syncReceipt() { current = { ...current, saved: true }; },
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
    assert.deepEqual([...fixture.sections], ['Questions', 'Your rating']);
    assert.ok(fixture.text.has('Save this template to leave a rating.'));
    assert.equal(fixture.rateTemplate, undefined);
    await act(async () => fixture.saveCopy());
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

test('listing options offer a phone copy and an account alternative without submitting a vote', async () => {
  let current = { ...listing, saved: true };
  let saves = 0;
  const accountCopies = [];
  const fixture = globalThis.fixture = {
    read: () => ({ ...template, listing: current }),
    savePhoneCopy() {
      saves++;
      current = { ...current, saved: true };
      return 'phone-a';
    },
    saveOnline(owner, shareId) {
      accountCopies.push([owner, shareId]);
      current = { ...current, privateCopyId: 'private-a' };
    },
    rate: () => assert.fail('Saving a copy must not rate the listing'),
  };
  const screen = await mountProvider(ListingCard, () => null, {
    summary: current, initial: { ...template, listing: current }, sessionId: 'session', owner: 'viewer',
    signal: new AbortController().signal, onUse() {}, onUnavailable() {},
  });
  try {
    assert.equal(fixture.useButton.variant, undefined, 'Use in a round uses the primary button');
    assert.equal(fixture.saveToPhone, undefined);
    assert.equal(fixture.saveToAccount, undefined);
    await act(async () => fixture.copyOptions());
    await act(async () => fixture.saveCopy());
    assert.equal(typeof fixture.saveToAccount, 'function');
    await act(async () => fixture.saveToPhone());
    assert.equal(saves, 1);
    assert.equal(fixture.notice.message, 'Saved in My templates.');
    assert.equal(typeof fixture.rateTemplate, 'function');
    await act(async () => fixture.copyOptions());
    await act(async () => fixture.saveCopy());
    await act(async () => fixture.saveToAccount());
    assert.deepEqual(accountCopies, [['viewer', listing.shareId]]);
    fixture.saveToAccount = undefined;
    await act(async () => fixture.copyOptions());
    await act(async () => fixture.saveCopy());
    assert.equal(fixture.saveToAccount, undefined);
    assert.equal(saves, 1);
  } finally { await screen.close(); delete globalThis.fixture; }
});

test.each([false, true])('a phone copy survives a failed receipt acknowledgement with committed=%s', async committed => {
  const unsaved = { ...listing, saved: false };
  let copies = 0;
  let attempts = 0;
  let saved = false;
  const phoneCopy = { id: 'phone-a' };
  const fixture = globalThis.fixture = {
    notices: [],
    read: () => ({ ...template, listing: { ...unsaved, saved } }),
    savePhoneSnapshot() { copies++; return phoneCopy; },
    syncReceipt(_owner, _session, copy) {
      assert.equal(copy, phoneCopy);
      if (++attempts === 1) {
        saved = committed;
        throw new Error('Couldn’t sync the saved template.');
      }
      saved = true;
    },
  };
  const screen = await mountProvider(ListingCard, () => null, {
    summary: unsaved, initial: { ...template, listing: unsaved }, sessionId: 'session', owner: 'viewer',
    signal: new AbortController().signal, onUse() {}, onAuthor() {}, onUnavailable() {},
  });
  try {
    await act(async () => fixture.saveCopy());
    await act(async () => fixture.saveToPhone());
    assert.ok(fixture.notices.some(({ message }) => message === 'Couldn’t sync the saved template.'));
    assert.ok(!fixture.notices.some(({ tone }) => tone === 'success'));
    const pending = fixture.notices.findLast(({ action }) => action?.label === 'Retry sync');
    assert.match(pending.message, /Saved on this phone/);
    assert.equal(pending.action.disabled, false);
    assert.equal(fixture.rateTemplate, undefined);
    await act(async () => pending.action.onPress());
    assert.equal(copies, 1);
    assert.equal(attempts, committed ? 1 : 2);
    assert.equal(typeof fixture.rateTemplate, 'function');
    assert.equal(fixture.notice.message, 'Saved in My templates.');
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('a collapsed podium card lets owners add and remove their listed template from favourites', async () => {
  let current = { ...listing, owned: true, description: listing.name, useCount: 1, favouriteCount: 0, favourited: false };
  const updates = [];
  const fixture = globalThis.fixture = {
    hearts: new Map(), podium: new Map(), text: new Set(),
    read: shareId => ({ ...template, listing: { ...current, shareId } }),
    favourite(shareId, favourited) {
      updates.push([shareId, favourited]);
      current = { ...current, favourited };
    },
  };
  const screen = await mountProvider(ListingCard, () => null, {
    summary: current, position: 1, podiumList: true, discovery: true, showUses: true,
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
    await act(async () => fixture.expand());
    assert.equal(fixture.authorLink, undefined);
    assert.ok(fixture.text.has('0 favourites'));
    assert.ok(!fixture.text.has('1 recorded round · 0 favourites'));
    assert.ok(!fixture.text.has(listing.name), 'the description should not repeat the card title');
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

test('only the expanded options offer to report another author’s public edition', async () => {
  for (const owned of [false, true]) {
    const summary = { ...listing, shareId: 'public-edition', owned };
    const fixture = globalThis.fixture = { current: summary };
    const screen = await mountProvider(ListingCard, () => null, { summary,
      sessionId: 'session', owner: 'viewer', signal: new AbortController().signal, onUse() {}, onAuthor() {}, onUnavailable() {} });
    try {
      assert.equal(fixture.useTemplate, undefined);
      assert.equal(fixture.report, undefined);
      await act(async () => fixture.expand());
      assert.equal(fixture.report, undefined);
      await act(async () => fixture.copyOptions());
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
      assert.equal(fixture.opening.busy, true);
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
    assert.equal(fixture.customize, undefined);
    await act(async () => fixture.copyOptions());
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
    assert.equal(fixture.notice.message, 'This template is no longer available in Discover.');
    assert.equal(fixture.notice.action.label, 'Dismiss');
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
    assert.equal(fixture.sorts.has('Use this sort by default'), false);
    assert.equal(fixture.sortAvailability.get('Best match'), false);
    const description = () => {
      const helpIndex = fixture.filterControls.findIndex(child => child?.props?.accessibilityLiveRegion === 'polite');
      return fixture.filterControls[helpIndex].props.children;
    };
    assert.match(description(), /measurement is enabled/);
    await act(async () => fixture.sorts.get('Newest')());
    assert.match(description(), /recently listed/);
    assert.ok(fixture.sorts.has('Use this sort by default'));
    fixture.saveFailure = true;
    await act(async () => fixture.sorts.get('Use this sort by default')());
    assert.equal(fixture.storage.has('hul-discover-sort:viewer'), false);
    await act(async () => fixture.done());
    assert.match(fixture.notice.message, /Couldn’t save/);
    assert.equal(fixture.storage.has('hul-discover-sort:viewer'), false);
    fixture.saveFailure = false;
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
    assert.equal(fixture.sorts.has('Use this sort by default'), false);
    assert.equal(fixture.sortAvailability.get('Best match'), true);
    assert.match(description(), /Exact title matches/);
    await act(async () => fixture.sorts.get('Newest · Default')());
    assert.equal(fixture.sorts.has('Use this sort by default'), false);
    assert.equal(fixture.changeTags, undefined);
    await act(async () => fixture.advanced());
    await act(async () => fixture.changeTags(() => ['games']));
    assert.equal(fixture.resetFilters.disabled, false);
    await act(async () => fixture.resetFilters.onPress());
    await settleSearch();
    assert.equal(requests.at(-1).q, 'Games');
    assert.equal(requests.at(-1).sort, 'match');
    assert.equal(requests.at(-1).tags, '');
    await act(async () => fixture.cancelFilters());
    assert.equal(fixture.filterSummary, 'Best match');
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
    await act(async () => fixture.sorts.get('Use this sort by default')());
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

test('a genuinely empty Discover picker hides search while rated-only results retain it', async () => {
  const { SearchField } = require('@/design-system/ui');
  for (const [defaultSort, hasSearch] of [['used', false], ['rated', true]]) {
    const fixture = globalThis.fixture = {
      storage: new Map([['hul-discover-sort:viewer', defaultSort]]), search: () => ({ items: [] }),
    };
    const screen = await mountProvider(DirectoryBrowser, () => null, {
      sessionId: 'session', owner: 'viewer', favourites: false, picker: '1', onUse() {},
    });
    try {
      await settleSearch();
      assert.equal(fixture.list.ListHeaderComponent.props.children.some(child => child?.type === SearchField), hasSearch);
    } finally { await screen.close(); delete globalThis.fixture; }
  }
});

test('Discover displays a zero-use count in the same podium layout and keeps directory retries available', async () => {
  let browse = Promise.withResolvers();
  const unusedListing = { ...listing, useCount: 0 };
  const fixture = globalThis.fixture = {
    podium: new Map(), previews: new Map(), sorts: new Map(), text: new Set(), icons: new Set(),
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
    assert.equal(fixture.resultsHeading, undefined);
    assert.deepEqual(fixture.list.data, [unusedListing]);
    assert.deepEqual(fixture.podium.get(unusedListing.id), { position: 1, useCount: 0, discovery: true, expanded: false });
    assert.ok(!fixture.text.has('@singer'));
    assert.ok(fixture.text.has('1 question'));
    assert.ok(fixture.text.has('Unrated'));
    assert.ok(!fixture.listingLabel.includes('Rank'));
    assert.equal(fixture.icons.has('star'), false);
    assert.ok(!fixture.text.has('View questions'));
    assert.ok([...fixture.previews.keys()].some(label => label.includes('No recorded rounds yet')));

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
    assert.equal(fixture.list.ListEmptyComponent.props.children[0].props.children, 'No public templates yet. You can create one in My templates.');
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('Favourites open the full creator directory without inheriting filters and retain picker mode', async () => {
  const current = { ...listing, name: 'Template 2', author: 'lumx', owned: false, favourited: true };
  const queries = [];
  const fixture = globalThis.fixture = {
    router: { push: route => { fixture.destination = route; } }, text: new Set(), podium: new Map(), current,
    search(_cursor, params) {
      queries.push(params.q);
      return { items: [current] };
    },
  };
  const screen = await mountProvider(DirectoryBrowser, () => null, {
    sessionId: 'session', owner: 'viewer', favourites: true, picker: '1', initialAuthor: 'other', onUse() {},
  });
  try {
    await settleSearch();
    assert.equal(fixture.podium.get(current.id).position, 1);
    assert.ok(!fixture.text.has('@lumx'));
    assert.match(fixture.listingLabel, /1 question, No template ratings yet/);
    assert.equal(fixture.authorLink, undefined);

    await act(async () => fixture.expand());
    assert.ok(fixture.text.has('@lumx'));
    assert.equal(fixture.authorLink, undefined);
    await act(async () => fixture.copyOptions());
    assert.equal(fixture.authorLink.label, 'More by this creator');
    assert.equal(fixture.report.accessibilityLabel, 'Report template Template 2');
    assert.equal(queries.at(-1), '');
    await act(async () => fixture.authorLink.onPress());
    assert.deepEqual(fixture.destination, { pathname: '/templates', params: { author: 'lumx', picker: '1' } });
    assert.equal(queries.at(-1), '');
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('a minimum rating filters favourites across pages and reacts when a rating changes', async () => {
  let first = { ...listing, favourited: true, ratingCount: 11, starSum: 50, myRating: 5 };
  const second = { ...first, id: 'b', shareId: 'b', name: 'Brunch', myRating: undefined };
  const requests = [];
  const fixture = globalThis.fixture = {
    ratingChoices: new Map(), text: new Set(),
    search(cursor, params) {
      requests.push(params);
      if (params.minRating === 5) return { items: [] };
      return cursor ? { items: [second] } : { items: [first], nextCursor: 'next' };
    },
    read: () => ({ ...template, listing: first }),
    rate(stars) { first = { ...first, myRating: stars, starSum: 45 + stars }; },
  };
  const screen = await mountProvider(DirectoryBrowser, () => null, {
    sessionId: 'session', owner: 'viewer', favourites: true, onUse() {},
  });
  try {
    await settleSearch();
    assert.ok(!fixture.text.has('View questions'));
    assert.ok(fixture.text.has('4.5'));
    assert.match(fixture.listingLabel, /1 question, Template rating/);
    await act(async () => fixture.filter());
    assert.equal(fixture.ratingChoices.size, 0);
    await act(async () => fixture.advanced());
    assert.equal(fixture.ratingChoices.get('Lower minimum rating').disabled, true);
    for (let step = 0; step < 8; step++) {
      await act(async () => fixture.ratingChoices.get('Raise minimum rating').onPress());
    }
    assert.ok(fixture.text.has('4.5+ stars'));
    assert.equal(fixture.filterSummary, 'Newest');
    await act(async () => fixture.done());
    await settleSearch();
    assert.equal(fixture.filterSummary, 'Newest · 4.5+ stars');
    assert.equal(fixture.filterButton.active, true);
    await act(async () => fixture.list.onEndReached());
    assert.deepEqual(requests.slice(-2).map(({ minRating, cursor }) => [minRating, cursor]), [[4.5, undefined], [4.5, 'next']]);
    await act(async () => fixture.expand());
    await act(async () => fixture.rateTemplate(4));
    assert.deepEqual(fixture.list.data.map(row => row.id), ['a', 'b']);
    assert.match(fixture.listingLabel, /Template rating 4.5 out of 5/);
    await act(async () => fixture.rateTemplate(3));
    assert.deepEqual(fixture.list.data.map(row => row.id), ['b']);

    await act(async () => fixture.filter());
    await act(async () => fixture.ratingChoices.get('Raise minimum rating').onPress());
    assert.equal(fixture.ratingChoices.get('Raise minimum rating').disabled, true);
    await act(async () => fixture.done());
    await settleSearch();
    assert.deepEqual(fixture.list.data, []);
    await act(async () => fixture.list.ListEmptyComponent.props.children[1].props.onPress());
    await settleSearch();
    assert.equal(requests.at(-1).minRating, undefined);
    assert.equal(requests.at(-1).cursor, undefined);
    assert.equal(fixture.filterButton.active, false);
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
    assert.equal(fixture.resultsHeading, undefined);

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
    assert.equal(fixture.headings.has('Templates'), false);
    assert.ok(fixture.text.has('2 recorded rounds'));
    assert.ok(fixture.text.has('4.5'));
    assert.ok(fixture.text.has('No recorded rounds yet'));
    assert.ok([...fixture.previews.keys()].some(label => label.includes('Trivia') && label.includes('No recorded rounds yet')));
    const horizontalInset = ({ paddingHorizontal, marginHorizontal }) => (paddingHorizontal ?? 0) + (marginHorizontal ?? 0);
    assert.equal(horizontalInset(fixture.list.contentContainerStyle), 0);
    assert.deepEqual([...fixture.previews.values()].slice(-entries.length)
      .map(onPress => horizontalInset(fixture.cardStyles.get(onPress))), [0, 0, 0, 8, 8]);

    const winner = [...fixture.previews.keys()].find(label => label.includes('Karaoke') && /rank 1\b/i.test(label));
    assert.ok(winner);
    assert.match(winner, /9 recorded rounds/);
    await act(async () => fixture.previews.get(winner)());
    assert.equal(fixture.podium.get('z').expanded, true);
    await act(async () => fixture.useTemplate());
    assert.deepEqual(drafts, ['phone-z']);
    await act(async () => fixture.copyOptions());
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
    assert.equal(fixture.reports.has(fourthReport), false);
    await act(async () => fixture.copyOptions());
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
    assert.equal(fixture.resultsHeading, 'Search results');
    assert.ok(fixture.text.has('4.5'));
    assert.equal(fixture.text.has(fourth.description), false);
    assert.equal(requests.at(-1).sort, 'match');
    await chooseSort(fixture, 'Most used');
    const brunch = [...fixture.previews.keys()].find(label => label.startsWith('Rank 1, Brunch') && label.includes('2 recorded rounds'));
    assert.ok(brunch);
    await act(async () => fixture.previews.get(brunch)());
    assert.ok(fixture.text.has(fourth.description));
    await act(async () => fixture.copyOptions());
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
    assert.equal(fixture.podium.get('d').useCount, undefined);
    assert.equal(fixture.filterButton.active, true);

    await chooseSort(fixture, 'Top rated');
    assert.equal(requests.at(-1).sort, 'rated');
    assert.deepEqual(fixture.list.data.map(item => item.id), ['a', 'b', 'z', 'c']);
    assert.deepEqual(ranks(), [1, 2, 3, undefined]);
    assert.equal(fixture.podium.get('a').useCount, undefined);
    await act(async () => fixture.filter());
    await act(async () => fixture.advanced());
    await act(async () => fixture.changeTags(() => ['food']));
    await act(async () => fixture.done());
    await settleSearch();
    assert.equal(requests.at(-1).sort, 'rated');
    assert.equal(requests.at(-1).tags, 'food');
    assert.deepEqual(fixture.list.data.map(item => item.id), ['c', 'a']);
    assert.deepEqual(ranks(), [1, 2]);
    assert.equal(fixture.filterButton.active, true);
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

test('long Discover previews keep the action near the first three questions and reveal the full set', async () => {
  const summary = { ...listing, questionCount: 10 };
  const questions = Array.from({ length: 10 }, (_, i) => 'Prompt ' + (i + 1));
  let saved;
  const fixture = globalThis.fixture = { text: new Set(), read: () => ({ listing: summary, questions }),
    savePhoneCopy: (_owner, _session, value) => { saved = value.questions; return 'phone-all'; } };
  const screen = await mountProvider(ListingCard, () => null, {
    summary, discovery: true, sessionId: 'session', owner: 'viewer', signal: new AbortController().signal,
    onUse() {}, onUnavailable() {},
  });
  try {
    await act(async () => fixture.expand());
    assert.ok(fixture.text.has('Prompt 3'));
    assert.equal(fixture.text.has('Prompt 4'), false);
    assert.equal(fixture.showAll.label, 'Show all 10 questions');
    assert.equal(typeof fixture.useTemplate, 'function');
    await act(async () => fixture.showAll.onPress());
    assert.ok(fixture.text.has('Prompt 10'));
    assert.equal(fixture.pinned, true);
    await act(async () => fixture.closeQuestions());
    await act(async () => fixture.showAll.onPress());
    await act(async () => fixture.useTemplate());
    assert.deepEqual(saved, questions);
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('Retry opening resumes use after a read or a local copy failure without opening twice', async () => {
  for (const step of ['read', 'copy']) {
    let reads = 0;
    let copies = 0;
    const opened = [];
    const fixture = globalThis.fixture = {
      read() {
        if (++reads === 1 && step === 'read') throw new Error('Offline');
        return template;
      },
      savePhoneCopy() {
        if (++copies === 1 && step === 'copy') throw new Error('Storage unavailable');
        return 'phone-a';
      },
    };
    const screen = await mountProvider(ListingCard, () => null, {
      summary: listing, initial: template, sessionId: 'session', owner: 'viewer',
      signal: new AbortController().signal, onUse(id) { opened.push(id); }, onUnavailable() {},
    });
    try {
      await act(async () => fixture.useTemplate());
      assert.deepEqual(opened, []);
      assert.equal(fixture.notice.action.label, 'Retry opening');
      await act(async () => { fixture.notice.action.onPress(); fixture.notice.action.onPress(); });
      assert.deepEqual(opened, ['phone-a']);
      assert.equal(reads, 2);
    } finally { await screen.close(); delete globalThis.fixture; }
  }
});

test('directory tabs restore their own query and page depth, and denial drops the saved results', async () => {
  const calls = [];
  const { useState } = require('react');
  const fixture = globalThis.fixture = {
    current: listing, search(cursor, params) {
      calls.push([params.q, cursor]);
      if (fixture.denied) throw Object.assign(new Error('Denied'), { denial: 403 });
      return { items: [], nextCursor: cursor ? undefined : 'next' };
    },
  };
  function Tabs() {
    const [tab, setTab] = useState('discover');
    const discover = useDirectoryView('artist');
    const favourites = useDirectoryView();
    Object.assign(fixture, { setTab, discover, favourites });
    return createElement(Browser, { key: tab, view: tab === 'discover' ? discover : favourites,
      sessionId: 'session', owner: 'viewer', favourites: tab === 'favourites', onUse() {} });
  }
  const screen = await mountProvider(Tabs, () => null);
  try {
    await settleSearch();
    assert.equal(calls.at(-1)[0], '@artist');
    await act(async () => fixture.query('Film'));
    await settleSearch();
    await act(async () => fixture.list.onEndReached());
    await act(async () => fixture.setTab('favourites'));
    await settleSearch();
    assert.deepEqual(calls.at(-1), ['', undefined]);
    calls.length = 0;
    await act(async () => fixture.setTab('discover'));
    await settleSearch();
    assert.deepEqual(calls, [['Film', undefined], ['Film', 'next']]);
    await act(async () => fixture.setTab('favourites'));
    await settleSearch();
    fixture.denied = true;
    fixture.discover.viewRef.current.offset = 850;
    await act(async () => fixture.setTab('discover'));
    await settleSearch();
    assert.equal(fixture.discover.viewRef.current.offset, 0);
    assert.equal(fixture.discover.viewRef.current.loaded, undefined);
    assert.equal(fixture.discover.applied.q, 'Film');
    assert.equal(fixture.favourites.viewRef.current.loaded.depth, 1);
  } finally { await screen.close(); delete globalThis.fixture; }
});
