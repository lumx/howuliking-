import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Text, type TextInput } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { api, apiBaseUrl, isApiSessionCurrent } from '@/api';
import { dataExportLink } from '@/auth-return';
import { ResponseError } from '@howuliking/api-client';
import { Button, ErrorState, Notice, ScreenHeader, ScrollScreen, VerificationCodeField } from '@/components/ui';
import { withDataExportFile } from '@/data-export-cache';
import { exitScreen } from '@/components/done-button';
import { CodeVerificationError, useSession } from '@/state';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { useDataExport } from '@/use-data-export';
import { useColors } from '@/theme';

const expiryDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export default function DataDownload() {
  const session = useSession();
  const router = useRouter();
  const { request, '#': fragment } = useLocalSearchParams<{ request?: string; '#'?: string }>();
  const { requestId, token, redirect } = dataExportLink(request, fragment);
  const back = () => exitScreen(router, session.user?.username ? '/settings' : '/(auth)/sign-in');

  if (session.sessionError) return (
    <ScrollScreen>
      <ScreenHeader title="Download my data" back={{ onPress: back }} />
      <ErrorState message="Couldn’t load your account. Check your connection and try again."
        action={{ label: 'Try again', onPress: () => { void session.reloadProfile(); } }} />
    </ScrollScreen>
  );
  if (session.loading) return <ScrollScreen><ScreenHeader title="Download my data" back={{ onPress: back }} /><ActivityIndicator /></ScrollScreen>;
  if (!session.user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect } }} />;
  if (!session.user.username) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect } }} />;
  return <ExportScreen key={session.sessionId ?? session.user.id} requestId={requestId} token={token} onBack={back} />;
}

