/* global jest, test, expect, beforeEach */
globalThis.__DEV__ = false;
const init = jest.fn();
const close = jest.fn();
const native = { isEnabled: jest.fn(async () => false), start: jest.fn(), setEnabled: jest.fn() };
jest.doMock('@sentry/react-native', () => ({ init, close }));
jest.doMock('expo', () => ({ requireOptionalNativeModule: () => native }));
jest.doMock('expo-constants', () => ({
  __esModule: true, default: { expoConfig: { extra: { crashReporting: { dsn: 'test' } } } },
}));
const { restoreCrashReporting, setCrashReporting } = require('../src/crash-reporting');
const { crashCorrelation, noteCrashCorrelation } = require('../src/crash-correlation');

beforeEach(() => jest.clearAllMocks());

const id = 'a53abc21-ccac-4020-afea-e483cbc24443';

test('crash consent permits only sanitized exceptions, bundle IDs and recent correlation IDs', async () => {
  expect(await restoreCrashReporting()).toBe(false);
  expect(init).not.toHaveBeenCalled();
  await setCrashReporting(true);
  const options = init.mock.calls[0][0];
  expect(options.sendDefaultPii).toBe(false);
  expect(options.beforeBreadcrumb({ message: 'private' })).toBeNull();
  expect(options.beforeSend({ message: 'private' }, {})).toBeNull();
  noteCrashCorrelation(new Response(null, { headers: { 'X-Request-ID': id, 'X-Trace-ID': 'private' } }));
  const bundle = { type: 'sourcemap', code_file: 'app:///index.bundle', debug_id: id };
  const ios = { ...bundle, code_file: 'app:///main.jsbundle' };
  const android = { ...bundle, code_file: 'app:///index.android.bundle' };
  const hint = { attachments: [{ filename: 'private' }] };
  const event = {
    release: 'com.howuliking.app@0.1.32+42', dist: '42', level: 'fatal',
    event_id: 'private', platform: 'private', timestamp: 'private',
    request: { url: 'private' }, user: { id: 'private' }, breadcrumbs: [{ message: 'private' }],
    debug_meta: { images: [bundle, { ...ios, debug_file: 'private' }, android,
      { ...bundle, code_file: '/private/device' }, { ...bundle, code_file: 'app:///private/index.bundle' },
      null, { ...bundle, type: 'macho' }, { ...bundle, code_file: '../private.js' },
      { ...bundle, debug_id: 'private' }, { ...bundle, code_file: 'private@example.test' }] },
    exception: { values: [{ type: 'Error', value: 'private', mechanism: { type: 'private', handled: false }, stacktrace: {
      frames: [{ filename: 'private@example.test', abs_path: 'https://example.test/?private', vars: { private: 1 } },
        { filename: ios.code_file, abs_path: 'app:///private/device', lineno: 1, colno: 42,
          instruction_addr: 'private', platform: 'private' }],
    } }] },
  };
  const report = options.beforeSend(event, hint);
  expect(report).toMatchObject({ release: event.release, dist: '42', level: 'fatal' });
  const invalidBuild = options.beforeSend({ ...event, release: 'private@example.test', dist: 'private' }, {});
  expect(invalidBuild.release).toBeUndefined();
  expect(invalidBuild.dist).toBeUndefined();
  expect(report.tags).toEqual({ request_id: id });
  expect(report.debug_meta.images).toEqual([bundle, ios, android]);
  expect(report.exception.values[0].stacktrace.frames[1]).toMatchObject({ filename: ios.code_file, lineno: 1, colno: 42 });
  expect(report.exception.values[0].mechanism.handled).toBe(false);
  expect(report.exception.values[0].value).toBe('Unhandled JavaScript error');
  expect(JSON.stringify(report)).not.toContain('private');
  expect(hint.attachments).toEqual([]);
  const disabling = setCrashReporting(false);
  expect(options.beforeSend(event, hint)).toBeNull();
  await disabling;
  expect(close).toHaveBeenCalledTimes(1);
  await setCrashReporting(true);
  expect(options.beforeSend(event, hint)).toBeNull();
  expect(init.mock.calls[1][0].beforeSend(event, hint).tags).toBeUndefined();
  await setCrashReporting(false);
});

test('a failed native withdrawal still closes the JavaScript client and surfaces the failure', async () => {
  native.isEnabled.mockResolvedValueOnce(true);
  expect(await restoreCrashReporting()).toBe(true);
  const options = init.mock.calls[0][0];
  native.setEnabled.mockRejectedValueOnce(new Error('withdrawal failed'));
  await expect(setCrashReporting(false)).rejects.toThrow('withdrawal failed');
  expect(close).toHaveBeenCalledTimes(1);
  expect(options.beforeSend({ exception: { values: [{}] } }, {})).toBeNull();
  await setCrashReporting(false);
});

test.each(['start', 'setEnabled'])('withdrawing during native %s prevents late JavaScript capture', async method => {
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  native[method].mockImplementationOnce(() => {
    started.resolve();
    return resume.promise;
  });
  if (method === 'start') native.isEnabled.mockResolvedValueOnce(true);
  const enabling = method === 'start' ? restoreCrashReporting() : setCrashReporting(true);
  await started.promise;
  const disabling = setCrashReporting(false);
  resume.resolve();
  await Promise.all([enabling, disabling]);
  expect(init).not.toHaveBeenCalled();
  noteCrashCorrelation(new Response(null, { headers: { 'X-Request-ID': id } }));
  expect(crashCorrelation()).toBeUndefined();
  await setCrashReporting(true);
  expect(init).toHaveBeenCalledTimes(1);
  await setCrashReporting(false);
});
