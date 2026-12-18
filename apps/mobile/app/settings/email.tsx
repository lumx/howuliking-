import { type ComponentRef, useRef, useState } from 'react';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { Text, TextInput } from 'react-native';
import { verifyEmailForDownload } from '@/auth-return';
import { AccountScreen } from '@/features/account/account-screen';
import { exitScreen } from '@/features/navigation/done-button';
import {
  ActionFooter, Button, Notice, ScreenHeader, ScrollScreen, StepList, TextField, VerificationCodeField,
} from '@/design-system/ui';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { CodeVerificationError, useSession } from '@/state';

type EmailStep = 'address' | 'currentCode' | 'newCode';

export default function EmailSettings() {
  const { verify, sent, fromDownload } = useLocalSearchParams<{ verify?: string; sent?: string; fromDownload?: string }>();
  const verifyCurrent = verify === '1';
  const returnToDownload = verifyCurrent && fromDownload === '1';
  const title = verifyCurrent ? 'Verify current email' : 'Change email';
  const destination = returnToDownload ? verifyEmailForDownload : verifyCurrent ? '/settings/email?verify=1' : '/settings/email';
  return (
    <AccountScreen banner="email" destination={destination} title={title} signInMessage="Sign in to manage your email address."
      exitLabel="Back" exitFallback={returnToDownload ? '/data-download' : '/settings'}>
      <EmailForm key={destination} verifyCurrent={verifyCurrent} codeSent={sent === '1'} returnToDownload={returnToDownload} />
    </AccountScreen>
  );
}

function EmailForm({ verifyCurrent, codeSent, returnToDownload }: { verifyCurrent: boolean; codeSent: boolean; returnToDownload: boolean }) {
  const router = useRouter();
  const navigation = useNavigation();
  const session = useSession();
  const styles = useSettingsStyles();
  const { busy, error, setError, perform } = useSettingsAction();
  const [nextEmail, setNextEmail] = useState('');
  const [previousEmail, setPreviousEmail] = useState<string>();
  const [step, setStep] = useState<EmailStep>(verifyCurrent ? 'newCode' : 'address');
  const fieldRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [fieldError, setFieldError] = useState('');
  const [code, setCode] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [needsCode, setNeedsCode] = useState(verifyCurrent && !codeSent);
  const [resent, setResent] = useState(false);
  const verificationAddress = verifyCurrent ? session.email : step === 'currentCode' ? previousEmail : nextEmail;
  const verificationHelp = needsCode ? `Request a verification code for ${verificationAddress}.`
    : `Enter the code sent to ${verificationAddress}.`;
  const screenTitle = verifyCurrent ? 'Verify current email' : 'Change email';
  const verificationSteps = [
    { id: 'currentCode', label: 'Verify current email' },
    { id: 'newCode', label: 'Verify new email' },
  ];

  const goBack = () => exitScreen(router, returnToDownload ? '/data-download' : '/settings');

  function showFieldError(message: string) {
    setFieldError(message);
    requestAnimationFrame(() => fieldRef.current?.focus());
  }

  function submit() {
    void perform(async () => {
      if (step === 'address') {
        const address = nextEmail.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.toLowerCase() === session.email?.toLowerCase()) {
          showFieldError('Enter a different, valid email address.');
          return;
        }
        await session.requestEmailChange(address);
        setPreviousEmail(session.email);
        setNextEmail(address);
        setFieldError('');
        setStep('currentCode');
        return;
      }
      if (needsCode || !verificationAddress) return;
      if (code.length !== 6) {
        showFieldError('Enter the 6-digit code.');
        return;
      }
      const result = await session.verifyEmailChange(verificationAddress, code, step === 'currentCode' ? 'current' : 'verification');
      if (result === 'invalid') {
        setAccepted(false);
        showFieldError('That code didn’t verify this address. Check it or request another code.');
        return;
      }
      if (step === 'currentCode') {
        setCode('');
        setAccepted(false);
        setNeedsCode(result === 'request-new-code');
        setResent(false);
        setFieldError('');
        setStep('newCode');
      } else if (result === 'request-new-code') {
        setAccepted(false);
        setNeedsCode(true);
      } else if (navigation.isFocused()) {
        if (returnToDownload) goBack();
        else router.dismissTo({ pathname: '/settings', params: { emailStatus: verifyCurrent ? 'verified' : 'changed' } });
      }
    }, (message, cause) => {
      setAccepted(cause instanceof CodeVerificationError && cause.codeVerified);
      if (cause instanceof CodeVerificationError && cause.invalidCode) showFieldError(message);
      else setError(message);
    });
  }

  function resend() {
    if (accepted || !verificationAddress) return;
    void perform(async () => {
      if (step === 'currentCode') await session.requestEmailChange(nextEmail);
      else await session.resendEmailVerification(verificationAddress);
      setCode('');
      setFieldError('');
      setNeedsCode(false);
      setResent(true);
    });
  }

  const alreadyVerified = verifyCurrent && session.email && !session.needsEmailVerification;
  return (
    <ScrollScreen keyboard accent="email">
      <ScreenHeader banner="email" title={screenTitle}
        subtitle={step === 'address' && !verifyCurrent && session.email ? 'You’ll need access to both inboxes.' : undefined}
        back={{ disabled: busy, onPress: goBack }} />
      {alreadyVerified ? <Notice message="Your email is verified." tone="success" persistent
        action={returnToDownload ? { label: 'Back to downloads', onPress: goBack } : undefined} />
        : !session.email ? <Notice persistent tone="info" message="There’s no email address available for this account."
          action={{ label: returnToDownload ? 'Back to downloads' : 'Back to Settings', onPress: goBack }} />
        : <>
          {step === 'address' ? (
            <TextField ref={fieldRef} error={fieldError} label="New email address" value={nextEmail}
              onChangeText={value => { setNextEmail(value); setError(undefined); setFieldError(''); }}
              autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" editable={!busy} />
          ) : (
            <>
              {verifyCurrent ? <Text style={styles.detail}>{verificationHelp}</Text>
                : <StepList steps={verificationSteps} current={step} description={verificationHelp} />}
              {!needsCode ? <VerificationCodeField key={step} ref={fieldRef} autoFocus error={fieldError}
                label={verifyCurrent || step === 'currentCode' ? 'Code for current email' : 'Code for new email'}
                value={code} onChangeText={value => { setCode(value); setError(undefined); setFieldError(''); }}
                editable={!busy && !accepted} /> : null}
            </>
          )}
          <ActionFooter>
            {error ? <Notice message={error} /> : <Notice message={resent ? 'A new code is on its way.' : ''} tone="success" />}
            {!needsCode ? (
              <Button label={busy ? 'Working…' : step === 'address' ? 'Send verification codes' : accepted ? 'Continue verification' : 'Verify email'}
                onPress={submit} disabled={busy || (step !== 'address' && !verificationAddress)} />
            ) : null}
            {step !== 'address' && verificationAddress && !accepted ? (
              <Button label={needsCode ? 'Send a code' : 'Resend code'} variant={needsCode ? 'primary' : 'secondary'}
                disabled={busy} onPress={resend} />
            ) : null}
          </ActionFooter>
        </>}
    </ScrollScreen>
  );
}
