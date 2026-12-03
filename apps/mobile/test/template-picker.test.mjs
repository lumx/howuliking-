import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('app/templates.tsx', {
  'expo-router': `
    import { useEffect } from ${JSON.stringify(import.meta.resolve('react'))};
    export const useFocusEffect = callback => useEffect(callback, [callback]);
    export const useRouter = () => fixture.router, useLocalSearchParams = () => fixture.params;
  `,
  'react-native': `
    import { createElement, Fragment } from ${JSON.stringify(import.meta.resolve('react'))};
    export const AccessibilityInfo = {}, ActivityIndicator = () => null, StyleSheet = { hairlineWidth: 1 };
    export const Keyboard = { dismiss() {} }, BackHandler = { addEventListener: () => ({ remove() {} }) };
    export const View = ({ children }) => children, Modal = View, Pressable = View, Text = () => null, Share = {};
    export const SectionList = ({ ListHeaderComponent, ListFooterComponent }) =>
      createElement(Fragment, null, ListHeaderComponent, ListFooterComponent);
  `,
  'expo-crypto': 'export const randomUUID = () => `template-${++fixture.nextId}`;',
  '@howuliking/api-client': 'export class ResponseError extends Error {} export class TemplatesApi {}',
  '@/components/account-screen': 'export const AccountScreen = ({ children }) => children;',
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  '@/components/gallery-art': 'export const GalleryBack = () => null;',
  '@/components/action-row': 'export const ChoiceRow = () => null;',
  '@/components/template-art': 'export const TemplateCover = () => null, TemplateThumbnail = TemplateCover, isFeaturedStarter = () => false;',
  '@/components/listing-podium': 'export const TemplateHighlight = () => null, templatePositions = [];',
  '@/components/template-discovery': 'export const DirectoryBrowser = () => null;',
  '@/components/template-favourite': 'export const OwnedTemplateFavourite = () => null;',
  '@/components/template-tags': 'export const TagPicker = () => null, TemplateTags = TagPicker, templateTagLabel = id => id;',
  '@/components/ui': `
    export const Screen = ({ children }) => children, ScrollScreen = Screen, KeyboardLayout = Screen, FormSection = Screen, ActionFooter = Screen, RowGroup = Screen;
    export const Notice = () => null, Divider = Notice, ErrorState = Notice, FieldError = Notice, OptionsButton = Notice;
    export const ScreenHeader = Notice, Segments = Notice, SearchEmpty = Notice, SearchField = Notice, iconButtonSize = 48;
    export const Button = props => { fixture.buttons.set(props.label, props); return null; };
    export const TextField = props => { fixture.fields.set(props.label, props); return null; };
  `,
  '@/components/dialog': 'export const Dialog = ({ children }) => children;',
  '@/components/question-editor': `
    import { createElement, Fragment } from ${JSON.stringify(import.meta.resolve('react'))};
    export const QuestionEditor = ({ header, afterQuestions, footer }) => createElement(Fragment, null, header, afterQuestions, footer);
  `,
  '@/components/done-button': 'export const exitScreen = () => {};',
  '@/use-directory': 'export const useDirectory = () => ({ items: [], refresh() {} }), PageControls = () => null, templateRow = value => value;',
  '@/phone-templates': `
    export const readPhoneLibrary = () => ({ items: [...fixture.library.values()], unreadable: [] });
    export const phoneTemplate = (_owner, id) => fixture.library.get(id);
    export const writePhoneTemplate = (_owner, item) => fixture.library.set(item.id, item);
    export const deletePhoneTemplate = () => {}, sameSnapshot = () => false, syncReceipt = () => {};
  `,
  '@/question-draft': `export * from ${JSON.stringify(import.meta.resolve('../src/question-draft.ts'))};`,
  '@/round-draft': 'export const readRoundDraft = async () => fixture.draft;',
  '@/save-template': 'export const copyOrRetryTemplate = () => {}, createOrRetryTemplate = () => {}; export class TemplateEditConflict extends Error {}',
  '@/api': 'export const apiBaseUrl = "", createApiConfiguration = () => ({}), isApiSessionCurrent = () => true;',
  '@/api-errors': 'export const accessDenialStatus = () => undefined, describeApiError = async error => ({ message: error.message });',
  '@/state': 'export const useSession = () => fixture.session, useData = () => ({ templates: [] });',
  '@/use-focused-action-scope': 'export const useFocusedActionScope = () => ({ capture: () => () => true });',
  '@/theme': 'export const themedStyles = () => () => ({}), useColors = () => ({}), listRowInsets = {}, spacing = {}, typography = {};',
});

const { default: Templates } = await import('../app/templates.tsx');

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
      await act(async () => fixture.buttons.get('Use 1 question').onPress());
      assert.deepEqual(pushes, []);
      assert.deepEqual(returns, [{ pathname: '/new-round', params: { templateId: saved.id, selection: 'template-2' } }]);
    } finally {
      await screen.close();
      delete globalThis.fixture;
    }
  }
});
