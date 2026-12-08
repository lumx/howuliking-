import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const react = JSON.stringify(import.meta.resolve('react'));
const bridges = {
  'react-native': `import { useImperativeHandle } from ${react};
    export const Text = ({children}) => { fixture.text.push([children].flat().filter(Boolean).join("")); return null; }, Image = () => null, View = ({ref, children, onLayout, accessibilityLabel, accessibilityValue}) => {
      useImperativeHandle(ref, () => fixture.headerView);
      if (onLayout?.name === 'measureViewport') fixture.audienceLayout = onLayout;
      if (onLayout?.name === 'measureFooter') fixture.audienceFooter = onLayout;
      if (accessibilityLabel) fixture.steps.set(accessibilityLabel, accessibilityValue);
      return children;
    }, Pressable = View, ScrollView = View, ActivityIndicator = () => null;
    export const AccessibilityInfo = { announceForAccessibility() {}, sendAccessibilityEvent() {} }, Platform = { OS: 'android' }, Linking = {},
      Keyboard = { dismiss() {}, isVisible: () => false, addListener(name, callback) {
        (fixture.keyboard ??= new Map()).set(name, callback);
        return { remove() { fixture.keyboard.delete(name); } };
      } }, BackHandler = {addEventListener: () => ({remove(){}})},
      StyleSheet = { create: styles => styles };
    export const useWindowDimensions = () => ({fontScale:1});
    Image.getSize = async () => fixture.imageSize ?? {width: 1200, height: 800};`,
  'react-native-reanimated': `export default { View: ({children}) => children }; export const Easing = {ease:{},out:()=>{}}, ReduceMotion={};
    export const cancelAnimation = null, useAnimatedStyle = null, useReducedMotion = null, useSharedValue = null, withRepeat = null, withTiming = null;
    export class Keyframe {duration(){return this;} reduceMotion(){return this;}}`,
  'react-native-svg': 'export default function Svg() { return null; }; export const Circle = () => null;',
  'react-native-safe-area-context': 'export const useSafeAreaInsets = () => ({ top: 24 });',
  'expo-router': `import { useEffect } from ${react};
    const router = {};
    export const useRouter = () => router, useLocalSearchParams = () => fixture.params ?? {}, Redirect = () => null;
    export const useFocusEffect = effect => useEffect(effect,[effect]);`,
  'expo-crypto': 'export { randomUUID } from "node:crypto";',
  'expo-image-picker': 'export const launchImageLibraryAsync = async () => fixture.pick ? fixture.pick() : ({assets: [{uri: "file:///picked.jpg"}]});',
  'react-native-reorderable-list': `import { createElement, Fragment, useImperativeHandle } from ${react};
    export default function ReorderableList({ref, data, renderItem, ListHeaderComponent, ListHeaderComponentStyle, ListFooterComponent, onLayout, onReorder}) {
      useImperativeHandle(ref, () => ({ scrollToOffset: offset => fixture.scrolls.push(offset), scrollToIndex() {}, scrollToEnd() {} }));
      fixture.questionList = { ListHeaderComponentStyle, onLayout, onReorder };
      return createElement(Fragment, null, ListHeaderComponent,
        data.map((item, index) => createElement(Fragment, {key:item.id}, renderItem({item, index}))), ListFooterComponent);
    }
    export const useReorderableDrag = () => () => { fixture.drags += 1; };
    export function reorderItems(items, from, to) {
      const reordered = items.slice();
      reordered.splice(to, 0, ...reordered.splice(from, 1));
      return reordered;
    }`,
  '@howuliking/api-client': 'export class VotingApi { async getRoundResults() { return { role: "HOST", summary: { invitedCount: 1 } }; } } export class ResponseError extends Error {}',
  '@/api': 'export const api = {}, createApiConfiguration = () => ({}), isApiSessionCurrent = id => id === "session", newIdempotencyKey = () => "draft";',
  '@/api-errors': 'export const describeApiError = (cause, fallback) => ({message: cause.message || fallback});',
  '@/picker-recovery': `export const clearPicker = null, recoveredPhoto = null;
    export const pickForEditor = (_id, _intent, pick) => pick();`,
  '@/phone-templates': 'export const phoneTemplate = null;',
  '@/use-directory': 'export const templateRow = null;',
  '@/state': 'export const useSession = () => fixture.session, useData = () => fixture.data;',
  '@/product-analytics': 'export const useProductAnalytics = () => fixture.analytics;',
  '@/round-upload': `import { useState } from ${react};
    export const roundPhotoProgress = progress => progress?.photoStage && ({
      label: progress.message, percent: progress.percentPrepared ?? progress.percentUploaded,
      stage: progress.photoStage === 'preparing' ? 'preparing' : 'sending',
    });
    export function useRoundUpload() {
      const [progress, setProgress] = useState(fixture.upload.progress);
      fixture.setUploadProgress = setProgress;
      return {...fixture.upload, progress};
    }`,
  '@/round-draft': `export const readRoundDraft = async () => fixture.draft, saveRoundDraft = async (_id, draft) => {
      await fixture.save?.(draft);
      fixture.saved = draft;
    };
    export const clearRoundDraft = async id => { fixture.clearedDraft = id; }, deleteDraftPhoto = photo => { if (photo) fixture.deletedPhotos.push(photo.uri); };
    export const copyDraftPhoto = async (_id, uri) => ({name: 'picked.jpg', uri});
    export const draftPhoto = (_id, name) => name && name !== 'missing.jpg' ? {uri:'file:///' + name} : undefined;`,
  '@/question-draft': `export * from ${JSON.stringify(import.meta.resolve('../src/question-draft.ts'))};`,
  '@/round-delivery': `export * from ${JSON.stringify(import.meta.resolve('../src/round-delivery.ts'))};`,
  '@/photo-framing': `export * from ${JSON.stringify(import.meta.resolve('../src/photo-framing.ts'))};`,
  '@/components/main-tab-bar': 'export const ComposerTabBar = () => null;',
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  '@/components/template-art': 'export const TemplatePickerButton = props => { fixture.buttons.set("Use a template", props); return null; };',
  '@/components/gallery-art': 'export const Bulletin = () => null, GalleryBack = props => { fixture.back = props; return null; }, Sticker = () => null;',
  '@/components/account-loading-screen': 'export const AccountLoadingScreen = () => null;',
  '@/components/done-button': 'export const DoneButton = () => null, exitScreen = null;',
  '@/components/dialog': `import { useEffect } from ${react};
    export function Dialog({visible, title, closeLabel, onClose, children}) {
      useEffect(() => {
        if (!visible) return;
        fixture.openDialog = { title, closeLabel, onClose };
        return () => { fixture.openDialog = undefined; };
      }, [visible, title, closeLabel, onClose]);
      return visible ? children : null;
    }`,
  '@/components/photo-framing-editor': 'export const CropPreview = () => null, usePhotoSize = () => ({});',
  '@/components/round-photo-editor': 'export const RoundPhotoEditor = props => { fixture.framing = props; return null; };',
  '@/components/photo-progress-bar': `export const PhotoProgressBar = () => null, RoundProgressRing = () => null;
    export { PhotoProgressSummary } from ${JSON.stringify(import.meta.resolve('../src/components/photo-progress-bar.tsx'))};`,
  '@/components/icon-label': `export * from ${JSON.stringify(import.meta.resolve('../src/components/icon-label.tsx'))};`,
  '@/components/step-list': `export * from ${JSON.stringify(import.meta.resolve('../src/components/step-list.tsx'))};`,
  '@/components/question-editor': `export * from ${JSON.stringify(import.meta.resolve('../src/components/question-editor.tsx'))};`,
  '@/components/recipient-picker': `import { createElement, Fragment } from ${react};
    export const AudienceCount = () => null, RecipientPicker = props => {
      fixture.picker = props;
      return createElement(Fragment, null, props.intro, props.header, props.footer);
    };
    export const useAudience = ({friendIds}) => ({state:'verified', audience:friendIds.map(id=>({id})), retry() {},
      ...(friendIds.includes('unchecked') && fixture.audienceIssue)
    });`,
  '@/components/round-send-footer': 'export const RoundSendFooter = props => { fixture.footer = props; return props.audience; };',
  '@/components/ui': `import { createElement, Fragment, useEffect, useImperativeHandle, useState } from ${react};
    const container = ({children}) => children;
    export const Screen=container, ActionFooter=container, ButtonRow=container, ErrorState=()=>null, Header=()=>null, ScreenHeader=Header;
    export const KeyboardLayout = ({children, keyboardVerticalOffset}) => { fixture.keyboardOffset = keyboardVerticalOffset; return children; };
    export const Notice = ({message, action}) => { if (action) fixture.noticeAction = action; if (message) fixture.errors.push(message); return null; };
    export function useFooterLayout({ minimumContentHeight = 144, scrollWithKeyboard = false } = {}) {
      const [viewport, setViewport] = useState(), [footer, setFooter] = useState(0);
      const [keyboard, setKeyboard] = useState(false);
      useEffect(() => {
        if (!scrollWithKeyboard) return;
        fixture.keyboard = new Map([["keyboardDidShow", () => setKeyboard(true)], ["keyboardDidHide", () => setKeyboard(false)]]);
        return () => { fixture.keyboard = undefined; };
      }, [scrollWithKeyboard]);
      return {
        scrollFooter: (scrollWithKeyboard && keyboard) || (viewport !== undefined && viewport - footer < minimumContentHeight),
        measureViewport: ({nativeEvent}) => setViewport(nativeEvent.layout.height),
        measureFooter: ({nativeEvent}) => setFooter(nativeEvent.layout.height),
      };
    }
    export const ScrollScreen = ({children, footer}) => createElement(Fragment, null, children, footer);
    export const SectionHeading = ({action}) => action ?? null;
    export function Input({ref, accessibilityLabel, onChangeText}) {
      fixture.questionInputs.set(accessibilityLabel, onChangeText);
      useImperativeHandle(ref, () => ({ focus() { fixture.focusedQuestion = accessibilityLabel; } }));
      return null;
    }
    export const IconButton = props => { fixture.buttons.set(props.label, props); return null; };
    export const FormField = ({children, error}) => createElement(Fragment, null, children, error && createElement(FieldError, {message:error}));
    export const TextField = props => {
      useImperativeHandle(props.ref, () => fixture.titleInput);
      fixture.fields.set(props.label,props);
      return props.error ? createElement(FieldError, {message:props.error}) : null;
    };
    export const FieldError = ({message}) => { fixture.errors.push(message); return null; };
    export const Button = props => { fixture.buttons.set(props.label,props); return null; };`,
  '@/theme': 'export const bannerFills = {newRound:{main:"coral"}}, themedStyles = create => () => create({}), useColors = () => ({}), spacing = { md: 16 }, typography = { body: { lineHeight: 22 }, caption: { lineHeight: 19 } }, radius = {}, roundPhotoAspectRatio = 1.8;',
  '@/test-ids': 'export const testIds = {draft:{}};',
  '@/components/round-deadline-field': 'export const RoundDeadlineField = props => { fixture.deadline = props; return null; };',
  '@/round-deadline': `export * from ${JSON.stringify(import.meta.resolve('../src/round-deadline.ts'))};`,
};
registerProvider('/question-editor.tsx', bridges);
registerProvider('/new-round.tsx', bridges);
registerProvider('/photo-progress-bar.tsx', {});
registerProvider('/icon-label.tsx', {});
registerProvider('/step-list.tsx', {});

