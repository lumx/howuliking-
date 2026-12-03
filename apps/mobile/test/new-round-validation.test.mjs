import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const react = JSON.stringify(import.meta.resolve('react'));
const bridges = {
  'react-native': `export const Text = ({children}) => { fixture.text.push([children].flat().filter(Boolean).join("")); return null; }, Image = () => null, View = ({children, onLayout, accessibilityLabel, accessibilityValue}) => {
      if (onLayout?.name === 'measureViewport') fixture.audienceLayout = onLayout;
      if (onLayout?.name === 'measureFooter') fixture.audienceFooter = onLayout;
      if (accessibilityLabel) fixture.steps.set(accessibilityLabel, accessibilityValue);
      return children;
    }, Pressable = View, ScrollView = View;
    export const AccessibilityInfo = {}, Linking = {}, Keyboard = { dismiss() {} }, BackHandler = {addEventListener: () => ({remove(){}})},
      StyleSheet = { create: styles => styles };
    export const useWindowDimensions = () => ({fontScale:1});`,
  'react-native-reanimated': `export default {}; export const Easing = {ease:{},out:()=>{}}, ReduceMotion={};
    export const cancelAnimation = null, useAnimatedStyle = null, useReducedMotion = null, useSharedValue = null, withRepeat = null, withTiming = null;
    export class Keyframe {duration(){return this;} reduceMotion(){return this;}}`,
  'expo-router': `import { useEffect } from ${react};
    const router = {};
    export const useRouter = () => router, useLocalSearchParams = () => fixture.params ?? {}, Redirect = () => null;
    export const useFocusEffect = effect => useEffect(effect,[effect]);`,
  'expo-crypto': 'export { randomUUID } from "node:crypto";',
  'expo-image-picker': 'export const launchImageLibraryAsync = async () => fixture.pick ? fixture.pick() : ({assets: [{uri: "file:///picked.jpg"}]});',
  'react-native-reorderable-list': `import { createElement, Fragment } from ${react};
    export default function ReorderableList({data, renderItem, ListHeaderComponent, ListFooterComponent}) {
      return createElement(Fragment, null, ListHeaderComponent,
        data.map((item, index) => createElement(Fragment, {key:item.id}, renderItem({item, index}))), ListFooterComponent);
    }
    export const useReorderableDrag = () => () => {}, reorderItems = () => [];`,
  '@howuliking/api-client': 'export const VotingApi = null; export class ResponseError extends Error {}',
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
      label: progress.message, percent: progress.percentUploaded,
      stage: progress.photoStage === 'confirming' ? 'checking' : progress.photoStage,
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
    export const clearRoundDraft = null, deleteDraftPhoto = () => {};
    export const copyDraftPhoto = async (_id, uri) => ({name: 'picked.jpg', uri});
    export const copyDraftPhotoVariant = async (_id, uri, _revision, variant) => ({name: variant + '.jpg', uri});
    export const draftPhoto = (_id, name) => name && name !== 'missing.jpg' ? {uri:'file:///' + name} : undefined;`,
  '@/question-draft': `export * from ${JSON.stringify(import.meta.resolve('../src/question-draft.ts'))};`,
  '@/round-delivery': `export * from ${JSON.stringify(import.meta.resolve('../src/round-delivery.ts'))};`,
  '@/photo-uploads': `export const uploadDraftPhoto = (...args) => fixture.transfer?.(...args);
    export class PhotoProcessingError extends Error { constructor(code) { super(code); this.code = code; } }`,
  '@/photo-framing': `export * from ${JSON.stringify(import.meta.resolve('../src/photo-framing.ts'))};`,
  '@/prepare-photo': `export const deletePhotoFile = () => {};
    export class PhotoPreparationError extends Error {}
    export const preparePhoto = async () => ({file: {uri: 'file:///detail.jpg'}, thumbnail: {uri: 'file:///thumbnail.jpg'}});`,
  '@/components/main-tab-bar': 'export const ComposerTabBar = () => null;',
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  '@/components/template-art': 'export const TemplatePickerButton = props => { fixture.buttons.set("Use a template", props); return null; };',
  '@/components/gallery-art': 'export const Bulletin = () => null, GalleryBack = props => { fixture.back = props; return null; }, Sticker = () => null;',
  '@/components/account-loading-screen': 'export const AccountLoadingScreen = () => null;',
  '@/components/done-button': 'export const DoneButton = () => null, exitScreen = null;',
  '@/components/dialog': 'export const Dialog = () => null;',
  '@/components/photo-framing-editor': `export const CropPreview = () => null, usePhotoSize = () => ({});
    export const PhotoFramingEditor = props => { fixture.framing = props; return null; };`,
  '@/components/photo-progress-bar': `export const PhotoProgressBar = () => null;
    export { PhotoProgressSummary, PhotoUploadedStatus } from ${JSON.stringify(import.meta.resolve('../src/components/photo-progress-bar.tsx'))};`,
  '@/components/icon-label': `export * from ${JSON.stringify(import.meta.resolve('../src/components/icon-label.tsx'))};`,
  '@/components/step-list': `export * from ${JSON.stringify(import.meta.resolve('../src/components/step-list.tsx'))};`,
  '@/components/question-editor': `export * from ${JSON.stringify(import.meta.resolve('../src/components/question-editor.tsx'))};`,
  '@/components/recipient-picker': `import { createElement, Fragment } from ${react};
    export const AudienceCount = () => null, RecipientPicker = props => { fixture.picker = props; return createElement(Fragment, null, props.intro, props.footer); };
    export const useAudience = ({friendIds}) => ({state:'verified', audience:friendIds.map(id=>({id})), retry() {}});`,
  '@/components/round-send-footer': 'export const RoundSendFooter = props => { fixture.footer = props; return props.audience; };',
  '@/components/ui': `import { createElement, Fragment, useState } from ${react};
    const container = ({children}) => children;
    export const Screen=container, KeyboardLayout=container, ActionFooter=container, ButtonRow=container, ErrorState=()=>null, Header=()=>null;
    export const Notice = ({message, action}) => { if (action) fixture.noticeAction = action; if (message) fixture.errors.push(message); return null; };
    export function useFooterLayout() {
      const [viewport, setViewport] = useState(), [footer, setFooter] = useState(0);
      return {
        scrollFooter: viewport !== undefined && viewport - footer < 144,
        measureViewport: ({nativeEvent}) => setViewport(nativeEvent.layout.height),
        measureFooter: ({nativeEvent}) => setFooter(nativeEvent.layout.height),
      };
    }
    export const ScrollScreen = ({children, footer}) => createElement(Fragment, null, children, footer);
    export const SectionHeading = ({action}) => action ?? null;
    export const iconButtonSize = 48, Input = () => null, OptionsButton = () => null;
    export const FormField = ({children, error}) => createElement(Fragment, null, children, error && createElement(FieldError, {message:error}));
    export const TextField = props => {
      fixture.fields.set(props.label,props);
      return props.error ? createElement(FieldError, {message:props.error}) : null;
    };
    export const FieldError = ({message}) => { fixture.errors.push(message); return null; };
    export const Button = props => { fixture.buttons.set(props.label,props); return null; };`,
  '@/theme': 'export const bannerFills = {newRound:{main:"coral"}}, themedStyles = () => () => ({}), useColors = () => ({}), spacing = {}, typography = { body: { lineHeight: 22 }, caption: { lineHeight: 19 } }, radius = {}, roundPhotoAspectRatio = 1.8;',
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
const { PhotoProcessingError } = await import('@/photo-uploads');

async function openDraft(draft = {}, upload = {}, overrides = {}) {
  globalThis.fixture = {
    draft: { title: '', questions: [], friendIds: [], groupIds: [], step: 'moment', idempotencyKey: 'draft', ...draft },
    session: { user: { id: 'account', username: 'test' }, sessionId: 'session' },
    data: { templates: [] },
    analytics: { record() {}, currentGrant() {} },
    upload: { start: async (...args) => fixture.uploads.push(args), ...upload },
    uploads: [],
    errors: [],
    text: [],
    steps: new Map(),
    fields: new Map(),
    buttons: new Map(),
    ...overrides,
  };
  return mountProvider(NewRound, () => undefined);
}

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

test('the audience action and validation scroll with the list when there is little room', async () => {
  const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', pendingPrompt: 'How does it look?' });
  try {
    await act(async () => fixture.buttons.get('Choose friends').onPress());
    assert.equal(fixture.picker.footer, undefined);
    await act(async () => fixture.audienceFooter({ nativeEvent: { layout: { height: 80 } } }));
    await act(async () => fixture.audienceLayout({ nativeEvent: { layout: { height: 170 } } }));
    assert.ok(fixture.picker.footer);
    fixture.errors.length = 0;
    await act(async () => fixture.buttons.get('Send round').onPress());
    assert.ok(fixture.errors.includes('Choose at least one friend.'));
    await act(async () => fixture.audienceLayout({ nativeEvent: { layout: { height: 520 } } }));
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
    friendIds: ['friend'], questions: [{ id: 'one', prompt: 'How does it look?', position: 0 }], step: 'send',
  });
  try {
    assert.equal(fixture.footer.action.label, 'Check delivery');
    await act(async () => fixture.buttons.get('View audience').onPress());
    assert.deepEqual(fixture.picker.friendIds, ['friend']);
    assert.equal(fixture.picker.disabled, true);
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

test('the send preview shows the current step, earlier steps, and measured upload progress', async () => {
  for (const [progress, step, otherSteps] of [
    [{ photoStage: 'preparing', message: 'Preparing photo…' }, 1, ['Upload photo. Waiting.', 'Confirm and send. Waiting.']],
    [{ photoStage: 'uploading', message: 'Uploading photo…', percentUploaded: 0 }, 2, ['Prepare photo. Complete.', 'Confirm and send. Waiting.']],
    [{ photoStage: 'uploading', message: 'Uploading photo…', percentUploaded: 42 }, 2, ['Prepare photo. Complete.', 'Confirm and send. Waiting.']],
    [{ photoStage: 'confirming', message: 'Waiting for upload confirmation…' }, 3, ['Prepare photo. Complete.', 'Upload photo. Complete.']],
    [{ photoStage: 'checking', message: 'Processing photo and sending round…' }, 3, ['Prepare photo. Complete.', 'Upload photo. Complete.']],
  ]) {
    const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg' }, { pending: true, progress });
    try {
      const { message, percentUploaded } = progress;
      const label = percentUploaded === undefined ? message : `${message} ${percentUploaded}%`;
      const currentLabel = `Step ${step} of 3. ${message}`;
      assert.ok(fixture.text.includes(label));
      assert.equal(fixture.steps.size, 3);
      assert.ok(fixture.steps.has(currentLabel));
      for (const other of otherSteps) assert.ok(fixture.steps.has(other));
      assert.deepEqual(fixture.steps.get(currentLabel), percentUploaded === undefined ? undefined : { min: 0, max: 100, now: percentUploaded });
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
    const frame = { ...fixture.framing.initialFrame, offset: { x: 0.3, y: -0.2 } };
    await act(async () => fixture.framing.onApply(frame));
    assert.equal(fixture.saved.photoName, 'picked.jpg');
    assert.equal(fixture.saved.photoDetailName, 'detail.jpg');
    assert.equal(fixture.saved.photoThumbnailName, 'thumbnail.jpg');
    assert.deepEqual(fixture.saved.photoFrame, frame);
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

test('editing a draft during its photo upload keeps the latest text and never sends the round', async () => {
  const request = Promise.withResolvers();
  let transfers = 0;
  const app = await openDraft({ photoName: 'picked.jpg', photoDetailName: 'detail.jpg',
    photoThumbnailName: 'thumb.jpg', photoUploadKey: 'key' }, {}, {
    transfer(key, detail, thumb, session, signal, report) {
      transfers++;
      assert.equal(key, 'key');
      assert.equal(session, 'session');
      assert.equal(signal.aborted, false);
      assert.equal(detail.uri, 'file:///detail.jpg');
      assert.equal(thumb.uri, 'file:///thumb.jpg');
      report('uploading');
      return request.promise;
    },
  });
  try {
    assert.ok(fixture.text.includes('Uploading photo…'));
    await act(async () => fixture.fields.get('Round title').onChangeText('Latest title'));
    await act(async () => request.resolve('private-photo'));
    assert.equal(fixture.saved.title, 'Latest title');
    assert.equal(fixture.saved.assetId, 'private-photo');
    assert.equal(transfers, 1);
    assert.deepEqual(fixture.uploads, []);
    assert.ok(fixture.text.includes('Photo uploaded'));
  } finally { await app.close(); }
});

test('retrying an uncertain draft upload reuses its reservation and keeps the selected crop', async () => {
  const attempts = [];
  const app = await openDraft({ title: 'Pizza', photoName: 'picked.jpg', photoDetailName: 'detail.jpg',
    photoThumbnailName: 'thumb.jpg', photoUploadKey: 'key' }, {}, {
    async transfer(key) {
      attempts.push(key);
      if (attempts.length === 1) throw Error('Connection lost');
      return 'private-photo';
    },
  });
  try {
    assert.ok(fixture.errors.includes('Couldn’t upload the photo. Check your connection.'));
    // Notice owns this inline recovery action.
    await act(async () => fixture.noticeAction.onPress());
    assert.deepEqual(attempts, ['key', 'key']);
    assert.equal(fixture.saved.photoDetailName, 'detail.jpg');
    assert.equal(fixture.saved.assetId, 'private-photo');
  } finally { await app.close(); }
});

const uploadingDraft = {
  title: 'Pizza', questions: [{ id: 'flavor', prompt: 'Flavor', position: 0 }], friendIds: ['friend'],
  photoName: 'first.jpg', photoDetailName: 'first-detail.jpg', photoThumbnailName: 'first-thumbnail.jpg', photoUploadKey: 'first-key',
};

test('a completing pre-upload keeps a replacement selected in the open picker', async () => {
  const transfer = Promise.withResolvers();
  const pick = Promise.withResolvers();
  let pickerOpened = false;
  const app = await openDraft(uploadingDraft, {}, {
    transfer: () => transfer.promise,
    pick() { pickerOpened = true; return pick.promise; },
  });
  try {
    await act(async () => { void fixture.buttons.get('Change photo').onPress(); });
    assert.equal(pickerOpened, true);
    await act(async () => transfer.resolve('first-asset'));
    assert.equal(fixture.saved.assetId, 'first-asset');
    await act(async () => pick.resolve({ assets: [{ uri: 'file:///replacement.jpg' }] }));
    assert.equal(fixture.framing?.uri, 'file:///replacement.jpg');
  } finally { await app.close(); }
});

test('a pre-upload waits for the replacement crop save before attaching an asset', async () => {
  for (const savedReplacement of [true, false]) {
    const transfer = Promise.withResolvers();
    const replacementSave = Promise.withResolvers();
    const writes = [];
    const app = await openDraft(uploadingDraft, {}, {
      transfer: key => key === 'first-key' ? transfer.promise : new Promise(() => {}),
      save(draft) {
        writes.push(draft);
        if (draft.photoUploadKey !== 'first-key') return replacementSave.promise;
      },
    });
    try {
      await act(async () => fixture.buttons.get('Change photo').onPress());
      await act(async () => { void fixture.framing.onApply(fixture.framing.initialFrame); });
      assert.equal(writes.length, 2);
      assert.notEqual(writes.at(-1).photoUploadKey, 'first-key');
      await act(async () => transfer.resolve('first-asset'));
      assert.equal(writes.length, 2);
      await act(async () => {
        if (savedReplacement) replacementSave.resolve();
        else replacementSave.reject(Error('The draft could not be saved'));
      });
      if (savedReplacement) {
        assert.equal(fixture.saved.photoName, 'picked.jpg');
        assert.equal(fixture.saved.assetId, undefined);
        assert.equal(writes.length, 2);
      } else {
        assert.equal(fixture.saved.photoName, 'first.jpg');
        assert.equal(fixture.saved.assetId, 'first-asset');
        assert.equal(writes.length, 3);
      }
    } finally { await app.close(); }
  }
});

test('returning from audience keeps a failed photo upload recoverable', async () => {
  for (const code of [undefined, 'TEXT_FLAGGED', 'CONTENT_MODERATION_BLOCKED']) {
    const transfer = Promise.withResolvers();
    const app = await openDraft(uploadingDraft, {}, { transfer: () => transfer.promise });
    try {
      await act(async () => fixture.buttons.get('Choose friends').onPress());
      assert.ok(fixture.picker);
      assert.equal(fixture.buttons.get('Send round').disabled, true);
      await act(async () => {
        if (code) transfer.reject(new PhotoProcessingError(code));
        else transfer.resolve(undefined);
      });
      fixture.errors.length = 0;
      fixture.noticeAction = undefined;
      await act(async () => fixture.back.onPress());
      assert.deepEqual(fixture.errors, [code ? 'This photo couldn’t be used. Your title and questions are saved.'
        : 'Couldn’t confirm the photo upload. Retry to check it.']);
      assert.equal(fixture.noticeAction?.label, code ? 'Choose a different photo' : 'Retry upload');
      assert.equal(fixture.saved.title, uploadingDraft.title);
      assert.deepEqual(fixture.saved.questions, uploadingDraft.questions);
      if (code) {
        await act(async () => fixture.noticeAction.onPress());
        assert.equal(fixture.framing?.uri, 'file:///picked.jpg');
      }
    } finally { await app.close(); }
  }
});
