import { isReviewAddress } from '@/store-review';
import { type ComponentRef, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Text, type TextInput } from 'react-native';
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { api, apiBaseUrl, isApiSessionCurrent } from '@/api';
import { dataExportLink } from '@/auth-return';
import { ResponseError, type DataExportStatus } from '@howuliking/api-client';
import { Button, ErrorState, Notice, ScreenHeader, ScrollScreen, VerificationCodeField } from '@/design-system/ui';
import { withDataExportFile } from '@/data-export-cache';
import { exitScreen } from '@/features/navigation/done-button';
import { CodeVerificationError, useSession } from '@/state';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { useDataExport } from '@/use-data-export';
import { useColors } from '@/design-system/tokens';

const expiryDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const checkTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

export default function DataDownload() {
  const session = useSession();
  const router = useRouter();
  const { request, '#': fragment } = useLocalSearchParams<{ request?: string; '#'?: string }>();
  const { requestId, token, redirect } = dataExportLink(request, fragment);
  const back = () => exitScreen(router, session.user?.username ? '/settings' : '/(auth)/sign-in');

  if (session.sessionError) return (
    <ScrollScreen accent="download">
      <ScreenHeader banner="download" title="Download my data" back={{ onPress: back }} />
      <ErrorState message="Couldn’t load your account. Check your connection and try again."
        action={{ label: 'Try again', onPress: () => { void session.reloadProfile(); } }} />
    </ScrollScreen>
  );
  if (session.loading) return <ScrollScreen accent="download"><ScreenHeader banner="download" title="Download my data" back={{ onPress: back }} /><ActivityIndicator /></ScrollScreen>;
  if (!session.user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect } }} />;
  if (!session.user.username) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect } }} />;
  return <ExportScreen key={session.sessionId ?? session.user.id} requestId={requestId} token={token} onBack={back} />;
}

