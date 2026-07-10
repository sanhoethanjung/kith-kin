'use strict';
const test = require('node:test');
const assert = require('node:assert');

const {
  authorizeUrl,
  exchangeToken,
  fetchUser,
  normalizeUser,
  AUTH_HOST,
  API_HOST,
} = require('../api/_lib/kakao');

// Minimal Response stub for the injected fetch.
function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    async json() {
      return body;
    },
    async text() {
      return JSON.stringify(body);
    },
  };
}

// ── authorizeUrl ─────────────────────────────────────────────────────────────
test('authorizeUrl builds the Kakao authorize endpoint with expected params', () => {
  const url = new URL(
    authorizeUrl({
      clientId: 'REST_KEY',
      redirectUri: 'https://app.example/api/auth/kakao/callback',
      state: 'nonce123',
    })
  );
  assert.strictEqual(url.origin + url.pathname, `${AUTH_HOST}/oauth/authorize`);
  assert.strictEqual(url.searchParams.get('client_id'), 'REST_KEY');
  assert.strictEqual(
    url.searchParams.get('redirect_uri'),
    'https://app.example/api/auth/kakao/callback'
  );
  assert.strictEqual(url.searchParams.get('response_type'), 'code');
  assert.strictEqual(url.searchParams.get('state'), 'nonce123');
  assert.strictEqual(url.searchParams.get('scope'), 'profile_nickname');
});

// ── exchangeToken (mocked network) ───────────────────────────────────────────
test('exchangeToken posts the auth code and returns the access token', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts });
    return jsonResponse({ access_token: 'ACCESS_TOKEN', token_type: 'bearer' });
  };
  const token = await exchangeToken(
    {
      code: 'AUTH_CODE',
      clientId: 'REST_KEY',
      clientSecret: 'SECRET',
      redirectUri: 'https://app.example/cb',
    },
    fakeFetch
  );
  assert.strictEqual(token, 'ACCESS_TOKEN');
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].url, `${AUTH_HOST}/oauth/token`);
  assert.strictEqual(calls[0].opts.method, 'POST');
  const body = new URLSearchParams(calls[0].opts.body);
  assert.strictEqual(body.get('grant_type'), 'authorization_code');
  assert.strictEqual(body.get('code'), 'AUTH_CODE');
  assert.strictEqual(body.get('client_id'), 'REST_KEY');
  assert.strictEqual(body.get('client_secret'), 'SECRET');
  assert.strictEqual(body.get('redirect_uri'), 'https://app.example/cb');
});

test('exchangeToken throws on a non-ok response', async () => {
  const fakeFetch = async () => jsonResponse({ error: 'invalid_grant' }, { ok: false, status: 400 });
  await assert.rejects(
    () => exchangeToken({ code: 'x', clientId: 'k', redirectUri: 'r' }, fakeFetch),
    /token exchange failed \(400\)/
  );
});

test('exchangeToken throws when access_token is absent', async () => {
  const fakeFetch = async () => jsonResponse({ token_type: 'bearer' });
  await assert.rejects(
    () => exchangeToken({ code: 'x', clientId: 'k', redirectUri: 'r' }, fakeFetch),
    /no access_token/
  );
});

// ── fetchUser (mocked network) ───────────────────────────────────────────────
test('fetchUser calls /v2/user/me with a bearer token and returns id + nickname', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts });
    return jsonResponse({ id: 987654321, properties: { nickname: '카친' } });
  };
  const user = await fetchUser({ accessToken: 'ACCESS_TOKEN' }, fakeFetch);
  assert.deepStrictEqual(user, { kakao_id: '987654321', nickname: '카친' });
  assert.strictEqual(calls[0].url, `${API_HOST}/v2/user/me`);
  assert.strictEqual(calls[0].opts.headers.Authorization, 'Bearer ACCESS_TOKEN');
});

test('fetchUser throws on a non-ok response', async () => {
  const fakeFetch = async () => jsonResponse({ msg: 'unauthorized' }, { ok: false, status: 401 });
  await assert.rejects(
    () => fetchUser({ accessToken: 'bad' }, fakeFetch),
    /user fetch failed \(401\)/
  );
});

// ── normalizeUser (pure) ─────────────────────────────────────────────────────
test('normalizeUser reads nickname from properties or kakao_account.profile', () => {
  assert.deepStrictEqual(normalizeUser({ id: 1, properties: { nickname: 'A' } }), {
    kakao_id: '1',
    nickname: 'A',
  });
  assert.deepStrictEqual(
    normalizeUser({ id: 2, kakao_account: { profile: { nickname: 'B' } } }),
    { kakao_id: '2', nickname: 'B' }
  );
  assert.deepStrictEqual(normalizeUser({ id: 3 }), { kakao_id: '3', nickname: '' });
});

test('normalizeUser throws when id is missing', () => {
  assert.throws(() => normalizeUser({ properties: { nickname: 'x' } }), /missing id/);
});
