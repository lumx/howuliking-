import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("react-native", () => {
  const { useImperativeHandle } = require("react");
  const Text = ({children}) => { fixture.text.push([children].flat().filter(Boolean).join("")); return null; }, Image = () => null, View = ({ref, children, onLayout, accessibilityLabel, accessibilityValue}) => {
      useImperativeHandle(ref, () => fixture.headerView);
      if (onLayout?.name === 'measureViewport') fixture.audienceLayout = onLayout;
      if (onLayout?.name === 'measureFooter') fixture.audienceFooter = onLayout;
      if (accessibilityLabel) fixture.steps.set(accessibilityLabel, accessibilityValue);
      return children;
    }, Pressable = View, ScrollView = View, ActivityIndicator = () => null;
  Image.getSize = async () => fixture.imageSize ?? {width: 1200, height: 800};
  return { Text, Image, View, Pressable, ScrollView, ActivityIndicator, AccessibilityInfo: { announceForAccessibility() {}, sendAccessibilityEvent() {} }, Platform: { OS: 'android' }, Linking: {}, Keyboard: { dismiss() {}, isVisible: () => false, addListener(name, callback) {
        (fixture.keyboard ??= new Map()).set(name, callback);
        return { remove() { fixture.keyboard.delete(name); } };
      } }, BackHandler: {addEventListener: () => ({remove(){}})}, StyleSheet: { create: styles => styles }, useWindowDimensions: () => ({fontScale:1}) };
});
jest.doMock("react-native-reanimated", () => {
  class Keyframe {duration(){return this;} reduceMotion(){return this;}}
  return { __esModule: true, default: { View: ({children}) => children }, Easing: {ease:{},out:()=>{},inOut:()=>{}}, ReduceMotion: {}, cancelAnimation: null, useAnimatedStyle: null, useReducedMotion: null, useSharedValue: null, withRepeat: null, withTiming: null, Keyframe };
});
jest.doMock("react-native-svg", () => {
  function Svg() { return null; }
  ;
  return { __esModule: true, default: Svg, Circle: () => null };
});
jest.doMock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24 }) }));
jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  const router = { push: route => { fixture.destination = route; }, dismissTo: route => { fixture.destination = route; } };
  return { useRouter: () => router, useLocalSearchParams: () => fixture.params ?? {}, Redirect: () => null, useFocusEffect: effect => useEffect(effect,[effect]) };
});
jest.doMock("expo-crypto", () => ({ randomUUID: jest.requireActual("node:crypto").randomUUID }));
jest.doMock("expo-image-picker", () => ({ launchImageLibraryAsync: async () => fixture.pick ? fixture.pick() : ({assets: [{uri: "file:///picked.jpg"}]}) }));
jest.doMock("react-native-reorderable-list", () => {
  const { createElement, Fragment, useImperativeHandle } = require("react");
  function ReorderableList({ref, data, renderItem, ListHeaderComponent, ListHeaderComponentStyle, ListFooterComponent, onLayout, onReorder}) {
      useImperativeHandle(ref, () => ({ scrollToOffset: offset => fixture.scrolls.push(offset), scrollToIndex() {},
        scrollToEnd: options => fixture.scrolls.push({ end: true, ...options }) }));
      fixture.questionList = { ListHeaderComponentStyle, onLayout, onReorder };
      return createElement(Fragment, null, ListHeaderComponent,
        data.map((item, index) => createElement(Fragment, {key:item.id}, renderItem({item, index}))), ListFooterComponent);
    }
  function reorderItems(items, from, to) {
      const reordered = items.slice();
      reordered.splice(to, 0, ...reordered.splice(from, 1));
      return reordered;
    }
  return { __esModule: true, default: ReorderableList, useReorderableDrag: () => () => { fixture.drags += 1; }, reorderItems };
});
jest.doMock("@howuliking/api-client", () => {
  class VotingApi { async getRoundResults() { return { role: "HOST", summary: { invitedCount: 1 } }; } }
  class ResponseError extends Error {}
  class RoundsApi {
    getPublishedRound({ idempotencyKey }) { return fixture.checkDelivery(idempotencyKey); }
    publishRound(request) { return fixture.publish(request); }
  }
  return { VotingApi, ResponseError, RoundsApi };
});
jest.doMock("@/api", () => ({ createApiConfiguration: () => ({}), isApiSessionCurrent: id => id === "session", newIdempotencyKey: () => "draft" }));
jest.doMock("@/api-errors", () => ({ describeApiError: (cause, fallback) => ({message: cause.message || fallback}) }));
jest.doMock("@/picker-recovery", () => ({ clearPicker: null, recoveredPhoto: null, pickForEditor: (_id, _intent, pick) => pick() }));
jest.doMock("@/features/templates/phone-templates", () => ({ phoneTemplate: null }));
jest.doMock("@/use-directory", () => ({ templateRow: null }));
jest.doMock("@/state", () => ({ useSession: () => fixture.session, useDemoData: () => fixture.data, publishDemoRound: (...args) => fixture.data.publishDemoRound(...args) }));
jest.doMock("@/product-analytics", () => ({ useProductAnalytics: () => fixture.analytics }));
jest.doMock("@/round-upload", () => {
  const { useState } = require("react");
  function useRoundUpload() {
      const [progress, setProgress] = useState(fixture.upload.progress);
      fixture.setUploadProgress = setProgress;
      return {...fixture.upload, progress};
    }
  return { roundPhotoProgress: progress => progress?.photoStage && ({
      label: progress.message, percent: progress.percentPrepared ?? progress.percentUploaded,
      stage: progress.photoStage === 'checking' ? 'checking' : progress.photoStage === 'preparing' ? 'preparing' : 'sending',
    }), useRoundUpload };
});
jest.doMock("@/features/rounds/round-draft", () => ({ readRoundDraft: async () => fixture.draft, saveRoundDraft: async (_id, draft) => {
      await fixture.save?.(draft);
      fixture.saved = draft;
    }, clearRoundDraft: async id => { fixture.clearedDraft = id; }, deleteDraftPhoto: photo => { if (photo) fixture.deletedPhotos.push(photo.uri); }, copyDraftPhoto: async (_id, uri) => ({name: 'picked.jpg', uri}), draftPhoto: (_id, name) => name && name !== 'missing.jpg' && name !== fixture.deletedSource ? {uri:'file:///' + name} : undefined }));

