import { useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { ActivityIndicator, Alert, Text } from 'react-native';
import { DoneButton } from '@/components/done-button';
import { Button, ErrorState, Header, Notice, ScrollScreen, VerificationCodeField } from '@/components/ui';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { useSession } from '@/state';
import { useColors } from '@/theme';

export default function DeleteAccount() {
  const router = useRouter();
  const session = useSession();
  const styles = useSettingsStyles();
  const colors = useColors();
  const { busy, error, setError, perform } = useSettingsAction();
  const [code, setCode] = useState('');
  const [deletionStarted, setDeletionStarted] = useState(false);

  if (!session.user && !session.loading && !session.sessionError && !busy) return <Redirect href="/(auth)/sign-in" />;

  function confirmDeletion() {
    Alert.alert('Delete your account?', 'Your profile, rounds, and ballots will be removed.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete account', style: 'destructive', onPress: () => { void perform(async () => {
        await session.verifyAndDelete(code);
        router.replace('/(auth)/sign-in');
      }); } },
    ]);
  }

  return (
    <ScrollScreen keyboard>
      <Header title="Delete account" right={<DoneButton label="Back"
        fallback={session.user?.username ? '/settings' : '/(auth)/profile-setup'} />} />
      {session.loading ? <ActivityIndicator color={colors.action} accessibilityLabel="Loading your account" />
        : session.sessionError ? <ErrorState message="Couldn’t load your account. Check your connection and try again."
          action={{ label: 'Try again', onPress: () => { void session.reloadProfile(); } }} />
        : <>
          <Text style={styles.detail}>Deleting your account removes your profile, rounds, and ballots.</Text>
          {deletionStarted ? (
            <>
              <Text style={styles.detail}>Enter the verification code sent to {session.email}.</Text>
              <VerificationCodeField value={code} onChangeText={(value) => { setCode(value); setError(undefined); }} editable={!busy} />
              <Notice message={error ?? ''} />
              <Button label="Delete account" variant="danger" onPress={confirmDeletion} disabled={busy || code.length !== 6} />
            </>
          ) : <Notice message={error ?? ''} />}
          <Button label={deletionStarted ? 'Resend code' : 'Email me a code'} variant={deletionStarted ? 'ghost' : 'primary'}
            disabled={busy} onPress={() => { void perform(async () => {
              await session.requestDeletionCode();
              setCode('');
              setDeletionStarted(true);
            }); }} />
        </>}
    </ScrollScreen>
  );
}
