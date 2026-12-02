import type { TextInput } from 'react-native';
import { type ComponentRef, useCallback, useRef, useState } from 'react';
import { Redirect, useRouter, useFocusEffect, useIsFocused, useLocalSearchParams, useNavigation } from 'expo-router';
import { AccountLoadingScreen } from '@/components/account-loading-screen';
import { ActionFooter, Button, Header, Notice, ScrollScreen, VerificationCodeField } from '@/components/ui';
import { CodeVerificationError, isAuthRateLimit, type AuthMode, useSession } from '@/state';
import { testIds } from '@/test-ids';

type ResendFeedback = { message: string; tone: 'error' | 'success' };

export default function Verify() {
  const router = useRouter();
  const navigation = useNavigation();
  const focused = useIsFocused();
  const { email = '', redirect, mode: rawMode = 'sign-in' } = useLocalSearchParams<{ email?: string; redirect?: string; mode?: string }>();
  const mode: AuthMode = rawMode === 'sign-up' ? 'sign-up' : 'sign-in';
  const { cancelCode, codeRequestCoolingDown, loading, requestCode, sessionError, user, verifyCode } = useSession();
  const validEmail = typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const flowActive = useRef(!loading && validEmail);
  useFocusEffect(useCallback(() => () => { if (flowActive.current) cancelCode(); }, [cancelCode]));
  const [code, setCode] = useState('');
  const codeRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [fieldError, setFieldError] = useState('');
  const [verificationError, setVerificationError] = useState('');
  const [resendFeedback, setResendFeedback] = useState<ResendFeedback>();
  const [codeVerified, setCodeVerified] = useState(false);
  const [pending, setPending] = useState<'verify' | 'resend'>();
  const pendingNow = useRef(false);
  const previousCodeAction = codeVerified ? 'Select Continue sign-in to finish.' : 'You can still enter the code you already have.';

  async function verify() {
    if (pendingNow.current || !navigation.isFocused()) return;
    if (code.length !== 6) {
      setFieldError('Enter the 6-digit code.');
      codeRef.current?.focus();
      return;
    }
    flowActive.current = true;
    pendingNow.current = true;
    setPending('verify');
    setFieldError('');
    setVerificationError('');
    setResendFeedback(undefined);
    try {
      await verifyCode(email, code, mode);
      if (navigation.isFocused()) router.replace({ pathname: '/(auth)/profile-setup', params: { redirect } });
    } catch (cause) {
      setCodeVerified(cause instanceof CodeVerificationError && cause.codeVerified);
      const message = cause instanceof CodeVerificationError ? cause.message
        : isAuthRateLimit(cause) ? 'Wait a moment before trying again.'
        : 'Couldn’t verify your code. Check your connection and try again.';
      if (cause instanceof CodeVerificationError && cause.invalidCode) {
        setFieldError(message);
        requestAnimationFrame(() => codeRef.current?.focus());
      } else setVerificationError(message);
    } finally {
      pendingNow.current = false;
      setPending(undefined);
    }
  }

  async function resend() {
    if (pendingNow.current || codeRequestCoolingDown || !navigation.isFocused()) return;
    flowActive.current = true;
    pendingNow.current = true;
    setPending('resend');
    setResendFeedback(undefined);
    try {
      await requestCode(email, mode);
      setCode('');
      setFieldError('');
      setCodeVerified(false);
      setVerificationError('');
      setResendFeedback({ message: 'A new code is on its way.', tone: 'success' });
    } catch (cause) {
      const message = isAuthRateLimit(cause) ? 'Too many code requests.' : 'Couldn’t send a new code.';
      setResendFeedback({ message: `${message} ${previousCodeAction}`, tone: 'error' });
    } finally {
      pendingNow.current = false;
      setPending(undefined);
    }
  }

  if (loading && !pending) return <AccountLoadingScreen />;
  if (focused && !pending && (user || sessionError)) {
    return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect } }} />;
  }
  if (!validEmail) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect } }} />;

  return (
    <ScrollScreen keyboard accent="email">
      <Header banner="email" title="Check your email" subtitle={`Enter the six-digit code sent to ${email}.`} />
      <VerificationCodeField ref={codeRef} error={fieldError} testID={testIds.auth.code} value={code} onChangeText={(value) => {
        setCode(value);
        setFieldError('');
        setVerificationError('');
      }} autoFocus editable={!pending && !codeVerified} />
      <ActionFooter>
        <Notice message={verificationError} />
        <Button testID={testIds.auth.verify} label={pending === 'verify' ? 'Verifying…' : codeVerified ? 'Continue sign-in' : 'Verify email'}
          onPress={verify} disabled={Boolean(pending)} />
        <Notice message={codeRequestCoolingDown ? `Wait before resending. ${previousCodeAction}` : resendFeedback?.message ?? ''}
          tone={codeRequestCoolingDown ? 'error' : resendFeedback?.tone} />
        <Button label={pending === 'resend' ? 'Sending…' : 'Resend code'} variant="secondary" onPress={resend}
          disabled={Boolean(pending) || codeRequestCoolingDown || codeVerified} />
        <Button label="Use a different email" icon="arrow-back" variant="ghost" onPress={() => router.dismissTo({ pathname: '/(auth)/sign-in', params: { redirect } })} />
      </ActionFooter>
    </ScrollScreen>
  );
}