jest.doMock("@/design-system/icons/gallery-art", () => ({ Bulletin: () => null, GalleryBack: props => { fixture.back = props; return null; }, Sticker: () => null }));
jest.doMock("@/features/account/account-loading-screen", () => ({ AccountLoadingScreen: () => null }));
jest.doMock("@/features/navigation/done-button", () => ({ exitScreen: null }));
jest.doMock("@/features/photos/crop-preview", () => ({ CropPreview: () => null, usePhotoSize: () => ({}) }));
jest.doMock("@/features/rounds/round-photo-editor", () => ({ RoundPhotoEditor: props => { fixture.framing = props; props.ref.current = { collapse() { fixture.photoCollapses++; } }; return null; } }));
jest.doMock("@/features/photos/photo-progress-bar", () => ({ PhotoProgressBar: () => null, RoundProgressRing: () => null, PhotoProgressSummary: jest.requireActual("../src/features/photos/photo-progress-bar.tsx").PhotoProgressSummary }));
jest.doMock("@/features/rounds/recipient-picker", () => {
  const { createElement, Fragment } = require("react");
  return { AudienceCount: props => { fixture.audienceCount = props; return null; }, RecipientPicker: props => {
      fixture.picker = props;
      return createElement(Fragment, null, props.intro, props.header, props.footer);
    }, useAudience: ({friendIds}) => ({state:'verified', audience:friendIds.map(id=>({id})), retry() {},
      ...(friendIds.includes('unchecked') && fixture.audienceIssue)
    }) };
});
jest.doMock("@/features/rounds/round-send-footer", () => ({ RoundSendFooter: props => { fixture.footer = props; return props.audience; } }));
jest.doMock("@/design-system/ui", () => {
  const { createElement, Fragment, useEffect, useImperativeHandle, useState } = require("react");
  const container = ({children}) => children;
  const Screen=container, ActionFooter=container, FormSection=container, ButtonRow=container, ErrorState=()=>null, Header=()=>null, ScreenHeader=props=>{ if (props.title === 'Choose friends') fixture.back = props.back; return null; };
  function useFooterLayout({ minimumContentHeight = 144, scrollWithKeyboard = false } = {}) {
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
  function Input({ref, accessibilityLabel, onChangeText, onFocus}) {
      fixture.questionFocus.set(accessibilityLabel, onFocus);
      fixture.questionInputs.set(accessibilityLabel, onChangeText);
      useImperativeHandle(ref, () => ({ focus() { fixture.focusedQuestion = accessibilityLabel; } }));
      return null;
    }
  const FieldError = ({message}) => { fixture.errors.push(message); return null; };
  function Dialog({visible = true, title, closeLabel, onClose, children}) {
      useEffect(() => {
        if (!visible) return;
        fixture.openDialog = { title, closeLabel, onClose };
        return () => { fixture.openDialog = undefined; };
      }, [visible, title, closeLabel, onClose]);
      return visible ? children : null;
    }
  return {
    Dialog, GalleryIcon: () => null,
    ...jest.requireActual("@/design-system/primitives/step-list"),
    LoadingState: () => null, Screen, ActionFooter, FormSection, ButtonRow, Divider: () => { fixture.text.push("divider"); return null; }, ErrorState, Header, ScreenHeader, KeyboardLayout: ({children, keyboardVerticalOffset}) => { fixture.keyboardOffset = keyboardVerticalOffset; return children; }, Notice: ({message, action}) => { if (action) fixture.noticeAction = action; if (message) fixture.errors.push(message); return null; }, useFooterLayout, ScrollScreen: ({children, footer}) => createElement(Fragment, null, children, footer), SectionHeading: ({title, divided, action}) => { if (title === "Questions") fixture.questionsDivided = divided; return action ?? null; }, Input, IconButton: props => { fixture.buttons.set(props.label, props); return null; }, FormField: ({children, error}) => createElement(Fragment, null, children, error && createElement(FieldError, {message:error})), TextField: props => {
      useImperativeHandle(props.ref, () => fixture.titleInput);
      fixture.fields.set(props.label,props);
      return props.error ? createElement(FieldError, {message:props.error}) : null;
    }, FieldError, Button: props => { fixture.buttons.set(props.label,props); return null; } };
});
jest.doMock("@/design-system/tokens", () => ({ ...jest.requireActual("@/design-system/tokens/semantic"), bannerFills: {newRound:{main:"coral"}}, themedStyles: create => () => create({}), useColors: () => ({}), spacing: { md: 16 }, typography: { body: { lineHeight: 22 }, caption: { lineHeight: 19 } }, radius: {} }));
jest.doMock("@/test-ids", () => ({ testIds: {draft:{}} }));
jest.doMock("@/features/rounds/round-deadline-field", () => ({ RoundDeadlineField: props => {
  fixture.deadline = props;
  fixture.buttons.set('Voting closes', props);
  return null;
} }));

const { default: NewRound } = require('../app/new-round.tsx');

async function openDraft(draft = {}, upload = {}, overrides = {}) {
  globalThis.fixture = {
    draft: { title: '', questions: [], friendIds: [], groupIds: [], step: 'moment', idempotencyKey: 'draft', ...draft },
    session: { user: { id: 'account', username: 'test' }, sessionId: 'session' },
    data: { templates: [] },
    analytics: { record() {}, currentGrant() {} },
    upload: { rememberResult: async receipt => { fixture.receipt = receipt; }, start: async (...args) => fixture.uploads.push(args), ...upload },
    uploads: [],
    deletedPhotos: [],
    errors: [],
    text: [],
    steps: new Map(),
    fields: new Map(),
    buttons: new Map(),
    questionInputs: new Map(),
    questionFocus: new Map(),
    photoCollapses: 0,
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
  await openDraft({}, {}, { headerView, titleInput });
  assert.equal(fixture.keyboardOffset, 24);
  const resize = height => fixture.questionList.onLayout({ nativeEvent: { layout: { height } } });
  resize(712);
  resize(424);
  assert.deepEqual(fixture.scrolls, []);
  focused = true;
  resize(712);
  resize(424);
  assert.deepEqual(fixture.scrolls, [{ offset: 128, animated: true }]);
});

test('the composer leaves photo caption scrolling to the tool screen', async () => {
  await openDraft({ photoName: 'picked.jpg' }, {}, { headerView: {}, titleInput: { isFocused: () => false } });
  assert.equal(fixture.framing.captionRef, undefined);
  const resize = height => fixture.questionList.onLayout({ nativeEvent: { layout: { height } } });
  resize(712);
  resize(424);
  assert.deepEqual(fixture.scrolls, []);
});

test('Choose friends exposes missing round fields before changing steps', async () => {
  await openDraft();
  assert.equal(fixture.buttons.get('Choose friends').disabled, false);
  await act(async () => fixture.buttons.get('Choose friends').onPress());
  assert.deepEqual(fixture.errors, ['Choose or take a photo.', 'Add a title to continue.', 'Add a question.']);
  assert.equal(fixture.fields.get('Round title').error, 'Add a title to continue.');
  assert.equal(fixture.picker, undefined);
  assert.equal(fixture.uploads.length, 0);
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

test('typing keeps other question inputs stable and subsequent edits use the latest draft', async () => {
  const questions = ['Flavor', 'Crust'].map((prompt, position) => ({ id: prompt, prompt, position }));
  const app = await openDraft({ questions });
  try {
    const second = fixture.questionInputs.get('Question 2');
    await act(async () => fixture.questionInputs.get('Question 1')('Taste'));
    assert.equal(fixture.questionInputs.get('Question 2'), second);
    await act(async () => second('Texture'));
    await act(async () => fixture.questionList.onReorder({ from: 0, to: 1 }));
    assert.deepEqual(fixture.saved.questions.map(q => q.prompt), ['Texture', 'Taste']);
  } finally {
    await app.close();
  }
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
    assert.equal(handle.iconSize, 22);
    handle.onLongPress();
    assert.equal(fixture.drags, 1);
    await act(async () => fixture.questionList.onReorder({ from: 0, to: 2 }));
    assert.deepEqual(savedOrder(), [['Crust', 0], ['Presentation', 1], ['Flavor', 2]]);

    await tap('Reorder question 2');
    assert.equal(fixture.buttons.has('Remove question'), false);
    assert.ok(fixture.buttons.has('Remove question…'));
    assert.equal(fixture.buttons.has('Edit question'), false);
    await tap('Move question up');
    assert.deepEqual(savedOrder(), [['Presentation', 0], ['Crust', 1], ['Flavor', 2]]);
    await tap('Reorder question 2');
    await tap('Remove question…');
    assert.equal(fixture.openDialog.title, 'Remove question 2?');
    assert.equal(fixture.saved.questions[1].prompt, 'Crust');
    await tap('Remove question');
    assert.deepEqual(savedOrder(), [['Presentation', 0], ['Flavor', 1]]);
    await tap('Add question');
    await tap('Remove empty question 3');
    assert.equal(fixture.openDialog.title, 'Remove question 3?');
    await tap('Remove question');
    assert.deepEqual(savedOrder(), [['Presentation', 0], ['Flavor', 1]]);
  } finally {
    await app.close();
    globalThis.requestAnimationFrame = originalFrame;
  }
});

test('clearing a question keeps editing until explicit removal and retains the last row', async () => {
  jest.useFakeTimers({ doNotFake: ['Date', 'performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'] });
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
    assert.equal(fixture.openDialog, undefined);
    await act(async () => fixture.buttons.get('Remove empty question 1').onPress());
    assert.equal(fixture.openDialog?.title, 'Remove question 1?');
    assert.equal(fixture.openDialog?.closeLabel, 'Keep editing');
    assert.equal(fixture.saved.questions.length, 2);

    await act(async () => fixture.openDialog.onClose());
    await act(async () => jest.advanceTimersByTime(150));
    assert.equal(fixture.focusedQuestion, 'Question 1');
    assert.equal(fixture.saved.questions[0].prompt, '');
    await type(1, 'Plating');
    assert.equal(fixture.saved.questions[0].prompt, 'Plating');

    await type(2, ' ');
    assert.equal(fixture.openDialog, undefined);
    await act(async () => fixture.buttons.get('Remove empty question 2').onPress());
    assert.equal(fixture.openDialog?.title, 'Remove question 2?');
    await remove();
    assert.deepEqual(fixture.saved.questions, [{ id: 'Flavor', position: 0, prompt: 'Plating' }]);

    await type(1, '');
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
  await openDraft({ title: 'Pizza', photoName: 'missing.jpg', questions: [question] });
  assert.deepEqual(fixture.errors, ['Choose your photo again to continue.']);
  fixture.errors.length = 0;
  await act(async () => fixture.buttons.get('Choose friends').onPress());
  assert.deepEqual(fixture.errors, ['Choose your photo again to continue.']);
  assert.equal(fixture.picker, undefined);
});

test('the Questions action opens the template picker from a fresh round', async () => {
  await openDraft({}, {}, { draft: undefined });
  const button = fixture.buttons.get('Use template');
  assert.equal(button.variant, 'ghost');
  assert.equal(button.compact, true);
  await act(async () => button.onPress());
  assert.deepEqual(fixture.destination, { pathname: '/templates', params: { picker: '1' } });
});

test('a fresh round needs only a photo and title before choosing recipients', async () => {
  await openDraft({}, {}, { draft: undefined });
  assert.equal(fixture.saved, undefined);
  assert.equal(fixture.questionsDivided, true);
  assert.ok(fixture.text.includes('divider'));
  await act(async () => fixture.buttons.get('Choose photo').onPress());
  assert.equal(fixture.framing.initiallyCollapsed, true);
  await act(async () => fixture.fields.get('Round title').onChangeText('Pizza'));
  assert.equal(fixture.saved.questions[0].prompt, 'Overall');
  await act(async () => fixture.buttons.get('Choose friends').onPress());
  assert.equal(fixture.saved.step, 'moment');
  assert.deepEqual(fixture.picker.friendIds, []);
  assert.deepEqual(fixture.picker.groupIds, []);
  assert.equal(fixture.uploads.length, 0);
});

test('Back from recipients keeps the choices in the editable round', async () => {
  await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', pendingPrompt: 'Taste' });
  await act(async () => fixture.buttons.get('Choose friends').onPress());
  await act(async () => fixture.picker.setFriendIds(['friend']));
  await act(async () => fixture.back.onPress());
  assert.equal(fixture.saved.step, 'moment');
  assert.deepEqual(fixture.saved.friendIds, ['friend']);
  assert.equal(fixture.uploads.length, 0);
});

test('editing the starter removes its default status without a removal dialog', async () => {
  await openDraft({}, {}, { draft: undefined });
  await act(async () => fixture.questionInputs.get('Question 1')(''));
  assert.equal(fixture.openDialog, undefined);
  await act(async () => fixture.questionInputs.get('Question 1')('Taste'));
  assert.equal(fixture.saved.untouchedStarter, undefined);
  assert.equal(fixture.saved.questions[0].prompt, 'Taste');
});

test('Send round blocks an empty selection and starts one valid round after selection', async () => {
  await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', pendingPrompt: 'How does it look?' });
  await act(async () => fixture.buttons.get('Choose friends').onPress());
  assert.equal(fixture.buttons.has('Send round'), false);
  assert.equal(fixture.uploads.length, 0);
  await act(async () => fixture.picker.setFriendIds(['friend']));
  assert.equal(fixture.buttons.has('Send to 1 friend'), false);
  await act(async () => fixture.audienceCount.onToggle());
  assert.equal(fixture.picker.reviewing, true);
  await act(async () => fixture.buttons.get('Send to 1 friend').onPress());
  assert.equal(fixture.uploads.length, 1);
  assert.deepEqual(fixture.uploads[0][1], ['friend']);
  assert.equal(fixture.uploads[0][0].questions[0].prompt, 'How does it look?');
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
      assert.equal(fixture.buttons.has('Send round'), false);
      assert.ok(fixture.errors.includes(issue));
      assert.equal(fixture.noticeAction?.label, state === 'failed' ? 'Check friends again' : undefined);
      assert.equal(fixture.uploads.length, 0);

      await act(async () => fixture.picker.setFriendIds(['friend']));
      assert.equal(fixture.buttons.has('Send to 1 friend'), false);
      await act(async () => fixture.audienceCount.onToggle());
      assert.equal(fixture.buttons.get('Send to 1 friend').disabled, false);
      await act(async () => fixture.buttons.get('Send to 1 friend').onPress());
      assert.deepEqual(fixture.uploads.map(([, ids]) => ids), [['friend']]);
    } finally { await app.close(); }
  }
});

