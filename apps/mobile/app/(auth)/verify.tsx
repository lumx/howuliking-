import { useCallback, useState } from 'react';
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Button, Header, Notice, ScrollScreen, VerificationCodeField } from '@/components/ui';
import { CodeVerificationError, isAuthRateLimit, type AuthMode, useSession } from '@/state';
import { testIds } from '@/test-ids';

type ResendFeedback = { message: string; tone: 'error' | 'success' };

export default function Verify() {
  const router = useRouter();
  const { email = '', redirect, mode: rawMode = 'sign-in' } = useLocalSearchParams<{ email?: string; redirect?: string; mode?: string }>();
  const mode: AuthMode = rawMode === 'sign-up' ? 'sign-up' : 'sign-in';
  const { cancelCode, codeRequestCoolingDown, requestCode, verifyCode } = useSession();
  useFocusEffect(useCallback(() => cancelCode, [cancelCode]));
  const [code, setCode] = useState('');
  const [verificationError, setVerificationError] = useState('');
  const [resendFeedback, setResendFeedback] = useState<ResendFeedback>();
  const [codeVerified, setCodeVerified] = useState(false);
  const [pending, setPending] = useState<'verify' | 'resend'>();
  const previousCodeAction = codeVerified ? 'Select Continue sign-in to finish.' : 'You can still enter the code you already have.';

  async function verify() {
    if (pending || code.length !== 6) return;
    setPending('verify');
    setVerificationError('');
    setResendFeedback(undefined);
    try {
      await verifyCode(email, code, mode);
      router.replace({ pathname: '/(auth)/profile-setup', params: { redirect } });
    } catch (cause) {
      setCodeVerified(cause instanceof CodeVerificationError && cause.codeVerified);
      const message = cause instanceof CodeVerificationError ? cause.message
        : isAuthRateLimit(cause) ? 'Wait a moment before trying again.'
        : 'Couldn’t verify your code. Check your connection and try again.';
      setVerificationError(message);
    } finally {
      setPending(undefined);
    }
  }

  async function resend() {
    if (pending || codeRequestCoolingDown) return;
    setPending('resend');
    setResendFeedback(undefined);
    try {
      await requestCode(email, mode);
      setCode('');
      setCodeVerified(false);
      setVerificationError('');
      setResendFeedback({ message: 'A new code is on its way.', tone: 'success' });
    } catch (cause) {
      const message = isAuthRateLimit(cause) ? 'Too many code requests.' : 'Couldn’t send a new code.';
      setResendFeedback({ message: `${message} ${previousCodeAction}`, tone: 'error' });
    } finally {
      setPending(undefined);
    }
  }

  return (
    <ScrollScreen keyboard>
      <Header title="Check your email" subtitle={`Enter the six-digit code sent to ${email}.`} />
      <VerificationCodeField testID={testIds.auth.code} value={code} onChangeText={(value) => {
        setCode(value);
        setVerificationError('');
      }} autoFocus editable={!pending && !codeVerified} />
      <Notice message={verificationError} />
      <Button testID={testIds.auth.verify} label={pending === 'verify' ? 'Verifying…' : codeVerified ? 'Continue sign-in' : 'Verify email'}
        onPress={verify} disabled={Boolean(pending) || code.length !== 6} />
      <Notice message={codeRequestCoolingDown ? `Wait before resending. ${previousCodeAction}` : resendFeedback?.message ?? ''}
        tone={codeRequestCoolingDown ? 'error' : resendFeedback?.tone} />
      <Button label={pending === 'resend' ? 'Sending…' : 'Resend code'} variant="secondary" onPress={resend}
        disabled={Boolean(pending) || codeRequestCoolingDown} />
      <Button label="Use a different email" icon="arrow-back" variant="ghost" onPress={() => router.dismissTo({ pathname: '/(auth)/sign-in', params: { redirect } })} />
    </ScrollScreen>
  );
}
