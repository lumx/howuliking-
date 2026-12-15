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
// Invalidate pending starts and old SDK callbacks synchronously on withdrawal.
let consentRevision = 0;
let setting: Promise<unknown> = Promise.resolve();

function serialize<T>(work: () => Promise<T>) {
  const next = setting.then(work);
  setting = next.catch(() => {});
  return next;
}

const bundleName = /^(app:\/\/\/)?(index(\.android)?\.bundle|main\.jsbundle)$/;
const debugId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function matching(value: unknown, pattern: RegExp) {
  return typeof value === 'string' && pattern.test(value) ? value : undefined;
}

function redactFrame(frame: Sentry.StackFrame): Sentry.StackFrame {
  return {
    filename: matching(frame.filename, bundleName),
    abs_path: matching(frame.abs_path, bundleName),
    function: matching(frame.function, /^[a-zA-Z0-9_.<>$-]{1,120}$/),
    lineno: Number.isSafeInteger(frame.lineno) ? frame.lineno : undefined,
    colno: Number.isSafeInteger(frame.colno) ? frame.colno : undefined,
    in_app: typeof frame.in_app === 'boolean' ? frame.in_app : undefined,
  };
}

function startJavaScript(revision: number) {
  if (revision !== consentRevision) return false;
  if (sending) return true;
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
      if (!sending || revision !== consentRevision || !event.exception?.values?.length) return null;
      hint.attachments = [];
      const os = event.contexts?.os;
      const osName = Platform.OS === 'ios' ? 'iOS' : 'Android';
      const version = String(os?.version ?? Platform.Version);
      return {
        type: undefined,
        event_id: matching(event.event_id, /^[0-9a-f]{32}$/i),
        timestamp: Number.isFinite(event.timestamp) ? event.timestamp : undefined,
        platform: 'javascript',
        level: event.level === 'fatal' ? 'fatal' : 'error',
        release: matching(event.release, /^[a-zA-Z0-9._-]{1,120}@[\d.]{1,30}\+[\d.]{1,30}$/),
        dist: matching(event.dist, /^[\d.]{1,30}$/),
        environment,
        // Keep source-map identifiers without forwarding arbitrary debug paths or image metadata.
        debug_meta: event.debug_meta && {
          images: event.debug_meta.images?.flatMap(image => {
            if (image?.type !== 'sourcemap') return [];
            const file = matching(image.code_file, bundleName);
            const id = matching(image.debug_id, debugId);
            return file && id ? [{ type: 'sourcemap' as const, code_file: file, debug_id: id }] : [];
          }),
        },
        contexts: { os: { name: osName, version: matching(version, /^[\d.]{1,20}$/) } },
        tags: crashCorrelation(),
        exception: {
          values: event.exception.values.map((exception) => ({
            type: matching(exception.type, /^[a-zA-Z0-9_.$]{1,80}$/) ?? 'Error',
            value: 'Unhandled JavaScript error',
            mechanism: typeof exception.mechanism?.handled === 'boolean'
              ? { type: 'generic', handled: exception.mechanism.handled } : undefined,
            stacktrace: exception.stacktrace?.frames && { frames: exception.stacktrace.frames.map(redactFrame) },
          })),
        },
      };
    },
  });
  sending = true;
  setCrashCorrelationEnabled(true);
  return true;
}

export function restoreCrashReporting() {
  const revision = consentRevision;
  return serialize(async () => {
    if (!native || !config.dsn || !(await native.isEnabled()) || revision !== consentRevision) return false;
    await native.start(config.dsn, environment);
    return startJavaScript(revision);
  });
}

export function setCrashReporting(enabled: boolean) {
  if (!enabled) {
    consentRevision++;
    sending = false;
    setCrashCorrelationEnabled(false);
  }
  const revision = consentRevision;
  return serialize(async () => {
    if (!native || !config.dsn) return;
    if (enabled) {
      if (revision !== consentRevision) return;
      await native.setEnabled(true, config.dsn, environment);
      startJavaScript(revision);
    } else {
      try {
        await native.setEnabled(false, config.dsn, environment);
      } finally {
        await Sentry.close();
      }
    }
  });
}

export function crashReportSmokeTest(nativeCrash: boolean) {
  if (!sending || !crashSmokeAvailable) return;
  if (nativeCrash) Sentry.nativeCrash();
  else setTimeout(() => { throw new Error('Synthetic release crash'); }, 0);
}