const { default: NewRound } = await import('../app/new-round.tsx');

async function openDraft(draft = {}, upload = {}, overrides = {}) {
  globalThis.fixture = {
    draft: { title: '', questions: [], friendIds: [], groupIds: [], step: 'moment', idempotencyKey: 'draft', ...draft },
    session: { user: { id: 'account', username: 'test' }, sessionId: 'session' },
    data: { templates: [] },
    analytics: { record() {}, currentGrant() {} },
    upload: { start: async (...args) => fixture.uploads.push(args), ...upload },
    uploads: [],
    deletedPhotos: [],
    errors: [],
    text: [],
    steps: new Map(),
    fields: new Map(),
    buttons: new Map(),
    questionInputs: new Map(),
    scrolls: [],
    drags: 0,
    ...overrides,
  };
  return mountProvider(NewRound, () => undefined);
}

test('a shrinking composer viewport brings the focused title above the keyboard', async () => {
  const headerView = {};
  let focused = false;
  const titleInput = { isFocused: () => focused, measureLayout(relativeTo, done) {
    assert.equal(relativeTo, headerView);
    done(0, 488, 280, 48);
  } };
  const app = await openDraft({}, {}, { headerView, titleInput });
  try {
    assert.equal(fixture.keyboardOffset, 24);
    const resize = height => fixture.questionList.onLayout({ nativeEvent: { layout: { height } } });
    resize(712);
    resize(424);
    assert.deepEqual(fixture.scrolls, []);
    focused = true;
    resize(712);
    resize(424);
    assert.deepEqual(fixture.scrolls, [{ offset: 128, animated: true }]);
  } finally { await app.close(); }
});

