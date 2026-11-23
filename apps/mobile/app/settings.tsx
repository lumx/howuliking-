import { useEffect, useMemo, useState } from 'react';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Alert, FlatList, Linking, Text } from 'react-native';
import { PeopleApi } from '@howuliking/api-client';
import { apiBaseUrl, createApiConfiguration, termsVersion } from '@/api';
import { describeApiError } from '@/api-errors';
import { TermsConsent } from '@/components/terms-consent';
import { Button, Card, Header, Notice, Screen, ScrollScreen, TextField, VerificationCodeField } from '@/components/ui';
import { crashReportingAvailable, crashReportSmokeTest, crashSmokeAvailable,
  restoreCrashReporting, setCrashReporting } from '@/crash-reporting';
import { productNotice, useProductAnalytics } from '@/product-analytics';
import { useDiagnosticSettings } from '@/diagnostics-settings';
import { PageControls, useDirectory } from '@/use-directory';
import { ActionRow } from '@/components/action-row';
import { AuthError, CodeVerificationError, useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

type Page = 'settings' | 'blocked' | 'email' | 'delete' | 'diagnostics';
type EmailStep = 'address' | 'currentCode' | 'newCode';

export default function Settings() {
  const router = useRouter();
  const styles = useStyles();
  const session = useSession();
  const analytics = useProductAnalytics();
  const diagnostics = useDiagnosticSettings();
  const [crashEnabled, setCrashEnabled] = useState<boolean>();
  const { delete: deleteOnOpen, diagnostics: diagnosticsOnOpen } =
    useLocalSearchParams<{ delete?: string; diagnostics?: string }>();
  const [page, setPage] = useState<Page>(deleteOnOpen === '1' ? 'delete'
    : diagnosticsOnOpen === '1' ? 'diagnostics' : 'settings');
  const [showTerms, setShowTerms] = useState(false);
  const [search, setSearch] = useState('');
  const blocks = useDirectory('blocks', search, page === 'blocked');
  const [nextEmail, setNextEmail] = useState('');
  const [emailStep, setEmailStep] = useState<EmailStep>('address');
  const [code, setCode] = useState('');
  const [deletionStarted, setDeletionStarted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState('');
  const [unblockError, setUnblockError] = useState<{ id: string; message: string }>();
  const people = useMemo(() => new PeopleApi(createApiConfiguration({ sessionId: session.sessionId })), [session.sessionId]);
  const appDiagnosticsAvailable = !session.demoMode && Boolean(session.sessionId);

  useEffect(() => {
    if (page !== 'diagnostics' || !crashReportingAvailable) return;
    let current = true;
    void restoreCrashReporting().then((enabled) => {
      if (current) setCrashEnabled(enabled);
    }).catch(() => {
      if (current) setError('Couldn’t load crash report settings. Reopen this screen to try again.');
    });
    return () => { current = false; };
  }, [page]);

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
    if (next === 'blocked') setSearch('');
  }

  function resendVerification(address: string) {
    return perform(async () => {
      await session.resendEmailVerification(address);
      open('email');
      setNextEmail(address);
      setEmailStep('newCode');
    });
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

  const title = { settings: 'Settings and privacy', blocked: 'Blocked accounts', email: 'Change email', delete: 'Delete account', diagnostics: 'Diagnostic sharing' }[page];
  const codeInput = <VerificationCodeField value={code} onChangeText={(value) => { setCode(value); setError(undefined); }} editable={!busy} />;

  if (page === 'blocked') return <Screen>
    <Header title="Blocked accounts" right={<Button label="Back" variant="ghost" onPress={() => open('settings')} />} />
    <TextField label="Search blocked accounts" value={search} onChangeText={setSearch} maxLength={120} />
    <FlatList data={blocks.items} keyExtractor={person => person.id} onEndReached={blocks.more}
      ListFooterComponent={<PageControls page={blocks} />}
      ListEmptyComponent={!blocks.loading && !blocks.error ? <Text style={styles.detail}>No blocked accounts found.</Text> : undefined}
      renderItem={({ item: person }) => (
            <Card key={person.id}>
              <Text style={styles.name}>{person.displayName}</Text>
              <Text style={styles.detail}>@{person.username}</Text>
              {unblockError?.id === person.id ? <Notice message={unblockError.message} /> : null}
              <Button label="Unblock" accessibilityLabel={`Unblock ${person.displayName}`} variant="secondary" disabled={busy} onPress={() => {
                setUnblockError(undefined);
                void perform(async () => {
                  await people.unblockPerson({ id: person.id });
                  blocks.remove(person.id);
                }, (message) => { if (message) setUnblockError({ id: person.id, message }); });
              }} />
            </Card>
      )} />
  </Screen>;

  return (
    <ScrollScreen keyboard>
      <Header title={title} right={
        <Button label={page === 'settings' ? 'Done' : 'Back'} variant="ghost" disabled={busy}
          onPress={() => {
            if (page === 'settings') router.dismissTo('/(tabs)/profile');
            else if (diagnosticsOnOpen === '1') {
              if (router.canGoBack()) router.back();
              else router.replace('/(auth)/sign-in');
            } else open('settings');
          }} />
      } />
      {page === 'settings' ? (
        <>
          {session.email ? <Text selectable accessibilityLabel={`Signed in as ${session.email}`} style={styles.detail}>{session.email}</Text> : null}
          <Notice message={notice} tone="success" />
          <ActionRow label="Edit profile" onPress={() => router.push('/edit-profile')} />
          {session.email && session.needsEmailVerification ?
            <ActionRow label="Verify current email" onPress={() => resendVerification(session.email!)} /> : null}
          {session.email ? <ActionRow label="Change email" onPress={() => open('email')} /> : null}
          <ActionRow label="Notification settings" onPress={() => router.push('/notifications')} />
          <ActionRow label="Blocked accounts" onPress={() => open('blocked')} />
          <ActionRow label="Help and support"
            onPress={() => { void perform(() => Linking.openURL(`${apiBaseUrl}/support`)); }} />
          {(analytics.choice?.available || analytics.choice?.enabled || analytics.pending) && <Card>
            <Text style={styles.name}>Product analytics</Text>
            <Text style={styles.detail}>{productNotice}</Text>
            <Text style={styles.detail}>{analytics.pending ? 'Waiting to confirm withdrawal.' : analytics.choice?.enabled ? 'On for this account.' : 'Off for this account.'}</Text>
            {analytics.pending ? <Button label="Retry withdrawal" onPress={analytics.refresh} /> :
              <Button label={analytics.choice?.enabled ? 'Turn off and erase analytics' : 'Allow analytics'}
                disabled={analytics.busy} onPress={() => analytics.decide(!analytics.choice?.enabled)} />}
          </Card>}
          {analytics.error && <Notice message={analytics.error} action={{ label: 'Retry', onPress: analytics.refresh }} />}
          {appDiagnosticsAvailable || crashReportingAvailable
            ? <ActionRow label="Diagnostic sharing" onPress={() => open('diagnostics')} /> : null}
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
      {page === 'diagnostics' ? (
        <>
          {appDiagnosticsAvailable ? <Card>
            <Text style={styles.name}>App diagnostics</Text>
            <Text style={styles.detail}>Share technical details about session, API, and photo transfer failures.
              Reports include timing, status codes, and identifiers that help us find the failure. We keep reports for up to 14 days.</Text>
            <Button label={diagnostics.enabled ? 'Turn off app diagnostics' : 'Share app diagnostics'}
              disabled={busy || !diagnostics.ready} variant={diagnostics.enabled ? 'secondary' : 'primary'}
              onPress={() => { void perform(() => diagnostics.setEnabled(!diagnostics.enabled)); }} />
          </Card> : null}
          {crashReportingAvailable ? (
            <Card>
              <Text style={styles.name}>Crash reports</Text>
              <Text style={styles.detail}>Automatically share the app stack, build, and operating system if the app crashes.
                A report can be sent when you reopen the app. We keep reports for up to 14 days.</Text>
              <Button label={crashEnabled ? 'Turn off crash reports' : 'Share crash reports'}
                disabled={busy || crashEnabled === undefined} variant={crashEnabled ? 'secondary' : 'primary'}
                onPress={() => { void perform(async () => {
                  await setCrashReporting(!crashEnabled);
                  setCrashEnabled(!crashEnabled);
                }); }} />
              {crashSmokeAvailable && crashEnabled ? <>
                <Button label="Trigger test JavaScript crash" variant="danger" onPress={() => crashReportSmokeTest(false)} />
                <Button label="Trigger test native crash" variant="danger" onPress={() => crashReportSmokeTest(true)} />
              </> : null}
            </Card>
          ) : null}
          <Notice message={error ?? ''} />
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
          {emailStep === 'newCode' ? <Button label="Send another code" variant="secondary"
            disabled={busy} onPress={() => resendVerification(nextEmail)} /> : null}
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