test('the audience action and validation scroll with the list when there is little room', async () => {
  await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', pendingPrompt: 'How does it look?' });
  await act(async () => fixture.buttons.get('Choose friends').onPress());
  assert.equal(fixture.picker.footer, undefined);
  await act(async () => fixture.audienceFooter({ nativeEvent: { layout: { height: 80 } } }));
  await act(async () => fixture.audienceLayout({ nativeEvent: { layout: { height: 340 } } }));
  assert.ok(fixture.picker.footer);
  fixture.errors.length = 0;
  assert.equal(fixture.buttons.has('Send round'), false);
  await act(async () => fixture.audienceLayout({ nativeEvent: { layout: { height: 520 } } }));
  assert.equal(fixture.picker.footer, undefined);
  await act(async () => fixture.keyboard.get('keyboardDidShow')());
  assert.ok(fixture.picker.footer);
  await act(async () => fixture.keyboard.get('keyboardDidHide')());
  assert.equal(fixture.picker.footer, undefined);
  assert.equal(fixture.buttons.has('Send round'), false);
  assert.equal(fixture.uploads.length, 0);
});

test('the draft preview shows one next step and opens the picker with the draft intact', async () => {
  const question = { id: 'one', prompt: 'How does it look?', position: 0 };
  await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', questions: [question], step: 'send' });
  assert.ok(fixture.text.includes('Private · No friends selected'));
  assert.equal(fixture.footer.action.label, 'Choose friends');
  assert.equal(fixture.footer.hint, undefined);
  assert.ok(fixture.buttons.has('Edit round details'));
  assert.ok(fixture.buttons.has('Edit questions'));
  await act(async () => fixture.footer.action.onPress());
  assert.equal(fixture.saved, undefined);
  assert.deepEqual(fixture.picker.friendIds, []);
  assert.deepEqual(fixture.saved?.questions ?? fixture.draft.questions, [question]);
  assert.equal(fixture.uploads.length, 0);
});

