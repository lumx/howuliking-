import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("@/secure-local-storage", () => ({ encryptedStorage: {
  getAllKeys: async () => [...(fixture.journal?.keys() ?? [])],
  getItem: async key => fixture.journal?.get(key),
  setItem: async (key, value) => fixture.journal?.set(key, value),
  removeItem: async key => fixture.journal?.delete(key),
} }));
jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  const defaultNavigation = {};
  return { usePreventRemove: (enabled, callback) => { fixture.prevent = enabled ? callback : undefined; }, useFocusEffect: callback => useEffect(callback, [callback]), useRouter: () => fixture.router,
    useCanGoBack: () => fixture.canGoBack ?? false,
    useNavigation: () => fixture.navigation ?? defaultNavigation, useLocalSearchParams: () => fixture.params, Redirect: () => null };
});
jest.doMock("react-native", () => {
  const { createElement, Fragment } = require("react");
  const View = ({ children }) => children, Pressable = props => {
    if (props.accessibilityLabel) fixture.previews?.set(props.accessibilityLabel, props.onPress);
    return props.children;
  }, Text = ({ children }) => { fixture.text?.push(children); return null; }, Share = {};
  const AppState = { addEventListener: (_, listener) => {
    fixture.appState = listener;
    return { remove() { delete fixture.appState; } };
  } };
  return { AppState, AccessibilityInfo: {}, ActivityIndicator: () => null, Platform: { OS: 'android' }, StyleSheet: { hairlineWidth: 1 }, Keyboard: { dismiss() {} }, BackHandler: { addEventListener: (_, fn) => { fixture.back = fn; return { remove() { delete fixture.back; } }; } }, View, Pressable, Text, Share, FlatList: ({ data, renderItem, ListHeaderComponent, ListFooterComponent }) => {
    fixture.items = data;
    fixture.listHeader = ListHeaderComponent;
    return createElement(Fragment, null, ListHeaderComponent, fixture.renderFirst && data.length ? renderItem({ item: data[0] }) : null, ListFooterComponent);
  } };
});
jest.doMock("expo-crypto", () => ({ randomUUID: () => `template-${++fixture.nextId}` }));
jest.doMock("@howuliking/api-client", () => {
  const client = jest.requireActual("@howuliking/api-client");
  class TemplatesApi extends client.TemplatesApi {
    async getPublicTemplate({ shareId }) { return fixture.getPublicTemplate(shareId); }
    }
  return { ...client, TemplatesApi };
});
jest.doMock("@/features/account/account-screen", () => ({ AccountScreen: ({ children }) => children }));
jest.doMock("@/design-system/icons/gallery-art", () => ({ GalleryBack: () => null, IdentityPoster: () => null }));
jest.doMock("@/features/templates/template-art", () => {
  const TemplateCover = () => null, TemplateThumbnail = TemplateCover;
  return { TemplateCover, TemplateThumbnail };
});
jest.doMock("@/features/templates/listing-podium", () => ({ TemplateHighlight: props => { fixture.highlight = props; return null; } }));
jest.doMock("@/features/templates/discovery/directory-browser", () => ({
  useDirectoryView: () => ({}), DirectoryBrowser: ({ header }) => { fixture.directoryHeader = header; return null; },
}));
jest.doMock("@/features/templates/discovery/listing-card", () => ({ ListingCard: props => { fixture.listing = props; return null; } }));
jest.doMock("@/features/templates/template-favourite", () => ({ OwnedTemplateFavourite: () => null }));
jest.doMock("@/features/templates/template-tags", () => {
  const TagPicker = () => null, TemplateTags = TagPicker, templateTagLabel = id => id;
  return { TagPicker, TemplateTags, templateTagLabel };
});
jest.doMock("@/design-system/ui", () => {
  const PassThrough = ({ children }) => children;
  const Screen = ({ children }) => { fixture.screenChildren = children; return children; };
  const ScrollScreen = ({ children, footer }) => require("react").createElement(require("react").Fragment, null, children, footer);
  const KeyboardLayout = PassThrough, FormSection = PassThrough, ActionFooter = PassThrough, RowGroup = PassThrough;
  const Notice = props => { if (props.message) { fixture.notice = props.message; fixture.recovery = props.action; } return null; }, Divider = () => null, ErrorState = Divider, FieldError = Divider, OptionsButton = Divider;
  return {
    GalleryIcon: () => null,
    ChoiceRow: props => { fixture.choices?.set(props.label, props); return null; },
    Dialog: ({ children, title, message, onClose }) => { fixture.dialog = { title, message, onClose }; return children; },
    LoadingState: () => null, EmptyState: () => null, Screen, ScrollScreen, ScreenModal: PassThrough, KeyboardLayout, FormSection, ActionFooter, RowGroup, Notice, Divider, ErrorState, FieldError, OptionsButton, Header: Notice, ScreenToolbar: ({ actions, back }) => { fixture.toolbarBack = back; return actions ?? null; }, ScreenHeader: ({ actions, back }) => { fixture.toolbarBack = back; return actions ?? null; }, Segments: ({ onChange }) => { fixture.selectTab = onChange; return null; }, SearchEmpty: Notice, SearchField: Notice, iconButtonSize: 48, Button: props => { fixture.buttons.set(props.label, props); return null; }, TextField: props => { fixture.fields.set(props.label, props); return null; } };
});
jest.doMock("@/features/rounds/question-editor", () => {
  const { createElement, Fragment } = require("react");
  return { QuestionEditor: ({ header, afterQuestions, footer }) => createElement(Fragment, null, header, afterQuestions, footer) };
});
jest.doMock("@/features/navigation/done-button", () => ({ exitScreen: () => {} }));
jest.doMock("@/use-directory", () => ({ useDirectory: () => ({ items: fixture.online ?? [], termsRequired: fixture.termsRequired, error: fixture.termsRequired ? 'Terms required' : undefined, refresh: fixture.refresh ?? (() => {}), replace: fixture.replace, remove() {} }), PageControls: () => null, templateRow: value => value }));
jest.doMock("@/features/templates/phone-templates", () => ({ loadPhoneLibrary: async (_owner, signal) => {
  fixture.phoneReads?.push(signal);
  return fixture.readPhone ? fixture.readPhone() : { items: [...fixture.library.values()], unreadable: [] };
}, phoneTemplate: (_owner, id) => fixture.library.get(id), writePhoneTemplate: (_owner, item) => fixture.library.set(item.id, item), deletePhoneTemplate: (_owner, id) => fixture.library.delete(id), sameSnapshot: () => Boolean(fixture.synced), syncReceipt: () => {} }));
jest.doMock("@/features/rounds/round-draft", () => ({ readRoundDraft: async () => fixture.draft }));
jest.doMock("@/features/templates/save-template", () => {
  class TemplateEditConflict extends Error {}
  return { copyOrRetryTemplate: () => {}, createOrRetryTemplate: (client, input, attempt, checkpoint) => fixture.create?.(input, checkpoint), TemplateEditConflict };
});
jest.doMock("@/api", () => ({ apiBaseUrl: "", createApiConfiguration: () => fixture.configuration ?? {}, isApiSessionCurrent: () => true }));
jest.doMock("@/api-errors", () => ({ accessDenialStatus: () => undefined, describeApiError: async error => error.response ? error.response.json() : ({ message: error.message, code: error.code }) }));
jest.doMock("@/state", () => ({ useSession: () => fixture.session, useDemoData: () => ({ templates: [] }) }));
jest.doMock("@/use-focused-action-scope", () => ({ useFocusedActionScope: () => ({ capture: () => () => true }) }));
jest.doMock("@/design-system/tokens", () => ({ ...jest.requireActual("@/design-system/tokens/semantic"),
  ...jest.requireActual("@/design-system/tokens/spacing"), themedStyles: factory => () => factory({}), useColors: () => ({}), typography: {}, radius: {} }));

