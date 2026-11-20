import { useCallback, useState } from 'react';
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import { Button, ErrorText, Header, ScrollScreen, VerificationCodeField } from '@/components/ui';
import { CodeVerificationError, isAuthRateLimit, type AuthMode, useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';
import { testIds } from '@/test-ids';

export default function Verify() {
  const router = useRouter();
  const styles = useStyles();
  const { email = '', redirect, mode: rawMode = 'sign-in' } = useLocalSearchParams<{ email?: string; redirect?: string; mode?: string }>();
  const mode: AuthMode = rawMode === 'sign-up' ? 'sign-up' : 'sign-in';
  const { cancelCode, requestCode, verifyCode } = useSession();
  useFocusEffect(useCallback(() => cancelCode, [cancelCode]));
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [sentAgain, setSentAgain] = useState(false);
  const [codeVerified, setCodeVerified] = useState(false);
  const [pending, setPending] = useState<'verify' | 'resend'>();

  async function verify() {
    if (pending || code.length !== 6) return;
    setPending('verify');
    setError('');
    try {
      await verifyCode(email, code, mode);
      router.replace({ pathname: '/(auth)/profile-setup', params: { redirect } });
    } catch (cause) {
      setCodeVerified(cause instanceof CodeVerificationError && cause.codeVerified);
      setError(cause instanceof CodeVerificationError ? cause.message
        : isAuthRateLimit(cause) ? 'Wait a moment before trying again.'
        : 'Could not verify your code. Check your connection and try again.');
    } finally {
      setPending(undefined);
    }
  }

  async function resend() {
    setPending('resend');
    setError('');
    setSentAgain(false);
    setCodeVerified(false);
    try {
      await requestCode(email, mode);
      setSentAgain(true);
    } catch (cause) {
      setError(isAuthRateLimit(cause)
        ? 'Wait a moment before requesting another code.'
        : 'Couldn’t send a new code. Try again.');
    } finally {
      setPending(undefined);
    }
  }

  return (
    <ScrollScreen keyboard>
      <Header title="Check your email" subtitle={`Enter the six-digit code sent to ${email}.`} />
      <VerificationCodeField testID={testIds.auth.code} value={code} onChangeText={setCode} autoFocus editable={!pending && !codeVerified} />
      <ErrorText>{error}</ErrorText>
      {sentAgain ? <Text accessibilityLiveRegion="polite" style={styles.confirmation}>A new code is on its way.</Text> : null}
      <Button testID={testIds.auth.verify} label={pending === 'verify' ? 'Verifying…' : codeVerified ? 'Continue sign-in' : 'Verify email'}
        onPress={verify} disabled={Boolean(pending) || code.length !== 6} />
      <Button label={pending === 'resend' ? 'Sending…' : 'Resend code'} variant="ghost" onPress={resend} disabled={Boolean(pending)} />
      <Button label="Use a different email" variant="ghost" onPress={() => router.dismissTo({ pathname: '/(auth)/sign-in', params: { redirect } })} />
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  confirmation: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm },
}));