test('a closing time in the past stays editable in the saved draft', async () => {
  const closesAt = '2000-01-01T12:00:00.000Z';
  await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', closesAt,
    questions: [{ id: 'one', prompt: 'How does it look?' }] });
  assert.deepEqual([...fixture.buttons.keys()].filter(label => ['Add question', 'Voting closes', 'Choose friends'].includes(label)),
    ['Add question', 'Voting closes', 'Choose friends']);
  await act(async () => fixture.buttons.get('Choose friends').onPress());
  await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
  assert.deepEqual(fixture.scrolls, [{ end: true, animated: false }]);
  assert.equal(fixture.deadline.value, closesAt);
  assert.equal(fixture.deadline.error, 'Choose a closing date and time in the future.');
  assert.equal(fixture.uploads.length, 0);
  await act(async () => fixture.deadline.onChange(undefined));
  assert.equal(fixture.deadline.error, undefined);
});

test('delivery recovery still exposes the locked audience as a separate action', async () => {
  await openDraft({
    title: 'Pizza', photoName: 'pizza.jpg', publishPending: true, publishRecipientIds: ['friend'],
    friendIds: ['unchecked'], questions: [{ id: 'one', prompt: 'How does it look?', position: 0 }], step: 'send',
  }, {}, {
    audienceIssue: { state: 'failed', issue: 'Couldn’t check your audience.', audience: undefined },
  });
  assert.equal(fixture.footer.action.label, 'Check delivery');
  await act(async () => fixture.buttons.get('View selected friends').onPress());
  assert.equal(fixture.picker, undefined);
  assert.ok(fixture.text.includes('1 selected for the original invitation.'));
  assert.ok(fixture.buttons.has('Back to delivery'));
  await act(async () => fixture.buttons.get('Back to delivery').onPress());
  assert.equal(fixture.footer.action.label, 'Check delivery');
  assert.equal(fixture.uploads.length, 0);
});