const { default: Templates } = require('../app/templates.tsx');
const { default: SharedTemplate } = require('../app/t/[id].tsx');

test('the picker reserves room for tabs above the scrolling Templates banner', async () => {
  const { Header, ScreenToolbar, Segments } = require('@/design-system/ui');
  const { spacing } = require('@/design-system/tokens');
  const fixture = globalThis.fixture = {
    params: { picker: '1' }, buttons: new Map(), library: new Map(),
    session: { user: { id: 'owner' }, sessionId: 'session' },
  };
  const screen = await mountProvider(Templates, () => {});
  try {
    for (const tab of ['mine', 'discover', 'favourites', 'mine']) {
      await act(async () => fixture.selectTab(tab));
      const [tabBar] = fixture.screenChildren;
      const [toolbar, tabs] = tabBar.props.children;
      assert.equal(toolbar.type, ScreenToolbar);
      assert.equal(tabs.props.style.flexDirection, 'row');
      assert.equal(tabs.props.style.marginBottom, spacing.md);
      assert.equal(tabs.props.children.type, Segments);
      assert.equal(tabs.props.children.props.value, tab);
      const header = tab === 'mine' ? fixture.listHeader.props.children[0] : fixture.directoryHeader;
      assert.equal(header.type, Header);
      assert.equal(header.props.title, 'Templates');
    }
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('an empty picker hides search and guidance while an empty search keeps the query', async () => {
  const { SearchField } = require('@/design-system/ui');
  const item = { id: 'phone-dinner', phone: true, title: 'Dinner', questions: [{ id: 'q', prompt: 'Food?', position: 0 }] };
  const fixture = globalThis.fixture = {
    params: { picker: '1' }, buttons: new Map(), library: new Map(), text: [],
    session: { user: { id: 'owner' }, sessionId: 'session' },
  };
  const screen = await mountProvider(Templates, () => {});
  const search = () => fixture.listHeader.props.children.find(child => child?.type === SearchField && child.props.label === 'Search names or questions');
  const guidance = 'Tap a template to preview its questions.';
  try {
    assert.equal(search(), undefined);
    assert.equal(fixture.text.includes(guidance), false);
    assert.ok(fixture.buttons.has('New template'));
    fixture.library.set(item.id, item);
    await act(async () => fixture.selectTab('favourites'));
    await act(async () => fixture.selectTab('mine'));
    assert.equal(search().props.label, 'Search names or questions');
    assert.ok(fixture.text.includes(guidance));
    await act(async () => search().props.onChangeText('Unknown'));
    assert.equal(fixture.items.length, 0);
    assert.equal(search().props.value, 'Unknown');
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('opening the picker waits for the transition and switching tabs cancels the phone library read', async () => {
  const phoneReads = [];
  const first = Promise.withResolvers();
  const next = Promise.withResolvers();
  const fixture = globalThis.fixture = {
    params: { picker: '1' }, buttons: new Map(), session: { user: { id: 'owner' }, sessionId: 'session' },
    phoneReads, readPhone: () => (phoneReads.length === 1 ? first.promise : next.promise),
    canGoBack: true,
    navigation: { addListener(event, callback) {
      assert.equal(event, 'transitionEnd');
      fixture.finishTransition = callback;
      return () => { delete fixture.finishTransition; };
    } },
  };
  const screen = await mountProvider(Templates, () => {});
  try {
    assert.equal(phoneReads.length, 0);
    await act(async () => fixture.finishTransition({ data: { closing: true } }));
    assert.equal(phoneReads.length, 0);
    await act(async () => fixture.finishTransition({ data: { closing: false } }));
    assert.equal(phoneReads.length, 1);
    assert.equal(phoneReads[0].aborted, false);
    await act(async () => fixture.selectTab('discover'));
    assert.equal(phoneReads[0].aborted, true);
    assert.equal(phoneReads.length, 1);
    await act(async () => fixture.selectTab('mine'));
    assert.equal(phoneReads.length, 2);
    assert.equal(phoneReads[1].aborted, false);
    const snapshot = title => ({ items: [{ id: 'phone-review', title, questions: [], phone: true, builtIn: false }], unreadable: [] });
    await act(async () => next.resolve(snapshot('Current template')));
    await act(async () => first.resolve(snapshot('Old template')));
    assert.equal(fixture.items[0].title, 'Current template');
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('pending terms keep phone creation available in the library and picker', async () => {
  for (const params of [{}, { picker: '1' }]) {
    const fixture = globalThis.fixture = {
      params, termsRequired: true, buttons: new Map(), fields: new Map(), choices: new Map(), nextId: 0,
      session: { user: { id: 'owner' }, sessionId: 'session' }, library: new Map(), journal: new Map(),
    };
    const screen = await mountProvider(Templates, () => {});
    try {
      assert.ok(fixture.buttons.has('Review terms'));
      await act(async () => fixture.buttons.get('New template').onPress());
      assert.ok(fixture.buttons.has('Save template'));
      await act(async () => fixture.buttons.get('Template visibility').onPress());
      assert.equal(fixture.choices.get('On this phone').checked, true);
      fixture.buttons.clear();
      await act(async () => fixture.choices.get('Private online').onPress());
      assert.ok(fixture.buttons.has('Review terms'));
      assert.equal(fixture.buttons.has('Save template'), false);
    } finally { await screen.close(); delete globalThis.fixture; }
  }
});

test('a late round draft cannot replace a template the user has started writing', async () => {
  const pending = Promise.withResolvers();
  const fixture = globalThis.fixture = {
    params: { fromDraft: '1' }, buttons: new Map(), fields: new Map(), nextId: 0,
    session: { user: { id: 'owner' }, sessionId: 'session' }, library: new Map(),
    draft: pending.promise,
  };
  const screen = await mountProvider(Templates, () => {});
  try {
    await act(async () => fixture.buttons.get('New template').onPress());
    await act(async () => fixture.fields.get('Template name').onChangeText('My new questions'));
    await act(async () => pending.resolve({ title: 'Earlier draft', questions: [] }));
    assert.equal(fixture.fields.get('Template name').value, 'My new questions');
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('using a saved customization or draft template returns to the composer that opened Templates', async () => {
  const questions = [{ id: 'question', prompt: 'Sound?', position: 0 }];
  for (const params of [{ editPhone: 'phone-copy', picker: '1' }, { fromDraft: '1' }]) {
    const pushes = [];
    const returns = [];
    const fixture = globalThis.fixture = {
      params, journal: new Map(), buttons: new Map(), fields: new Map(), nextId: 0,
      session: { user: { id: 'owner' }, sessionId: 'session' },
      router: { push: route => pushes.push(route), dismissTo: route => returns.push(route) },
      library: new Map([['phone-copy', { id: 'phone-copy', title: 'Karaoke', questions, phone: true, borrowed: true, builtIn: false }]]),
      draft: { title: 'Karaoke', questions },
    };
    const screen = await mountProvider(Templates, () => {});
    try {
      await act(async () => fixture.fields.get('Template name').onChangeText('My karaoke'));
      await act(async () => fixture.buttons.get('Save template').onPress());
      const saved = fixture.library.get('phone-template-2');
      assert.equal(saved.title, 'My karaoke');
      assert.equal(fixture.journal.size, 0);
      await act(async () => fixture.buttons.get('Use in a round').onPress());
      assert.deepEqual(pushes, []);
      assert.deepEqual(returns, [{ pathname: '/new-round', params: { templateId: saved.id, selection: 'template-3' } }]);
    } finally {
      await screen.close();
      delete globalThis.fixture;
    }
  }
});

test('using a shared template dismisses to a composer with a fresh selection each time', async () => {
  const routeCalls = [];
  const fixture = globalThis.fixture = {
    params: { id: 'public-share', picker: '1' }, nextId: 0,
    session: { user: { id: 'owner', username: 'owner' }, sessionId: 'session' },
    router: {
      push: route => { fixture.pushed = route; },
      dismissTo: route => routeCalls.push(['dismissTo', route]),
      replace: route => routeCalls.push(['replace', route]),
    },
    getPublicTemplate: shareId => ({ listing: { shareId }, questions: ['Sound?'] }),
  };
  try {
    for (let visit = 0; visit < 2; visit++) {
      const screen = await mountProvider(SharedTemplate, () => {});
      try {
        assert.equal(fixture.listing.summary.shareId, 'public-share');
        assert.equal(fixture.listing.picker, '1');
        fixture.listing.onAuthor('singer');
        assert.deepEqual(fixture.pushed, { pathname: '/templates', params: { author: 'singer', picker: '1' } });
        await act(async () => fixture.listing.onUse('phone-copy'));
      } finally { await screen.close(); }
    }
    assert.deepEqual(routeCalls, ['template-1', 'template-2'].map(selection =>
      ['dismissTo', { pathname: '/new-round', params: { templateId: 'phone-copy', selection } }]));
  } finally { delete globalThis.fixture; }
});

test('Discover rejection keeps the template open for editing without changing visibility', async () => {
  const submitted = [];
  const fixture = globalThis.fixture = {
    params: { fromDraft: '1' }, buttons: new Map(), choices: new Map(), fields: new Map(), nextId: 0,
    session: { user: { id: 'owner' }, sessionId: 'session' }, router: {}, library: new Map(),
    draft: { title: 'Karaoke', questions: [{ id: 'q', prompt: 'Sound?', position: 0 }] },
    create(input) { submitted.push(input); throw Object.assign(new Error(), { code: 'TEXT_FLAGGED' }); },
  };
  const screen = await mountProvider(Templates, () => {});
  try {
    await act(async () => fixture.buttons.get('Template visibility').onPress());
    await act(async () => fixture.choices.get('Public in Discover').onPress());
    await act(async () => fixture.fields.get('Short description').onChangeText('Fixture description'));
    await act(async () => fixture.buttons.get('Publish to Discover').onPress());
    assert.match(fixture.notice, /can’t be listed in Discover/);
    assert.equal(fixture.choices.get('Public in Discover').checked, true);
    assert.equal(fixture.fields.get('Short description').value, 'Fixture description');
    await act(async () => fixture.fields.get('Short description').onChangeText('Revised description'));
    await act(async () => fixture.buttons.get('Publish to Discover').onPress());
    assert.deepEqual(submitted.map(input => [input.visibility, input.description]),
      [['LISTED', 'Fixture description'], ['LISTED', 'Revised description']]);
    fixture.fields.clear();
    await act(async () => fixture.choices.get('Anyone signed in with the link').onPress());
    assert.equal(fixture.fields.get('Short description').value, 'Revised description');
    await act(async () => fixture.buttons.get('Hide description and tags').onPress());
    await act(async () => fixture.buttons.get('Show description and tags').onPress());
    assert.equal(fixture.fields.get('Short description').value, 'Revised description');
    await act(async () => fixture.buttons.get('Save template').onPress());
    assert.match(fixture.notice, /only in a private round/);
    assert.equal(fixture.choices.get('Anyone signed in with the link').checked, true);
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('template rows summarize the question count and storage and open the full set separately from management', async () => {
  const { TemplateCard } = require('../src/features/templates/library/template-card.tsx');
  const fixture = globalThis.fixture = { text: [], previews: new Map() };
  const prompts = ['Song choice', 'Stage presence', 'Timing'];
  const item = { title: 'Karaoke', builtIn: false, phone: true, questions: prompts.map(prompt => ({ prompt })) };
  let opened = false;
  const screen = await mountProvider(TemplateCard, () => null, {
    item, onPreview: () => { opened = true; }, onManage: () => assert.fail('Unexpected management action'),
  });
  try {
    assert.equal(fixture.highlight.title, 'Karaoke');
    assert.equal(fixture.highlight.detail, '3 questions · On this phone');
    assert.equal(fixture.highlight.preview.options.label, 'Options for Karaoke');
    fixture.highlight.preview.onPress();
    assert.equal(opened, true);
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('the toolbar hides bulk selection when only one personal template remains after excluding starters', async () => {
  const personal = { id: 'mine', title: 'Dinner', questions: [], builtIn: false };
  const fixture = globalThis.fixture = {
    params: {}, buttons: new Map(), session: { user: { id: 'owner' }, sessionId: 'session' },
    library: new Map(), online: [{ ...personal, id: 'starter', builtIn: true }, personal],
  };
  const screen = await mountProvider(Templates, () => {});
  try {
    assert.deepEqual(fixture.items, [personal]);
    assert.equal(fixture.buttons.has('Select'), false);
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('question searches explain the match without adding samples to title matches', () => {
  const { libraryDetail } = require('../src/features/templates/library/model.ts');
  const item = { title: 'Dinner', phone: true, questions: [{ prompt: 'Service' }, { prompt: 'Food' }] };
  assert.equal(libraryDetail(item, ' dinner '), '2 questions · On this phone');
  assert.equal(libraryDetail(item, ' fOO '), '2 questions · On this phone\n“Food”');
});

test('bulk deletion identifies the selection and only warns about affected copies and links', () => {
  const { deletionMessage } = require('../src/features/templates/library/model.ts');
  const phone = { title: 'Dinner', phone: true };
  const message = deletionMessage([phone]);
  assert.match(message, /Dinner/);
  assert.doesNotMatch(message, /Public links|synced/);
  const mixed = deletionMessage([{ ...phone, alsoOnline: true }, { title: 'Lunch', isPublic: true }]);
  assert.match(mixed, /Lunch/);
  assert.match(mixed, /Public links/);
  assert.match(mixed, /phone copy/);
});

test('deletion feedback distinguishes removing synced copies from deleting templates', () => {
  const { deletionNotice, deletionMessage } = require('../src/features/templates/library/model.ts');
  const copy = { title: 'Dinner', phone: true, alsoOnline: true };
  const shared = { title: 'Dinner', isPublic: true };
  assert.doesNotMatch(deletionNotice([copy]), /deleted/);
  assert.match(deletionNotice([copy, shared]), /Template deleted. Phone copy removed/);
  assert.match(deletionMessage([copy, shared]), /private online.*Link access/s);
  assert.match(deletionMessage([shared]), /Public links.*Existing rounds/s);
});

test('missing customization and round drafts explain why the editor did not open', async () => {
  for (const [params, message] of [[{ editPhone: 'phone-missing' }, /no longer on this phone/],
    [{ fromDraft: '1' }, /round draft is no longer available/]]) {
    const fixture = globalThis.fixture = {
      params, buttons: new Map(), library: new Map(), session: { user: { id: 'owner' }, sessionId: 'session' },
    };
    const screen = await mountProvider(Templates, () => {});
    try { assert.match(fixture.notice, message); }
    finally { await screen.close(); delete globalThis.fixture; }
  }
});

test('selecting a synced copy only removes it from the phone and keeps the online row', async () => {
  const second = { id: 'second', title: 'Dinner', questions: [] };
  const online = { id: 'online', title: 'Weekend', borrowed: true, sourceId: 'original', questions: [] };
  const fixture = globalThis.fixture = {
    params: {}, session: { user: { id: 'owner' }, sessionId: 'session' },
    buttons: new Map(), choices: new Map(), renderFirst: true, synced: true, online: [online, second],
    library: new Map([['phone-copy', { ...online, id: 'phone-copy', phone: true }]]),
  };
  const screen = await mountProvider(Templates, () => {});
  try {
    await act(async () => fixture.buttons.get('Select').onPress());
    await act(async () => fixture.choices.get('Weekend').onPress());
    await act(async () => fixture.buttons.get('Remove 1 phone copy').onPress());
    assert.equal(fixture.dialog.title, 'Remove 1 phone copy?');
    assert.match(fixture.dialog.message, /private online copy will stay/);
    await act(async () => fixture.buttons.get('Remove 1 phone copy').onPress());
    assert.equal(fixture.library.size, 0);
    assert.deepEqual(fixture.items, [online, second]);
    assert.match(fixture.notice, /Phone copy removed/);
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('template exit guards distinguish unchanged, cancelled and discarded edits', async () => {
  const fixture = globalThis.fixture = {
    params: {}, buttons: new Map(), fields: new Map(), choices: new Map(), nextId: 0,
    session: { user: { id: 'owner' }, sessionId: 'session' }, library: new Map(),
  };
  const screen = await mountProvider(Templates, () => {});
  const tap = label => act(async () => fixture.buttons.get(label).onPress());
  try {
    await tap('New template');
    assert.equal(fixture.prevent, undefined);
    assert.equal(fixture.choices.size, 0);
    assert.equal(fixture.fields.has('Short description'), false);
    assert.equal(fixture.buttons.get('Template visibility').accessibilityLabel, 'Template visibility, On this phone');
    await tap('Template visibility');
    assert.equal(fixture.choices.get('On this phone').checked, true);
    assert.ok(fixture.choices.get('Public in Discover').detail);
    await act(async () => fixture.toolbarBack.onPress());
    assert.equal(fixture.dialog, undefined);
    await tap('New template');
    await act(async () => fixture.fields.get('Template name').onChangeText('Dinner'));
    await act(async () => fixture.back());
    assert.equal(fixture.dialog.title, 'Discard changes?');
    await act(async () => fixture.dialog.onClose());
    assert.equal(fixture.fields.get('Template name').value, 'Dinner');
    await act(async () => fixture.fields.get('Template name').onChangeText(''));
    assert.equal(fixture.prevent, undefined);
    await tap('Template visibility');
    await act(async () => fixture.choices.get('Public in Discover').onPress());
    let resumed = 0;
    await act(async () => fixture.prevent({ repeat: () => resumed++ }));
    assert.equal(resumed, 0);
    await tap('Discard changes');
    assert.equal(resumed, 1);
    assert.equal(fixture.back, undefined);
    assert.equal(fixture.library.size, 0);
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('phone library failures keep online results and let the user reload local copies', async () => {
  const online = { id: 'remote', title: 'Online', questions: [] };
  const local = { id: 'phone-a', phone: true, title: 'On device', questions: [] };
  let reads = 0;
  const fixture = globalThis.fixture = {
    params: {}, buttons: new Map(), online: [online], session: { user: { id: 'owner' }, sessionId: 'session' },
    async readPhone() {
      if (++reads === 1) throw new Error('Storage unavailable');
      return { items: [local], unreadable: [] };
    },
  };
  const screen = await mountProvider(Templates, () => {});
  try {
    assert.deepEqual(fixture.items.map(item => item.id), ['remote']);
    assert.equal(fixture.recovery.label, 'Retry');
    await act(async () => fixture.recovery.onPress());
    assert.deepEqual(fixture.items.map(item => item.id), ['phone-a', 'remote']);
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('unsaved edits survive restart, stay with their owner, and disappear after discard', async () => {
  const journal = new Map();
  const open = async (id = 'owner') => {
    globalThis.fixture = { params: {}, nextId: 0, buttons: new Map(), fields: new Map(), choices: new Map(),
      library: new Map(), session: { user: { id }, sessionId: id }, journal };
    return mountProvider(Templates, () => {});
  };
  const tap = label => act(async () => fixture.buttons.get(label).onPress());
  let screen = await open();
  try {
    await tap('New template');
    assert.equal(journal.size, 0);
    await act(async () => fixture.fields.get('Template name').onChangeText('Dinner'));
    await tap('Template visibility');
    await act(async () => fixture.choices.get('Public in Discover').onPress());
    await act(async () => fixture.fields.get('Short description').onChangeText('A long dinner'));
    await screen.close();
    screen = await open('another');
    assert.equal(fixture.buttons.has('Resume draft · Dinner'), false);
    await screen.close();
    screen = await open();
    await tap('Resume draft · Dinner');
    await tap('Template visibility');
    assert.equal(fixture.choices.get('Public in Discover').checked, true);
    assert.equal(fixture.fields.get('Short description').value, 'A long dinner');
    await act(async () => fixture.back());
    await tap('Discard changes');
    assert.equal(journal.size, 0);
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('typing batches encrypted writes, background flushes the latest edit and discard cancels pending work', async () => {
  jest.useFakeTimers();
  const journal = new Map();
  const write = jest.spyOn(journal, 'set');
  globalThis.fixture = { params: {}, nextId: 0, buttons: new Map(), fields: new Map(), choices: new Map(),
    library: new Map(), session: { user: { id: 'owner' }, sessionId: 'owner' }, journal };
  const change = value => act(async () => fixture.fields.get('Template name').onChangeText(value));
  const title = () => JSON.parse([...journal.values()][0]).draft.title;
  let screen;
  try {
    screen = await mountProvider(Templates, () => {});
    await act(async () => fixture.buttons.get('New template').onPress());
    await change('D');
    assert.equal(title(), 'D');
    for (const value of ['Di', 'Din', 'Dinn', 'Dinne', 'Dinner']) await change(value);
    assert.equal(write.mock.calls.length, 1);
    await act(async () => jest.advanceTimersByTimeAsync(250));
    assert.equal(title(), 'Dinner');
    assert.equal(write.mock.calls.length, 2);
    await change('Dinner out');
    await act(async () => fixture.appState('background'));
    assert.equal(title(), 'Dinner out');
    await act(async () => fixture.appState('active'));
    await change('Dinner outside');
    await act(async () => fixture.back());
    await act(async () => fixture.buttons.get('Discard changes').onPress());
    await act(async () => jest.advanceTimersByTimeAsync(1000));
    assert.equal(journal.size, 0);
    assert.equal(write.mock.calls.length, 3);
  } finally { await screen?.close(); jest.useRealTimers(); delete globalThis.fixture; }
});

test('retrying a failed local backup keeps edits private until the user explicitly saves again', async () => {
  const submitted = [];
  const journal = new Map();
  const write = jest.spyOn(journal, 'set');
  globalThis.fixture = {
    params: { fromDraft: '1' }, buttons: new Map(), choices: new Map(), fields: new Map(), nextId: 0,
    session: { user: { id: 'owner' }, sessionId: 'session' }, library: new Map(), journal,
    draft: { title: 'Party', questions: [{ id: 'q', prompt: 'Music?', position: 0 }] },
    async create(input, checkpoint) { await checkpoint(); submitted.push(input); throw new Error('Offline'); },
  };
  const screen = await mountProvider(Templates, () => {});
  try {
    await act(async () => fixture.buttons.get('Template visibility').onPress());
    await act(async () => fixture.choices.get('Private online').onPress());
    await act(async () => fixture.fields.get('Template name').onChangeText('Party edits'));
    write.mockImplementationOnce(() => { throw new Error('Storage unavailable'); });
    await act(async () => fixture.buttons.get('Save template').onPress());
    assert.equal(fixture.recovery.label, 'Retry backup');
    assert.equal(fixture.fields.get('Template name').value, 'Party edits');
    await act(async () => fixture.recovery.onPress());
    assert.match(fixture.notice, /Try saving again/);
    assert.equal(submitted.length, 0);
    await act(async () => fixture.buttons.get('Save template').onPress());
    assert.deepEqual(submitted.map(input => input.name), ['Party edits']);
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('stale withdrawal reloads the template and waits for an explicit retry at the new revision', async () => {
  const { scriptedApi } = require('./scripted-fetch');
  const id = '20000000-0000-4000-8000-000000000001';
  const path = `/v2/templates/${id}/visibility`;
  const latest = { id, editRevision: 5, name: 'Updated', questions: ['Music'], builtIn: false, shareId: id };
  const api = scriptedApi({
    method: 'PUT', path, requestBody: { visibility: 'PRIVATE', expectedRevision: 3 },
    response: { status: 409, body: { code: 'TEMPLATE_CHANGED' } },
  }, {
    method: 'GET', path: `/v1/templates/${id}`, response: { status: 200, body: latest },
  }, {
    method: 'PUT', path, requestBody: { visibility: 'PRIVATE', expectedRevision: 5 },
    response: { status: 200, body: { ...latest, shareId: null, editRevision: 6 } },
  });
  const fixture = globalThis.fixture = {
    configuration: api.configuration, params: {}, buttons: new Map(), library: new Map(), renderFirst: true,
    session: { user: { id: 'owner' }, sessionId: 'session' }, refresh: jest.fn(),
    online: [{ ...latest, title: 'Old', isPublic: true, editRevision: 3 }],
    replace: jest.fn(row => { fixture.online = [{ ...row, title: row.name, isPublic: true }]; }),
  };
  const screen = await mountProvider(Templates, () => {});
  try {
    await act(async () => fixture.highlight.preview.options.onPress());
    await act(async () => fixture.buttons.get('Unpublish template').onPress());
    expect(fixture.replace).toHaveBeenCalledWith(expect.objectContaining(latest));
    expect(fixture.notice).toContain('Unpublish again');
    expect(fixture.refresh).not.toHaveBeenCalled();
    await act(async () => fixture.buttons.get('Unpublish template').onPress());
    expect(fixture.refresh).toHaveBeenCalledTimes(1);
    api.verify();
  } finally { await screen.close(); delete globalThis.fixture; }
});
