import { useMemo, useState } from 'react';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Alert, Linking, Text } from 'react-native';
import { PeopleApi, type Person } from '@howuliking/api-client';
import { apiBaseUrl, createApiConfiguration, termsVersion } from '@/api';
import { describeApiError } from '@/api-errors';
import { TermsConsent } from '@/components/terms-consent';
import { Button, Card, ErrorState, Header, Notice, ScrollScreen, TextField, VerificationCodeField } from '@/components/ui';
import { ActionRow } from '@/components/action-row';
import { AuthError, CodeVerificationError, useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

type Page = 'settings' | 'blocked' | 'email' | 'delete';
type EmailStep = 'address' | 'currentCode' | 'newCode';

export default function Settings() {
  const router = useRouter();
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
  const [notice, setNotice] = useState('');
  const [unblockError, setUnblockError] = useState<{ id: string; message: string }>();
  const people = useMemo(() => new PeopleApi(createApiConfiguration({ sessionId: session.sessionId })), [session.sessionId]);

  async function perform(action: () => Promise<void>, onError: (message: string) => void = setError) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (cause) {
      const fallback = 'Couldn’t complete that action. Try again.';
      const message = cause instanceof AuthError || cause instanceof CodeVerificationError || (cause instanceof Error && cause.constructor === Error)
        ? cause.message : (await describeApiError(cause, fallback)).message;
      onError(message);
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
    setUnblockError(undefined);
    setNotice('');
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
        setNotice('Email changed.');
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
  const codeInput = <VerificationCodeField value={code} onChangeText={(value) => { setCode(value); setError(undefined); }} editable={!busy} />;

  return (
    <ScrollScreen keyboard>
      <Header title={title} right={
        <Button label={page === 'settings' ? 'Done' : 'Back'} variant="ghost" disabled={busy}
          onPress={() => page === 'settings' ? router.dismissTo('/(tabs)/profile') : open('settings')} />
      } />
      {page === 'settings' ? (
        <>
          {session.email ? <Text selectable accessibilityLabel={`Signed in as ${session.email}`} style={styles.detail}>{session.email}</Text> : null}
          <Notice message={notice} tone="success" />
          <ActionRow label="Edit profile" onPress={() => router.push('/edit-profile')} />
          {session.email ? <ActionRow label="Change email" onPress={() => open('email')} /> : null}
          <ActionRow label="Notification settings" onPress={() => router.push('/notifications')} />
          <ActionRow label="Blocked accounts" onPress={() => open('blocked')} />
          <ActionRow label="Help and support"
            onPress={() => { void perform(() => Linking.openURL(`${apiBaseUrl}/support`)); }} />
          <ActionRow label="Privacy"
            onPress={() => { void perform(() => Linking.openURL(`${apiBaseUrl}/privacy`)); }} />
          <ActionRow label="Terms of Use" onPress={() => {
            if (session.demoMode || session.user?.acceptedTermsVersion === termsVersion) {
              void perform(() => Linking.openURL(`${apiBaseUrl}/terms`));
            } else {
              setShowTerms(true);
            }
          }} />
          {showTerms ? <TermsConsent onClose={() => setShowTerms(false)} /> : null}
          <Notice message={error ?? ''} />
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
              {unblockError?.id === person.id ? <Notice message={unblockError.message} /> : null}
              <Button label="Unblock" accessibilityLabel={`Unblock ${person.displayName}`} variant="secondary" disabled={busy} onPress={() => {
                setUnblockError(undefined);
                void perform(async () => {
                  await people.unblockPerson({ id: person.id });
                  setBlocked((current) => current.filter((item) => item.id !== person.id));
                }, (message) => { if (message) setUnblockError({ id: person.id, message }); });
              }} />
            </Card>
          ))}
          {error ? <ErrorState message={error} action={{ label: 'Refresh blocked accounts', onPress: loadBlocked }} /> : null}
        </>
      ) : null}
      {page === 'email' ? (
        <>
          {emailStep === 'address' ? (
            <TextField label="New email address" value={nextEmail} onChangeText={(value) => { setNextEmail(value); setError(undefined); }}
              autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" />
          ) : (
            <>
              <Text style={styles.detail}>Enter the code from {emailStep === 'currentCode' ? session.email : nextEmail}.</Text>
              {codeInput}
            </>
          )}
          <Notice message={error ?? ''} />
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
              <Notice message={error ?? ''} />
              <Button label="Delete account" variant="danger" onPress={deleteAccount} disabled={busy || code.length !== 6} />
            </>
          ) : null}
          {!deletionStarted ? <Notice message={error ?? ''} /> : null}
          <Button label={deletionStarted ? 'Resend code' : 'Email me a code'} variant={deletionStarted ? 'ghost' : 'primary'}
            disabled={busy} onPress={() => { void perform(async () => {
              await session.requestDeletionCode();
              setCode('');
              setDeletionStarted(true);
            }); }} />
        </>
      ) : null}
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  name: { ...typography.item, color: colors.ink },
  detail: { ...typography.body, color: colors.muted, marginBottom: spacing.md },
}));
