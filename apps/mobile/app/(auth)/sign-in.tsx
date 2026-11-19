import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import { Button, Screen, TextField } from '@/components/ui';
import { isAuthRateLimit, type AuthMode, useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

export default function SignIn() {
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
    <Screen>
      <KeyboardAvoidingView style={styles.keyboard} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text accessibilityRole="header" style={styles.title}>{'how u\nliking?'}</Text>
          <Text style={styles.intro}>{mode === 'sign-in'
            ? 'Ask friends what they thought of a moment you shared.'
            : 'Create your account to start sharing moments with friends.'}</Text>
          <TextField label="Email address" value={email} onChangeText={setEmail} autoCapitalize="none"
            autoCorrect={false} autoComplete="email" keyboardType="email-address" placeholder="you@example.com"
            returnKeyType="done" onSubmitEditing={continueWithEmail} />
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <Button label={sending ? 'Sending…' : mode === 'sign-in' ? 'Email me a code' : 'Create account'} onPress={continueWithEmail} disabled={sending} />
          <Button label={mode === 'sign-in' ? 'Create an account' : 'Sign in instead'} variant="ghost"
            onPress={() => { setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in'); setError(''); }} disabled={sending} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const useStyles = themedStyles((colors) => ({
  keyboard: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', paddingBottom: spacing.xl },
  title: { ...typography.title, fontSize: 52, lineHeight: 49, color: colors.ink, marginBottom: spacing.lg },
  intro: { ...typography.body, color: colors.muted, marginBottom: spacing.xl, maxWidth: 330 },
  error: { ...typography.caption, color: colors.danger, marginBottom: spacing.sm },
}));
