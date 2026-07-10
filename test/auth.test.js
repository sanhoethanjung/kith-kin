'use strict';
const test = require('node:test');
const assert = require('node:assert');

// Configure secrets before requiring the modules under test.
process.env.SESSION_SECRET = 'unit-test-session-secret';
process.env.INVITE_CODE = 'let-me-in';

const {
  issueSession,
  readSession,
  clearSession,
  createState,
  verifyState,
  setStateCookie,
  readStateCookie,
  createPendingToken,
  verifyPendingToken,
  verifyInviteCode,
  COOKIE_NAME,
  STATE_COOKIE,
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

// Extract the value of a named cookie from a Set-Cookie header into a req shape.
function cookieReqFor(res, name) {
  const sc = res.getHeader('Set-Cookie');
  const list = Array.isArray(sc) ? sc : [sc];
  const raw = list.find((c) => c.startsWith(name + '='));
  const pair = raw.split(';')[0]; // "name=<value>"
  return { headers: { cookie: pair } };
}

// ── session { kakao_id, nickname } round trip ────────────────────────────────
test('session round trip preserves kakao_id and nickname', () => {
  const res = mockRes();
  issueSession(res, { kakao_id: 1234567890, nickname: '길동' });
  const session = readSession(cookieReqFor(res, COOKIE_NAME));
  assert.ok(session);
  assert.strictEqual(session.kakao_id, '1234567890'); // coerced to string
  assert.strictEqual(session.nickname, '길동');
});

test('missing nickname falls back to 익명', () => {
  const res = mockRes();
  issueSession(res, { kakao_id: 42 });
  const session = readSession(cookieReqFor(res, COOKIE_NAME));
  assert.strictEqual(session.nickname, '익명');
});

test('tampered session cookie is rejected', () => {
  const res = mockRes();
  issueSession(res, { kakao_id: 7, nickname: '길동' });
  const req = cookieReqFor(res, COOKIE_NAME);
  const [k, token] = req.headers.cookie.split('=');
  const dot = token.indexOf('.');
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const flipped = (payload[0] === 'a' ? 'b' : 'a') + payload.slice(1);
  const bad = { headers: { cookie: `${k}=${flipped}.${sig}` } };
  assert.strictEqual(readSession(bad), null);
});

test('malformed / missing session cookie is rejected', () => {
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
    issueSession(res, { kakao_id: 1, nickname: '만료' });
  } finally {
    Date.now = realNow;
  }
  assert.strictEqual(readSession(cookieReqFor(res, COOKIE_NAME)), null);
});

test('clearSession expires the cookie (Max-Age=0)', () => {
  const res = mockRes();
  clearSession(res);
  const sc = res.getHeader('Set-Cookie');
  const raw = Array.isArray(sc) ? sc[0] : sc;
  assert.match(raw, /Max-Age=0/);
  assert.match(raw, new RegExp(`^${COOKIE_NAME}=`));
});

// ── OAuth state (CSRF) sign / verify ─────────────────────────────────────────
test('valid state nonce verifies against its signed cookie', () => {
  const res = mockRes();
  const { nonce, token } = createState();
  setStateCookie(res, token);
  const cookieToken = readStateCookie(cookieReqFor(res, STATE_COOKIE));
  assert.strictEqual(verifyState(cookieToken, nonce), true);
});

test('mismatched or missing state is rejected', () => {
  const { nonce, token } = createState();
  assert.strictEqual(verifyState(token, nonce + 'x'), false); // wrong nonce
  assert.strictEqual(verifyState(token, undefined), false); // no query state
  assert.strictEqual(verifyState(null, nonce), false); // no cookie
  assert.strictEqual(verifyState('not-a-token', nonce), false); // garbage cookie
});

test('expired state cookie is rejected', () => {
  const realNow = Date.now;
  let token;
  Date.now = () => realNow() - 60 * 60 * 1000; // 1h ago (> 10min TTL)
  let nonce;
  try {
    ({ nonce, token } = createState());
  } finally {
    Date.now = realNow;
  }
  assert.strictEqual(verifyState(token, nonce), false);
});

// ── pending (invite) token round trip ────────────────────────────────────────
test('pending token round trip preserves identity', () => {
  const token = createPendingToken({ kakao_id: 99, nickname: '신규' });
  const pending = verifyPendingToken(token);
  assert.deepStrictEqual(pending, { kakao_id: '99', nickname: '신규' });
});

test('a session token is not accepted as a pending token', () => {
  const res = mockRes();
  issueSession(res, { kakao_id: 5, nickname: 'x' });
  const sessionToken = cookieReqFor(res, COOKIE_NAME).headers.cookie.split('=')[1];
  assert.strictEqual(verifyPendingToken(sessionToken), null); // missing kind:'pending'
});

test('tampered / missing pending token is rejected', () => {
  assert.strictEqual(verifyPendingToken('garbage'), null);
  assert.strictEqual(verifyPendingToken(null), null);
});

// ── invite code check ────────────────────────────────────────────────────────
test('verifyInviteCode matches only the exact code', () => {
  assert.strictEqual(verifyInviteCode('let-me-in'), true);
  assert.strictEqual(verifyInviteCode('let-me-out'), false);
  assert.strictEqual(verifyInviteCode('let-me'), false); // different length
  assert.strictEqual(verifyInviteCode(''), false);
  assert.strictEqual(verifyInviteCode(undefined), false);
  assert.strictEqual(verifyInviteCode(null), false);
});
