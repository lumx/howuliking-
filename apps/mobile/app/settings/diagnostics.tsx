import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { ActivityIndicator, Text } from 'react-native';
import { exitScreen } from '@/features/navigation/done-button';
import { Button, Card, Divider, ScreenHeader, Notice, ScrollScreen, ToggleRow } from '@/design-system/ui';
import { crashReportingAvailable, crashReportSmokeTest, crashSmokeAvailable,
  restoreCrashReporting, setCrashReporting } from '@/crash-reporting';
import { useDiagnosticSettings } from '@/diagnostics-settings';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { useSession } from '@/state';

export default function DiagnosticSharing() {
  const router = useRouter();
  const { demoMode, loading, reloadProfile, sessionError, sessionId, user } = useSession();
  const styles = useSettingsStyles();
  const diagnostics = useDiagnosticSettings();
  const diagnosticSave = useSettingsAction();
  const crashSave = useSettingsAction();
  const appDiagnosticsAvailable = !demoMode && !loading && !sessionError && Boolean(sessionId && user);
  const [crashEnabled, setCrashEnabled] = useState<boolean>();
  const [crashLoadError, setCrashLoadError] = useState(false);
  const [crashRevision, setCrashRevision] = useState(0);

  useEffect(() => {
    if (!crashReportingAvailable) return;
    let current = true;
    void restoreCrashReporting().then((enabled) => {
      if (current) {
        setCrashEnabled(enabled);
        setCrashLoadError(false);
      }
    }).catch(() => {
      if (current) setCrashLoadError(true);
    });
    return () => { current = false; };
  }, [crashRevision]);

  return (
    <ScrollScreen accent="diagnostics">
      <ScreenHeader banner="diagnostics" title="Diagnostic sharing"
        back={{ onPress: () => exitScreen(router, sessionId || demoMode ? '/settings' : '/(auth)/sign-in') }} />
      {appDiagnosticsAvailable ? <Card>
        <ToggleRow style={{ alignItems: 'flex-start' }} label="App diagnostics" value={diagnostics.enabled} disabled={!diagnostics.ready} busy={diagnosticSave.busy}
          detail="Share technical details about session, API, and photo transfer failures. Reports include timing, status codes, and identifiers that help us find the failure. We keep reports for up to 14 days."
          onChange={value => { void diagnosticSave.perform(() => diagnostics.setEnabled(value)); }} />
        {diagnosticSave.error && <Notice message={diagnosticSave.error} />}
        {diagnostics.loadError ? <Notice message="Couldn’t check your app diagnostics preference."
          action={{ label: 'Retry', onPress: diagnostics.refresh }} />
          : !diagnostics.ready ? <ActivityIndicator accessibilityLabel="Checking app diagnostics preference" /> : null}
      </Card> : null}
      {appDiagnosticsAvailable && crashReportingAvailable && <Divider />}
      {crashReportingAvailable ? (
        <Card>
          <ToggleRow style={{ alignItems: 'flex-start' }} label="Crash reports" value={crashEnabled ?? false} disabled={crashEnabled === undefined} busy={crashSave.busy}
            detail="Automatically share the app stack, build, and operating system if the app crashes. A report can be sent when you reopen the app. We keep reports for up to 14 days."
            onChange={value => { void crashSave.perform(async () => {
              await setCrashReporting(value);
              setCrashEnabled(value);
            }); }} />
          {crashSave.error && <Notice message={crashSave.error} />}
          {crashLoadError ? <Notice message="Couldn’t load crash report settings."
            action={{ label: 'Retry', onPress: () => setCrashRevision((value) => value + 1) }} /> : null}
          {crashSmokeAvailable && crashEnabled ? <>
            <Button label="Trigger test JavaScript crash" variant="danger" onPress={() => crashReportSmokeTest(false)} />
            <Button label="Trigger test native crash" variant="danger" onPress={() => crashReportSmokeTest(true)} />
          </> : null}
        </Card>
      ) : null}
      {loading ? <ActivityIndicator accessibilityLabel="Loading your account" />
        : sessionError ? <Notice message="Couldn’t load your account settings."
          action={{ label: 'Retry', onPress: () => { void reloadProfile(); } }} />
          : !appDiagnosticsAvailable && !crashReportingAvailable ? <Text style={styles.detail}>Diagnostic sharing is unavailable.</Text> : null}
    </ScrollScreen>
  );
}
