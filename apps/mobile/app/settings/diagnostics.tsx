import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { DoneButton } from '@/components/done-button';
import { Button, Card, Header, Notice, ScrollScreen } from '@/components/ui';
import { crashReportingAvailable, crashReportSmokeTest, crashSmokeAvailable,
  restoreCrashReporting, setCrashReporting } from '@/crash-reporting';
import { useDiagnosticSettings } from '@/diagnostics-settings';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { useSession } from '@/state';

export default function DiagnosticSharing() {
  const { demoMode, sessionId } = useSession();
  const styles = useSettingsStyles();
  const diagnostics = useDiagnosticSettings();
  const { busy, error, perform } = useSettingsAction();
  const appDiagnosticsAvailable = !demoMode && Boolean(sessionId);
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
    <ScrollScreen>
      <Header title="Diagnostic sharing" right={<DoneButton label="Back" fallback={sessionId || demoMode ? '/settings' : '/(auth)/sign-in'} />} />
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
          {crashLoadError ? <Notice message="Couldn’t load crash report settings."
            action={{ label: 'Retry', onPress: () => setCrashRevision((value) => value + 1) }} /> : null}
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
      {!appDiagnosticsAvailable && !crashReportingAvailable ? <Text style={styles.detail}>Diagnostic sharing is unavailable.</Text> : null}
      <Notice message={error ?? ''} />
    </ScrollScreen>
  );
}
