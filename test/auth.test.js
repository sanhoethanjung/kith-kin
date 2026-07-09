'use strict';
const test = require('node:test');
const assert = require('node:assert');

// Configure secrets before requiring the module under test.
process.env.SESSION_SECRET = 'unit-test-session-secret';
process.env.APP_PASSWORD = 'hunter2';

const {
  issueSession,
  readSession,
  clearSession,
  verifyPassword,
  COOKIE_NAME,
} = require('../api/_lib/auth');

function mockRes() {
  const headers = {};
  return {
    getHeader(k) {
      return headers[k.toLowerCase()];
    },
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
  };
}

// Turn a Set-Cookie header into a request-shaped object with the raw cookie pair.
function cookieReqFrom(res) {
  const sc = res.getHeader('Set-Cookie');
  const raw = Array.isArray(sc) ? sc[0] : sc;
  const pair = raw.split(';')[0]; // "kk_session=<token>"
  return { headers: { cookie: pair } };
}

test('issue -> read round trip preserves name', () => {
  const res = mockRes();
  issueSession(res, { name: '길동' });
  const session = readSession(cookieReqFrom(res));
  assert.ok(session);
  assert.strictEqual(session.name, '길동');
});

test('missing name falls back to 익명', () => {
  const res = mockRes();
  issueSession(res, {});
  const session = readSession(cookieReqFrom(res));
  assert.strictEqual(session.name, '익명');
});

test('tampered cookie is rejected', () => {
  const res = mockRes();
  issueSession(res, { name: '길동' });
  const req = cookieReqFrom(res);
  const [k, token] = req.headers.cookie.split('=');
  const dot = token.indexOf('.');
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  // Flip the first payload char -> signature no longer matches.
  const flipped = (payload[0] === 'a' ? 'b' : 'a') + payload.slice(1);
  const bad = { headers: { cookie: `${k}=${flipped}.${sig}` } };
  assert.strictEqual(readSession(bad), null);
});

test('cookie without valid structure is rejected', () => {
  assert.strictEqual(readSession({ headers: { cookie: `${COOKIE_NAME}=garbage` } }), null);
  assert.strictEqual(readSession({ headers: {} }), null);
  assert.strictEqual(readSession({}), null);
});

test('expired session is rejected', () => {
  const res = mockRes();
  const realNow = Date.now;
  // Issue a token whose exp (fakeNow + 7d) is already in the past.
  Date.now = () => realNow() - 8 * 24 * 60 * 60 * 1000;
  try {
    issueSession(res, { name: '만료' });
  } finally {
    Date.now = realNow;
  }
  assert.strictEqual(readSession(cookieReqFrom(res)), null);
});

test('clearSession expires the cookie (Max-Age=0)', () => {
  const res = mockRes();
  clearSession(res);
  const sc = res.getHeader('Set-Cookie');
  const raw = Array.isArray(sc) ? sc[0] : sc;
  assert.match(raw, /Max-Age=0/);
  assert.match(raw, new RegExp(`^${COOKIE_NAME}=`));
});

test('verifyPassword matches only the exact password', () => {
  assert.strictEqual(verifyPassword('hunter2'), true);
  assert.strictEqual(verifyPassword('hunter3'), false);
  assert.strictEqual(verifyPassword('hunter'), false); // different length
  assert.strictEqual(verifyPassword(''), false);
  assert.strictEqual(verifyPassword(undefined), false);
  assert.strictEqual(verifyPassword(null), false);
});
