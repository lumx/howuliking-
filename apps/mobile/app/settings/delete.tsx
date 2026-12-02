import { type ComponentRef, useCallback, useRef, useState } from 'react';
import { Redirect, useNavigation, useRouter } from 'expo-router';
import { ActivityIndicator, Keyboard, Text, type TextInput } from 'react-native';
import { Dialog } from '@/components/dialog';
import { exitScreen } from '@/components/done-button';
import { GalleryBack } from '@/components/gallery-art';
import { Button, ErrorState, Header, Notice, ScrollScreen, VerificationCodeField } from '@/components/ui';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { CodeVerificationError, useSession } from '@/state';
import { useColors } from '@/theme';
import { useFocusedActionScope } from '@/use-focused-action-scope';

export default function DeleteAccount() {
  const router = useRouter();
  const navigation = useNavigation();
  const session = useSession();
  const styles = useSettingsStyles();
  const colors = useColors();
  const { busy, error, setError, perform } = useSettingsAction();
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
    if (code.length !== 6) {
      setCodeError('Enter the 6-digit code.');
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
      <GalleryBack onPress={back} disabled={busy} />
      <Header banner="deletion" title="Delete account" />
      {session.loading ? <ActivityIndicator color={colors.action} accessibilityLabel="Loading your account" />
        : session.sessionError ? <ErrorState message="Couldn’t load your account. Check your connection and try again."
          action={{ label: 'Try again', onPress: () => { void session.reloadProfile(); } }} />
        : <>
          <Text style={styles.detail}>Deleting your account removes your profile, rounds, and ballots.</Text>
          <Button label="Keep account" variant="secondary" disabled={busy} onPress={back} />
          {deletionStarted ? (
            <>
              <Text style={styles.detail}>Enter the verification code sent to {session.email}.</Text>
              <VerificationCodeField ref={codeRef} autoFocus error={codeError} value={code}
                onChangeText={(value) => { setCode(value); setCodeError(''); setError(undefined); }} editable={!busy && !codeAccepted} />
              <Notice message={error ?? ''} />
              <Button label={busy ? 'Working…' : codeAccepted ? 'Retry deletion' : 'Delete account'} variant="danger"
                onPress={confirmDeletion} disabled={busy} />
            </>
          ) : <Notice message={error ?? ''} />}
          <Button label={deletionStarted ? 'Resend code' : 'Email me a code'} variant={deletionStarted ? 'ghost' : 'primary'}
            disabled={busy || codeAccepted} onPress={() => { void perform(async () => {
              await session.requestDeletionCode();
              setCode('');
              setCodeError('');
              setDeletionStarted(true);
            }); }} />
        </>}
      {confirmation && <Dialog title="Delete your account?" message="Your profile, rounds, and ballots will be removed."
        onClose={() => setConfirmation(undefined)}>
        <Button label="Delete account" variant="danger" onPress={() => {
          setConfirmation(undefined);
          if (confirmation.current()) deleteAccount();
        }} />
      </Dialog>}
    </ScrollScreen>
  );
}
