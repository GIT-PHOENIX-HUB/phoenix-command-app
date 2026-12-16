// A made-up worker for tests. Only tests/browser/vite.config.js can put this in a build,
// and build/verify-production-build.js fails if it ever reaches a production one.
export const TEST_IDENTITY_MARK = 'phoenix-test-identity';
export const TEST_TENANT = '11111111-2222-3333-4444-555555555555';
export const TEST_CLIENT = '66666666-7777-8888-9999-aaaaaaaaaaaa';
export const TEST_WORKER = 'aaaaaaaa-0000-4000-8000-000000000001';
export const TEST_PERSON = { id: `${TEST_TENANT}/${TEST_WORKER}`, name: 'Sample Tech', username: 'sample.tech@example.test' };

/** The token the local test gateway signed. tests/browser/walk.js puts it in the page. */
export const testToken = () => globalThis.phoenixTestToken ?? '';
