import type { ConfigContext, ExpoConfig } from 'expo/config';

const variants = {
  local: { suffix: '.local', scheme: 'howuliking-local', label: ' (Local)' },
  dev: { suffix: '.dev', scheme: 'howuliking-dev', label: ' (Dev)' },
  prod: { suffix: '', scheme: 'howuliking', label: '' },
} as const;

type Profile = keyof typeof variants;

function isProfile(value: string): value is Profile {
  return value === 'local' || value === 'dev' || value === 'prod';
}

function workstationOrigin(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin !== value || url.port || !url.hostname.endsWith('.zhaveli.com')) {
    throw new Error('Expected a workstation HTTPS origin in eas.json.');
  }
  return url;
}

export default function appConfig({ config }: ConfigContext): ExpoConfig {
  const { name, slug, ios, android } = config;
  if (!name || !slug || !ios?.bundleIdentifier || !android?.package) {
    throw new Error('Set the app name, slug, and application IDs in app.json.');
  }
  const requestedProfile = process.env.APP_PROFILE ?? 'local';
  if (!isProfile(requestedProfile)) {
    throw new Error('APP_PROFILE must be local, dev, or prod.');
  }
  const profile = requestedProfile;
  const local = profile === 'local';
  const backend = process.env.MOBILE_BACKEND ?? 'workstation';
  const isolated = backend === 'local';
  if (backend !== 'workstation' && !(local && isolated)) {
    throw new Error('Use MOBILE_BACKEND=workstation. Only the local app profile supports MOBILE_BACKEND=local.');
  }
  const workstation = require('./eas.json').build.workstation.env;
  const api = isolated ? new URL('http://localhost:8080') : workstationOrigin(workstation.EXPO_PUBLIC_API_URL);
  const auth = isolated ? new URL('http://127.0.0.1:4433') : workstationOrigin(workstation.EXPO_PUBLIC_AUTH_URL);
  const { suffix, scheme, label } = variants[profile];
  const pushFixture = isolated && process.env.LOCAL_PUSH_FIXTURE === 'true';
  const releasePush = !local && (profile === 'prod' || process.env.MOBILE_PUSH_REQUIRED === 'true');
  const firebaseIos = local ? undefined : process.env.GOOGLE_SERVICES_IOS;
  const firebaseAndroid = local ? undefined : process.env.GOOGLE_SERVICES_ANDROID;
  const firebaseAndroidEnabled = Boolean(firebaseAndroid)
    || (profile !== 'local' && process.env.MOBILE_FIREBASE_ANDROID_ENABLED === 'true');
  const apsEnvironment = releasePush ? 'production' : firebaseIos ? 'development' : undefined;
  const crashDsn = process.env.CRASH_REPORTS_ENABLED === 'true' ? process.env.EXPO_PUBLIC_CRASH_DSN : undefined;
  const mobileSourceSha256 = process.env.MOBILE_SOURCE_SHA256;
  if (mobileSourceSha256 && !/^[0-9a-f]{64}$/.test(mobileSourceSha256)) {
    throw new Error('MOBILE_SOURCE_SHA256 must be a lowercase SHA-256 digest.');
  }
  const crashUrl = crashDsn ? URL.parse(crashDsn) : undefined;
  if (process.env.CRASH_REPORTS_ENABLED === 'true' && (!crashUrl?.hostname || !crashUrl.username
      || crashUrl.password || crashUrl.search || crashUrl.hash
      || !/^\/(?:[^/]+\/)*[1-9][0-9]*\/?$/.test(crashUrl.pathname)
      || (crashUrl.protocol !== 'https:' && !(local && crashUrl.protocol === 'http:')))) {
    throw new Error('Configure a valid crash-ingestion DSN before enabling crash reporting.');
  }
  const crashSmoke = profile !== 'prod' && Boolean(crashDsn) && process.env.CRASH_REPORTS_SMOKE === 'true';
  const uploadCrashSymbols = Boolean(crashDsn && process.env.SENTRY_URL && process.env.SENTRY_ORG
    && process.env.SENTRY_PROJECT && process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_DISABLE_AUTO_UPLOAD !== 'true');
  const simulatorAppId = `SIMULATOR.${ios.bundleIdentifier}${variants.local.suffix}`;
  const iosEntitlements = local
    ? {
        ...ios.entitlements,
        'application-identifier': simulatorAppId,
        'keychain-access-groups': [simulatorAppId],
      }
    : apsEnvironment ? { ...ios.entitlements, 'aps-environment': apsEnvironment } : ios.entitlements;

  return {
    ...config,
    name: name + label,
    slug,
    scheme,
    ios: {
      ...ios,
      bundleIdentifier: ios.bundleIdentifier + suffix,
      googleServicesFile: firebaseIos,
      associatedDomains: local ? undefined : [`applinks:${api.hostname}`],
      entitlements: iosEntitlements,
    },
    android: {
      ...android,
      allowBackup: false,
      ...(pushFixture ? { permissions: [...(android.permissions ?? []), 'android.permission.POST_NOTIFICATIONS'] } : {}),
      package: android.package + suffix,
      googleServicesFile: firebaseAndroid,
      intentFilters: local ? undefined : [{
        action: 'VIEW',
        autoVerify: true,
        category: ['BROWSABLE', 'DEFAULT'],
        data: [
          ...['/f/', '/r/', '/t/'].map((pathPrefix) => ({ scheme: 'https', host: api.hostname, pathPrefix })),
          { scheme: 'https', host: api.hostname, path: '/data-download' },
        ],
      }],
    },
    plugins: [
      ...(config.plugins ?? []),
      ['expo-build-properties', {
        ios: { useFrameworks: firebaseIos ? 'dynamic' : undefined },
        android: { usesCleartextTraffic: local },
      }],
      './plugins/android-dependency-constraints.cjs',
      ['./plugins/crash-privacy.cjs', { dsn: crashDsn, environment: profile }],
      ['@sentry/react-native/expo', {
        url: process.env.SENTRY_URL ?? crashUrl?.origin,
        organization: process.env.SENTRY_ORG,
        project: process.env.SENTRY_PROJECT,
        disableAutoUpload: !uploadCrashSymbols,
        experimental_android: {
          enableAndroidGradlePlugin: Boolean(crashDsn),
          autoUploadProguardMapping: uploadCrashSymbols,
          autoUploadNativeSymbols: uploadCrashSymbols,
          includeNativeSources: false,
          includeSourceContext: false,
        },
      }],
      ...(releasePush ? ['./plugins/release-push.cjs'] : []),
      ...(firebaseIos || firebaseAndroidEnabled ? ['@react-native-firebase/app', '@react-native-firebase/messaging'] : []),
    ],
    extra: {
      ...config.extra,
      profile,
      serverAdmission: process.env.SELF_REGISTRATION_POLICY === 'server',
      registrationOpen: isolated && process.env.SELF_REGISTRATION_OPEN !== 'false',
      apiBaseUrl: api.href.replace(/\/$/, ''),
      authBaseUrl: auth.href.replace(/\/$/, ''),
      crashReporting: { dsn: crashDsn, smoke: crashSmoke },
      mobileSourceSha256,
      pushFixture,
      firebasePush: { ios: Boolean(firebaseIos), android: firebaseAndroidEnabled },
    },
  };
}
