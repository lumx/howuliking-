import * as Sentry from '@sentry/react-native';
import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { crashCorrelation, setCrashCorrelationEnabled } from '@/crash-correlation';

type NativeConsent = {
  isEnabled(): Promise<boolean>;
  start(dsn: string, environment: string): Promise<void>;
  setEnabled(enabled: boolean, dsn: string, environment: string): Promise<void>;
};

const config: { dsn?: string; smoke?: boolean } = Constants.expoConfig?.extra?.crashReporting ?? {};
const environment: string = Constants.expoConfig?.extra?.profile ?? 'local';
const native = config.dsn && !__DEV__ && Platform.OS !== 'web'
  ? requireOptionalNativeModule<NativeConsent>('HowULikingCrashPrivacy') : null;
export const crashReportingAvailable = Boolean(native);
export const crashSmokeAvailable = crashReportingAvailable && config.smoke === true;
let sending = false;
let setting: Promise<unknown> = Promise.resolve();

function serialize<T>(work: () => Promise<T>) {
  const next = setting.then(work);
  setting = next.catch(() => {});
  return next;
}

function filename(value: string | undefined) {
  if (value && !value.startsWith('/') && /^(app:\/\/\/)?[a-zA-Z0-9_./@-]{1,160}$/.test(value)) return value;
  return undefined;
}

function redactFrame(frame: Sentry.StackFrame): Sentry.StackFrame {
  return {
    filename: filename(frame.filename),
    abs_path: filename(frame.abs_path),
    function: /^[a-zA-Z0-9_.<>$ -]{1,120}$/.test(frame.function ?? '') ? frame.function : undefined,
    lineno: frame.lineno,
    colno: frame.colno,
    in_app: frame.in_app,
    instruction_addr: frame.instruction_addr,
    platform: frame.platform,
  };
}

function startJavaScript() {
  if (sending) return;
  Sentry.init({
    dsn: config.dsn,
    environment,
    autoInitializeNativeSdk: false,
    sendDefaultPii: false,
    sendClientReports: false,
    enableAutoSessionTracking: false,
    enableCaptureFailedRequests: false,
    enableAutoPerformanceTracing: false,
    enableAutoBreadcrumbTracking: false,
    enableLogs: false,
    enableMetrics: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    tracePropagationTargets: [],
    integrations: (defaults) => defaults.filter(({ name }) => ![
      'Breadcrumbs', 'HttpContext', 'HttpClient', 'DeviceContext', 'ExpoContext', 'ModulesLoader',
    ].includes(name)),
    beforeBreadcrumb: () => null,
    beforeSend: (event, hint) => {
      if (!sending || !event.exception?.values?.length) return null;
      hint.attachments = [];
      const os = event.contexts?.os;
      const osName = Platform.OS === 'ios' ? 'iOS' : 'Android';
      const version = String(os?.version ?? Platform.Version);
      return {
        type: event.type,
        event_id: event.event_id,
        timestamp: event.timestamp,
        platform: event.platform,
        level: event.level,
        release: event.release,
        dist: event.dist,
        environment,
        debug_meta: event.debug_meta,
        contexts: { os: { name: osName, version: /^[\d.]{1,20}$/.test(version) ? version : undefined } },
        tags: crashCorrelation(),
        exception: {
          values: event.exception.values.map((exception) => ({
            type: /^[a-zA-Z0-9_.$]{1,80}$/.test(exception.type ?? '') ? exception.type : 'Error',
            value: 'Unhandled JavaScript error',
            mechanism: exception.mechanism && { type: exception.mechanism.type, handled: exception.mechanism.handled },
            stacktrace: exception.stacktrace?.frames && { frames: exception.stacktrace.frames.map(redactFrame) },
          })),
        },
      };
    },
  });
  sending = true;
  setCrashCorrelationEnabled(true);
}

export function restoreCrashReporting() {
  return serialize(async () => {
    if (!native || !config.dsn || !(await native.isEnabled())) return false;
    await native.start(config.dsn, environment);
    startJavaScript();
    return true;
  });
}

export function setCrashReporting(enabled: boolean) {
  if (!enabled) {
    sending = false;
    setCrashCorrelationEnabled(false);
  }
  return serialize(async () => {
    if (!native || !config.dsn) return;
    await native.setEnabled(enabled, config.dsn, environment);
    if (enabled) startJavaScript();
    else await Sentry.close();
  });
}

export function crashReportSmokeTest(nativeCrash: boolean) {
  if (!sending || !crashSmokeAvailable) return;
  if (nativeCrash) Sentry.nativeCrash();
  else setTimeout(() => { throw new Error('Synthetic release crash'); }, 0);
}