test('Choose friends exposes missing round fields before changing steps', async () => {
  const app = await openDraft();
  try {
    assert.equal(fixture.buttons.get('Choose friends').disabled, false);
    await act(async () => fixture.buttons.get('Choose friends').onPress());
    assert.deepEqual(fixture.errors, ['Choose or take a photo.', 'Enter a round title.', 'Add a question.']);
    assert.equal(fixture.fields.get('Round title').error, 'Enter a round title.');
    assert.equal(fixture.picker, undefined);
    assert.equal(fixture.uploads.length, 0);
  } finally { await app.close(); }
});

test('popping the sent-round screen dismisses its presentation without clearing the saved result', async () => {
  let dismissed = 0;
  let cleared = 0;
  const app = await openDraft({}, {
    showReceipt: true, roundId: 'published', roundTitle: 'Dinner',
    dismissReceipt: () => { dismissed++; }, clearResult: () => { cleared++; },
  });
  assert.ok(fixture.buttons.has('Go to My rounds'));
  assert.equal(dismissed, 0);
  await app.close();
  assert.equal(dismissed, 1);
  assert.equal(cleared, 0);
});

test('the drag handle supports dragging and accessible move actions while keeping the saved order', async () => {
  const questions = ['Flavor', 'Crust', 'Presentation'].map((prompt, position) => ({ id: prompt, prompt, position }));
  const frames = [];
  const originalFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  const app = await openDraft({ questions });
  const tap = async (label) => {
    await act(async () => fixture.buttons.get(label).onPress());
    while (frames.length) {
      await act(async () => frames.splice(0).forEach(callback => callback()));
    }
  };
  const savedOrder = () => fixture.saved.questions.map(({ id, position }) => [id, position]);
  try {
    assert.equal(fixture.questionList.ListHeaderComponentStyle.paddingBottom, 16);
    const handle = fixture.buttons.get('Reorder question 2');
    assert.equal(handle.icon, 'swap-vertical-outline');
    assert.equal(handle.iconSize, 18);
    handle.onLongPress();
    assert.equal(fixture.drags, 1);
    await act(async () => fixture.questionList.onReorder({ from: 0, to: 2 }));
    assert.deepEqual(savedOrder(), [['Crust', 0], ['Presentation', 1], ['Flavor', 2]]);

    await tap('Reorder question 2');
    assert.equal(fixture.buttons.has('Remove question'), false);
    assert.equal(fixture.buttons.has('Edit question'), false);
    await tap('Move question up');
    assert.deepEqual(savedOrder(), [['Presentation', 0], ['Crust', 1], ['Flavor', 2]]);
  } finally {
    await app.close();
    globalThis.requestAnimationFrame = originalFrame;
  }
});

