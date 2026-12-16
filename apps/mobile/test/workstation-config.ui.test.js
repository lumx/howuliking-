const appConfig = require('../app.config.ts').default;
const config = require('../app.json').expo;
const env = process.env;
beforeEach(() => {
  process.env = { ...env, EXPO_PUBLIC_API_URL: 'http://localhost:8080', EXPO_PUBLIC_AUTH_URL: 'http://127.0.0.1:4433' };
  delete process.env.MOBILE_BACKEND;
  delete process.env.APP_PROFILE;
});
afterEach(() => { process.env = env; });

test.each([undefined, 'local', 'dev', 'prod'])('profile %s defaults to Cloudflare even with old dotenv settings', profile => {
  if (profile) process.env.APP_PROFILE = profile;
  expect(appConfig({ config }).extra).toMatchObject({
    apiBaseUrl: 'https://howuliking-api.zhaveli.com',
    authBaseUrl: 'https://howuliking-auth.zhaveli.com',
    registrationOpen: false,
    pushFixture: false,
  });
});

test('both endpoints change together for undeployed backend changes', () => {
  process.env.MOBILE_BACKEND = 'local';
  expect(appConfig({ config }).extra).toMatchObject({
    apiBaseUrl: 'http://localhost:8080', authBaseUrl: 'http://127.0.0.1:4433', registrationOpen: true,
  });
});

test.each([['local', 'lan'], ['dev', 'local'], ['prod', 'local']])('rejects %s with backend %s', (profile, backend) => {
  process.env.APP_PROFILE = profile;
  process.env.MOBILE_BACKEND = backend;
  expect(() => appConfig({ config })).toThrow(/MOBILE_BACKEND/);
});
