import { useCallback, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import { Button, Header, Screen, TextField } from '@/components/ui';
import { isAuthRateLimit, type AuthMode, useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

export default function Verify() {
  const styles = useStyles();
  const { email = '', redirect, mode: rawMode = 'sign-in' } = useLocalSearchParams<{ email?: string; redirect?: string; mode?: string }>();
  const mode: AuthMode = rawMode === 'sign-up' ? 'sign-up' : 'sign-in';
  const { cancelCode, requestCode, verifyCode } = useSession();
  useFocusEffect(useCallback(() => cancelCode, [cancelCode]));
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [sentAgain, setSentAgain] = useState(false);
  const [pending, setPending] = useState<'verify' | 'resend'>();

  async function verify() {
    if (pending || code.length !== 6) return;
    setPending('verify');
    setError('');
    try {
      await verifyCode(email, code, mode);
      router.replace({ pathname: '/(auth)/profile-setup', params: { redirect } });
    } catch (cause) {
      setError('That code is invalid or expired. Request a new code.');
    } finally {
      setPending(undefined);
    }
  }

  async function resend() {
    setPending('resend');
    setError('');
    setSentAgain(false);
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
    <Screen>
      <KeyboardAvoidingView style={styles.keyboard} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <Header title="Check your email" subtitle={`Enter the six-digit code sent to ${email}.`} />
          <TextField label="Verification code" value={code} onChangeText={(value) => setCode(value.replace(/\D/g, ''))}
            keyboardType="number-pad" autoComplete="one-time-code" maxLength={6} autoFocus />
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          {sentAgain ? <Text accessibilityLiveRegion="polite" style={styles.confirmation}>A new code is on its way.</Text> : null}
          <Button label={pending === 'verify' ? 'Verifying…' : 'Verify email'} onPress={verify} disabled={Boolean(pending) || code.length !== 6} />
          <Button label={pending === 'resend' ? 'Sending…' : 'Resend code'} variant="ghost" onPress={resend} disabled={Boolean(pending)} />
          <Button label="Use a different email" variant="ghost" onPress={() => router.dismissTo({ pathname: '/(auth)/sign-in', params: { redirect } })} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const useStyles = themedStyles((colors) => ({
  keyboard: { flex: 1 },
  confirmation: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm },
  error: { ...typography.caption, color: colors.danger, marginBottom: spacing.sm },
}));