test('clearing a question offers removal or continued editing, including for the last question', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const questions = ['Flavor', 'Crust'].map((prompt, position) => ({ id: prompt, prompt, position }));
  const originalFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => callback();
  const app = await openDraft({ questions });
  const type = (number, prompt) => act(async () => fixture.questionInputs.get(`Question ${number}`)(prompt));
  const remove = () => act(async () => fixture.buttons.get('Remove question').onPress());
  try {
    await type(1, 'Taste');
    assert.equal(fixture.openDialog, undefined);
    await type(1, '');
    assert.equal(fixture.openDialog?.title, 'Remove question 1?');
    assert.equal(fixture.openDialog?.closeLabel, 'Keep editing');
    assert.equal(fixture.saved.questions.length, 2);

    await act(async () => fixture.openDialog.onClose());
    await act(async () => t.mock.timers.tick(150));
    assert.equal(fixture.focusedQuestion, 'Question 1');
    assert.equal(fixture.saved.questions[0].prompt, '');
    await type(1, 'Plating');
    assert.equal(fixture.saved.questions[0].prompt, 'Plating');

    await type(2, ' ');
    assert.equal(fixture.openDialog?.title, 'Remove question 2?');
    await remove();
    assert.deepEqual(fixture.saved.questions, [{ id: 'Flavor', position: 0, prompt: 'Plating' }]);

    await type(1, '');
    assert.equal(fixture.openDialog?.title, 'Remove question 1?');
    await remove();
    assert.deepEqual(fixture.saved.questions, []);
    await act(async () => fixture.buttons.get('Add a question').onPress());
    await type(1, ' ');
    assert.equal(fixture.openDialog, undefined);
    assert.equal(fixture.saved.questions.length, 1);
  } finally {
    await app.close();
    globalThis.requestAnimationFrame = originalFrame;
  }
});

