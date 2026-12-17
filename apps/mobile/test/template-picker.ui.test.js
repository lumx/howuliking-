import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  const defaultNavigation = {};
  return { useFocusEffect: callback => useEffect(callback, [callback]), useRouter: () => fixture.router,
    useCanGoBack: () => fixture.canGoBack ?? false,
    useNavigation: () => fixture.navigation ?? defaultNavigation, useLocalSearchParams: () => fixture.params, Redirect: () => null };
});
jest.doMock("react-native", () => {
  const { createElement, Fragment } = require("react");
  const View = ({ children }) => children, Pressable = props => {
    if (props.accessibilityLabel) fixture.previews?.set(props.accessibilityLabel, props.onPress);
    return props.children;
  }, Text = ({ children }) => { fixture.text?.push(children); return null; }, Share = {};
  return { AccessibilityInfo: {}, ActivityIndicator: () => null, Platform: { OS: 'android' }, StyleSheet: { hairlineWidth: 1 }, Keyboard: { dismiss() {} }, BackHandler: { addEventListener: () => ({ remove() {} }) }, View, Pressable, Text, Share, FlatList: ({ data, renderItem, ListHeaderComponent, ListFooterComponent }) => {
    fixture.items = data;
    return createElement(Fragment, null, ListHeaderComponent, fixture.renderFirst && data.length ? renderItem({ item: data[0] }) : null, ListFooterComponent);
  } };
});
jest.doMock("expo-crypto", () => ({ randomUUID: () => `template-${++fixture.nextId}` }));
jest.doMock("@howuliking/api-client", () => {
  class ResponseError extends Error {}
  class TemplatesApi {
    async getPublicTemplate({ shareId }) { return fixture.getPublicTemplate(shareId); }
    }
  return { ResponseError, TemplatesApi };
});
jest.doMock("@/features/account/account-screen", () => ({ AccountScreen: ({ children }) => children }));
jest.doMock("@/design-system/icons/gallery-art", () => ({ GalleryBack: () => null, IdentityPoster: () => null }));
jest.doMock("@/features/templates/template-art", () => {
  const TemplateCover = () => null, TemplateThumbnail = TemplateCover;
  return { TemplateCover, TemplateThumbnail };
});
jest.doMock("@/features/templates/listing-podium", () => ({ TemplateHighlight: props => { fixture.highlight = props; return null; } }));
jest.doMock("@/features/templates/template-discovery", () => ({ DirectoryBrowser: () => null, publicTemplateUnavailable: () => false, ListingCard: props => { fixture.listing = props; return null; } }));
jest.doMock("@/features/templates/template-favourite", () => ({ OwnedTemplateFavourite: () => null }));
jest.doMock("@/features/templates/template-tags", () => {
  const TagPicker = () => null, TemplateTags = TagPicker, templateTagLabel = id => id;
  return { TagPicker, TemplateTags, templateTagLabel };
});
jest.doMock("@/design-system/ui", () => {
  const Screen = ({ children }) => children, ScrollScreen = ({ children, footer }) => require("react").createElement(require("react").Fragment, null, children, footer), KeyboardLayout = Screen, FormSection = Screen, ActionFooter = Screen, RowGroup = Screen;
  const Notice = props => { if (props.message) fixture.notice = props.message; return null; }, Divider = () => null, ErrorState = Divider, FieldError = Divider, OptionsButton = Divider;
  return {
    GalleryIcon: () => null,
    ChoiceRow: props => { fixture.choices?.set(props.label, props); return null; },
    Dialog: ({ children, title, message }) => { fixture.dialog = { title, message }; return children; },
    LoadingState: () => null, EmptyState: () => null, Screen, ScrollScreen, ScreenModal: Screen, KeyboardLayout, FormSection, ActionFooter, RowGroup, Notice, Divider, ErrorState, FieldError, OptionsButton, Header: Notice, ScreenHeader: ({ actions }) => actions ?? null, Segments: ({ onChange }) => { fixture.selectTab = onChange; return null; }, SearchEmpty: Notice, SearchField: Notice, iconButtonSize: 48, Button: props => { fixture.buttons.set(props.label, props); return null; }, TextField: props => { fixture.fields.set(props.label, props); return null; } };
});
jest.doMock("@/features/rounds/question-editor", () => {
  const { createElement, Fragment } = require("react");
  return { QuestionEditor: ({ header, afterQuestions, footer }) => createElement(Fragment, null, header, afterQuestions, footer) };
});
jest.doMock("@/features/navigation/done-button", () => ({ exitScreen: () => {} }));
jest.doMock("@/use-directory", () => ({ useDirectory: () => ({ items: fixture.online ?? [], refresh() {}, remove() {} }), PageControls: () => null, templateRow: value => value }));
jest.doMock("@/features/templates/phone-templates", () => ({ loadPhoneLibrary: async (_owner, signal) => {
  fixture.phoneReads?.push(signal);
  return fixture.readPhone ? fixture.readPhone() : { items: [...fixture.library.values()], unreadable: [] };
}, phoneTemplate: (_owner, id) => fixture.library.get(id), writePhoneTemplate: (_owner, item) => fixture.library.set(item.id, item), deletePhoneTemplate: (_owner, id) => fixture.library.delete(id), sameSnapshot: () => Boolean(fixture.synced), syncReceipt: () => {} }));
jest.doMock("@/features/rounds/round-draft", () => ({ readRoundDraft: async () => fixture.draft }));
jest.doMock("@/features/templates/save-template", () => {
  class TemplateEditConflict extends Error {}
  return { copyOrRetryTemplate: () => {}, createOrRetryTemplate: (client, input) => fixture.create?.(input), TemplateEditConflict };
});
jest.doMock("@/api", () => ({ apiBaseUrl: "", createApiConfiguration: () => ({}), isApiSessionCurrent: () => true }));
jest.doMock("@/api-errors", () => ({ accessDenialStatus: () => undefined, describeApiError: async error => ({ message: error.message, code: error.code }) }));
jest.doMock("@/state", () => ({ useSession: () => fixture.session, useData: () => ({ templates: [] }) }));
jest.doMock("@/use-focused-action-scope", () => ({ useFocusedActionScope: () => ({ capture: () => () => true }) }));
jest.doMock("@/design-system/tokens", () => ({ ...jest.requireActual("@/design-system/tokens/semantic"), themedStyles: () => () => ({}), useColors: () => ({}), listRowInsets: {}, spacing: {}, typography: {} }));