test('a failed cancellation is shown once by the upload provider', async () => {
  const message = 'Couldn’t cancel. Check the round status and try again.';
  await openDraft({ title: 'Pizza', photoName: 'pizza.jpg' }, {
    pending: true,
    cancel: async () => {
      fixture.setUploadProgress({ error: message, cancelling: true });
      throw new Error(message);
    },
  });
  await act(async () => fixture.buttons.get('Cancel send').onPress());
  assert.deepEqual(fixture.errors, [message]);
  assert.ok(fixture.buttons.has('Check cancellation'));
});

test('returning after a safety rejection keeps the questions and requires the right correction', async () => {
  for (const [code, field] of [['PHOTO_FLAGGED', 'photoRejected'], ['TEXT_FLAGGED', 'textRejected']]) {
    const questions = [{ id: 'song', prompt: 'Song choice', position: 0 }];
    let dismissed = false;
    const screen = await openDraft({ title: 'Karaoke', questions, step: 'send', photoName: 'draft.jpg' }, {
      pending: true, progress: { code, error: 'Safety check failed', terminal: true },
      cancel: async () => { dismissed = true; },
    });
    try {
      assert.equal(fixture.noticeAction.label, 'Contact support');
      await act(async () => fixture.buttons.get('Return to draft').onPress());
      assert.equal(dismissed, true);
      assert.equal(fixture.saved[field], true);
      assert.equal(fixture.saved.title, 'Karaoke');
      assert.deepEqual(fixture.saved.questions, questions);
      assert.equal(fixture.uploads.length, 0);
    } finally { await screen.close(); }
  }
});