test('both question editing screens show a missing question once', async () => {
  for (const [step, action] of [['moment', 'Choose friends'], ['questions', 'Preview and send']]) {
    const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', step });
    try {
      await act(async () => fixture.buttons.get(action).onPress());
      assert.deepEqual(fixture.errors, ['Add a question.']);
      assert.equal(fixture.picker, undefined);
    } finally { await app.close(); }
  }
});

test('question rows and the question limit explain what blocks preview once', async () => {
  for (const [questions, error] of [
    [[{ id: 'empty', prompt: ' ', position: 0 }], 'Enter a question.'],
    [Array.from({ length: 11 }, (_, position) => ({ id: String(position), prompt: `Question ${position}`, position })),
      'Use up to 10 questions.'],
  ]) {
    const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', step: 'questions', questions });
    try {
      await act(async () => fixture.buttons.get('Preview and send').onPress());
      assert.deepEqual(fixture.errors, [error]);
      assert.equal(fixture.uploads.length, 0);
    } finally { await app.close(); }
  }
});

test('a missing saved photo continues to show one recovery message when validation runs', async () => {
  const question = { id: 'one', prompt: 'How does it look?', position: 0 };
  const app = await openDraft({ title: 'Pizza', photoName: 'missing.jpg', questions: [question] });
  try {
    assert.deepEqual(fixture.errors, ['Choose your photo again to continue.']);
    fixture.errors.length = 0;
    await act(async () => fixture.buttons.get('Choose friends').onPress());
    assert.deepEqual(fixture.errors, ['Choose your photo again to continue.']);
    assert.equal(fixture.picker, undefined);
  } finally { await app.close(); }
});

test('Send round explains a missing audience and starts one valid round after selection', async () => {
  const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', pendingPrompt: 'How does it look?' });
  try {
    await act(async () => fixture.buttons.get('Choose friends').onPress());
    assert.equal(fixture.buttons.get('Send round').disabled, false);
    await act(async () => fixture.buttons.get('Send round').onPress());
    assert.ok(fixture.errors.includes('Choose at least one friend.'));
    assert.equal(fixture.uploads.length, 0);
    await act(async () => fixture.picker.setFriendIds(['friend']));
    await act(async () => fixture.buttons.get('Send round').onPress());
    assert.equal(fixture.uploads.length, 1);
    assert.deepEqual(fixture.uploads[0][1], ['friend']);
    assert.equal(fixture.uploads[0][0].questions[0].prompt, 'How does it look?');
  } finally { await app.close(); }
});

test('an audience issue disables Send round until the selection can be verified', async () => {
  for (const [state, issue] of [
    ['failed', 'Couldn’t check your audience.'],
    ['verified', 'You selected 101 new friends. There is room for 100.'],
  ]) {
    const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', pendingPrompt: 'How does it look?' }, {}, {
      audienceIssue: { state, issue, audience: undefined },
    });
    try {
      await act(async () => fixture.buttons.get('Choose friends').onPress());
      await act(async () => fixture.picker.setFriendIds(['unchecked']));
      assert.equal(fixture.buttons.get('Send round').disabled, true);
      assert.ok(fixture.errors.includes(issue));
      assert.equal(fixture.noticeAction?.label, state === 'failed' ? 'Check audience' : undefined);
      assert.equal(fixture.uploads.length, 0);

      await act(async () => fixture.picker.setFriendIds(['friend']));
      assert.equal(fixture.buttons.get('Send round').disabled, false);
      await act(async () => fixture.buttons.get('Send round').onPress());
      assert.deepEqual(fixture.uploads.map(([, ids]) => ids), [['friend']]);
    } finally { await app.close(); }
  }
});

