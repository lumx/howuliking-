import { isReviewAddress, validReviewPassword } from '@/store-review';
import { type ComponentRef, useCallback, useRef, useState } from 'react';
import { Redirect, useNavigation, useRouter } from 'expo-router';
import { ActivityIndicator, Keyboard, Text, type TextInput } from 'react-native';
import {
  ActionFooter, Button, ButtonRow, Dialog, ErrorState, FormSection, Notice, ScreenHeader, ScrollScreen,
  VerificationCodeField,
} from '@/design-system/ui';
import { exitScreen } from '@/features/navigation/done-button';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { CodeVerificationError, useSession } from '@/state';
import { useColors } from '@/design-system/tokens';
import { useDataExport } from '@/use-data-export';
import { useFocusedActionScope } from '@/use-focused-action-scope';

export default function DeleteAccount() {
  const router = useRouter();
  const navigation = useNavigation();
  const session = useSession();
  const review = isReviewAddress(session.email);
  const styles = useSettingsStyles();
  const colors = useColors();
  const { busy, error, setError, perform } = useSettingsAction();
  const { status: dataExport } = useDataExport(session.demoMode ? undefined : session.sessionId);
  const [code, setCode] = useState('');
  const [deletionStarted, setDeletionStarted] = useState(false);
  const [codeAccepted, setCodeAccepted] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [confirmation, setConfirmation] = useState<{ current: () => boolean }>();
  const clearConfirmationOnExit = useCallback(() => () => setConfirmation(undefined), []);
  const { capture } = useFocusedActionScope(undefined, clearConfirmationOnExit);
  const codeRef = useRef<ComponentRef<typeof TextInput>>(null);
  const back = () => exitScreen(router, session.user?.username ? '/settings' : '/(auth)/profile-setup');

  if (!session.user && !session.loading && !session.sessionError && !busy) return <Redirect href="/(auth)/sign-in" />;

  function deleteAccount() {
    void perform(async () => {
      setCodeError('');
      await session.verifyAndDelete(code);
      if (navigation.isFocused()) router.replace('/(auth)/sign-in');
    }, (message, cause) => {
      setCodeAccepted(cause instanceof CodeVerificationError && cause.codeVerified);
      if (cause instanceof CodeVerificationError && cause.invalidCode) {
        setCodeError(message);
        requestAnimationFrame(() => codeRef.current?.focus());
      } else setError(message);
    });
  }

  function confirmDeletion() {
    if (busy) return;
    if (review ? !validReviewPassword(code) : code.length !== 6) {
      setCodeError(review ? 'Enter the 32-character reviewer password.' : 'Enter the 6-digit code.');
      codeRef.current?.focus();
      return;
    }
    if (codeAccepted) {
      deleteAccount();
      return;
    }
    const current = capture();
    if (current()) {
      Keyboard.dismiss();
      setConfirmation({ current });
    }
  }

  return (
    <ScrollScreen keyboard accent="deletion">
      <ScreenHeader banner="deletion" title="Delete account"
        back={{ disabled: busy, onPress: back }} />
      {session.loading ? <ActivityIndicator color={colors.action} accessibilityLabel="Loading your account" />
        : session.sessionError ? <ErrorState message="Couldn’t load your account. Check your connection and try again."
          action={{ label: 'Try again', onPress: () => { void session.reloadProfile(); } }} />
        : <>
          {!deletionStarted && <>
            {session.demoMode ? <Text style={styles.detail}>This removes the demo profile, photos, rounds and ballots from this device. You’ll confirm before anything is deleted.</Text>
              : <Text style={styles.detail}>Deleting your account removes your profile, rounds and ballots. You’ll verify your {review ? 'reviewer password' : 'email'} before you confirm deletion.</Text>}
            {dataExport?.state === 'READY' && <Text style={styles.detail}>
              Your download is ready. Use the link in your email to save it before deleting your account.
            </Text>}
            {dataExport?.state === 'PREPARING' && <Text style={styles.detail}>
              We’re preparing your download. Deleting your account will cancel it.
            </Text>}
            {!session.demoMode && !review && dataExport?.state !== 'UNAVAILABLE' &&
              <Button label="Download my data first" variant="ghost" disabled={busy} onPress={() => router.push('/data-download')} />}
          </>}
          {deletionStarted ? (
            <FormSection divided={false}>
              <Text style={styles.detail}>{session.demoMode ? 'Enter any six digits to continue in the demo. No email will be sent.' : review ? 'Re-enter your reviewer password.' : `Enter the verification code sent to ${session.email}.`}</Text>
              <VerificationCodeField reviewPassword={review} ref={codeRef} autoFocus error={codeError} value={code}
                onChangeText={(value) => { setCode(value); setCodeError(''); setError(undefined); }} editable={!busy && !codeAccepted} />
            </FormSection>
          ) : null}
          <ActionFooter>
            <Notice message={error ?? ''} />
            {deletionStarted && <Button label={busy ? 'Working…' : codeAccepted ? 'Retry deletion' : 'Delete account'} variant="danger"
              onPress={confirmDeletion} disabled={busy} />}
            <ButtonRow>
              {(!session.demoMode || !deletionStarted) && <Button label={session.demoMode ? 'Continue' : review ? (deletionStarted ? 'Restart verification' : 'Verify password') : deletionStarted ? 'Resend code' : 'Send deletion code'} variant={deletionStarted ? 'ghost' : 'primary'}
                disabled={busy || codeAccepted} onPress={() => { void perform(async () => {
                  await session.requestDeletionCode();
                  setCode('');
                  setCodeError('');
                  setDeletionStarted(true);
                }); }} />}
              <Button label="Keep account" variant="secondary" disabled={busy} onPress={back} />
            </ButtonRow>
          </ActionFooter>
        </>}
      {confirmation && <Dialog title="Delete your account?" message={'Your profile, rounds, and ballots will be removed.'
          + (dataExport?.state === 'READY' || dataExport?.state === 'PREPARING' ? ' Your data download will also be removed.' : '')}
        onClose={() => setConfirmation(undefined)}>
        <Button label="Delete account" variant="danger" onPress={() => {
          setConfirmation(undefined);
          if (confirmation.current()) deleteAccount();
        }} />
      </Dialog>}
    </ScrollScreen>
  );
}
