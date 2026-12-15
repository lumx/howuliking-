/* global jest, test, expect, fixture */
import { act } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock('expo-router', () => ({
  useRouter: () => ({ replace: value => { fixture.destination = value; } }),
  useNavigation: () => ({ isFocused: () => true }),
  useIsFocused: () => true,
  useFocusEffect: () => {},
  useLocalSearchParams: () => fixture.params,
}));
jest.doMock('@/features/account/account-loading-screen', () => ({}));
jest.doMock('@/design-system/ui', () => ({
  ActionFooter: ({ children }) => children,
  ScrollScreen: ({ children }) => children,
  Header: props => { fixture.title = props.title; return null; },
  VerificationCodeField: props => { fixture.input = props; return null; },
  Button: props => { fixture.actions.set(props.label, props.onPress); return null; },
  Notice: () => null,
}));
jest.doMock('@/state', () => ({ useSession: () => fixture.session }));
const Verify = require('../app/(auth)/verify.tsx').default;

test.each([
  ['host-012345abcdef@review.howuliking.test', true],
  ['host-012345abcdef@review.howuliking.test.example.com', false],
  ['ordinary@example.test', false],
])('verification input and action follow the entire address %s', async (email, review) => {
  globalThis.fixture = { params: { email }, session: { verifyCode: jest.fn() }, actions: new Map() };
  const app = await mountProvider(Verify, () => null);
  try {
    expect(fixture.title).toBe(review ? 'Store review' : 'Check your email');
    expect(fixture.input.reviewPassword).toBe(review);
    expect(fixture.actions.has('Resend code')).toBe(!review);
    const secret = review ? 'A_0-'.repeat(8) : '123456';
    await act(async () => fixture.input.onChangeText(secret));
    await act(async () => fixture.actions.get(review ? 'Sign in' : 'Verify email')());
    expect(fixture.session.verifyCode).toHaveBeenCalledWith(email, secret, 'sign-in');
    expect(JSON.stringify(fixture.destination)).not.toContain(secret);
  } finally {
    await app.close();
  }
});