test('the send preview shows three stages and measured preparation and upload progress', async () => {
  for (const [progress, step, otherStep] of [
    [{ photoStage: 'preparing', message: 'Preparing photo…', percentPrepared: 25 }, 1, 'Upload photo. Waiting.'],
    [{ photoStage: 'uploading', message: 'Uploading photo…', percentUploaded: 0 }, 2, 'Prepare photo. Complete.'],
    [{ photoStage: 'uploading', message: 'Uploading photo…', percentUploaded: 42 }, 2, 'Prepare photo. Complete.'],
    [{ photoStage: 'confirming', message: 'Waiting for upload confirmation…' }, 2, 'Prepare photo. Complete.'],
    [{ photoStage: 'checking', message: 'Checking photo before sharing…' }, 3, 'Prepare photo. Complete.'],
  ]) {
    const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg' }, { pending: true, progress });
    try {
      const { message } = progress;
      const percent = progress.percentPrepared ?? progress.percentUploaded;
      const label = percent === undefined ? message : `${message} ${percent}%`;
      const currentLabel = `Step ${step} of 3. ${message}`;
      assert.ok(fixture.text.includes(label));
      assert.equal(fixture.steps.size, 3);
      assert.ok(fixture.steps.has(currentLabel));
      assert.ok(fixture.steps.has(otherStep));
      assert.deepEqual(fixture.steps.get(currentLabel), percent === undefined ? undefined : { min: 0, max: 100, now: percent });
    } finally { await app.close(); }
  }
});

test('choosing a demo starter applies its questions without a live API session', async () => {
  const questions = [{ id: 'song', prompt: 'Song choice', position: 0 }];
  await openDraft({}, {}, {
    draft: undefined, params: { templateId: 't-1' },
    session: { user: { id: 'account', username: 'test' }, sessionId: 'demo:me', demoMode: true },
    data: { templates: [{ id: 't-1', title: 'Karaoke', questions }] },
  });
  assert.equal(fixture.saved?.selectedTemplateId, 't-1');
  assert.deepEqual(fixture.saved.questions, questions);
});

test('editing listed questions drops exact usage attribution but keeps the original template', async () => {
  const template = { id: 'listed', listed: true, title: 'Pizza', questions: [{ id: 'q', prompt: 'Taste', position: 0 }] };
  await openDraft({}, {}, {
    params: { templateId: template.id },
    session: { user: { id: 'account', username: 'test' }, sessionId: 'demo:me', demoMode: true },
    data: { templates: [template] },
  });
  assert.equal(fixture.saved.sourceEditionId, template.id);
  await act(async () => fixture.questionInputs.get('Question 1')('Texture'));
  assert.equal(fixture.saved.sourceEditionId, undefined);
  assert.equal(fixture.saved.templateOriginId, template.id);
});

test('a starter only replaces draft questions and an unfinished prompt after confirmation', async () => {
  const questions = [{ id: 'song', prompt: 'Song choice', position: 0 }];
  await openDraft({
    questions: [{ id: 'own', prompt: 'My question', position: 0 }],
    pendingPrompt: 'Draft note',
  }, {}, {
    params: { templateId: 't-1' },
    session: { user: { id: 'account', username: 'test' }, sessionId: 'demo:me', demoMode: true },
    data: { templates: [{ id: 't-1', title: 'Karaoke', questions }] },
  });
  assert.equal(fixture.openDialog?.title, 'Replace questions?');
  assert.equal(fixture.openDialog.closeLabel, "Keep draft questions");
  assert.equal(fixture.saved, undefined);
  await act(async () => fixture.buttons.get('Replace questions').onPress());
  assert.deepEqual(fixture.saved.questions, questions);
  assert.equal(fixture.saved.pendingPrompt, undefined);
  assert.equal(fixture.saved.selectedTemplateId, 't-1');
  assert.equal(fixture.openDialog, undefined);
});

test('a failed new selection dismisses the previous template and retries only the current one', async () => {
  const first = { id: 'first', title: 'First', questions: [{ id: 'a', prompt: 'First question', position: 0 }] };
  await openDraft({ pendingPrompt: 'Still writing' }, {}, {
    params: { templateId: first.id, selection: '1' },
    session: { user: { id: 'account', username: 'test' }, sessionId: 'demo:me', demoMode: true },
    data: { templates: [first] },
  });
  assert.equal(fixture.openDialog?.title, 'Replace questions?');
  fixture.params = { templateId: 'second', selection: '2' };
  await act(async () => fixture.setUploadProgress({}));
  assert.equal(fixture.openDialog, undefined);
  assert.equal(fixture.noticeAction.label, 'Retry');
  assert.equal(fixture.saved, undefined);

  const second = { id: 'second', title: 'Second', questions: [{ id: 'b', prompt: 'Second question', position: 0 }] };
  fixture.data.templates = [first, second];
  await act(async () => fixture.noticeAction.onPress());
  assert.equal(fixture.openDialog?.title, 'Replace questions?');
  await act(async () => fixture.buttons.get('Replace questions').onPress());
  assert.equal(fixture.saved.selectedTemplateId, second.id);
  assert.deepEqual(fixture.saved.questions, second.questions);
});