test('the audience action and validation scroll with the list when there is little room', async () => {
  const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', pendingPrompt: 'How does it look?' });
  try {
    await act(async () => fixture.buttons.get('Choose friends').onPress());
    assert.equal(fixture.picker.footer, undefined);
    await act(async () => fixture.audienceFooter({ nativeEvent: { layout: { height: 80 } } }));
    await act(async () => fixture.audienceLayout({ nativeEvent: { layout: { height: 340 } } }));
    assert.ok(fixture.picker.footer);
    fixture.errors.length = 0;
    await act(async () => fixture.buttons.get('Send round').onPress());
    assert.ok(fixture.errors.includes('Choose at least one friend.'));
    await act(async () => fixture.audienceLayout({ nativeEvent: { layout: { height: 520 } } }));
    assert.equal(fixture.picker.footer, undefined);
    await act(async () => fixture.keyboard.get('keyboardDidShow')());
    assert.ok(fixture.picker.footer);
    await act(async () => fixture.keyboard.get('keyboardDidHide')());
    assert.equal(fixture.picker.footer, undefined);
    assert.ok(fixture.errors.includes('Choose at least one friend.'));
    assert.equal(fixture.uploads.length, 0);
  } finally { await app.close(); }
});

test('the draft preview shows one next step and opens the picker with the draft intact', async () => {
  const question = { id: 'one', prompt: 'How does it look?', position: 0 };
  const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', questions: [question], step: 'send' });
  try {
    assert.ok(fixture.text.includes('Private · No friends selected'));
    assert.equal(fixture.footer.action.label, 'Choose friends');
    assert.equal(fixture.footer.hint, undefined);
    assert.ok(fixture.buttons.has('Edit round details'));
    assert.ok(fixture.buttons.has('Edit questions'));
    await act(async () => fixture.footer.action.onPress());
    assert.deepEqual(fixture.picker.friendIds, []);
    assert.deepEqual(fixture.saved?.questions ?? fixture.draft.questions, [question]);
    assert.equal(fixture.uploads.length, 0);
  } finally { await app.close(); }
});

test('a closing time in the past stays editable in the saved draft', async () => {
  const closesAt = '2000-01-01T12:00:00.000Z';
  const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', closesAt,
    questions: [{ id: 'one', prompt: 'How does it look?' }] });
  try {
    await act(async () => fixture.buttons.get('Choose friends').onPress());
    assert.equal(fixture.deadline.value, closesAt);
    assert.equal(fixture.deadline.error, 'Choose a closing date and time in the future.');
    assert.equal(fixture.uploads.length, 0);
    await act(async () => fixture.deadline.onChange(undefined));
    assert.equal(fixture.deadline.error, undefined);
  } finally { await app.close(); }
});

test('delivery recovery still exposes the locked audience as a separate action', async () => {
  const app = await openDraft({
    title: 'Pizza', photoName: 'pizza.jpg', publishPending: true, publishRecipientIds: ['friend'],
    friendIds: ['unchecked'], questions: [{ id: 'one', prompt: 'How does it look?', position: 0 }], step: 'send',
  }, {}, {
    audienceIssue: { state: 'failed', issue: 'Couldn’t check your audience.', audience: undefined },
  });
  try {
    assert.equal(fixture.footer.action.label, 'Check delivery');
    await act(async () => fixture.buttons.get('View audience').onPress());
    assert.deepEqual(fixture.picker.friendIds, ['unchecked']);
    assert.equal(fixture.picker.disabled, true);
    assert.equal(fixture.buttons.get('Back to delivery').disabled, false);
    await act(async () => fixture.buttons.get('Back to delivery').onPress());
    assert.equal(fixture.footer.action.label, 'Check delivery');
    assert.equal(fixture.uploads.length, 0);
  } finally { await app.close(); }
});

test('a failed cancellation is shown once by the upload provider', async () => {
  const message = 'Couldn’t cancel. Check the round status and try again.';
  const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg' }, {
    pending: true,
    cancel: async () => {
      fixture.setUploadProgress({ error: message, cancelling: true });
      throw new Error(message);
    },
  });
  try {
    await act(async () => fixture.buttons.get('Cancel send').onPress());
    assert.deepEqual(fixture.errors, [message]);
    assert.ok(fixture.buttons.has('Check cancellation'));
  } finally { await app.close(); }
});

