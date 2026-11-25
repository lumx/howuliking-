import { useState } from 'react';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { Text } from 'react-native';
import { AccountScreen } from '@/components/account-screen';
import { DoneButton } from '@/components/done-button';
import { Button, Header, Notice, ScrollScreen, TextField, VerificationCodeField } from '@/components/ui';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { useSession } from '@/state';

type EmailStep = 'address' | 'currentCode' | 'newCode';

export default function EmailSettings() {
  const { verify } = useLocalSearchParams<{ verify?: string }>();
  const verifyCurrent = verify === '1';
  const title = verifyCurrent ? 'Verify current email' : 'Change email';
  return (
    <AccountScreen destination="/settings/email" title={title} signInMessage="Sign in to manage your email address."
      exitLabel="Back" exitFallback="/settings">
      <EmailForm verifyCurrent={verifyCurrent} title={title} />
    </AccountScreen>
  );
}

function EmailForm({ verifyCurrent, title }: { verifyCurrent: boolean; title: string }) {
  const router = useRouter();
  const navigation = useNavigation();
  const session = useSession();
  const styles = useSettingsStyles();
  const { busy, error, setError, perform } = useSettingsAction();
  const [nextEmail, setNextEmail] = useState('');
  const [step, setStep] = useState<EmailStep>(verifyCurrent ? 'newCode' : 'address');
  const [code, setCode] = useState('');
  const verificationAddress = verifyCurrent || step === 'currentCode' ? session.email : nextEmail;

  function submit() {
    void perform(async () => {
      if (step === 'address') {
        const address = nextEmail.trim();
        if (!address.includes('@') || address.toLowerCase() === session.email?.toLowerCase()) {
          throw new Error('Enter a different email address.');
        }
        await session.requestEmailChange(address);
        setNextEmail(address);
        setStep('currentCode');
        return;
      }
      if (!verificationAddress) throw new Error('Reopen Settings to check your current email address.');
      if (!(await session.verifyEmailChange(verificationAddress, code))) {
        throw new Error('Couldn’t confirm this address. Check the code and try again.');
      }
      if (step === 'currentCode') {
        setCode('');
        setStep('newCode');
      } else if (navigation.isFocused()) {
        router.dismissTo({ pathname: '/settings', params: { emailStatus: verifyCurrent ? 'verified' : 'changed' } });
      }
    });
  }

  return (
    <ScrollScreen keyboard>
      <Header title={title} right={<DoneButton label="Back" fallback="/settings" />} />
      {step === 'address' ? (
        <TextField label="New email address" value={nextEmail} onChangeText={(value) => { setNextEmail(value); setError(undefined); }}
          autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" editable={!busy} />
      ) : (
        <>
          <Text style={styles.detail}>{verificationAddress ? `Enter the code from ${verificationAddress}.`
            : 'Reopen Settings to check your current email address.'}</Text>
          <VerificationCodeField value={code} onChangeText={(value) => { setCode(value); setError(undefined); }} editable={!busy} />
        </>
      )}
      <Notice message={error ?? ''} />
      <Button label={busy ? 'Working…' : step === 'address' ? 'Send verification codes' : 'Verify email'}
        onPress={submit} disabled={busy || (step !== 'address' && (!verificationAddress || code.length !== 6))} />
      {step === 'newCode' && verificationAddress ? (
        <Button label="Send another code" variant="secondary" disabled={busy} onPress={() => { void perform(async () => {
          await session.resendEmailVerification(verificationAddress);
          setCode('');
        }); }} />
      ) : null}
    </ScrollScreen>
  );
}
