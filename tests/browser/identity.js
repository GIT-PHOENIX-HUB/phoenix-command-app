// A made-up worker for tests. Only tests/browser/vite.config.js can put this in a build,
// and build/verify-production-build.js fails if it ever reaches a production one.
export const TEST_IDENTITY_MARK = 'phoenix-test-identity';
export const TEST_TENANT = '11111111-2222-3333-4444-555555555555';
export const TEST_CLIENT = '66666666-7777-8888-9999-aaaaaaaaaaaa';
export const TEST_PERSON = { id: 'sample.tech@example.test', name: 'Sample Tech' };

const encode = (value) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Shaped like a Microsoft token, signed by nobody. */
export function testToken(now = Date.now()) {
  const seconds = Math.floor(now / 1000);
  return [
    encode({ alg: 'RS256', typ: 'JWT', kid: TEST_IDENTITY_MARK }),
    encode({
      iss: `https://login.microsoftonline.com/${TEST_TENANT}/v2.0`,
      aud: TEST_CLIENT,
      tid: TEST_TENANT,
      sub: TEST_IDENTITY_MARK,
      preferred_username: TEST_PERSON.id,
      nbf: seconds - 60,
      exp: seconds + 3600,
    }),
    'unverified-signature-segment',
  ].join('.');
}
