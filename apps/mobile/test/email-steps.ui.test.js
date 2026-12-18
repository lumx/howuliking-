import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("expo-router", () => {
  const router = { dismissTo: destination => fixture.destination = destination };
  return { useRouter: () => router, useNavigation: () => ({ isFocused: () => true }), useLocalSearchParams: () => fixture.params };
});
jest.doMock("react-native", () => ({ Text: () => null, TextInput: null }));
jest.doMock("@/features/account/account-screen", () => ({ AccountScreen: ({ children }) => children }));
jest.doMock("@/features/navigation/done-button", () => ({ exitScreen: (_router, fallback) => { fixture.backFallback = fallback; } }));
jest.doMock("@/design-system/icons/gallery-art", () => ({ GalleryBack: () => null }));
jest.doMock("@/design-system/ui", () => ({
    StepList: props => { fixture.progress = props; return null; },
    ActionFooter: ({ children }) => children, ScrollScreen: ({ children }) => children, ScreenHeader: () => null, Notice: () => null, TextField: props => { fixture.address = props; return null; }, VerificationCodeField: props => { fixture.code = props; return null; }, Button: props => { fixture.actions.set(props.label, props.onPress); return null; } }));
jest.doMock("@/api-errors", () => ({ describeApiError: async error => ({ message: error.message }) }));
jest.doMock("@/state", () => {
  class CodeVerificationError extends Error {}
  ;
  class AuthError extends Error {}
  ;
  return { useSession: () => fixture.session, CodeVerificationError, AuthError };
});

test('verification opened from a download returns through the existing navigation stack', async () => {
  const fixture = globalThis.fixture = {
    params: { verify: '1', fromDownload: '1' }, actions: new Map(),
    session: {
      email: 'current@example.test', needsEmailVerification: true,
      async resendEmailVerification() {},
      async verifyEmailChange() { return 'verified'; },
    },
  };
  const app = await mountProvider(EmailSettings, () => null);
  try {
    await act(async () => fixture.actions.get('Send a code')());
    await act(async () => fixture.code.onChangeText('246810'));
    await act(async () => fixture.actions.get('Verify email')());
    assert.equal(fixture.backFallback, '/data-download');
    assert.equal(fixture.destination, undefined);
  } finally {
    await app.close();
    delete globalThis.fixture;
  }
});
jest.doMock("@/design-system/tokens", () => ({ spacing: {}, typography: {}, themedStyles: () => () => ({}) }));

const { default: EmailSettings } = require('../app/settings/email.tsx');

test('changing email advances the shared checklist only after the current address is verified', async () => {
  globalThis.requestAnimationFrame = callback => callback();
  const requests = [];
  const fixture = globalThis.fixture = {
    params: {}, actions: new Map(),
    session: {
      email: 'current@example.test',
      async requestEmailChange(email) { requests.push(['send', email]); },
      async verifyEmailChange(email, code, scope) {
        requests.push([scope, email]);
        return code === '111111' ? 'invalid' : scope === 'current' ? 'request-new-code' : 'verified';
      },
      async resendEmailVerification(email) { requests.push(['resend', email]); },
    },
  };
  const app = await mountProvider(EmailSettings, () => null);
  const press = label => act(async () => fixture.actions.get(label)());
  const enterCode = value => act(async () => fixture.code.onChangeText(value));
  try {
    assert.equal(fixture.progress, undefined);
    await act(async () => fixture.address.onChangeText('new@example.test'));
    await press('Send verification codes');
    assert.equal(fixture.progress.current, 'currentCode');
    assert.deepEqual(fixture.progress.steps.map(step => step.label), ['Verify current email', 'Verify new email']);
    await enterCode('111111');
    await press('Verify email');
    assert.equal(fixture.progress.current, 'currentCode');
    assert.match(fixture.code.error, /didn’t verify/);
    await enterCode('246810');
    await press('Verify email');
    assert.equal(fixture.progress.current, 'newCode');
    assert.equal(fixture.progress.steps[0].detail, undefined);
    assert.match(fixture.progress.description, /Request a verification code for new@example.test/);
    await press('Send a code');
    await enterCode('246810');
    await press('Verify email');
    assert.deepEqual(requests, [
      ['send', 'new@example.test'], ['current', 'current@example.test'], ['current', 'current@example.test'],
      ['resend', 'new@example.test'], ['verification', 'new@example.test'],
    ]);
    assert.deepEqual(fixture.destination, { pathname: '/settings', params: { emailStatus: 'changed' } });
  } finally {
    await app.close();
    delete globalThis.requestAnimationFrame;
    delete globalThis.fixture;
  }
});