test('the send preview shows two stages and measured preparation and upload progress', async () => {
  for (const [progress, step, otherStep] of [
    [{ photoStage: 'preparing', message: 'Preparing photo…', percentPrepared: 25 }, 1, 'Upload and send round. Waiting.'],
    [{ photoStage: 'uploading', message: 'Uploading photo…', percentUploaded: 0 }, 2, 'Prepare photo. Complete.'],
    [{ photoStage: 'uploading', message: 'Uploading photo…', percentUploaded: 42 }, 2, 'Prepare photo. Complete.'],
    [{ photoStage: 'confirming', message: 'Waiting for upload confirmation…' }, 2, 'Prepare photo. Complete.'],
    [{ photoStage: 'checking', message: 'Processing photo and sending round…' }, 2, 'Prepare photo. Complete.'],
  ]) {
    const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg' }, { pending: true, progress });
    try {
      const { message } = progress;
      const percent = progress.percentPrepared ?? progress.percentUploaded;
      const label = percent === undefined ? message : `${message} ${percent}%`;
      const currentLabel = `Step ${step} of 2. ${message}`;
      assert.ok(fixture.text.includes(label));
      assert.equal(fixture.steps.size, 2);
      assert.ok(fixture.steps.has(currentLabel));
      assert.ok(fixture.steps.has(otherStep));
      assert.deepEqual(fixture.steps.get(currentLabel), percent === undefined ? undefined : { min: 0, max: 100, now: percent });
    } finally { await app.close(); }
  }
});

test('choosing a demo starter applies its questions without a live API session', async () => {
  const questions = [{ id: 'song', prompt: 'Song choice', position: 0 }];
  const app = await openDraft({}, {}, {
    params: { templateId: 't-1' },
    session: { user: { id: 'account', username: 'test' }, sessionId: 'demo:me', demoMode: true },
    data: { templates: [{ id: 't-1', title: 'Karaoke', questions }] },
  });
  try {
    assert.equal(fixture.saved?.selectedTemplateId, 't-1');
    assert.deepEqual(fixture.saved.questions, questions);
  } finally { await app.close(); }
});

test('a demo account can choose and save a framed photo locally', async () => {
  const session = { user: { id: 'account', username: 'test' }, sessionId: 'demo:me', demoMode: true };
  const app = await openDraft({}, {}, { session });
  try {
    await act(async () => fixture.buttons.get('Choose photo').onPress());
    assert.equal(fixture.framing?.uri, 'file:///picked.jpg');
    assert.equal(fixture.saved.photoName, 'picked.jpg');
    const frame = { ...fixture.framing.initialFrame, offset: { x: 0.3, y: -0.2 } };
    await act(async () => fixture.framing.onChange(frame, []));
    assert.equal(fixture.saved.photoName, 'picked.jpg');
    assert.equal(fixture.saved.photoDetailName, undefined);
    assert.equal(fixture.saved.photoThumbnailName, undefined);
    assert.deepEqual(fixture.uploads, []);
    assert.deepEqual(fixture.saved.photoFrame, frame);
  } finally { await app.close(); }
});

test('an unreadable replacement leaves the saved source and its caption intact', async () => {
  const layers = [{ id: 'existing', kind: 'text', text: 'Keep', x: 0.5, y: 0.5, scale: 1, rotation: 0 }];
  const app = await openDraft({ photoName: 'previous.jpg', photoOverlays: layers }, {}, { imageSize: { width: 0, height: 0 } });
  try {
    await act(async () => fixture.framing.onChangePhoto());
    assert.equal(fixture.saved.photoName, 'previous.jpg');
    assert.deepEqual(fixture.framing.initialOverlays, layers);
    assert.deepEqual(fixture.deletedPhotos, ['file:///picked.jpg']);
  } finally { await app.close(); }
});

test('the round photo picker ignores a stale signed-in session', async () => {
  const session = { user: { id: 'account', username: 'test' }, sessionId: 'stale' };
  const app = await openDraft({}, {}, { session });
  try {
    await act(async () => fixture.buttons.get('Choose photo').onPress());
    assert.equal(fixture.framing, undefined);
    assert.equal(fixture.saved?.photoName, undefined);
  } finally { await app.close(); }
});

