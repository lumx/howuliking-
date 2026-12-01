import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const react = JSON.stringify(import.meta.resolve('react'));
registerProvider('/new-round.tsx', {
  'react-native': `export const Text = ({children}) => { fixture.text.push([children].flat().filter(Boolean).join("")); return null; }, Image = () => null, View = ({children, onLayout}) => { if (onLayout) fixture.audienceLayout = onLayout; return children; }, Pressable = View, ScrollView = View;
    export const AccessibilityInfo = {}, Linking = {}, Keyboard = { dismiss() {} }, BackHandler = {addEventListener: () => ({remove(){}})};
    export const useWindowDimensions = () => ({fontScale:1});`,
  'react-native-reanimated': 'export default {}; export const Easing = {ease:{},out:()=>{}}, ReduceMotion={}; export class Keyframe {duration(){return this;} reduceMotion(){return this;}}',
  'expo-router': `import { useEffect } from ${react};
    const router = {};
    export const useRouter = () => router, useLocalSearchParams = () => ({}), Redirect = () => null;
    export const useFocusEffect = effect => useEffect(effect,[effect]);`,
  'expo-crypto': 'export { randomUUID } from "node:crypto";',
  'expo-image-picker': 'export const ignored = true;',
  '@howuliking/api-client': 'export const VotingApi = null; export class ResponseError extends Error {}',
  '@/api': 'export const api = {}, createApiConfiguration = () => ({}), isApiSessionCurrent = () => true, newIdempotencyKey = () => "draft";',
  '@/api-errors': 'export const describeApiError = () => ({});',
  '@/picker-recovery': 'export const clearPicker = null, pickForEditor = null, recoveredPhoto = null;',
  '@/phone-templates': 'export const phoneTemplate = null;',
  '@/use-directory': 'export const templateRow = null;',
  '@/state': 'export const useSession = () => fixture.session, useData = () => fixture.data;',
  '@/product-analytics': 'export const useProductAnalytics = () => fixture.analytics;',
  '@/round-upload': 'export const useRoundUpload = () => fixture.upload;',
  '@/round-draft': `export const readRoundDraft = async () => fixture.draft, saveRoundDraft = async (_id, draft) => { fixture.saved = draft; };
    export const clearRoundDraft = null, copyDraftPhoto = null, copyDraftPhotoVariant = null, deleteDraftPhoto = null;
    export const draftPhoto = (_id, name) => name ? {uri:'file:///' + name} : undefined;`,
  '@/question-draft': `export * from ${JSON.stringify(import.meta.resolve('../src/question-draft.ts'))};`,
  '@/round-delivery': `export * from ${JSON.stringify(import.meta.resolve('../src/round-delivery.ts'))};`,
  '@/photo-framing': 'export const centeredPhotoFrame = null;',
  '@/prepare-photo': 'export const deletePhotoFile = null, PhotoPreparationError = null, preparePhoto = null;',
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  '@/components/gallery-art': 'export const GalleryBack = () => null, Sticker = () => null;',
  '@/components/account-loading-screen': 'export const AccountLoadingScreen = () => null;',
  '@/components/done-button': 'export const DoneButton = () => null, exitScreen = null;',
  '@/components/dialog': 'export const Dialog = () => null;',
  '@/components/photo-framing-editor': 'export const CropPreview = () => null, PhotoFramingEditor = () => null, usePhotoSize = () => ({});',
  '@/components/photo-progress-ring': 'export const PhotoProgressRing = props => { fixture.ring = props; return null; };',
  '@/components/question-editor': `import { createElement, Fragment, useImperativeHandle } from ${react};
    export function QuestionEditor(props) {
      useImperativeHandle(props.ref, () => ({ revealHeader() {}, focusInvalid() {} }));
      fixture.editor = props;
      return createElement(Fragment, null, props.header, props.footer);
    }`,
  '@/components/recipient-picker': `export const AudienceCount = () => null, RecipientPicker = props => { fixture.picker = props; return props.footer ?? null; };
    export const useAudience = ({friendIds}) => ({state:'verified', audience:friendIds.map(id=>({id})), retry() {}});`,
  '@/components/round-send-footer': 'export const RoundSendFooter = props => { fixture.footer = props; return props.audience; };',
  '@/components/ui': `import { createElement, Fragment } from ${react};
    const container = ({children}) => children;
    export const Screen=container, KeyboardLayout=container, ActionFooter=container, ButtonRow=container, ErrorState=()=>null, Header=()=>null, Notice=()=>null;
    export const ScrollScreen = ({children, footer}) => createElement(Fragment, null, children, footer);
    export const SectionHeading = ({action}) => action ?? null;
    export const TextField = props => { fixture.fields.set(props.label,props); return null; };
    export const FieldError = ({message}) => { fixture.errors.add(message); return null; };
    export const Button = props => { fixture.buttons.set(props.label,props); return null; };`,
  '@/theme': 'export const themedStyles = () => () => ({}), useColors = () => ({}), spacing = {}, typography = {}, radius = {}, roundPhotoAspectRatio = 1.8;',
  '@/test-ids': 'export const testIds = {draft:{}};',
});

