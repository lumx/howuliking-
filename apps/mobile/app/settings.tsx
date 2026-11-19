import { useMemo, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert, KeyboardAvoidingView, Linking, Platform, ScrollView, Text, StyleSheet } from 'react-native';
import { PeopleApi, ResponseError, type Person } from '@howuliking/api-client';
import { apiBaseUrl, createApiConfiguration, termsVersion } from '@/api';
import { TermsConsent } from '@/components/terms-consent';
import { Button, Card, Header, Screen, TextField } from '@/components/ui';
import { useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

type Page = 'settings' | 'blocked' | 'email' | 'delete';
type EmailStep = 'address' | 'currentCode' | 'newCode';

export default function Settings() {
  const styles = useStyles();
  const session = useSession();
  const { delete: deleteOnOpen } = useLocalSearchParams<{ delete?: string }>();
  const [page, setPage] = useState<Page>(deleteOnOpen === '1' ? 'delete' : 'settings');
  const [showTerms, setShowTerms] = useState(false);
  const [blocked, setBlocked] = useState<Person[]>([]);
  const [nextEmail, setNextEmail] = useState('');
  const [emailStep, setEmailStep] = useState<EmailStep>('address');
  const [code, setCode] = useState('');
  const [deletionStarted, setDeletionStarted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const people = useMemo(() => new PeopleApi(createApiConfiguration({ sessionId: session.sessionId })), [session.sessionId]);

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (cause) {
      if (cause instanceof ResponseError) {
        const problem = await cause.response.json().catch(() => ({})) as { detail?: string };
        setError(problem.detail ?? 'Couldn’t complete that action. Try again.');
      } else {
        setError(cause instanceof Error ? cause.message : 'Couldn’t complete that action. Try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  function open(next: Page) {
    if (next === 'settings' && deleteOnOpen === '1' && !session.user?.username) {
      router.back();
      return;
    }
    setError(undefined);
    setCode('');
    setPage(next);
    if (next === 'email') {
      setNextEmail('');
      setEmailStep('address');
    }
    if (next === 'delete') setDeletionStarted(false);
    if (next === 'blocked' && session.sessionId) void loadBlocked();
  }

  function loadBlocked() {
    return perform(async () => setBlocked(await people.listBlocks()));
  }

  function changeEmail() {
    return perform(async () => {
      if (emailStep === 'address') {
        const address = nextEmail.trim();
        if (!address.includes('@') || address.toLowerCase() === session.email?.toLowerCase()) {
          throw new Error('Enter a different email address.');
        }
        await session.requestEmailChange(address);
        setNextEmail(address);
        setEmailStep('currentCode');
        return;
      }
      if (emailStep === 'currentCode' && session.email) {
        await session.verifyEmailChange(session.email, code);
        setCode('');
        setEmailStep('newCode');
        return;
      }
      if (await session.verifyEmailChange(nextEmail, code)) {
        open('settings');
        Alert.alert('Email changed');
      } else {
        throw new Error('Couldn’t confirm your new address. Check the code and try again.');
      }
    });
  }

  function deleteAccount() {
    Alert.alert('Delete your account?', 'Your profile, rounds, and ballots will be removed.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete account', style: 'destructive', onPress: () => { void perform(async () => {
        await session.verifyAndDelete(code);
        router.replace('/(auth)/sign-in');
      }); } },
    ]);
  }

  const title = { settings: 'Settings and privacy', blocked: 'Blocked accounts', email: 'Change email', delete: 'Delete account' }[page];
  const codeInput = <TextField label="Verification code" value={code} autoComplete="one-time-code"
    maxLength={6} keyboardType="number-pad" onChangeText={(value) => setCode(value.replace(/\D/g, ''))} />;

  return (
    <Screen>
      <KeyboardAvoidingView style={styles.keyboard} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Header title={title} />
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          {page === 'settings' ? (
            <>
              {session.email ? <Text selectable style={styles.detail}>{session.email}</Text> : null}
              <Button label="Edit profile" variant="secondary" onPress={() => router.push('/edit-profile')} />
              {session.email ? <Button label="Change email" variant="secondary" onPress={() => open('email')} /> : null}
              <Button label="Notifications" variant="secondary" onPress={() => router.push('/notifications')} />
              <Button label="Blocked accounts" variant="secondary" onPress={() => open('blocked')} />
              <Button label="Help and support" variant="secondary"
                onPress={() => { void perform(() => Linking.openURL(`${apiBaseUrl}/support`)); }} />
              <Button label="Privacy" variant="ghost"
                onPress={() => { void perform(() => Linking.openURL(`${apiBaseUrl}/privacy`)); }} />
              <Button label="Terms of Use" variant="ghost" onPress={() => {
                if (session.demoMode || session.user?.acceptedTermsVersion === termsVersion) {
                  void perform(() => Linking.openURL(`${apiBaseUrl}/terms`));
                } else {
                  setShowTerms(true);
                }
              }} />
              {showTerms ? <TermsConsent onClose={() => setShowTerms(false)} /> : null}
              <Button label="Sign out" variant="ghost" disabled={busy} onPress={() => { void perform(async () => {
                await session.signOut();
                router.replace('/(auth)/sign-in');
              }); }} />
              <Button label="Delete account" variant="danger" onPress={() => open('delete')} />
            </>
          ) : null}
          {page === 'blocked' ? (
            <>
              {blocked.length === 0 && !busy && !error ? <Text style={styles.detail}>No blocked accounts.</Text> : null}
              {blocked.map((person) => (
                <Card key={person.id}>
                  <Text style={styles.name}>{person.displayName}</Text>
                  <Text style={styles.detail}>@{person.username}</Text>
                  <Button label="Unblock" variant="secondary" disabled={busy} onPress={() => { void perform(async () => {
                    await people.unblockPerson({ id: person.id });
                    setBlocked((current) => current.filter((item) => item.id !== person.id));
                  }); }} />
                </Card>
              ))}
              {error ? <Button label="Refresh blocked accounts" variant="secondary" onPress={loadBlocked} disabled={busy} /> : null}
            </>
          ) : null}
          {page === 'email' ? (
            <>
              {emailStep === 'address' ? (
                <TextField label="New email address" value={nextEmail} onChangeText={setNextEmail}
                  autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" />
              ) : (
                <>
                  <Text style={styles.detail}>Enter the code from {emailStep === 'currentCode' ? session.email : nextEmail}.</Text>
                  {codeInput}
                </>
              )}
              <Button label={busy ? 'Working…' : emailStep === 'address' ? 'Send verification codes' : 'Verify email'}
                onPress={changeEmail} disabled={busy || (emailStep !== 'address' && code.length !== 6)} />
            </>
          ) : null}
          {page === 'delete' ? (
            <>
              <Text style={styles.detail}>Deleting your account removes your profile, rounds, and ballots.</Text>
              {deletionStarted ? (
                <>
                  <Text style={styles.detail}>Enter the verification code sent to {session.email}.</Text>
                  {codeInput}
                  <Button label="Delete account" variant="danger" onPress={deleteAccount} disabled={busy || code.length !== 6} />
                </>
              ) : null}
              <Button label={deletionStarted ? 'Resend code' : 'Email me a code'} variant={deletionStarted ? 'ghost' : 'primary'}
                disabled={busy} onPress={() => { void perform(async () => {
                  await session.requestDeletionCode();
                  setCode('');
                  setDeletionStarted(true);
                }); }} />
            </>
          ) : null}
          <Button label={page === 'settings' ? 'Done' : 'Back to settings'} variant="ghost" disabled={busy}
            onPress={() => page === 'settings' ? router.dismissTo('/(tabs)/profile') : open('settings')} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const useStyles = themedStyles((colors) => ({
  keyboard: { flex: 1 },
  content: { paddingBottom: spacing.xl },
  name: { ...typography.heading, color: colors.ink },
  detail: { ...typography.body, color: colors.muted, marginBottom: spacing.md },
  error: { ...typography.caption, color: colors.danger, marginBottom: spacing.md },
}));