test('the saved source, framing, drawing, and timer are passed to preparation only on Send round', async () => {
  const app = await openDraft({
    title: 'Pizza', questions: [{ id: 'flavor', prompt: 'Flavor', position: 0 }], friendIds: ['friend'],
  });
  try {
    await act(async () => fixture.buttons.get('Choose photo').onPress());
    const ink = [{ color: 'yellow', tool: 'arrow', width: 0.02, points: [{ x: -0.2, y: 0.08 }, { x: 0.25, y: 0.13 }] }];
    const frame = { ...fixture.framing.initialFrame, zoom: 1.5, ink };
    const overlays = [{ id: 'caption', kind: 'text', text: 'Dinner', x: 0.5, y: 0.5, scale: 1, rotation: 0 }];
    await act(async () => fixture.framing.onChange(frame, overlays));
    await act(async () => fixture.deadline.onChange(undefined, 20));
    assert.deepEqual(fixture.uploads, []);
    assert.deepEqual(fixture.saved.photoFrame, frame);
    assert.deepEqual(fixture.saved.photoOverlays, overlays);
    assert.equal(fixture.saved.votingDurationMinutes, 20);
    await act(async () => fixture.buttons.get('Choose friends').onPress());
    assert.deepEqual(fixture.uploads, []);
    await act(async () => fixture.buttons.get('Send round').onPress());
    assert.equal(fixture.uploads.length, 1);
    assert.equal(fixture.uploads[0][0].photoName, 'picked.jpg');
    assert.deepEqual(fixture.uploads[0][0].photoFrame, frame);
    assert.deepEqual(fixture.uploads[0][0].photoOverlays, overlays);
    assert.equal(fixture.uploads[0][0].votingDurationMinutes, 20);
  } finally { await app.close(); }
});

test('legacy prepared drafts can send after audience review', async () => {
  const app = await openDraft({
    title: 'Pizza', questions: [{ id: 'flavor', prompt: 'Flavor', position: 0 }], friendIds: ['friend'],
    photoName: 'missing.jpg', photoDetailName: 'first-detail.jpg', photoThumbnailName: 'first-thumbnail.jpg',
  });
  try {
    await act(async () => fixture.buttons.get('Choose friends').onPress());
    assert.deepEqual(fixture.uploads, []);
    await act(async () => fixture.buttons.get('Send round').onPress());
    assert.equal(fixture.uploads.length, 1);
    assert.equal(fixture.uploads[0][0].photoDetailName, 'first-detail.jpg');
  } finally { await app.close(); }
});

test('leaving during photo selection preserves the source after a committed save and cleans up a failed save', async () => {
  for (const shouldSave of [true, false]) {
    const savedFrame = Promise.withResolvers();
    const app = await openDraft({}, {}, { save: draft => draft.photoName ? savedFrame.promise : undefined });
    let picking;
    await act(async () => { picking = fixture.buttons.get('Choose photo').onPress(); });
    await app.close();
    assert.deepEqual(fixture.deletedPhotos, []);
    if (shouldSave) savedFrame.resolve();
    else savedFrame.reject(new Error('Couldn’t save the photo'));
    await picking;
    assert.deepEqual(fixture.deletedPhotos, shouldSave ? [] : ['file:///picked.jpg']);
    assert.equal(fixture.saved?.photoName, shouldSave ? 'picked.jpg' : undefined);
  }
});


test('sending from the demo composer saves a local round and displays its receipt without queuing a remote upload', async () => {
  const publications = [];
  const app = await openDraft({
    title: 'Pizza tasting', photoName: 'pizza.jpg', idempotencyKey: 'pizza-draft',
    questions: [{ id: 'q1', prompt: 'Flavor', position: 0 }], friendIds: ['p-1', 'p-2'],
  }, {}, {
    session: { user: { id: 'me', username: 'demo' }, sessionId: 'demo:me', demoMode: true },
    data: {
      templates: [],
      async publishDemoRound(draft, friends) {
        publications.push({ key: draft.idempotencyKey, photo: draft.photoName, friends });
        return { round: { id: 'local-round', title: draft.title }, invitedCount: friends.length };
      },
    },
  });
  try {
    await act(async () => fixture.buttons.get('Choose friends').onPress());
    await act(async () => fixture.buttons.get('Send round').onPress());
    assert.deepEqual(publications, [{ key: 'pizza-draft', photo: 'pizza.jpg', friends: ['p-1', 'p-2'] }]);
    assert.deepEqual(fixture.uploads, []);
    assert.equal(fixture.clearedDraft, 'me');
    assert.ok(fixture.buttons.has('Go to My rounds'));
    assert.ok(fixture.buttons.has('View round'));
    assert.match(fixture.text.join(' '), /demo friends selected.*Saved on this device/);
  } finally { await app.close(); }
});