test('retrying a failed draft save keeps the most recent edits', async () => {
  await openDraft({}, {}, { save() { throw new Error('Storage unavailable'); } });
  const title = () => fixture.fields.get('Round title');
  await act(async () => title().onChangeText('First edit'));
  assert.equal(fixture.noticeAction.label, 'Retry saving draft');
  assert.equal(fixture.saved, undefined);
  const retry = fixture.noticeAction.onPress;
  await act(async () => title().onChangeText('Latest edit'));
  assert.equal(title().value, 'Latest edit');
  fixture.save = undefined;
  await act(async () => retry());
  assert.equal(fixture.saved.title, 'Latest edit');
});

test('a demo account can choose and save a framed photo locally', async () => {
  const session = { user: { id: 'account', username: 'test' }, sessionId: 'demo:me', demoMode: true };
  await openDraft({}, {}, { session });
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
  assert.equal(fixture.photoCollapses, 0);
  fixture.fields.get('Round title').onFocus();
  assert.equal(fixture.photoCollapses, 1);
  assert.deepEqual(fixture.framing.initialFrame, frame);
});

test('opening the deadline or focusing a question collapses the photo controls', async () => {
  await openDraft({ photoName: 'picked.jpg', questions: [{ id: 'song', prompt: 'Song', position: 0 }] });
  fixture.deadline.onOpen();
  assert.equal(fixture.photoCollapses, 1);
  fixture.questionFocus.get('Question 1')();
  assert.equal(fixture.photoCollapses, 2);
});

test('undo replacement restores the photo and overlays while keeping later title edits', async () => {
  const layers = [{ id: 'existing', kind: 'text', text: 'Keep', x: 0.5, y: 0.5, scale: 1, rotation: 0 }];
  await openDraft({ photoName: 'previous.jpg', photoOverlays: layers });
  await act(async () => fixture.framing.onChangePhoto());
  assert.equal(fixture.saved.photoName, 'picked.jpg');
  assert.deepEqual(fixture.deletedPhotos, []);
  await act(async () => fixture.fields.get('Round title').onChangeText('New title'));
  await act(async () => fixture.framing.onRestorePhoto());
  assert.equal(fixture.saved.title, 'New title');
  assert.equal(fixture.saved.photoName, 'previous.jpg');
  assert.deepEqual(fixture.saved.photoOverlays, layers);
  assert.deepEqual(fixture.deletedPhotos, ['file:///picked.jpg']);
});

test('undo keeps the replacement if the original photo disappeared', async () => {
  await openDraft({ photoName: 'previous.jpg' });
  await act(async () => fixture.framing.onChangePhoto());
  fixture.deletedSource = 'previous.jpg';
  await act(async () => fixture.framing.onRestorePhoto());
  assert.equal(fixture.saved.photoName, 'picked.jpg');
  assert.deepEqual(fixture.deletedPhotos, []);
  assert.equal(fixture.framing.onRestorePhoto, undefined);
});

test('an unreadable replacement leaves the saved source and its caption intact', async () => {
  const layers = [{ id: 'existing', kind: 'text', text: 'Keep', x: 0.5, y: 0.5, scale: 1, rotation: 0 }];
  await openDraft({ photoName: 'previous.jpg', photoOverlays: layers }, {}, { imageSize: { width: 0, height: 0 } });
  await act(async () => fixture.framing.onChangePhoto());
  assert.equal(fixture.saved.photoName, 'previous.jpg');
  assert.deepEqual(fixture.framing.initialOverlays, layers);
  assert.deepEqual(fixture.deletedPhotos, ['file:///picked.jpg']);
});

test('the round photo picker ignores a stale signed-in session', async () => {
  const session = { user: { id: 'account', username: 'test' }, sessionId: 'stale' };
  await openDraft({}, {}, { session });
  await act(async () => fixture.buttons.get('Choose photo').onPress());
  assert.equal(fixture.framing, undefined);
  assert.equal(fixture.saved?.photoName, undefined);
});

test('the saved source, framing, drawing, and timer are passed to preparation only on Send round', async () => {
  await openDraft({
    title: 'Pizza', questions: [{ id: 'flavor', prompt: 'Flavor', position: 0 }], friendIds: ['friend'],
  });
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
  await act(async () => fixture.buttons.get('Review friends').onPress());
  assert.deepEqual(fixture.uploads, []);
  await act(async () => fixture.buttons.get('Send to 1 friend').onPress());
  assert.equal(fixture.uploads.length, 1);
  assert.equal(fixture.uploads[0][0].photoName, 'picked.jpg');
  assert.deepEqual(fixture.uploads[0][0].photoFrame, frame);
  assert.deepEqual(fixture.uploads[0][0].photoOverlays, overlays);
  assert.equal(fixture.uploads[0][0].votingDurationMinutes, 20);
});