function ExportScreen({ requestId, token, onBack }: { requestId?: string; token?: string; onBack: () => void }) {
  const router = useRouter();
  const session = useSession();
  const { sessionId } = session;
  const { status, failed, refresh, setStatus } = useDataExport(session.demoMode ? undefined : sessionId);
  const { busy, error, setError, perform } = useSettingsAction();
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
  const [verified, setVerified] = useState(false);
  const [codeError, setCodeError] = useState('');
  const codeRef = useRef<ComponentRef<typeof TextInput>>(null);
  const transfer = useRef<AbortController | undefined>(undefined);
  const styles = useSettingsStyles();
  const colors = useColors();
  const state = session.demoMode ? 'UNAVAILABLE' : status?.state;
  const oldLink = !!(requestId && status && requestId !== status.id && state !== 'UNAVAILABLE');

  function contactSupport() {
    void perform(() => Linking.openURL(`${apiBaseUrl}/privacy`));
  }

  useEffect(() => () => transfer.current?.abort(), []);

  function sendCode() {
    void perform(async () => {
      await session.requestExportCode();
      setCode('');
      setCodeError('');
      setVerified(false);
      setCodeSent(true);
    });
  }

  function submit() {
    void perform(async () => {
      setCodeError('');
      setStatus(await session.verifyAndRequestExport(code));
      setCodeSent(false);
      setCode('');
      setVerified(false);
    }, (message, cause) => {
      if (cause instanceof CodeVerificationError && cause.invalidCode) {
        setCodeError(message);
        requestAnimationFrame(() => codeRef.current?.focus());
      } else {
        if (cause instanceof ResponseError && cause.response.status === 429) {
          setCodeSent(false);
          setCode('');
          void refresh();
        }
        setVerified(cause instanceof CodeVerificationError && cause.codeVerified);
        setError(message);
      }
    });
  }

  function download() {
    if (!sessionId || !status?.id || !token || status.id !== requestId) return;
    const id = status.id;
    void perform(async () => {
      if (!await isAvailableAsync()) throw new Error('Open the app on your phone to save the ZIP.');
      const controller = new AbortController();
      transfer.current = controller;
      const timer = setTimeout(() => controller.abort(), 120_000);
      try {
        await withDataExportFile(async file => {
          const response = await api.downloadDataExport(sessionId, id, token, controller.signal);
          const body = response.body;
          if (!body) throw new Error('Couldn’t open the download. Try again.');
          await body.pipeTo(file.writableStream(), { signal: controller.signal });
          if (controller.signal.aborted || !isApiSessionCurrent(sessionId)) return;
          clearTimeout(timer);
          await shareAsync(file.uri, { mimeType: 'application/zip', UTI: 'public.zip-archive', dialogTitle: 'Save your data ZIP' });
        });
      } catch (cause) {
        if (controller.signal.aborted && isApiSessionCurrent(sessionId)) {
          throw new Error('The download timed out. Try again.');
        }
        throw cause;
      } finally {
        clearTimeout(timer);
        transfer.current = undefined;
        void refresh();
      }
    });
  }

  return (
    <ScrollScreen keyboard>
      <ScreenHeader title="Download my data" back={{ onPress: onBack, disabled: busy }} />
      {oldLink ? <>
        <Text style={styles.detail}>Open the link while signed in to the account that requested the download.</Text>
        <Button label="Check my downloads" onPress={() => router.replace('/data-download')} />
      </> : state === 'READY' ? <>
        <Text style={styles.detail}>Your data download is ready.</Text>
        {status?.expiresAt && <Text style={styles.detail}>Available until {expiryDate.format(status.expiresAt)}.</Text>}
        {token ? <Button label={busy ? 'Downloading…' : 'Download ZIP'} onPress={download} disabled={busy} />
          : session.needsEmailVerification ? <>
            <Text style={styles.detail}>Verify your current email so we can send your download link.</Text>
            <Button label="Verify email" onPress={() => router.push('/settings/email?verify=1')} />
          </> : <>
            <Text style={styles.detail}>Open the download link we send to your verified email address.</Text>
            <Button label="Contact support" variant="ghost" onPress={contactSupport} />
          </>}
      </> : state === 'PREPARING' ? <>
        <Text style={styles.detail}>We’re preparing your download. We’ll email you and notify you here when it’s ready.</Text>
        <Button label="Check status" variant="secondary" onPress={() => void refresh()} />
      </> : state === 'UNAVAILABLE' || state === 'CONTACT_SUPPORT' ? <>
        <Text style={styles.detail}>Contact support to get a copy of your data.</Text>
        {state === 'CONTACT_SUPPORT' && status?.id &&
          <Text selectable style={styles.detail}>Request reference {status.id}</Text>}
        <Button label="Contact support" onPress={contactSupport} />
        {state === 'CONTACT_SUPPORT' && <Button label="Check status" variant="secondary" onPress={() => void refresh()} />}
      </> : state === 'EXPIRED' && status?.nextRequestAt ? <>
        <Text style={styles.detail}>You can request a new copy after {expiryDate.format(status.nextRequestAt)}.</Text>
        <Button label="Contact support" variant="secondary" onPress={contactSupport} />
      </> : state === 'NONE' || state === 'EXPIRED' ? <>
        <Text style={styles.detail}>{state === 'EXPIRED' ? 'This download is no longer available. You can request a new copy.' :
          'Get a ZIP with a readable summary, data files, and photos you uploaded.'}</Text>
        {session.needsEmailVerification ? <>
          <Text style={styles.detail}>Verify your email address first.</Text>
          <Button label="Verify email" onPress={() => router.push('/settings')} />
        </> : codeSent ? <>
          <Text style={styles.detail}>Enter the verification code sent to {session.email}.</Text>
          <VerificationCodeField ref={codeRef} value={code} error={codeError} autoFocus editable={!busy && !verified}
            onChangeText={(value) => { setCode(value); setCodeError(''); setError(undefined); }} />
          <Button label={busy ? 'Working…' : verified ? 'Retry request' : 'Confirm request'}
            onPress={submit} disabled={busy || code.length !== 6} />
          <Button label="Send a new code" variant="ghost" onPress={sendCode} disabled={busy} />
        </> : <Button label={state === 'EXPIRED' ? 'Request a new download' : 'Request download'} onPress={sendCode} disabled={busy} />}
      </> : failed ? <>
        <Notice message="Couldn’t check your download. Try again." />
        <Button label="Try again" onPress={() => void refresh()} />
      </> : <ActivityIndicator accessibilityLabel="Checking your download" color={colors.action} />}
      <Notice message={error ?? ''} />
    </ScrollScreen>
  );
}
