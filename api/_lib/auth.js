// Stateless, HMAC-signed cookie sessions + short-lived signed tokens (no DB
// session table). A signed value = base64url(JSON payload) + '.' +
// base64url(HMAC-SHA256(payload)). Only Node's built-in `crypto` is used.
//
// Sessions carry a Kakao identity: { kakao_id, nickname }. The same signing
// primitive backs two short-lived flows used by the Kakao OAuth handshake:
//   - OAuth state (CSRF nonce) stored in an HttpOnly cookie
//   - a "pending" token carrying { kakao_id, nickname } for a not-yet-registered
//     user, held until they submit a valid invite code.
const crypto = require('crypto');

const COOKIE_NAME = 'kk_session';
const STATE_COOKIE = 'kk_oauth_state';
const PENDING_COOKIE = 'kk_pending';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_AGE_SEC = 7 * 24 * 60 * 60; // 604800
const STATE_TTL_MS = 10 * 60 * 1000; // 10 min
const PENDING_TTL_MS = 15 * 60 * 1000; // 15 min
const SHORT_MAX_AGE_SEC = 15 * 60; // 900

function b64url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function b64urlDecode(str) {
  let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

function sign(payloadB64) {
  const secret = process.env.SESSION_SECRET || '';
  return b64url(crypto.createHmac('sha256', secret).update(payloadB64).digest());
}

// Sign an arbitrary object into a `payload.signature` string.
function signData(obj) {
  const payloadB64 = b64url(Buffer.from(JSON.stringify(obj), 'utf8'));
  return payloadB64 + '.' + sign(payloadB64);
}

// Verify signature + `exp`. Returns the decoded object or null.
function verifyData(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expected = sign(payloadB64);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  let obj;
  try {
    obj = JSON.parse(b64urlDecode(payloadB64).toString('utf8'));
  } catch (_) {
    return null;
  }
  if (!obj || typeof obj.exp !== 'number' || Date.now() > obj.exp) return null;
  return obj;
}

function appendSetCookie(res, cookie) {
  const prev = res.getHeader && res.getHeader('Set-Cookie');
  if (!prev) res.setHeader('Set-Cookie', cookie);
  else if (Array.isArray(prev)) res.setHeader('Set-Cookie', prev.concat(cookie));
  else res.setHeader('Set-Cookie', [prev, cookie]);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function cookie(name, value, maxAge) {
  return `${name}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

// ── Session ────────────────────────────────────────────────────────────────
function issueSession(res, { kakao_id, nickname } = {}) {
  const session = {
    kakao_id: kakao_id != null ? String(kakao_id) : '',
    nickname: nickname || '익명',
    exp: Date.now() + SESSION_TTL_MS,
  };
  appendSetCookie(res, cookie(COOKIE_NAME, signData(session), MAX_AGE_SEC));
  return session;
}

// Returns { kakao_id, nickname } or null.
function readSession(req) {
  const header = req && req.headers && req.headers.cookie;
  const token = parseCookies(header)[COOKIE_NAME];
  const obj = verifyData(token);
  if (!obj) return null;
  return { kakao_id: obj.kakao_id, nickname: obj.nickname };
}

// Returns the session if valid, otherwise writes a 401 JSON response and returns null.
function requireSession(req, res) {
  const session = readSession(req);
  if (!session) {
    res.status(401).json({ error: 'Unauthorized' });
    return null;
  }
  return session;
}

function clearSession(res) {
  appendSetCookie(res, cookie(COOKIE_NAME, '', 0));
}

// ── OAuth state (CSRF) ───────────────────────────────────────────────────────
// Returns { nonce, token }. `nonce` goes in the authorize URL's `state` param;
// `token` (which embeds the nonce + exp, signed) goes in an HttpOnly cookie.
function createState() {
  const nonce = crypto.randomBytes(16).toString('hex');
  const token = signData({ n: nonce, exp: Date.now() + STATE_TTL_MS });
  return { nonce, token };
}

function setStateCookie(res, token) {
  appendSetCookie(res, cookie(STATE_COOKIE, token, SHORT_MAX_AGE_SEC));
}

function readStateCookie(req) {
  const header = req && req.headers && req.headers.cookie;
  return parseCookies(header)[STATE_COOKIE] || null;
}

function clearStateCookie(res) {
  appendSetCookie(res, cookie(STATE_COOKIE, '', 0));
}

// Constant-time compare of the signed cookie's nonce against the query `state`.
function verifyState(cookieToken, queryState) {
  const obj = verifyData(cookieToken);
  if (!obj || typeof obj.n !== 'string' || typeof queryState !== 'string') return false;
  const a = Buffer.from(obj.n);
  const b = Buffer.from(queryState);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ── Pending (invite-code) token ─────────────────────────────────────────────
function createPendingToken({ kakao_id, nickname } = {}) {
  return signData({
    kind: 'pending',
    kakao_id: kakao_id != null ? String(kakao_id) : '',
    nickname: nickname || '',
    exp: Date.now() + PENDING_TTL_MS,
  });
}

// Returns { kakao_id, nickname } or null.
function verifyPendingToken(token) {
  const obj = verifyData(token);
  if (!obj || obj.kind !== 'pending') return null;
  return { kakao_id: obj.kakao_id, nickname: obj.nickname };
}

function setPendingCookie(res, token) {
  appendSetCookie(res, cookie(PENDING_COOKIE, token, SHORT_MAX_AGE_SEC));
}

function readPendingCookie(req) {
  const header = req && req.headers && req.headers.cookie;
  return parseCookies(header)[PENDING_COOKIE] || null;
}

function clearPendingCookie(res) {
  appendSetCookie(res, cookie(PENDING_COOKIE, '', 0));
}

// ── Invite code ─────────────────────────────────────────────────────────────
function verifyInviteCode(code) {
  const expected = process.env.INVITE_CODE;
  if (!expected || typeof code !== 'string') return false;
  const a = Buffer.from(code);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = {
  COOKIE_NAME,
  STATE_COOKIE,
  PENDING_COOKIE,
  // low-level (exported for tests)
  signData,
  verifyData,
  // session
  issueSession,
  readSession,
  requireSession,
  clearSession,
  // oauth state
  createState,
  setStateCookie,
  readStateCookie,
  clearStateCookie,
  verifyState,
  // pending / invite
  createPendingToken,
  verifyPendingToken,
  setPendingCookie,
  readPendingCookie,
  clearPendingCookie,
  verifyInviteCode,
};
