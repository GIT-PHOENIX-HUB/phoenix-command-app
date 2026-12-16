// A made-up worker for tests. Only tests/browser/vite.config.js can put this in a build,
// and build/verify-production-build.js fails if it ever reaches a production one.
export const TEST_IDENTITY_MARK = 'phoenix-test-identity';
export const TEST_TENANT = '11111111-2222-3333-4444-555555555555';

/** `worker` comes from the local test gateway: its id and the token signed for it. See tests/live/serve_gateway.py. */
export const testPerson = (worker) => ({
  id: `${TEST_TENANT}/${worker.id}`, name: 'Sample Tech', username: 'sample.tech@example.test',
});