test('legacy prepared drafts can send after audience review', async () => {
  await openDraft({
    title: 'Pizza', questions: [{ id: 'flavor', prompt: 'Flavor', position: 0 }], friendIds: ['friend'],
    photoName: 'missing.jpg', photoDetailName: 'first-detail.jpg', photoThumbnailName: 'first-thumbnail.jpg',
  });
  await act(async () => fixture.buttons.get('Review friends').onPress());
  assert.deepEqual(fixture.uploads, []);
  await act(async () => fixture.buttons.get('Send to 1 friend').onPress());
  assert.equal(fixture.uploads.length, 1);
  assert.equal(fixture.uploads[0][0].photoDetailName, 'first-detail.jpg');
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

test('sending from the demo composer saves a local round and returns to My rounds with a receipt without queuing a remote upload', async () => {
  const publications = [];
  await openDraft({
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
  await act(async () => fixture.buttons.get('Review friends').onPress());
  await act(async () => fixture.buttons.get('Send to 2 friends').onPress());
  assert.deepEqual(publications, [{ key: 'pizza-draft', photo: 'pizza.jpg', friends: ['p-1', 'p-2'] }]);
  assert.deepEqual(fixture.uploads, []);
  assert.equal(fixture.clearedDraft, 'me');
  assert.deepEqual(fixture.receipt, { id: 'local-round', title: 'Pizza tasting' });
  assert.deepEqual(fixture.destination, { pathname: '/(tabs)', params: { view: 'rounds' } });
});

test('an upload confirmed while the composer is open returns to My rounds once', async () => {
  const app = await openDraft({}, { pending: true, progress: { message: 'Sending…' } });
  assert.equal(fixture.destination, undefined);
  Object.assign(fixture.upload, { pending: false, showReceipt: true, roundId: 'published' });
  await act(async () => fixture.setUploadProgress(undefined));
  assert.deepEqual(fixture.destination, { pathname: '/(tabs)', params: { view: 'rounds' } });
  await app.close();
});

const uploaded = {
  title: 'Pizza', assetId: 'asset', step: 'send', friendIds: ['friend'],
  questions: [{ id: 'one', prompt: 'How does it look?', position: 0 }],
};

test('a lost publish response checks the original key and never sends the round twice', async () => {
  const calls = [];
  const publish = jest.fn(async () => {
    calls.push('sending');
    throw new Error('Response lost');
  });
  await openDraft(uploaded, {}, {
    save: async draft => { if (draft.publishPending) calls.push('saving'); },
    publish,
    checkDelivery: async key => {
      calls.push('checking');
      assert.equal(key, 'draft');
      return { id: 'existing', title: 'Pizza' };
    },
  });
  await act(async () => fixture.footer.action.onPress());
  const send = fixture.buttons.get('Send to 1 friend').onPress;
  await act(async () => { send(); send(); });
  assert.equal(fixture.saved.assetId, 'asset');
  assert.equal(fixture.saved.publishPending, true);
  assert.deepEqual(fixture.saved.publishRecipientIds, ['friend']);
  assert.equal(fixture.footer.action.label, 'Check delivery');
  await act(async () => fixture.footer.action.onPress());
  assert.deepEqual(fixture.receipt, { id: 'existing', title: 'Pizza' });
  assert.deepEqual(calls, ['saving', 'sending', 'checking']);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenCalledWith(expect.objectContaining({
    idempotencyKey: 'draft',
    publishRoundRequest: expect.objectContaining({ assetId: 'asset', questions: ['How does it look?'],
      recipients: { friendIds: ['friend'], groupIds: [] }, audienceConfirmed: true }),
  }));
});

test('legacy publication stops before sending when the retry key cannot be saved', async () => {
  const publish = jest.fn();
  const checkDelivery = jest.fn();
  await openDraft(uploaded, {}, { publish, checkDelivery, save: async () => { throw new Error('Storage unavailable'); } });
  await act(async () => fixture.footer.action.onPress());
  await act(async () => fixture.buttons.get('Send to 1 friend').onPress());
  expect(publish).not.toHaveBeenCalled();
  expect(checkDelivery).not.toHaveBeenCalled();
  expect(fixture.footer.error).toContain('Couldn’t save the draft');
});

test('legacy recovery after a missing publication replays the frozen audience and key', async () => {
  const { ResponseError } = require('@howuliking/api-client');
  const missing = Object.assign(new ResponseError(), { response: { status: 404 } });
  const publish = jest.fn().mockResolvedValue({ id: 'existing', title: uploaded.title });
  const checkDelivery = jest.fn().mockRejectedValue(missing);
  await openDraft({ ...uploaded, publishPending: true, publishRecipientIds: ['original'] }, {}, { publish, checkDelivery });
  await act(async () => fixture.footer.action.onPress());
  expect(checkDelivery).toHaveBeenCalledWith('draft');
  expect(publish).toHaveBeenCalledWith(expect.objectContaining({
    idempotencyKey: 'draft',
    publishRoundRequest: expect.objectContaining({ recipients: { friendIds: ['original'], groupIds: [] } }),
  }));
  assert.equal(fixture.receipt.id, 'existing');
});