const { default: NewRound } = await import('../app/new-round.tsx');

async function openDraft(draft = {}, upload = {}) {
  globalThis.fixture = {
    draft: { title: '', questions: [], friendIds: [], groupIds: [], step: 'moment', idempotencyKey: 'draft', ...draft },
    session: { user: { id: 'account', username: 'test' }, sessionId: 'session' },
    data: { templates: [] },
    analytics: { record() {}, currentGrant() {} },
    upload: { start: async (...args) => fixture.uploads.push(args), ...upload },
    uploads: [],
    errors: new Set(),
    text: [],
    fields: new Map(),
    buttons: new Map(),
  };
  return mountProvider(NewRound, () => undefined);
}

test('Choose friends exposes missing round fields before changing steps', async () => {
  const app = await openDraft();
  try {
    assert.equal(fixture.buttons.get('Choose friends').disabled, false);
    await act(async () => fixture.buttons.get('Choose friends').onPress());
    assert.ok(fixture.errors.has('Choose or take a photo.'));
    assert.equal(fixture.fields.get('Round title').error, 'Enter a round title.');
    assert.equal(fixture.editor.showErrors, true);
    assert.equal(fixture.picker, undefined);
    assert.equal(fixture.uploads.length, 0);
  } finally { await app.close(); }
});

test('Send round explains a missing audience and starts one valid round after selection', async () => {
  const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg', pendingPrompt: 'How does it look?' });
  try {
    await act(async () => fixture.buttons.get('Choose friends').onPress());
    assert.equal(fixture.buttons.get('Send round').disabled, false);
    await act(async () => fixture.buttons.get('Send round').onPress());
    assert.ok(fixture.errors.has('Choose at least one friend.'));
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
    await act(async () => fixture.audienceLayout({ nativeEvent: { layout: { height: 170 } } }));
    assert.ok(fixture.picker.footer);
    fixture.errors.clear();
    await act(async () => fixture.buttons.get('Send round').onPress());
    assert.ok(fixture.errors.has('Choose at least one friend.'));
    await act(async () => fixture.audienceLayout({ nativeEvent: { layout: { height: 520 } } }));
    assert.equal(fixture.picker.footer, undefined);
    assert.ok(fixture.errors.has('Choose at least one friend.'));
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
    assert.ok(fixture.buttons.has('Edit photo and title'));
    assert.ok(fixture.buttons.has('Edit questions'));
    await act(async () => fixture.footer.action.onPress());
    assert.deepEqual(fixture.picker.friendIds, []);
    assert.deepEqual(fixture.saved?.questions ?? fixture.draft.questions, [question]);
    assert.equal(fixture.uploads.length, 0);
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

test('the send preview displays measured upload progress and labels processing', async () => {
  for (const [progress, label] of [
    [{ photoStage: 'uploading', message: 'Uploading photo…', percentUploaded: 0 }, 'Uploading photo… 0%'],
    [{ photoStage: 'uploading', message: 'Uploading photo…', percentUploaded: 42 }, 'Uploading photo… 42%'],
    [{ photoStage: 'checking', message: 'Processing photo and sending round…' }, 'Processing photo and sending round…'],
  ]) {
    const app = await openDraft({ title: 'Pizza', photoName: 'pizza.jpg' }, { pending: true, progress });
    try {
      assert.ok(fixture.text.includes(label));
      assert.equal(fixture.ring.percent, progress.percentUploaded);
    } finally { await app.close(); }
  }
});