const { default: Templates } = require('../app/templates.tsx');
const { default: SharedTemplate } = require('../app/t/[id].tsx');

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
    await act(async () => fixture.fields.get('Name').onChangeText('My new questions'));
    await act(async () => pending.resolve({ title: 'Earlier draft', questions: [] }));
    assert.equal(fixture.fields.get('Name').value, 'My new questions');
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('using a saved customization or draft template returns to the composer that opened Templates', async () => {
  const questions = [{ id: 'question', prompt: 'Sound?', position: 0 }];
  for (const params of [{ editPhone: 'phone-copy', picker: '1' }, { fromDraft: '1' }]) {
    const pushes = [];
    const returns = [];
    const fixture = globalThis.fixture = {
      params, buttons: new Map(), fields: new Map(), nextId: 0,
      session: { user: { id: 'owner' }, sessionId: 'session' },
      router: { push: route => pushes.push(route), dismissTo: route => returns.push(route) },
      library: new Map([['phone-copy', { id: 'phone-copy', title: 'Karaoke', questions, phone: true, borrowed: true, builtIn: false }]]),
      draft: { title: 'Karaoke', questions },
    };
    const screen = await mountProvider(Templates, () => {});
    try {
      await act(async () => fixture.fields.get('Name').onChangeText('My karaoke'));
      await act(async () => fixture.buttons.get('Save template').onPress());
      const saved = fixture.library.get('phone-template-1');
      assert.equal(saved.title, 'My karaoke');
      await act(async () => fixture.buttons.get('Use template').onPress());
      assert.deepEqual(pushes, []);
      assert.deepEqual(returns, [{ pathname: '/new-round', params: { templateId: saved.id, selection: 'template-2' } }]);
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
    await act(async () => fixture.choices.get('Public directory').onPress());
    await act(async () => fixture.fields.get('Short description').onChangeText('Fixture description'));
    await act(async () => fixture.buttons.get('Save to public directory').onPress());
    assert.match(fixture.notice, /can’t be listed in Discover/);
    assert.equal(fixture.choices.get('Public directory').checked, true);
    assert.equal(fixture.fields.get('Short description').value, 'Fixture description');
    await act(async () => fixture.fields.get('Short description').onChangeText('Revised description'));
    await act(async () => fixture.buttons.get('Save to public directory').onPress());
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

test('the toolbar selects personal templates and ignores starters from older servers', async () => {
  const personal = { id: 'mine', title: 'Dinner', questions: [], builtIn: false };
  const fixture = globalThis.fixture = {
    params: {}, buttons: new Map(), session: { user: { id: 'owner' }, sessionId: 'session' },
    library: new Map(), online: [{ ...personal, id: 'starter', builtIn: true }, personal],
  };
  const screen = await mountProvider(Templates, () => {});
  try {
    assert.deepEqual(fixture.items, [personal]);
    await act(async () => fixture.buttons.get('Select').onPress());
    assert.equal(fixture.buttons.get('Delete selected (0)').disabled, true);
    assert.deepEqual(fixture.items, [personal]);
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
  const online = { id: 'online', title: 'Weekend', borrowed: true, sourceId: 'original', questions: [] };
  const fixture = globalThis.fixture = {
    params: {}, session: { user: { id: 'owner' }, sessionId: 'session' },
    buttons: new Map(), choices: new Map(), renderFirst: true, synced: true, online: [online],
    library: new Map([['phone-copy', { ...online, id: 'phone-copy', phone: true }]]),
  };
  const screen = await mountProvider(Templates, () => {});
  try {
    await act(async () => fixture.buttons.get('Select').onPress());
    await act(async () => fixture.choices.get('Weekend').onPress());
    await act(async () => fixture.buttons.get('Remove phone copy (1)').onPress());
    assert.equal(fixture.dialog.title, 'Remove 1 phone copy?');
    assert.match(fixture.dialog.message, /private online copy will stay/);
    await act(async () => fixture.buttons.get('Remove phone copy').onPress());
    assert.equal(fixture.library.size, 0);
    assert.deepEqual(fixture.items, [online]);
    assert.match(fixture.notice, /Phone copy removed/);
  } finally { await screen.close(); delete globalThis.fixture; }
});
