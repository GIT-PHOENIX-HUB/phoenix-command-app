import assert from 'node:assert/strict';
import test from 'node:test';

import { signInWith, tokenWith } from '../src/auth/signin.ts';

const REQUEST = { scopes: ['openid'] };
const ACCOUNT = { name: 'Sample Tech', username: 'sample.tech@example.test', tenantId: 'sample-tenant', localAccountId: 'one' };

function microsoft({ popup = async () => undefined, silent = async () => ({ account: ACCOUNT, accessToken: 'silent-token' }) } = {}) {
  const calls = [];
  return {
    calls,
    loginPopup: async (request) => { calls.push(['popup', request]); return popup(request); },
    loginRedirect: async (request) => { calls.push(['redirect', request]); },
    acquireTokenSilent: async (request) => { calls.push(['silent', request]); return silent(request); },
    acquireTokenPopup: async (request) => { calls.push(['token-popup', request]); return { account: ACCOUNT, accessToken: 'window-token' }; },
  };
}

test('a sign-in always asks for the password', async () => {
  const instance = microsoft();
  assert.equal(await signInWith(instance, REQUEST), true);
  assert.deepEqual(instance.calls, [['popup', { scopes: ['openid'], prompt: 'login' }]]);
});

test('a sign-in that has to leave the page asks for the password too', async () => {
  const instance = microsoft({ popup: async () => { throw Object.assign(new Error('blocked'), { errorCode: 'popup_window_error' }); } });
  assert.equal(await signInWith(instance, REQUEST), false);
  assert.deepEqual(instance.calls.map(([kind, request]) => [kind, request.prompt]), [['popup', 'login'], ['redirect', 'login']]);
});

test('a sign-in the worker closes is not a sign-in', async () => {
  const instance = microsoft({ popup: async () => { throw Object.assign(new Error('closed'), { errorCode: 'user_cancelled' }); } });
  assert.equal(await signInWith(instance, REQUEST), false);
  assert.equal(instance.calls.length, 1);
});

test('a worker who is signed in gets a new token with no window and no password', async () => {
  const instance = microsoft();
  assert.equal(await tokenWith(instance, REQUEST, ACCOUNT, { owner: 'sample-tenant/one', ask: false, online: true }), 'silent-token');
  assert.deepEqual(instance.calls.map(([kind]) => kind), ['silent']);
});

test('a window for a token opens only when the worker pressed something', async () => {
  const needsWindow = async () => { throw Object.assign(new Error('interaction'), { errorCode: 'interaction_required' }); };
  const quiet = microsoft({ silent: needsWindow });
  await assert.rejects(tokenWith(quiet, REQUEST, ACCOUNT, { owner: 'sample-tenant/one', ask: false, online: true }), ({ problem }) => problem.kind === 'signin');
  assert.deepEqual(quiet.calls.map(([kind]) => kind), ['silent']);
  const asked = microsoft({ silent: needsWindow });
  assert.equal(await tokenWith(asked, REQUEST, ACCOUNT, { owner: 'sample-tenant/one', ask: true, online: true }), 'window-token');
});

test('a token for somebody else is never handed over', async () => {
  const instance = microsoft();
  await assert.rejects(tokenWith(instance, REQUEST, ACCOUNT, { owner: 'sample-tenant/two', ask: true, online: true }), ({ problem }) => problem.kind === 'signin');
});
