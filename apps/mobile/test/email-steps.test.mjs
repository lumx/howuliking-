import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('/settings/email.tsx', {
  'expo-router': `const router = { dismissTo: destination => fixture.destination = destination };
    export const useRouter = () => router, useNavigation = () => ({ isFocused: () => true }), useLocalSearchParams = () => fixture.params;`,
  'react-native': 'export const Text = () => null, TextInput = null;',
  '@/components/account-screen': 'export const AccountScreen = ({ children }) => children;',
  '@/components/done-button': 'export const exitScreen = () => {};',
  '@/components/gallery-art': 'export const GalleryBack = () => null;',
  '@/components/step-list': 'export const StepList = props => { fixture.progress = props; return null; };',
  '@/components/ui': `export const ScrollScreen = ({ children }) => children, ScreenHeader = () => null, Notice = () => null;
    export const TextField = props => { fixture.address = props; return null; };
    export const VerificationCodeField = props => { fixture.code = props; return null; };
    export const Button = props => { fixture.actions.set(props.label, props.onPress); return null; };`,
  '@/settings-action': `export * from ${JSON.stringify(import.meta.resolve('../src/settings-action.ts'))};`,
  '@/api-errors': 'export const describeApiError = async error => ({ message: error.message });',
  '@/state': 'export const useSession = () => fixture.session; export class CodeVerificationError extends Error {}; export class AuthError extends Error {};',
  '@/theme': 'export const spacing = {}, typography = {}, themedStyles = () => () => ({});',
});
registerProvider('/settings-action.ts', {});

const { default: EmailSettings } = await import('../app/settings/email.tsx');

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
    assert.equal(fixture.progress.steps[0].detail, 'current@example.test');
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
