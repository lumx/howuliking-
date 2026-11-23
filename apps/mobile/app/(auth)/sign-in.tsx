import { useState } from 'react';
import Constants from 'expo-constants';
import { Redirect, useIsFocused, useRouter, useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import { Button, Notice, ScrollScreen, TextField } from '@/components/ui';
import { crashReportingAvailable } from '@/crash-reporting';
import { isAuthRateLimit, type AuthMode, useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';
import { testIds } from '@/test-ids';

export default function SignIn() {
  const router = useRouter();
  const styles = useStyles();
  const { redirect } = useLocalSearchParams<{ redirect?: string }>();
  const { codeRequestCoolingDown, requestCode, user } = useSession();
  const focused = useIsFocused();
  const [email, setEmail] = useState('');
  const registrationOpen = Constants.expoConfig?.extra?.registrationOpen === true;
  const [mode, setMode] = useState<AuthMode>('sign-in');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  async function continueWithEmail() {
    if (sending || codeRequestCoolingDown) return;
    const address = email.trim();
    if (!address.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    setError('');
    setSending(true);
    try {
      await requestCode(address, mode);
      router.push({ pathname: '/(auth)/verify', params: { email: address, mode, redirect } });
    } catch (cause) {
      setError(isAuthRateLimit(cause)
        ? 'Too many code requests. Try requesting a code again.'
        : 'Couldn’t send a code. Check your connection and try again.');
    } finally {
      setSending(false);
    }
  }

  if (focused && user?.username) {
    return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect } }} />;
  }

  return (
    <ScrollScreen keyboard contentStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>
        how u liking<Text style={styles.questionMark}>?</Text>
      </Text>
      <Text style={styles.intro}>Rate things and experiences with friends.</Text>
      <TextField testID={testIds.auth.email} label="Email address" value={email} onChangeText={(value) => { setEmail(value); setError(''); }} autoCapitalize="none"
        autoCorrect={false} autoComplete="email" keyboardType="email-address" placeholder="you@example.com"
        returnKeyType="done" onSubmitEditing={continueWithEmail} editable={!sending} />
      <Notice message={codeRequestCoolingDown ? 'Wait before requesting another code.' : error} />
      <Button testID={testIds.auth.requestCode} label={sending ? 'Sending…' : mode === 'sign-in' ? 'Email me a code' : 'Create account'}
        onPress={continueWithEmail} disabled={sending || codeRequestCoolingDown} />
      {registrationOpen ? <Button label={mode === 'sign-in' ? 'Create an account' : 'Sign in instead'} variant="secondary"
        onPress={() => { setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in'); setError(''); }} disabled={sending} /> : <Text style={styles.intro}>Sign in with your invited email address.</Text>}
      {crashReportingAvailable ? <Button label="Crash report settings" variant="ghost"
        onPress={() => router.push({ pathname: '/settings', params: { diagnostics: '1' } })} /> : null}
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { flexGrow: 1, justifyContent: 'center', paddingBottom: spacing.xl },
  title: { ...typography.title, color: colors.ink, fontWeight: '800', marginBottom: spacing.xs },
  questionMark: { color: colors.brandGold },
  intro: { ...typography.body, color: colors.muted, marginBottom: spacing.lg, maxWidth: 330 },
}));
