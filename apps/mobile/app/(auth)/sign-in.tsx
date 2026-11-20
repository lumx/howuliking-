import { useState } from 'react';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import { Button, ErrorText, ScrollScreen, TextField } from '@/components/ui';
import { isAuthRateLimit, type AuthMode, useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';
import { testIds } from '@/test-ids';

export default function SignIn() {
  const router = useRouter();
  const styles = useStyles();
  const { redirect } = useLocalSearchParams<{ redirect?: string }>();
  const { requestCode } = useSession();
  const [email, setEmail] = useState('');
  const [mode, setMode] = useState<AuthMode>('sign-in');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  async function continueWithEmail() {
    if (sending) return;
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
        ? 'Wait a moment before requesting another code.'
        : 'Couldn’t send a code. Check your connection and try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <ScrollScreen keyboard contentStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>{'how u\nliking?'}</Text>
      <Text style={styles.intro}>{mode === 'sign-in'
        ? 'Ask friends what they thought of a moment you shared.'
        : 'Create your account to start sharing moments with friends.'}</Text>
      <TextField testID={testIds.auth.email} label="Email address" value={email} onChangeText={setEmail} autoCapitalize="none"
        autoCorrect={false} autoComplete="email" keyboardType="email-address" placeholder="you@example.com"
        returnKeyType="done" onSubmitEditing={continueWithEmail} />
      <ErrorText>{error}</ErrorText>
      <Button testID={testIds.auth.requestCode} label={sending ? 'Sending…' : mode === 'sign-in' ? 'Email me a code' : 'Create account'} onPress={continueWithEmail} disabled={sending} />
      <Button label={mode === 'sign-in' ? 'Create an account' : 'Sign in instead'} variant="ghost"
        onPress={() => { setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in'); setError(''); }} disabled={sending} />
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { flexGrow: 1, justifyContent: 'center', paddingBottom: spacing.xl },
  title: { ...typography.title, fontSize: 52, lineHeight: 49, color: colors.ink, marginBottom: spacing.lg },
  intro: { ...typography.body, color: colors.muted, marginBottom: spacing.xl, maxWidth: 330 },
}));
