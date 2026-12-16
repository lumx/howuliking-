import { isReviewAddress } from '@/store-review';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import Constants from 'expo-constants';
import { Redirect, useIsFocused, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { AppState, Linking, Text, TextInput } from 'react-native';
import { ActionFooter, Button, ButtonRow, ErrorState, Header, Notice, ScrollScreen, TextField } from '@/design-system/ui';
import { AccountLoadingScreen } from '@/features/account/account-loading-screen';
import { GalleryBack, IdentityPoster } from '@/design-system/art';
import { exitScreen } from '@/features/navigation/done-button';
import { crashReportingAvailable } from '@/crash-reporting';
import { isAuthRateLimit, registrationAvailable, type AuthMode, useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/design-system/tokens';
import { apiBaseUrl } from '@/api';
import { testIds } from '@/test-ids';

export default function SignIn() {
  const router = useRouter();
  const navigation = useNavigation();
  const styles = useStyles();
  const { redirect } = useLocalSearchParams<{ redirect?: string }>();
  const { demoMode, codeRequestCoolingDown, loading, reloadProfile, requestCode, sessionError, signOut, user } = useSession();
  const focused = useIsFocused();
  const [email, setEmail] = useState('');
  const serverAdmission = Constants.expoConfig?.extra?.serverAdmission === true;
  const [admitted, setAdmitted] = useState(false);
  const registrationOpen = serverAdmission ? admitted : Constants.expoConfig?.extra?.registrationOpen === true;
  const [mode, setMode] = useState<AuthMode>('sign-in');
  const review = isReviewAddress(email);
  const [error, setError] = useState('');
  const [emailError, setEmailError] = useState('');
  const emailRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [sending, setSending] = useState(false);
  const sendingNow = useRef(false);

  useEffect(() => {
    if (!serverAdmission || !focused || user) return;
    let attempt = 0;
    async function refresh() {
      const current = ++attempt;
      const open = await registrationAvailable().catch(() => false);
      if (current === attempt) {
        setAdmitted(open);
        if (!open) setMode('sign-in');
      }
    }
    void refresh();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    return () => { attempt++; listener.remove(); };
  }, [focused, serverAdmission, user]);

  async function continueWithEmail() {
    if (sendingNow.current || codeRequestCoolingDown || !navigation.isFocused()) return;
    const address = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setEmailError('Enter a valid email address.');
      requestAnimationFrame(() => emailRef.current?.focus());
      return;
    }
    if (review && mode !== 'sign-in') {
      setEmailError('Select Sign in instead for a review account.');
      return;
    }
    setError('');
    sendingNow.current = true;
    setSending(true);
    try {
      await requestCode(address, mode);
      if (navigation.isFocused()) router.push({ pathname: '/(auth)/verify', params: { email: address, mode, redirect } });
    } catch (cause) {
      setError(isAuthRateLimit(cause)
        ? 'Too many code requests. Wait before requesting another.'
        : review ? 'Couldn’t start reviewer sign-in. Try again.' : 'Couldn’t send a code. Check your connection and try again.');
    } finally {
      sendingNow.current = false;
      setSending(false);
    }
  }

  if (loading) return <AccountLoadingScreen />;
  if (sessionError) return (
    <ScrollScreen accent="email">
      {redirect && <GalleryBack onPress={() => exitScreen(router)} />}
      <Header banner="email" title="Sign in" />
      <ErrorState message={sessionError}
        action={{ label: 'Try again', onPress: () => { void reloadProfile(); } }} />
      <Button label="Sign out" variant="ghost" onPress={() => {
        void signOut().catch(() => setError('Couldn’t clear your saved session. Try signing out again.'));
      }} />
      <Notice message={error} />
    </ScrollScreen>
  );
  if (focused && user) {
    return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect } }} />;
  }

  return (
    <ScrollScreen keyboard>
      {redirect && <GalleryBack onPress={() => exitScreen(router)} />}
      <IdentityPoster />
      <Header title={mode === 'sign-in' ? 'Sign in' : 'Create an account'}
        subtitle={demoMode ? "Use a sample email address. No email will be sent." : review ? "Continue with the password supplied for store review." : "We’ll email you a code to verify your address."} />
      {mode === 'sign-up' && <Text style={styles.intro}>You must be 18 or older to create an account.</Text>}
      <ButtonRow>
        <Button label="Privacy notice" variant="ghost" onPress={() => {
          void Linking.openURL(apiBaseUrl + '/privacy').catch(() => setError('Couldn’t open the privacy notice. Visit ' + apiBaseUrl + '/privacy.'));
        }} />
        {mode === 'sign-up' && <Button label="Terms of Use" variant="ghost" onPress={() => {
          void Linking.openURL(apiBaseUrl + '/terms').catch(() => setError('Couldn’t open the Terms of Use. Visit ' + apiBaseUrl + '/terms.'));
        }} />}
      </ButtonRow>
      <TextField ref={emailRef} error={emailError} testID={testIds.auth.email} label="Email address" value={email} onChangeText={(value) => { setEmail(value); setError(''); setEmailError(''); }} autoCapitalize="none"
        autoCorrect={false} autoComplete="email" keyboardType="email-address" placeholder="you@example.com"
        returnKeyType="done" onSubmitEditing={continueWithEmail} editable={!sending} />
      <ActionFooter>
        <Notice message={codeRequestCoolingDown ? 'Wait before requesting another code.' : error} />
        <Button testID={testIds.auth.requestCode} label={demoMode || review ? 'Continue' : sending ? 'Sending…' : mode === 'sign-in' ? 'Email me a code' : 'Create account'}
          onPress={continueWithEmail} disabled={sending || codeRequestCoolingDown} />
        {registrationOpen ? <Button label={mode === 'sign-in' ? 'Create an account' : 'Sign in instead'} variant="secondary"
          onPress={() => { setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in'); setError(''); }} disabled={sending} /> : !demoMode && !review && <Text style={styles.intro}>Sign in with your invited email address.</Text>}
        {crashReportingAvailable ? <Button label="Crash report settings" variant="ghost"
          onPress={() => router.push('/settings/diagnostics')} /> : null}
      </ActionFooter>
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  intro: { ...typography.body, color: colors.muted, marginBottom: spacing.lg, maxWidth: 330 },
}));