function ExportScreen({ requestId, token, onBack }: { requestId?: string; token?: string; onBack: () => void }) {
  const router = useRouter();
  const session = useSession();
  const { sessionId } = session;
  const { status, failed, refresh, setStatus } = useDataExport(session.demoMode ? undefined : sessionId, true);
  const { busy, error, setError, perform } = useSettingsAction();
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
  const [verified, setVerified] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [lastCheck, setLastCheck] = useState<{ state: DataExportStatus['state']; at: Date }>();
  const codeRef = useRef<ComponentRef<typeof TextInput>>(null);
  const transfer = useRef<AbortController | undefined>(undefined);
  const styles = useSettingsStyles();
  const colors = useColors();
  const state = session.demoMode ? 'UNAVAILABLE' : status?.state;
  const oldLink = !!(requestId && status && requestId !== status.id && state !== 'UNAVAILABLE');
  const nextResendAt = status?.nextResendAt;
  const resendCoolingDown = nextResendAt !== undefined;
  const verifyDeliveryEmail = session.needsEmailVerification || status?.deliveryState === 'UNVERIFIED_EMAIL';
  const exportFailed = state === 'EXPIRED' && !!status?.failureReason;

  function contactSupport() {
    void perform(() => Linking.openURL(`${apiBaseUrl}/privacy`));
  }

  function checkStatus() {
    setChecking(true);
    setLastCheck(undefined);
    void refresh().then(updated => {
      if (updated && updated.state === state) setLastCheck({ state: updated.state, at: new Date() });
    }).finally(() => setChecking(false));
  }

  useFocusEffect(useCallback(() => {
    if (requestId && token) return () => transfer.current?.abort();
  }, [requestId, token]));

  useEffect(() => {
    if (session.demoMode || !sessionId || !requestId || !token) return;
    const request = new AbortController();
    void api.recordDataExportLinkOpen(sessionId, requestId, token, request.signal).catch(() => {
      // Recording the open is best-effort so an unavailable endpoint does not block the download.
    });
    return () => request.abort();
  }, [session.demoMode, sessionId, requestId, token]);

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
    if (busy) return;
    if (code.length !== 6) {
      setCodeError('Enter the 6-digit code.');
      codeRef.current?.focus();
      return;
    }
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

  function resendEmail() {
    if (!sessionId || !status?.id) return;
    const id = status.id;
    void perform(async () => {
      setStatus(await api.resendDataExportEmail(sessionId, id));
    }, (message, cause) => {
      if (cause instanceof ResponseError && cause.response.status === 429) void refresh();
      setError(message);
    });
  }

  function download() {
    if (!sessionId || !status?.id || !token || status.id !== requestId) return;
    const id = status.id;
    void perform(async () => {
      const controller = new AbortController();
      const current = () => !controller.signal.aborted && isApiSessionCurrent(sessionId);
      transfer.current = controller;
      setDownloading(true);
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const sharingAvailable = await isAvailableAsync();
        if (!current()) return;
        if (!sharingAvailable) throw new Error('Open the app on your phone to save the ZIP.');
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, 120_000);
        await withDataExportFile(async file => {
          const response = await api.downloadDataExport(sessionId, id, token, controller.signal);
          const body = response.body;
          if (!body) throw new Error('Couldn’t open the download. Try again.');
          await body.pipeTo(file.writableStream(), { signal: controller.signal });
          clearTimeout(timer);
          if (current()) {
            await shareAsync(file.uri, { mimeType: 'application/zip', UTI: 'public.zip-archive', dialogTitle: 'Save your data ZIP' });
          }
        });
      } catch (cause) {
        if (timedOut && isApiSessionCurrent(sessionId)) throw new Error('The download timed out. Try again.');
        if (current()) throw cause;
      } finally {
        clearTimeout(timer);
        transfer.current = undefined;
        setDownloading(false);
        if (current()) void refresh();
      }
    });
  }

  if (isReviewAddress(session.email)) return (
    <ScrollScreen accent="download">
      <ScreenHeader banner="download" title="Download my data" back={{ onPress: onBack }} />
      <Text style={styles.detail}>Store review accounts use synthetic addresses and cannot receive email downloads.</Text>
      <Button label="Contact support" onPress={contactSupport} />
    </ScrollScreen>
  );

  const statusButton = <Button label={checking ? 'Checking status…' : 'Check status'} variant="secondary"
    onPress={checkStatus} disabled={checking || busy} />;

  return (
    <ScrollScreen keyboard accent="download">
      <ScreenHeader banner="download" title="Download my data" back={{ onPress: onBack, disabled: busy }} />
      {oldLink ? <>
        <Text style={styles.detail}>This link belongs to an older request or a different account. Check your current downloads.</Text>
        <Button label="Check my downloads" onPress={() => router.replace('/data-download')} />
      </> : state === 'READY' ? <>
        <Text style={styles.name}>{!token && status?.deliveryState === 'ACCEPTED'
          ? 'Open the download link in your email.' : 'Your data download is ready.'}</Text>
        {status?.expiresAt && <Text style={styles.detail}>Available until {expiryDate.format(status.expiresAt)}.</Text>}
        {token && <Button label={downloading ? 'Downloading…' : 'Download ZIP'} onPress={download} disabled={busy} />}
        {verifyDeliveryEmail ? <>
            <Text style={styles.detail}>Verify your current email so we can send your download link.</Text>
            <Button label="Verify email" onPress={() => router.push('/settings/email?verify=1')} />
          </> : <>
            {!token && !status?.deliveryState && <Text style={styles.detail}>
              Open the download link we send to your verified email address.
            </Text>}
            {status?.deliveryState === 'QUEUED' && <Text style={styles.detail}>Your download email is queued.</Text>}
            {status?.deliveryState === 'RETRYING' && <Text style={styles.detail}>
              {status.nextDeliveryAttemptAt ? `We’ll retry the email around ${expiryDate.format(status.nextDeliveryAttemptAt)}.`
                : 'We’re retrying the download email.'}
            </Text>}
            {resendCoolingDown && <Text style={styles.detail}>You can resend after {expiryDate.format(nextResendAt)}.</Text>}
            <Button label="Resend download email" variant="secondary" onPress={resendEmail}
              disabled={busy || resendCoolingDown || status?.deliveryState === 'QUEUED'} />
            {!token && statusButton}
            <Button label="Contact support" variant="ghost" onPress={contactSupport} />
          </>}
      </> : state === 'PREPARING' ? <>
        <Text style={styles.detail}>We’re preparing your download. We’ll email you and notify you here when it’s ready.</Text>
        {statusButton}
      </> : state === 'UNAVAILABLE' || state === 'CONTACT_SUPPORT' ? <>
        <Text style={styles.detail}>Contact support to get a copy of your data.</Text>
        <Button label="Contact support" onPress={contactSupport} />
        {state === 'CONTACT_SUPPORT' && statusButton}
      </> : state === 'EXPIRED' && status?.nextRequestAt ? <>
        {exportFailed && <Text style={styles.detail}>We couldn’t prepare your download.</Text>}
        <Text style={styles.detail}>You can request a new copy after {expiryDate.format(status.nextRequestAt)}.</Text>
        <Button label="Contact support" variant="secondary" onPress={contactSupport} />
      </> : state === 'NONE' || state === 'EXPIRED' ? <>
        {!codeSent && <Text style={styles.detail}>{exportFailed ? 'We couldn’t prepare your download. You can try requesting a new copy.' :
          state === 'EXPIRED' ? 'This download is no longer available. You can request a new copy.' :
            'Get a ZIP with selected app records and photos you uploaded.'}</Text>}
        {session.needsEmailVerification ? <>
          <Text style={styles.detail}>Verify your email address first.</Text>
          <Button label="Verify email" onPress={() => router.push('/settings/email?verify=1')} />
        </> : codeSent ? <>
          <Text style={styles.detail}>Enter the download code sent to {session.email}.</Text>
          <VerificationCodeField ref={codeRef} value={code} error={codeError} autoFocus editable={!busy && !verified}
            onChangeText={(value) => { setCode(value); setCodeError(''); setError(undefined); }} />
          <Button label={busy ? 'Working…' : verified ? 'Retry request' : 'Confirm request'}
            onPress={submit} disabled={busy} />
          <Button label="Resend code" variant="secondary" onPress={sendCode} disabled={busy} />
        </> : <Button label={state === 'EXPIRED' ? 'Request a new download' : 'Request download'} onPress={sendCode} disabled={busy} />}
        <Button label="Request other records or get help" variant="ghost" onPress={contactSupport} />
      </> : failed ? statusButton : <ActivityIndicator accessibilityLabel="Checking your download" color={colors.action} />}
      {lastCheck && lastCheck.state === state && !failed && <Text accessibilityLiveRegion="polite" style={styles.detail}>
        Last checked at {checkTime.format(lastCheck.at)}.
      </Text>}
      {failed && <Notice message="Couldn’t check your download. Try again." />}
      {!oldLink && status?.id && state !== 'UNAVAILABLE' && (
        <Text selectable style={styles.detail}>Request reference {status.id}</Text>
      )}
      <Notice message={error ?? ''} />
    </ScrollScreen>
  );
}
